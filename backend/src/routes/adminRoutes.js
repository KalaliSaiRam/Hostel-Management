import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import db, { withTransaction } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { runFeeReminderJob } from '../services/reminderService.js';
import { sendToUser, broadcastToStudents } from '../services/realtimeService.js';
import { sendEmailToUser, sendEmailToAllActiveStudents, getEmailConfigStatus } from '../services/emailService.js';
import { nowIST } from '../utils/time.js';
import { processGateScan } from '../services/gatePassService.js';
import { isValidEmail, isValidPhone, normalizeEmail, normalizePhone, normalizeStudentCode } from '../utils/validation.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

function syncRoomStatus(roomId) {
  if (!roomId) return;
  const room = db.prepare('SELECT id, capacity, status FROM rooms WHERE id = ?').get(roomId);
  if (!room || room.status === 'maintenance') return;
  const occ = db
    .prepare("SELECT COUNT(*) as c FROM students WHERE room_id = ? AND status = 'active'")
    .get(roomId).c;
  const nextStatus = occ >= room.capacity ? 'full' : 'available';
  db.prepare('UPDATE rooms SET status = ? WHERE id = ?').run(nextStatus, roomId);
}

function assignStudentToRoomTx(studentId, roomId, bedNumber, notes = 'Room assigned') {
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) {
    const err = new Error('Student not found');
    err.status = 404;
    throw err;
  }
  const room = db
    .prepare(
      `SELECT r.*, b.block_type, b.name AS building_name
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       WHERE r.id = ?`
    )
    .get(roomId);
  if (!room) {
    const err = new Error('Room not found');
    err.status = 404;
    throw err;
  }
  if (room.status === 'maintenance') {
    const err = new Error('Room is under maintenance');
    err.status = 400;
    throw err;
  }
  if (student.gender === 'male' && room.block_type === 'girls') {
    const err = new Error(`Male students cannot be assigned to ${room.building_name} (Girls Block)`);
    err.status = 400;
    throw err;
  }
  if (student.gender === 'female' && room.block_type === 'boys') {
    const err = new Error(`Female students cannot be assigned to ${room.building_name} (Boys Block)`);
    err.status = 400;
    throw err;
  }

  const activeOccupants = db
    .prepare("SELECT id, bed_number FROM students WHERE room_id = ? AND status = 'active' AND id != ?")
    .all(roomId, studentId);

  if (activeOccupants.length >= room.capacity) {
    const err = new Error(`Room ${room.room_number} is already at full capacity (${room.capacity}/${room.capacity})`);
    err.status = 409;
    throw err;
  }

  let chosenBed = bedNumber ? Number(bedNumber) : null;
  const takenBeds = new Set(activeOccupants.map((o) => o.bed_number));
  if (chosenBed) {
    if (chosenBed < 1 || chosenBed > room.capacity) {
      const err = new Error(`Bed number must be between 1 and ${room.capacity}`);
      err.status = 400;
      throw err;
    }
    if (takenBeds.has(chosenBed)) {
      const err = new Error(`Bed ${chosenBed} in Room ${room.room_number} is already occupied`);
      err.status = 409;
      throw err;
    }
  } else {
    for (let b = 1; b <= room.capacity; b++) {
      if (!takenBeds.has(b)) {
        chosenBed = b;
        break;
      }
    }
  }

  const oldRoomId = student.room_id;
  if (oldRoomId) {
    db.prepare(
      "UPDATE room_allocations SET vacated_at = NOW() WHERE student_id = ? AND vacated_at IS NULL"
    ).run(studentId);
  }

  db.prepare('UPDATE students SET room_id = ?, bed_number = ? WHERE id = ?').run(roomId, chosenBed, studentId);
  db.prepare('INSERT INTO room_allocations (student_id, room_id, bed_number, notes) VALUES (?, ?, ?, ?)').run(
    studentId,
    roomId,
    chosenBed,
    notes
  );

  if (oldRoomId && oldRoomId !== roomId) syncRoomStatus(oldRoomId);
  syncRoomStatus(roomId);
  return { roomId, bedNumber: chosenBed };
}

// Dashboard metrics
router.get('/dashboard', (req, res) => {
  const totalStudents = db.prepare("SELECT COUNT(*) as c FROM students WHERE status = 'active'").get().c;
  const inactiveStudents = db.prepare("SELECT COUNT(*) as c FROM students WHERE status = 'inactive'").get().c;

  const rooms = db
    .prepare(
      `SELECT r.*, b.name AS building_name,
              (SELECT COUNT(*) FROM students s WHERE s.room_id = r.id AND s.status = 'active') AS occupied_beds
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id`
    )
    .all();

  const totalRooms = rooms.length;
  const occupiedRooms = rooms.filter((r) => r.occupied_beds > 0).length;
  const vacantRooms = rooms.filter((r) => r.occupied_beds === 0 && r.status !== 'maintenance').length;
  const totalBeds = rooms.reduce((acc, r) => acc + r.capacity, 0);
  const occupiedBeds = rooms.reduce((acc, r) => acc + r.occupied_beds, 0);
  const vacantBeds = totalBeds - occupiedBeds;

  const feesCollected = db
    .prepare('SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE verified = 1')
    .get().total;
  const pendingFees = db
    .prepare("SELECT COALESCE(SUM(amount), 0) as total FROM fee_invoices WHERE status IN ('pending', 'overdue')")
    .get().total;
  const paidStudentsCount = db
    .prepare("SELECT COUNT(DISTINCT student_id) as c FROM fee_invoices WHERE status = 'paid'")
    .get().c;
  const unpaidStudentsCount = db
    .prepare("SELECT COUNT(DISTINCT student_id) as c FROM fee_invoices WHERE status IN ('pending', 'overdue')")
    .get().c;
  const overdueStudentsCount = db
    .prepare("SELECT COUNT(DISTINCT student_id) as c FROM fee_invoices WHERE status = 'overdue'")
    .get().c;

  const totalExpenses = db.prepare('SELECT COALESCE(SUM(amount), 0) as total FROM expenses').get().total;
  const openComplaints = db.prepare("SELECT COUNT(*) as c FROM complaints WHERE status != 'resolved'").get().c;
  const pendingLeaves = db.prepare("SELECT COUNT(*) as c FROM leave_requests WHERE status = 'pending'").get().c;
  const activeVisitors = db.prepare('SELECT COUNT(*) as c FROM visitors WHERE exit_time IS NULL').get().c;

  const recentPayments = db
    .prepare(
      `SELECT p.*, u.name AS student_name, s.student_code, fi.title AS invoice_title
       FROM payments p
       JOIN students s ON s.id = p.student_id
       JOIN users u ON u.id = s.user_id
       JOIN fee_invoices fi ON fi.id = p.invoice_id
       ORDER BY p.paid_at DESC
       LIMIT 6`
    )
    .all();

  res.json({
    metrics: {
      totalStudents,
      inactiveStudents,
      totalRooms,
      occupiedRooms,
      vacantRooms,
      totalBeds,
      occupiedBeds,
      vacantBeds,
      feesCollected,
      pendingFees,
      paidStudentsCount,
      unpaidStudentsCount,
      overdueStudentsCount,
      totalExpenses,
      netBalance: feesCollected - totalExpenses,
      openComplaints,
      pendingLeaves,
      activeVisitors,
    },
    recentPayments,
    roomsSummary: rooms,
  });
});

// Students list & search
router.get('/students', (req, res) => {
  const { q = '', branch = '', year = '', room = '', status = '' } = req.query;
  const conditions = [];
  const params = [];

  if (q) {
    conditions.push('(u.name LIKE ? OR s.student_code LIKE ? OR u.email LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (branch) {
    conditions.push('s.branch = ?');
    params.push(branch);
  }
  if (year) {
    conditions.push('s.year = ?');
    params.push(Number(year));
  }
  if (room) {
    conditions.push('r.room_number LIKE ?');
    params.push(`%${room}%`);
  }
  if (status) {
    conditions.push('s.status = ?');
    params.push(status);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT s.*, u.name, u.email, u.phone, u.active,
              r.room_number, r.floor, b.name AS building_name,
              COALESCE((SELECT SUM(amount) FROM fee_invoices fi WHERE fi.student_id = s.id AND fi.status IN ('pending', 'overdue')), 0) AS pending_amount,
              (SELECT COUNT(*) FROM fee_invoices fi WHERE fi.student_id = s.id AND fi.status = 'overdue') AS overdue_count
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN buildings b ON b.id = r.building_id
       ${whereClause}
       ORDER BY s.created_at DESC`
    )
    .all(...params);

  res.json({ students: rows });
});

function generateUniqueStudentCode() {
  const year = new Date().getFullYear();
  let seq = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM students').get().next_id;
  while (true) {
    const candidate = `STU-${year}-${String(seq).padStart(4, '0')}`;
    const exists = db
      .prepare('SELECT 1 FROM students WHERE LOWER(student_code) = LOWER(?)')
      .get(candidate);
    if (!exists) return candidate;
    seq++;
  }
}

// Add student
router.post('/students', (req, res) => {
  try {
    const {
      name,
      email,
      password,
      phone,
      student_code,
      branch,
      year,
      gender = 'male',
      guardian_name,
      guardian_phone,
      address,
      room_id,
      bed_number,
    } = req.body || {};

    if (!String(name || '').trim() || !String(email || '').trim() || !String(branch || '').trim() || !year) {
      return res.status(400).json({ error: 'name, email, branch, and year are required' });
    }

    const effectivePassword = (password && String(password).trim()) || 'student@123';
    if (effectivePassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }
    if (phone && !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Phone number must contain exactly 10 digits' });
    }
    if (guardian_phone && !isValidPhone(guardian_phone)) {
      return res.status(400).json({ error: 'Guardian phone number must contain exactly 10 digits' });
    }

    const normalizedEmail = normalizeEmail(email);
    const normalizedPhone = phone ? normalizePhone(phone) : null;
    const normalizedGuardianPhone = guardian_phone ? normalizePhone(guardian_phone) : null;

    const duplicateEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(normalizedEmail);
    if (duplicateEmail) {
      return res.status(409).json({ error: 'Email address is already registered' });
    }
    if (normalizedPhone) {
      const duplicatePhone = db.prepare('SELECT id FROM users WHERE phone = ?').get(normalizedPhone);
      if (duplicatePhone) {
        return res.status(409).json({ error: 'Phone number is already registered' });
      }
    }

    const created = withTransaction(() => {
      const uniqueCode = student_code ? normalizeStudentCode(student_code) : generateUniqueStudentCode();
      const duplicateCode = db
        .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
        .get(uniqueCode);
      if (duplicateCode) {
        const err = new Error('Student Login ID is already in use');
        err.status = 409;
        throw err;
      }
      const hash = bcrypt.hashSync(effectivePassword, 10);
      const uRes = db
        .prepare("INSERT INTO users (username, email, password_hash, role, name, phone) VALUES (?, ?, ?, 'student', ?, ?)")
        .run(uniqueCode, normalizedEmail, hash, name.trim(), normalizedPhone);
      const userId = Number(uRes.lastInsertRowid);

      const sRes = db
        .prepare(
          `INSERT INTO students (user_id, student_code, branch, year, gender, guardian_name, guardian_phone, address)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          uniqueCode,
          branch.trim(),
          Number(year),
          gender === 'female' ? 'female' : 'male',
          guardian_name || null,
          normalizedGuardianPhone,
          address || null
        );
      const studentId = Number(sRes.lastInsertRowid);

      if (room_id) {
        assignStudentToRoomTx(studentId, Number(room_id), bed_number ? Number(bed_number) : null, 'Initial admission');
      }
      return { id: studentId, student_code: uniqueCode };
    });

    res.status(201).json({
      id: created.id,
      student_code: created.student_code,
      defaultPassword: effectivePassword,
      message: `Student added! Login ID: ${created.student_code}, Password: ${effectivePassword}`,
    });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// Reset student password to default (student@123) or custom password
router.post('/students/:id/reset-password', (req, res) => {
  const studentId = Number(req.params.id);
  const { password = 'student@123' } = req.body || {};
  if (String(password).trim().length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  const student = db.prepare('SELECT user_id, student_code FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const hash = bcrypt.hashSync(password, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, student.user_id);
  res.json({
    message: `Password reset for ${student.student_code} to "${password}"`,
    student_code: student.student_code,
    defaultPassword: password,
  });
});

// Update student
router.put('/students/:id', (req, res) => {
  try {
    const studentId = Number(req.params.id);
    const { name, email, phone, branch, year, guardian_name, guardian_phone, address } = req.body || {};
    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (!String(name || '').trim() || !String(email || '').trim() || !branch || !year) {
      return res.status(400).json({ error: 'Name, email, branch, and year are required' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }
    if (phone && !isValidPhone(phone)) {
      return res.status(400).json({ error: 'Phone number must contain exactly 10 digits' });
    }
    if (guardian_phone && !isValidPhone(guardian_phone)) {
      return res.status(400).json({ error: 'Guardian phone number must contain exactly 10 digits' });
    }

    const normalizedEmail = normalizeEmail(email);
    const normalizedPhone = phone ? normalizePhone(phone) : null;
    const normalizedGuardianPhone = guardian_phone ? normalizePhone(guardian_phone) : null;

    const duplicateEmail = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?')
      .get(normalizedEmail, student.user_id);
    if (duplicateEmail) {
      return res.status(409).json({ error: 'Email address is already registered' });
    }
    if (normalizedPhone) {
      const duplicatePhone = db
        .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
        .get(normalizedPhone, student.user_id);
      if (duplicatePhone) {
        return res.status(409).json({ error: 'Phone number is already registered' });
      }
    }

    withTransaction(() => {
      db.prepare('UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?').run(
        name.trim(),
        normalizedEmail,
        normalizedPhone,
        student.user_id
      );
      db.prepare(
        `UPDATE students SET branch = ?, year = ?, guardian_name = ?, guardian_phone = ?, address = ? WHERE id = ?`
      ).run(branch, Number(year), guardian_name?.trim() || null, normalizedGuardianPhone, address?.trim() || null, studentId);
    });

    res.json({ message: 'Student updated' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Activate/Deactivate student
router.patch('/students/:id/status', (req, res) => {
  const studentId = Number(req.params.id);
  const { status } = req.body || {};
  if (!['active', 'inactive'].includes(status)) {
    return res.status(400).json({ error: 'Status must be active or inactive' });
  }
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  withTransaction(() => {
    db.prepare('UPDATE students SET status = ? WHERE id = ?').run(status, studentId);
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(status === 'active' ? 1 : 0, student.user_id);
    if (status === 'inactive' && student.room_id) {
      const oldRoom = student.room_id;
      db.prepare("UPDATE room_allocations SET vacated_at = NOW() WHERE student_id = ? AND vacated_at IS NULL").run(studentId);
      db.prepare('UPDATE students SET room_id = NULL, bed_number = NULL WHERE id = ?').run(studentId);
      syncRoomStatus(oldRoom);
    }
  });

  res.json({ message: `Student ${status}` });
});

// Delete student
router.delete('/students/:id', (req, res) => {
  const studentId = Number(req.params.id);
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  withTransaction(() => {
    const oldRoom = student.room_id;
    db.prepare('DELETE FROM users WHERE id = ?').run(student.user_id);
    if (oldRoom) syncRoomStatus(oldRoom);
  });

  res.json({ message: 'Student removed' });
});

// Complete 360-degree student history (profile, payments, invoices, rooms, in/out gate logs, leaves, visitors, complaints)
router.get('/students/:id/history', (req, res) => {
  const studentId = Number(req.params.id);
  const student = db
    .prepare(
      `SELECT s.*, u.username, u.name, u.email, u.phone, u.active, u.created_at AS user_created_at,
              r.room_number, r.floor, r.capacity, r.monthly_fee, b.name AS building_name, b.block_type
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN buildings b ON b.id = r.building_id
       WHERE s.id = ?`
    )
    .get(studentId);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const roomAllocations = db
    .prepare(
      `SELECT ra.*, r.room_number, r.floor, b.name AS building_name, b.block_type
       FROM room_allocations ra
       JOIN rooms r ON r.id = ra.room_id
       JOIN buildings b ON b.id = r.building_id
       WHERE ra.student_id = ?
       ORDER BY ra.allocated_at DESC, ra.id DESC`
    )
    .all(studentId);

  const invoices = db
    .prepare(
      `SELECT fi.*, p.receipt_number, p.transaction_ref, p.method AS payment_method
       FROM fee_invoices fi
       LEFT JOIN payments p ON p.invoice_id = fi.id
       WHERE fi.student_id = ?
       ORDER BY fi.due_date DESC, fi.id DESC`
    )
    .all(studentId);

  const payments = db
    .prepare(
      `SELECT p.*, fi.title AS invoice_title, fi.due_date
       FROM payments p
       JOIN fee_invoices fi ON fi.id = p.invoice_id
       WHERE p.student_id = ?
       ORDER BY p.paid_at DESC, p.id DESC`
    )
    .all(studentId);

  const leaves = db
    .prepare('SELECT * FROM leave_requests WHERE student_id = ? ORDER BY created_at DESC, id DESC')
    .all(studentId);

  const visitors = db
    .prepare('SELECT * FROM visitors WHERE student_id = ? ORDER BY entry_time DESC, id DESC')
    .all(studentId);

  const complaints = db
    .prepare('SELECT * FROM complaints WHERE student_id = ? ORDER BY created_at DESC, id DESC')
    .all(studentId);

  const gateLogs = db
    .prepare('SELECT * FROM gate_logs WHERE student_id = ? ORDER BY id DESC')
    .all(studentId);

  const notifications = db
    .prepare(
      `SELECT * FROM notifications
       WHERE user_id = ? OR user_id IS NULL
       ORDER BY created_at DESC, id DESC
       LIMIT 30`
    )
    .all(student.user_id);

  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const pendingFees = invoices
    .filter((i) => i.status !== 'paid')
    .reduce((sum, i) => sum + i.amount, 0);

  res.json({
    student,
    summary: {
      totalPaid,
      pendingFees,
      overdueCount: invoices.filter((i) => i.status === 'overdue').length,
      totalAllocations: roomAllocations.length,
      totalLeaves: leaves.length,
      totalComplaints: complaints.length,
      totalVisitors: visitors.length,
      totalGateLogs: gateLogs.length,
    },
    roomAllocations,
    invoices,
    payments,
    leaves,
    visitors,
    complaints,
    gateLogs,
    notifications,
  });
});

// Record student hostel Check-In / Check-Out timing in IST
router.post('/students/:id/gate-log', (req, res) => {
  const studentId = Number(req.params.id);
  const { direction, reason = '' } = req.body || {};
  if (!['in', 'out'].includes(direction)) {
    return res.status(400).json({ error: "direction must be 'in' or 'out'" });
  }
  const student = db.prepare('SELECT id FROM students WHERE id = ?').get(studentId);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const recordedAt = nowIST();
  const r = db
    .prepare('INSERT INTO gate_logs (student_id, direction, reason, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?)')
    .run(studentId, direction, reason.trim() || (direction === 'out' ? 'Checked out' : 'Checked in'), recordedAt, req.user.id);

  res.status(201).json({
    id: Number(r.lastInsertRowid),
    student_id: studentId,
    direction,
    reason: reason.trim() || (direction === 'out' ? 'Checked out' : 'Checked in'),
    recorded_at: recordedAt,
  });
});

// Buildings & Rooms
router.get('/buildings', (req, res) => {
  const buildings = db
    .prepare(
      `SELECT b.*,
              (SELECT COUNT(*) FROM rooms r WHERE r.building_id = b.id) AS room_count
       FROM buildings b ORDER BY b.name`
    )
    .all();
  res.json({ buildings });
});

router.post('/buildings', (req, res) => {
  try {
    const { name, block_type = 'boys', total_floors = 3, description = '' } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Building name is required' });
    const validType = block_type === 'girls' ? 'girls' : 'boys';
    const r = db
      .prepare('INSERT INTO buildings (name, block_type, total_floors, description) VALUES (?, ?, ?, ?)')
      .run(name.trim(), validType, Number(total_floors), description);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/rooms', (req, res) => {
  const rooms = db
    .prepare(
      `SELECT r.*, b.name AS building_name, b.block_type
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       ORDER BY b.block_type, b.name, r.floor, r.room_number`
    )
    .all();

  const occupants = db
    .prepare(
      `SELECT s.id, s.student_code, s.room_id, s.bed_number, s.branch, s.year, u.name
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE s.room_id IS NOT NULL AND s.status = 'active'
       ORDER BY s.bed_number`
    )
    .all();

  const byRoom = new Map();
  for (const occ of occupants) {
    if (!byRoom.has(occ.room_id)) byRoom.set(occ.room_id, []);
    byRoom.get(occ.room_id).push(occ);
  }

  const enriched = rooms.map((r) => {
    const occList = byRoom.get(r.id) || [];
    return {
      ...r,
      occupied_beds: occList.length,
      vacant_beds: Math.max(0, r.capacity - occList.length),
      occupants: occList,
    };
  });

  res.json({ rooms: enriched });
});

router.post('/rooms', (req, res) => {
  try {
    const { building_id, floor, room_number, capacity, monthly_fee = 6500 } = req.body || {};
    if (!building_id || floor === undefined || !room_number || !capacity) {
      return res.status(400).json({ error: 'building_id, floor, room_number, and capacity are required' });
    }
    const r = db
      .prepare(
        'INSERT INTO rooms (building_id, floor, room_number, capacity, monthly_fee) VALUES (?, ?, ?, ?, ?)'
      )
      .run(Number(building_id), Number(floor), room_number.trim(), Number(capacity), Number(monthly_fee));
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/rooms/assign', (req, res) => {
  try {
    const { student_id, room_id, bed_number, notes } = req.body || {};
    if (!student_id || !room_id) {
      return res.status(400).json({ error: 'student_id and room_id are required' });
    }
    const result = withTransaction(() =>
      assignStudentToRoomTx(Number(student_id), Number(room_id), bed_number ? Number(bed_number) : null, notes || 'Room transfer / allocation')
    );
    res.json({ message: 'Room assigned successfully', ...result });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.post('/rooms/vacate', (req, res) => {
  const { student_id } = req.body || {};
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(Number(student_id));
  if (!student) return res.status(404).json({ error: 'Student not found' });

  withTransaction(() => {
    const oldRoom = student.room_id;
    db.prepare("UPDATE room_allocations SET vacated_at = NOW() WHERE student_id = ? AND vacated_at IS NULL").run(
      student.id
    );
    db.prepare('UPDATE students SET room_id = NULL, bed_number = NULL WHERE id = ?').run(student.id);
    if (oldRoom) syncRoomStatus(oldRoom);
  });

  res.json({ message: 'Bed vacated' });
});

router.get('/allocations', (req, res) => {
  const allocations = db
    .prepare(
      `SELECT ra.*, u.name AS student_name, s.student_code, r.room_number, b.name AS building_name
       FROM room_allocations ra
       JOIN students s ON s.id = ra.student_id
       JOIN users u ON u.id = s.user_id
       JOIN rooms r ON r.id = ra.room_id
       JOIN buildings b ON b.id = r.building_id
       ORDER BY ra.allocated_at DESC
       LIMIT 100`
    )
    .all();
  res.json({ allocations });
});

// Invoices, Payments, Reports & Reminders
router.get('/invoices', (req, res) => {
  const invoices = db
    .prepare(
      `SELECT fi.*, u.name AS student_name, s.student_code, r.room_number
       FROM fee_invoices fi
       JOIN students s ON s.id = fi.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       ORDER BY CASE fi.status WHEN 'overdue' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, fi.due_date ASC`
    )
    .all();
  res.json({ invoices });
});

router.post('/invoices', (req, res) => {
  try {
    const { student_id, title, amount, due_date, bulk_all = false } = req.body || {};
    if (!title || !amount || !due_date) {
      return res.status(400).json({ error: 'title, amount, and due_date are required' });
    }

    const invoicedUsers = withTransaction(() => {
      const insertInv = db.prepare('INSERT INTO fee_invoices (student_id, title, amount, due_date) VALUES (?, ?, ?, ?)');
      if (bulk_all) {
        const activeStudents = db.prepare("SELECT id, user_id FROM students WHERE status = 'active'").all();
        for (const s of activeStudents) {
          insertInv.run(s.id, title.trim(), Number(amount), due_date);
        }
        return activeStudents.map((s) => s.user_id);
      }
      if (!student_id) throw new Error('student_id is required unless bulk_all is true');
      const target = db.prepare('SELECT id, user_id FROM students WHERE id = ?').get(Number(student_id));
      if (!target) throw new Error('Student not found');
      insertInv.run(target.id, title.trim(), Number(amount), due_date);
      return [target.user_id];
    });

    const msgTitle = 'New Fee Invoice Generated';
    const msgBody = `A new invoice "${title.trim()}" for ₹${Number(amount).toLocaleString('en-IN')} has been generated. Due date: ${due_date}.`;
    for (const uid of invoicedUsers) {
      db.prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)').run(
        uid,
        msgTitle,
        msgBody,
        'fee_reminder'
      );
      sendToUser(uid, 'notification', { title: msgTitle, message: msgBody, type: 'fee_reminder' });
      sendEmailToUser(uid, { subject: msgTitle, message: msgBody, category: 'fee_reminder' });
    }

    const reminderSummary = runFeeReminderJob();
    res.status(201).json({ created: invoicedUsers.length, reminderSummary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/payments', (req, res) => {
  const payments = db
    .prepare(
      `SELECT p.*, u.name AS student_name, s.student_code, fi.title AS invoice_title
       FROM payments p
       JOIN students s ON s.id = p.student_id
       JOIN users u ON u.id = s.user_id
       JOIN fee_invoices fi ON fi.id = p.invoice_id
       ORDER BY p.paid_at DESC`
    )
    .all();
  res.json({ payments });
});

router.post('/payments/:id/approve', (req, res) => {
  try {
    const paymentId = Number(req.params.id);
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) return res.status(404).json({ error: 'Payment submission not found' });
    if (payment.verified === 1) return res.status(400).json({ error: 'Payment is already verified' });

    withTransaction(() => {
      const invoice = db.prepare('SELECT * FROM fee_invoices WHERE id = ?').get(payment.invoice_id);
      if (!invoice) throw new Error('Invoice not found');
      if (invoice.status === 'paid') throw new Error('Invoice is already marked paid');

      const receiptNumber = `RCPT-${new Date().getFullYear()}-${String(invoice.id).padStart(4, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      db.prepare(`
        UPDATE payments
        SET verified = 1, receipt_number = ?, gateway_signature = 'MANUAL_ADMIN_VERIFIED'
        WHERE id = ?
      `).run(receiptNumber, paymentId);
      db.prepare("UPDATE fee_invoices SET status = 'paid', paid_at = ? WHERE id = ?")
        .run(nowIST(), invoice.id);

      const student = db.prepare('SELECT user_id FROM students WHERE id = ?').get(payment.student_id);
      if (student) {
        db.prepare(`
          INSERT INTO notifications (user_id, title, message, type)
          VALUES (?, ?, ?, 'payment')
        `).run(
          student.user_id,
          'Payment Verified',
          `Your payment of ₹${invoice.amount.toLocaleString('en-IN')} was verified. Receipt: ${receiptNumber}`,
        );
      }
    });

    res.json({ message: 'Payment verified and invoice marked paid' });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.post('/payments/:id/reject', (req, res) => {
  const paymentId = Number(req.params.id);
  const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND verified = 0').get(paymentId);
  if (!payment) return res.status(404).json({ error: 'Pending payment submission not found' });
  db.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
  res.json({ message: 'Payment submission rejected' });
});

router.get('/reports/fees.csv', (req, res) => {
  const rows = db
    .prepare(
      `SELECT fi.id AS invoice_id, s.student_code, u.name AS student_name, u.email,
              COALESCE(r.room_number, 'Unassigned') AS room_number,
              fi.title, fi.amount, fi.due_date, fi.status,
              COALESCE(p.receipt_number, '') AS receipt_number,
              COALESCE(p.method, '') AS payment_method,
              COALESCE(fi.paid_at, '') AS paid_at
       FROM fee_invoices fi
       JOIN students s ON s.id = fi.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN payments p ON p.invoice_id = fi.id
       ORDER BY fi.due_date DESC`
    )
    .all();

  const headers = [
    'Invoice ID',
    'Student Code',
    'Student Name',
    'Email',
    'Room',
    'Fee Title',
    'Amount (INR)',
    'Due Date',
    'Status',
    'Receipt Number',
    'Method',
    'Paid At',
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...rows.map((r) =>
      [
        r.invoice_id,
        r.student_code,
        r.student_name,
        r.email,
        r.room_number,
        r.title,
        r.amount,
        r.due_date,
        r.status,
        r.receipt_number,
        r.payment_method,
        r.paid_at,
      ]
        .map(esc)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="hostel-fee-report.csv"');
  res.send(lines.join('\r\n'));
});

router.post('/reminders/run', (req, res) => {
  const result = runFeeReminderJob();
  res.json(result);
});

// Notifications / Announcements & Email Logs
router.get('/emails', (req, res) => {
  const emails = db.prepare('SELECT * FROM email_logs ORDER BY id DESC LIMIT 100').all();
  res.json({ ...getEmailConfigStatus(), emails });
});

router.get('/notifications', (req, res) => {
  const notifications = db
    .prepare(
      `SELECT n.*, u.name AS recipient_name
       FROM notifications n
       LEFT JOIN users u ON u.id = n.user_id
       ORDER BY n.created_at DESC
       LIMIT 100`
    )
    .all();
  res.json({ notifications });
});

router.post('/notifications', async (req, res) => {
  const { user_id = null, title, message, type = 'announcement' } = req.body || {};
  if (!String(title || '').trim() || !String(message || '').trim()) {
    return res.status(400).json({ error: 'title and message are required' });
  }
  if (String(title).trim().length > 150) {
    return res.status(400).json({ error: 'Notice title must be 150 characters or fewer' });
  }
  if (String(message).trim().length > 3000) {
    return res.status(400).json({ error: 'Notice message must be 3000 characters or fewer' });
  }
  if (user_id) {
    const recipient = db.prepare('SELECT id FROM users WHERE id = ? AND role = ?').get(Number(user_id), 'student');
    if (!recipient) {
      return res.status(400).json({ error: 'Selected student does not exist' });
    }
  }
  const r = db
    .prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)')
    .run(user_id ? Number(user_id) : null, title.trim(), message.trim(), type);
  const payload = { id: Number(r.lastInsertRowid), title: title.trim(), message: message.trim(), type };

  let emailResults = [];
  if (user_id) {
    sendToUser(Number(user_id), 'notification', payload);
    const one = await sendEmailToUser(Number(user_id), { subject: title.trim(), message: message.trim(), category: type });
    if (one) emailResults = [one];
  } else {
    broadcastToStudents('notification', payload);
    emailResults = (await sendEmailToAllActiveStudents({ subject: title.trim(), message: message.trim(), category: type })).filter(Boolean);
  }

  const emailSummary = {
    ...getEmailConfigStatus(),
    sent: emailResults.filter((e) => e.status === 'sent').length,
    queued: emailResults.filter((e) => e.status === 'queued_local').length,
    failed: emailResults.filter((e) => e.status === 'failed').length,
  };
  res.status(201).json({ id: Number(r.lastInsertRowid), emailSummary });
});

// Complaints
router.get('/complaints', (req, res) => {
  const complaints = db
    .prepare(
      `SELECT c.*, u.name AS student_name, s.student_code, r.room_number
       FROM complaints c
       JOIN students s ON s.id = c.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, c.created_at DESC`
    )
    .all();
  res.json({ complaints });
});

router.patch('/complaints/:id', (req, res) => {
  const id = Number(req.params.id);
  const { status, assigned_to, admin_notes } = req.body || {};
  const existing = db.prepare('SELECT * FROM complaints WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Complaint not found' });

  const resolvedAt = status === 'resolved' ? new Date().toISOString() : existing.resolved_at;
  db.prepare(
    'UPDATE complaints SET status = ?, assigned_to = ?, admin_notes = ?, resolved_at = ? WHERE id = ?'
  ).run(
    status || existing.status,
    assigned_to !== undefined ? assigned_to : existing.assigned_to,
    admin_notes !== undefined ? admin_notes : existing.admin_notes,
    resolvedAt,
    id
  );

  const student = db.prepare('SELECT user_id FROM students WHERE id = ?').get(existing.student_id);
  if (student && status && status !== existing.status) {
    const title = 'Complaint Status Updated';
    const message = `Your complaint "${existing.title}" is now marked as ${status.replace('_', ' ')}.`;
    db.prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)').run(
      student.user_id,
      title,
      message,
      'complaint'
    );
    sendToUser(student.user_id, 'notification', { title, message, type: 'complaint' });
    sendEmailToUser(student.user_id, { subject: title, message, category: 'complaint' });
  }

  res.json({ message: 'Complaint updated' });
});

// Visitors
router.get('/visitors', (req, res) => {
  const visitors = db
    .prepare(
      `SELECT v.*, u.name AS student_name, s.student_code, r.room_number
       FROM visitors v
       JOIN students s ON s.id = v.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       ORDER BY v.entry_time DESC`
    )
    .all();
  res.json({ visitors });
});

router.post('/visitors', (req, res) => {
  const { student_id, visitor_name, visitor_phone, relation, purpose } = req.body || {};
  if (!student_id || !visitor_name || !visitor_phone || !relation || !purpose) {
    return res.status(400).json({ error: 'All visitor fields are required' });
  }
  if (!isValidPhone(visitor_phone)) {
    return res.status(400).json({ error: 'Visitor phone number must contain exactly 10 digits' });
  }
  const r = db
    .prepare(
      'INSERT INTO visitors (student_id, visitor_name, visitor_phone, relation, purpose, recorded_by) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(Number(student_id), visitor_name.trim(), normalizePhone(visitor_phone), relation.trim(), purpose.trim(), req.user.id);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.patch('/visitors/:id/exit', (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE visitors SET exit_time = NOW() WHERE id = ? AND exit_time IS NULL").run(id);
  res.json({ message: 'Visitor exit logged' });
});

// Leave Requests
router.get('/leaves', (req, res) => {
  const leaves = db
    .prepare(
      `SELECT l.*, u.name AS student_name, s.student_code, r.room_number
       FROM leave_requests l
       JOIN students s ON s.id = l.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.created_at DESC`
    )
    .all();
  res.json({ leaves });
});

router.patch('/leaves/:id', (req, res) => {
  const id = Number(req.params.id);
  const { status, admin_remarks = '' } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Status must be approved or rejected' });
  }
  const leave = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
  if (!leave) return res.status(404).json({ error: 'Leave request not found' });

  db.prepare(
    'UPDATE leave_requests SET status = ?, admin_remarks = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
  ).run(status, admin_remarks, req.user.id, nowIST(), id);

  const label = leave.request_type === 'outing' ? 'Outing' : 'Leave';
  const student = db.prepare('SELECT user_id FROM students WHERE id = ?').get(leave.student_id);
  if (student) {
    const title = `${label} Request ${status === 'approved' ? 'Approved' : 'Rejected'}`;
    const timingNote =
      leave.request_type === 'outing'
        ? `on ${leave.from_date} (${leave.out_time || ''} - ${leave.in_time || ''})`
        : `from ${leave.from_date} to ${leave.to_date}`;
    const message = `Your ${label.toLowerCase()} ${timingNote} (${leave.destination}) has been ${status}.${admin_remarks ? ` Remarks: ${admin_remarks}` : ''}`;
    db.prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)').run(
      student.user_id,
      title,
      message,
      'leave'
    );
    sendToUser(student.user_id, 'notification', { title, message, type: 'leave' });
    sendEmailToUser(student.user_id, { subject: title, message, category: 'leave' });
  }

  res.json({ message: `${label} ${status}` });
});

// Expenses
router.get('/expenses', (req, res) => {
  const expenses = db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all();
  res.json({ expenses });
});

router.post('/expenses', (req, res) => {
  const { category, title, amount, expense_date, notes = '' } = req.body || {};
  if (!category || !title || !amount || !expense_date) {
    return res.status(400).json({ error: 'category, title, amount, and expense_date are required' });
  }
  const r = db
    .prepare('INSERT INTO expenses (category, title, amount, expense_date, notes, recorded_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(category, title.trim(), Number(amount), expense_date, notes, req.user.id);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

// Mess Menu & Feedback
router.get('/mess', (req, res) => {
  const menu = db.prepare('SELECT * FROM mess_menu ORDER BY id ASC').all();
  const feedback = db
    .prepare(
      `SELECT mf.*, u.name AS student_name, s.student_code
       FROM mess_feedback mf
       JOIN students s ON s.id = mf.student_id
       JOIN users u ON u.id = s.user_id
       ORDER BY mf.created_at DESC
       LIMIT 30`
    )
    .all();
  res.json({ menu, feedback });
});

router.put('/mess/:id', (req, res) => {
  const id = Number(req.params.id);
  const { breakfast, lunch, snacks, dinner } = req.body || {};
  db.prepare(
    "UPDATE mess_menu SET breakfast = ?, lunch = ?, snacks = ?, dinner = ?, updated_at = NOW() WHERE id = ?"
  ).run(breakfast, lunch, snacks, dinner, id);
  res.json({ message: 'Mess menu updated' });
});

router.post('/gate/scan', (req, res) => {
  try {
    const { qrPayload, reason = '' } = req.body || {};
    const result = processGateScan({
      rawInput: qrPayload,
      reason,
      recordedByUserId: req.user.id,
    });
    res.json(result);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.get('/gate/logs', (req, res) => {
  const logs = db
    .prepare(
      `SELECT g.*, u.name AS student_name, s.student_code, r.room_number, b.name AS building_name
       FROM gate_logs g
       JOIN students s ON s.id = g.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN buildings b ON b.id = r.building_id
       ORDER BY g.id DESC
       LIMIT 100`
    )
    .all();
  res.json({ logs });
});

export default router;

