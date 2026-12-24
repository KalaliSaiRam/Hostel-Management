import crypto from 'node:crypto';
import QRCode from 'qrcode';
import db, { withTransaction } from '../db.js';
import { JWT_SECRET } from '../auth.js';
import { nowIST } from '../utils/time.js';
import { sendToUser, sendToAdmins } from './realtimeService.js';

function signGatePass(studentId, studentCode) {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`gatepass|${studentId}|${studentCode}`)
    .digest('hex')
    .slice(0, 16);
}

export function getGatePassCode(student) {
  const sig = signGatePass(student.id, student.student_code);
  return `HOSTELHUB:GP:${student.id}:${student.student_code}:${sig}`;
}

export function getStudentGateStatus(studentId) {
  const lastLog = db
    .prepare('SELECT * FROM gate_logs WHERE student_id = ? ORDER BY id DESC LIMIT 1')
    .get(studentId);
  const currentStatus = lastLog?.direction === 'out' ? 'outside' : 'inside';
  return { currentStatus, lastLog: lastLog || null };
}

export async function generateStudentGatePassQr(student) {
  const gatePassCode = getGatePassCode(student);
  const qrDataUrl = await QRCode.toDataURL(gatePassCode, {
    width: 240,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const { currentStatus, lastLog } = getStudentGateStatus(student.id);
  const recentLogs = db
    .prepare('SELECT * FROM gate_logs WHERE student_id = ? ORDER BY id DESC LIMIT 15')
    .all(student.id);

  return {
    gatePassCode,
    qrDataUrl,
    currentStatus,
    lastLog,
    recentLogs,
  };
}

export function verifyGateScanInput(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) {
    const err = new Error('Gate pass QR code or Student ID is required');
    err.status = 400;
    throw err;
  }

  if (input.startsWith('HOSTELHUB:GP:')) {
    const parts = input.split(':');
    if (parts.length !== 5) {
      const err = new Error('Invalid Gate Pass QR format');
      err.status = 400;
      throw err;
    }
    const studentId = Number(parts[2]);
    const studentCode = parts[3];
    const providedSig = parts[4];
    const expectedSig = signGatePass(studentId, studentCode);
    const a = Buffer.from(expectedSig, 'utf8');
    const b = Buffer.from(providedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const err = new Error('Invalid or tampered Gate Pass QR signature');
      err.status = 403;
      throw err;
    }
    const student = db
      .prepare(
        `SELECT s.*, u.name, u.email, r.room_number, b.name AS building_name
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN rooms r ON r.id = s.room_id
         LEFT JOIN buildings b ON b.id = r.building_id
         WHERE s.id = ? AND s.student_code = ? AND s.status = 'active'`
      )
      .get(studentId, studentCode);
    if (!student) {
      const err = new Error('Active student not found for this Gate Pass');
      err.status = 404;
      throw err;
    }
    return student;
  }

  // Fallback: direct Student ID (e.g. from handheld scanner or manual entry)
  const student = db
    .prepare(
      `SELECT s.*, u.name, u.email, r.room_number, b.name AS building_name
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN buildings b ON b.id = r.building_id
       WHERE LOWER(s.student_code) = LOWER(?) AND s.status = 'active'`
    )
    .get(input);
  if (!student) {
    const err = new Error('No active student found for scanned QR / ID');
    err.status = 404;
    throw err;
  }
  return student;
}

export function processGateScan({ rawInput, reason = '', recordedByUserId }) {
  const student = verifyGateScanInput(rawInput);
  const { currentStatus } = getStudentGateStatus(student.id);
  const nextDirection = currentStatus === 'inside' ? 'out' : 'in';
  const recordedAt = nowIST();
  const effectiveReason =
    reason.trim() || (nextDirection === 'out' ? 'Gate QR Scan (Exit)' : 'Gate QR Scan (Return)');

  const logEntry = withTransaction(() => {
    const res = db
      .prepare(
        'INSERT INTO gate_logs (student_id, direction, reason, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?)'
      )
      .run(student.id, nextDirection, effectiveReason, recordedAt, recordedByUserId);

    // Also update any matching approved outing/leave that hasn't recorded Out/In yet
    if (nextDirection === 'out') {
      const pendingOut = db
        .prepare(
          "SELECT id FROM leave_requests WHERE student_id = ? AND status = 'approved' AND actual_out_at IS NULL ORDER BY id DESC LIMIT 1"
        )
        .get(student.id);
      if (pendingOut) {
        db.prepare('UPDATE leave_requests SET actual_out_at = ? WHERE id = ?').run(recordedAt, pendingOut.id);
      }
    } else {
      const pendingIn = db
        .prepare(
          "SELECT id FROM leave_requests WHERE student_id = ? AND status = 'approved' AND actual_out_at IS NOT NULL AND actual_in_at IS NULL ORDER BY id DESC LIMIT 1"
        )
        .get(student.id);
      if (pendingIn) {
        db.prepare('UPDATE leave_requests SET actual_in_at = ? WHERE id = ?').run(recordedAt, pendingIn.id);
      }
    }

    return db.prepare('SELECT * FROM gate_logs WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  const title = nextDirection === 'out' ? 'Gate Check-Out Recorded' : 'Gate Check-In Recorded';
  const message = `${student.name} (${student.student_code}) scanned ${nextDirection === 'out' ? 'OUT' : 'IN'} at ${recordedAt}.`;

  db.prepare('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)').run(
    student.user_id,
    title,
    message,
    'general'
  );
  sendToUser(student.user_id, 'notification', { title, message, type: 'general' });
  sendToUser(student.user_id, 'gate_scan', { direction: nextDirection, recordedAt, logEntry });
  sendToAdmins('admin_update', {
    type: nextDirection === 'out' ? 'gate_out' : 'gate_in',
    studentName: student.name,
    recordedAt,
  });

  return {
    student: {
      id: student.id,
      name: student.name,
      student_code: student.student_code,
      room_number: student.room_number,
      building_name: student.building_name,
    },
    direction: nextDirection,
    newStatus: nextDirection === 'out' ? 'outside' : 'inside',
    recordedAt,
    log: logEntry,
  };
}
