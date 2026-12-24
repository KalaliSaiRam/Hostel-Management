import bcrypt from 'bcryptjs';
import db, { withTransaction } from './db.js';
import { todayIST } from './utils/time.js';

function isoDateOffset(daysOffset) {
  return todayIST(daysOffset);
}

export function ensureSingleAdminAndUsernames() {
  withTransaction(() => {
    const sharedMenu = [
      ['Monday', 'Idli, Sambar, Coconut Chutney', 'Rice, Tomato Pappu, Beans Curry, Rasam, Curd', 'Mirchi Bajji', 'Chapati, Aloo Curry, Rice'],
      ['Tuesday', 'Poori, Potato Masala', 'Rice, Pappu, Bendakaya Fry, Rasam, Curd', 'Punugulu', 'Veg Pulao, Raita'],
      ['Wednesday', 'Dosa, Peanut Chutney', 'Rice, Sambar, Cabbage Fry, Rasam, Curd', 'Onion Pakoda', 'Chicken Biryani / Paneer Biryani, Raita'],
      ['Thursday', 'Upma, Chutney', 'Rice, Palakura Pappu, Potato Fry, Rasam, Curd', 'Bonda', 'Bagara Rice, Veg Curry'],
      ['Friday', 'Pesarattu, Ginger Chutney', 'Rice, Dal, Dosakaya Curry, Rasam, Curd', 'Samosa', 'Chapati, Chana Masala, Rice'],
      ['Saturday', 'Pongal, Sambar, Chutney', 'Rice, Sambar, Brinjal Curry, Rasam, Curd', 'Masala Vada', 'Veg Fried Rice, Veg Manchurian'],
      ['Sunday', 'Masala Dosa, Chutney', 'Chicken Biryani / Veg Biryani, Raita, Sweet', 'Fruits', 'Chicken Biryani / Paneer Biryani, Raita'],
    ];
    const updateMenu = db.prepare(
      'UPDATE mess_menu SET breakfast = ?, lunch = ?, snacks = ?, dinner = ?, updated_at = NOW() WHERE day_of_week = ?'
    );
    const insertMenu = db.prepare(
      'INSERT INTO mess_menu (day_of_week, breakfast, lunch, snacks, dinner) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [day, breakfast, lunch, snacks, dinner] of sharedMenu) {
      const result = updateMenu.run(breakfast, lunch, snacks, dinner, day);
      if (result.changes === 0) {
        insertMenu.run(day, breakfast, lunch, snacks, dinner);
      }
    }

    const adminHash = bcrypt.hashSync('admin@123', 10);
    let adminUser = db.prepare("SELECT id FROM users WHERE username = 'admin' AND role = 'admin'").get();
    if (!adminUser) {
      const existingAnyAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
      if (existingAnyAdmin) {
        db.prepare(
          "UPDATE users SET username = 'admin', email = 'ramcharangoud045@gmail.com', password_hash = ?, name = 'Hostel Admin', phone = NULL, active = 1 WHERE id = ?"
        ).run(adminHash, existingAnyAdmin.id);
        adminUser = { id: existingAnyAdmin.id };
      } else {
        const res = db
          .prepare(
            "INSERT INTO users (username, email, password_hash, role, name, phone, active) VALUES ('admin', 'ramcharangoud045@gmail.com', ?, 'admin', 'Hostel Admin', NULL, 1)"
          )
          .run(adminHash);
        adminUser = { id: Number(res.lastInsertRowid) };
      }
    } else {
      db.prepare("UPDATE users SET email = 'ramcharangoud045@gmail.com' WHERE id = ?").run(adminUser.id);
    }

    // Reassign any references from other admin accounts before removing them
    const otherAdmins = db
      .prepare("SELECT id FROM users WHERE role = 'admin' AND id != ?")
      .all(adminUser.id);
    for (const old of otherAdmins) {
      db.prepare('UPDATE visitors SET recorded_by = ? WHERE recorded_by = ?').run(adminUser.id, old.id);
      db.prepare('UPDATE expenses SET recorded_by = ? WHERE recorded_by = ?').run(adminUser.id, old.id);
      db.prepare('UPDATE leave_requests SET reviewed_by = ? WHERE reviewed_by = ?').run(adminUser.id, old.id);
      db.prepare('UPDATE notifications SET user_id = ? WHERE user_id = ?').run(adminUser.id, old.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(old.id);
    }

    // Backfill username for any student lacking one
    const missingUsername = db
      .prepare(
        `SELECT u.id, s.student_code
         FROM users u
         JOIN students s ON s.user_id = u.id
         WHERE u.username IS NULL`
      )
      .all();
    const updateStmt = db.prepare('UPDATE users SET username = ? WHERE id = ?');
    for (const row of missingUsername) {
      updateStmt.run(row.student_code, row.id);
    }

    // Keep seeded demo accounts usable after database migrations or reused local databases.
    const studentHash = bcrypt.hashSync('student123', 10);
    const seededStudentCodes = ['CS2024001', 'EC2024002', 'CS2024003', 'ME2024004', 'IT2024005', 'CE2024006'];
    for (const studentCode of seededStudentCodes) {
      db.prepare(
        "UPDATE users u JOIN students s ON s.user_id = u.id SET u.password_hash = ? WHERE s.student_code = ? AND u.role = 'student'"
      ).run(studentHash, studentCode);
    }

    // Ensure Boys Block & Girls Block classification
    db.prepare("UPDATE buildings SET block_type = 'boys', name = 'Boys Block (Hostel A)' WHERE name = 'Hostel A'").run();
    db.prepare("UPDATE buildings SET block_type = 'girls', name = 'Girls Block (Hostel B)' WHERE name = 'Hostel B'").run();
    db.prepare(
      "UPDATE students SET gender = 'female' WHERE student_code IN ('CS2024003', 'ME2024004', 'CE2024006')"
    ).run();

    // Add extra rooms to Girls Block if not already present
    const girlsBuilding = db.prepare("SELECT id FROM buildings WHERE block_type = 'girls' ORDER BY id ASC LIMIT 1").get();
    if (girlsBuilding) {
      const insertRoomIgnore = db.prepare(
        "INSERT IGNORE INTO rooms (building_id, floor, room_number, capacity, monthly_fee, status) VALUES (?, ?, ?, ?, ?, 'available')"
      );
      insertRoomIgnore.run(girlsBuilding.id, 1, 'B-103', 2, 7500);
      insertRoomIgnore.run(girlsBuilding.id, 2, 'B-202', 3, 6500);
      insertRoomIgnore.run(girlsBuilding.id, 2, 'B-203', 4, 5500);
      insertRoomIgnore.run(girlsBuilding.id, 3, 'B-301', 2, 8000);
    }

    // Safety check: vacate any student whose gender doesn't match their assigned block
    const mismatched = db
      .prepare(
        `SELECT s.id FROM students s
         JOIN rooms r ON r.id = s.room_id
         JOIN buildings b ON b.id = r.building_id
         WHERE (s.gender = 'male' AND b.block_type = 'girls')
            OR (s.gender = 'female' AND b.block_type = 'boys')`
      )
      .all();
    for (const m of mismatched) {
      db.prepare("UPDATE room_allocations SET vacated_at = NOW() WHERE student_id = ? AND vacated_at IS NULL").run(m.id);
      db.prepare('UPDATE students SET room_id = NULL, bed_number = NULL WHERE id = ?').run(m.id);
    }

    // Seed sample In/Out gate logs if empty
    const gateCount = db.prepare('SELECT COUNT(*) as c FROM gate_logs').get().c;
    if (gateCount === 0) {
      const aarav = db.prepare("SELECT id FROM students WHERE student_code = 'CS2024001'").get();
      if (aarav) {
        db.prepare('INSERT INTO gate_logs (student_id, direction, reason, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?)').run(
          aarav.id,
          'out',
          'Library & Bookstore visit',
          `${todayIST(-1)} 16:30:00 IST`,
          adminUser.id
        );
        db.prepare('INSERT INTO gate_logs (student_id, direction, reason, recorded_at, recorded_by) VALUES (?, ?, ?, ?, ?)').run(
          aarav.id,
          'in',
          'Returned to hostel',
          `${todayIST(-1)} 20:15:00 IST`,
          adminUser.id
        );
      }
    }
  });
}

export function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (userCount > 0) {
    ensureSingleAdminAndUsernames();
    return;
  }

  withTransaction(() => {
    const adminHash = bcrypt.hashSync('admin@123', 10);
    const studentHash = bcrypt.hashSync('student123', 10);

    const insertUser = db.prepare(
      'INSERT INTO users (username, email, password_hash, role, name, phone) VALUES (?, ?, ?, ?, ?, ?)'
    );

    const adminRes = insertUser.run('admin', 'ramcharangoud045@gmail.com', adminHash, 'admin', 'Hostel Admin', null);
    const adminId = Number(adminRes.lastInsertRowid);

    // Buildings
    const insertBuilding = db.prepare(
      'INSERT INTO buildings (name, block_type, total_floors, description) VALUES (?, ?, ?, ?)'
    );
    const b1 = Number(insertBuilding.run('Boys Block (Hostel A)', 'boys', 3, 'Boys Residency Wing').lastInsertRowid);
    const b2 = Number(insertBuilding.run('Girls Block (Hostel B)', 'girls', 3, 'Girls Residency Wing').lastInsertRowid);

    // Rooms
    const insertRoom = db.prepare(
      'INSERT INTO rooms (building_id, floor, room_number, capacity, monthly_fee, status) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const r101 = Number(insertRoom.run(b1, 1, 'A-101', 2, 7500, 'full').lastInsertRowid);
    const r102 = Number(insertRoom.run(b1, 1, 'A-102', 3, 6500, 'available').lastInsertRowid);
    const r103 = Number(insertRoom.run(b1, 1, 'A-103', 3, 6500, 'available').lastInsertRowid);
    const r104 = Number(insertRoom.run(b1, 2, 'A-201', 2, 7500, 'available').lastInsertRowid);
    const r201 = Number(insertRoom.run(b2, 1, 'B-101', 2, 8000, 'available').lastInsertRowid);
    const r202 = Number(insertRoom.run(b2, 1, 'B-102', 4, 5500, 'available').lastInsertRowid);
    insertRoom.run(b2, 1, 'B-103', 2, 7500, 'available');
    insertRoom.run(b2, 2, 'B-201', 3, 6500, 'available');
    insertRoom.run(b2, 2, 'B-202', 3, 6500, 'available');
    insertRoom.run(b2, 2, 'B-203', 4, 5500, 'available');
    insertRoom.run(b2, 3, 'B-301', 2, 8000, 'available');

    // Students
    const studentsData = [
      { email: 'aarav@hostelhub.in', name: 'Aarav Patel', phone: '+91 98111 22334', code: 'CS2024001', branch: 'Computer Science', year: 3, gender: 'male', guardian: 'Suresh Patel', gPhone: '+91 98111 00001', roomId: r101, bed: 1 },
      { email: 'rohan@hostelhub.in', name: 'Rohan Verma', phone: '+91 98222 33445', code: 'EC2024002', branch: 'Electronics', year: 2, gender: 'male', guardian: 'Manoj Verma', gPhone: '+91 98222 00002', roomId: r101, bed: 2 },
      { email: 'priya@hostelhub.in', name: 'Priya Nair', phone: '+91 98333 44556', code: 'CS2024003', branch: 'Computer Science', year: 3, gender: 'female', guardian: 'Lakshmi Nair', gPhone: '+91 98333 00003', roomId: r201, bed: 1 },
      { email: 'sneha@hostelhub.in', name: 'Sneha Kulkarni', phone: '+91 98444 55667', code: 'ME2024004', branch: 'Mechanical', year: 4, gender: 'female', guardian: 'Prakash Kulkarni', gPhone: '+91 98444 00004', roomId: r202, bed: 1 },
      { email: 'vikram@hostelhub.in', name: 'Vikram Singh', phone: '+91 98555 66778', code: 'IT2024005', branch: 'Information Tech', year: 1, gender: 'male', guardian: 'Rajvir Singh', gPhone: '+91 98555 00005', roomId: r102, bed: 1 },
      { email: 'ananya@hostelhub.in', name: 'Ananya Gupta', phone: '+91 98666 77889', code: 'CE2024006', branch: 'Civil Engineering', year: 2, gender: 'female', guardian: 'Deepak Gupta', gPhone: '+91 98666 00006', roomId: r202, bed: 2 },
    ];

    const insertStudent = db.prepare(`
      INSERT INTO students (user_id, student_code, branch, year, gender, guardian_name, guardian_phone, address, room_id, bed_number)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertAlloc = db.prepare(`
      INSERT INTO room_allocations (student_id, room_id, bed_number, notes)
      VALUES (?, ?, ?, 'Initial semester allocation')
    `);

    const studentIds = [];
    const studentUserIds = [];
    for (const s of studentsData) {
      const uRes = insertUser.run(s.code, s.email, studentHash, 'student', s.name, s.phone);
      const uId = Number(uRes.lastInsertRowid);
      studentUserIds.push(uId);
      const sRes = insertStudent.run(uId, s.code, s.branch, s.year, s.gender, s.guardian, s.gPhone, 'India', s.roomId, s.bed);
      const sId = Number(sRes.lastInsertRowid);
      studentIds.push(sId);
      insertAlloc.run(sId, s.roomId, s.bed);
    }

    // Fee Invoices
    const insertInvoice = db.prepare(`
      INSERT INTO fee_invoices (student_id, title, amount, due_date, status, gateway_order_id, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. Aarav: 1 paid invoice + 1 due in 5 days
    const inv1 = Number(insertInvoice.run(studentIds[0], 'Hostel & Mess Fee - Nov 2026', 7500, isoDateOffset(-15), 'paid', 'order_nov_001', isoDateOffset(-18)).lastInsertRowid);
    insertInvoice.run(studentIds[0], 'Hostel & Mess Fee - Dec 2026', 7500, isoDateOffset(5), 'pending', 'order_dec_001', null);

    // 2. Rohan: due in 2 days
    insertInvoice.run(studentIds[1], 'Hostel & Mess Fee - Dec 2026', 7500, isoDateOffset(2), 'pending', 'order_dec_002', null);

    // 3. Priya: due today
    insertInvoice.run(studentIds[2], 'Hostel & Mess Fee - Dec 2026', 8000, isoDateOffset(0), 'pending', 'order_dec_003', null);

    // 4. Sneha: overdue by 3 days
    insertInvoice.run(studentIds[3], 'Hostel & Mess Fee - Dec 2026', 5500, isoDateOffset(-3), 'overdue', 'order_dec_004', null);

    // 5. Vikram: paid
    const inv5 = Number(insertInvoice.run(studentIds[4], 'Hostel & Mess Fee - Dec 2026', 6500, isoDateOffset(4), 'paid', 'order_dec_005', isoDateOffset(-1)).lastInsertRowid);

    // 6. Ananya: due in 5 days
    insertInvoice.run(studentIds[5], 'Hostel & Mess Fee - Dec 2026', 6500, isoDateOffset(5), 'pending', 'order_dec_006', null);

    // Verified Payments
    const insertPayment = db.prepare(`
      INSERT INTO payments (invoice_id, student_id, amount, method, transaction_ref, gateway_order_id, gateway_payment_id, gateway_signature, receipt_number, verified, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertPayment.run(inv1, studentIds[0], 7500, 'upi_qr', 'UPI-20261112-8841', 'order_nov_001', 'pay_nov_001', 'sig_verified_001', 'RCPT-2026-1001', isoDateOffset(-18));
    insertPayment.run(inv5, studentIds[4], 6500, 'upi_qr', 'UPI-20261213-4429', 'order_dec_005', 'pay_dec_005', 'sig_verified_005', 'RCPT-2026-1002', isoDateOffset(-1));

    // Complaints
    const insertComplaint = db.prepare(`
      INSERT INTO complaints (student_id, category, title, description, priority, status, assigned_to, admin_notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertComplaint.run(studentIds[0], 'wifi', 'Slow Wi-Fi on Floor 1', 'Wi-Fi drops frequently after 9 PM in Room A-101.', 'high', 'in_progress', 'IT Support Team', 'Router firmware update scheduled.');
    insertComplaint.run(studentIds[2], 'water', 'Hot water geyser issue', 'Bathroom geyser in B-101 is not heating properly.', 'medium', 'open', null, null);
    insertComplaint.run(studentIds[3], 'cleaning', 'Corridor cleaning request', 'Floor 1 corridor needs deep cleaning near stairs.', 'low', 'resolved', 'Housekeeping', 'Completed on 12 Dec.');

    // Visitors
    const insertVisitor = db.prepare(`
      INSERT INTO visitors (student_id, visitor_name, visitor_phone, relation, purpose, entry_time, exit_time, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertVisitor.run(studentIds[0], 'Suresh Patel', '+91 98111 00001', 'Father', 'Dropping winter clothes', `${isoDateOffset(0)} 10:15:00`, null, adminId);
    insertVisitor.run(studentIds[2], 'Kiran Nair', '+91 98333 99887', 'Brother', 'Family visit', `${isoDateOffset(-1)} 16:00:00`, `${isoDateOffset(-1)} 18:30:00`, adminId);

    // Leave Requests
    const insertLeave = db.prepare(`
      INSERT INTO leave_requests (student_id, from_date, to_date, reason, destination, status, admin_remarks)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertLeave.run(studentIds[1], isoDateOffset(3), isoDateOffset(6), 'Sister wedding ceremony', 'Jaipur', 'pending', null);
    insertLeave.run(studentIds[4], isoDateOffset(-5), isoDateOffset(-2), 'Home visit', 'Chandigarh', 'approved', 'Approved by warden.');

    // Expenses
    const insertExpense = db.prepare(`
      INSERT INTO expenses (category, title, amount, expense_date, notes, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertExpense.run('electricity', 'Monthly Electricity Bill - Hostel A & B', 18500, isoDateOffset(-5), 'Main meter & backup generator', adminId);
    insertExpense.run('water', 'Municipal Water & Tanker Supply', 4200, isoDateOffset(-4), 'Water supply & RO filter servicing', adminId);
    insertExpense.run('food', 'Mess Groceries & Dairy (Week 2)', 24000, isoDateOffset(-2), 'Vegetables, grains, and milk', adminId);
    insertExpense.run('maintenance', 'Plumbing & Electrical Repairs', 3800, isoDateOffset(-1), 'Replaced 2 ceiling fans and valves', adminId);

    // Mess Menu
    const insertMenu = db.prepare(`
      INSERT INTO mess_menu (day_of_week, breakfast, lunch, snacks, dinner)
      VALUES (?, ?, ?, ?, ?)
    `);
    const menu = [
      ['Monday', 'Idli, Sambar, Coconut Chutney', 'Rice, Tomato Pappu, Beans Curry, Rasam, Curd', 'Mirchi Bajji', 'Chapati, Aloo Curry, Rice'],
      ['Tuesday', 'Poori, Potato Masala', 'Rice, Pappu, Bendakaya Fry, Rasam, Curd', 'Punugulu', 'Veg Pulao, Raita'],
      ['Wednesday', 'Dosa, Peanut Chutney', 'Rice, Sambar, Cabbage Fry, Rasam, Curd', 'Onion Pakoda', 'Chicken Biryani / Paneer Biryani, Raita'],
      ['Thursday', 'Upma, Chutney', 'Rice, Palakura Pappu, Potato Fry, Rasam, Curd', 'Bonda', 'Bagara Rice, Veg Curry'],
      ['Friday', 'Pesarattu, Ginger Chutney', 'Rice, Dal, Dosakaya Curry, Rasam, Curd', 'Samosa', 'Chapati, Chana Masala, Rice'],
      ['Saturday', 'Pongal, Sambar, Chutney', 'Rice, Sambar, Brinjal Curry, Rasam, Curd', 'Masala Vada', 'Veg Fried Rice, Veg Manchurian'],
      ['Sunday', 'Masala Dosa, Chutney', 'Chicken Biryani / Veg Biryani, Raita, Sweet', 'Fruits', 'Chicken Biryani / Paneer Biryani, Raita'],
    ];
    for (const m of menu) {
      insertMenu.run(...m);
    }

    // Broadcast Announcement
    db.prepare(`
      INSERT INTO notifications (user_id, title, message, type)
      VALUES (NULL, ?, ?, 'announcement')
    `).run(
      'Winter Curfew & Fee Schedule Notice',
      'Hostel main gate closes at 10:30 PM during December. Please clear December hostel fees before the due date to avoid late penalties.'
    );
  });
}

