import { Router } from 'express';
import crypto from 'node:crypto';
import db, { withTransaction } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { nowIST } from '../utils/time.js';
import {
  createGatewaySignature,
  generateInvoiceQrPayload,
  settleVerifiedPayment,
} from '../services/paymentService.js';
import { sendToAdmins } from '../services/realtimeService.js';
import { generateStudentGatePassQr } from '../services/gatePassService.js';

const router = Router();
router.use(requireAuth, requireRole('student'));

function countUnreadForUser(userId) {
  return db
    .prepare(
      `SELECT COUNT(*) as c FROM notifications n
       WHERE (n.user_id = ? OR n.user_id IS NULL)
         AND NOT (n.user_id = ? AND n.is_read = 1)
         AND NOT EXISTS (
           SELECT 1 FROM notification_reads nr
           WHERE nr.notification_id = n.id AND nr.user_id = ?
         )`
    )
    .get(userId, userId, userId).c;
}

function getStudentForUser(userId) {
  return db
    .prepare(
      `SELECT s.*, u.name, u.email, u.phone,
              r.room_number, r.floor, r.capacity, r.monthly_fee, b.name AS building_name
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       LEFT JOIN buildings b ON b.id = r.building_id
       WHERE s.user_id = ?`
    )
    .get(userId);
}

router.get('/dashboard', (req, res) => {
  const student = getStudentForUser(req.user.id);
  if (!student) return res.status(404).json({ error: 'Student profile not found' });

  const roommates = student.room_id
    ? db
        .prepare(
          `SELECT s.id, s.bed_number, s.branch, s.year, u.name, u.phone
           FROM students s
           JOIN users u ON u.id = s.user_id
           WHERE s.room_id = ? AND s.status = 'active'
           ORDER BY s.bed_number`
        )
        .all(student.room_id)
    : [];

  const invoices = db
    .prepare(
      `SELECT * FROM fee_invoices
       WHERE student_id = ?
       ORDER BY CASE status WHEN 'overdue' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, due_date ASC`
    )
    .all(student.id);

  const pendingTotal = invoices
    .filter((i) => i.status !== 'paid')
    .reduce((sum, i) => sum + i.amount, 0);

  const unreadNotifications = countUnreadForUser(req.user.id);

  const openComplaints = db
    .prepare("SELECT COUNT(*) as c FROM complaints WHERE student_id = ? AND status != 'resolved'")
    .get(student.id).c;

  res.json({
    student,
    roommates,
    feeSummary: {
      pendingTotal,
      overdueCount: invoices.filter((i) => i.status === 'overdue').length,
      paidCount: invoices.filter((i) => i.status === 'paid').length,
      nextDueInvoice: invoices.find((i) => i.status !== 'paid') || null,
    },
    unreadNotifications,
    openComplaints,
  });
});

router.get('/invoices', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const invoices = db
    .prepare(
      `SELECT fi.*, p.receipt_number, p.transaction_ref, p.method AS payment_method
       FROM fee_invoices fi
       LEFT JOIN payments p ON p.invoice_id = fi.id
       WHERE fi.student_id = ?
       ORDER BY CASE fi.status WHEN 'overdue' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, fi.due_date ASC`
    )
    .all(student.id);
  res.json({ invoices });
});

router.post('/invoices/:id/qr', async (req, res) => {
  try {
    const student = getStudentForUser(req.user.id);
    const invoice = db
      .prepare('SELECT * FROM fee_invoices WHERE id = ? AND student_id = ?')
      .get(Number(req.params.id), student.id);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.status === 'paid') {
      return res.status(400).json({ error: 'Invoice is already paid' });
    }
    const payload = await generateInvoiceQrPayload(invoice, student);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Simulates gateway callback returning a signed payment token
router.post('/payments/simulate-gateway', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const { invoiceId } = req.body || {};
  const invoice = db
    .prepare('SELECT * FROM fee_invoices WHERE id = ? AND student_id = ?')
    .get(Number(invoiceId), student.id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (invoice.status === 'paid') return res.status(400).json({ error: 'Invoice is already paid' });

  const orderId = invoice.gateway_order_id || `order_${invoice.id}_${crypto.randomBytes(4).toString('hex')}`;
  if (!invoice.gateway_order_id) {
    db.prepare('UPDATE fee_invoices SET gateway_order_id = ? WHERE id = ?').run(orderId, invoice.id);
  }
  const gatewayPaymentId = `pay_${crypto.randomBytes(6).toString('hex')}`;
  const gatewaySignature = createGatewaySignature(orderId, gatewayPaymentId);

  res.json({
    invoiceId: invoice.id,
    gatewayOrderId: orderId,
    gatewayPaymentId,
    gatewaySignature,
  });
});

// Backend signature verification & payment settlement
router.post('/payments/verify', (req, res) => {
  try {
    const student = getStudentForUser(req.user.id);
    const { invoiceId, gatewayOrderId, gatewayPaymentId, gatewaySignature, method = 'upi_qr' } = req.body || {};
    const invoice = db
      .prepare('SELECT * FROM fee_invoices WHERE id = ? AND student_id = ?')
      .get(Number(invoiceId), student.id);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    const result = settleVerifiedPayment({
      invoiceId: invoice.id,
      gatewayOrderId,
      gatewayPaymentId,
      gatewaySignature,
      method,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.get('/payments', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const payments = db
    .prepare(
      `SELECT p.*, fi.title AS invoice_title, fi.due_date, u.name AS student_name, s.student_code, r.room_number
       FROM payments p
       JOIN fee_invoices fi ON fi.id = p.invoice_id
       JOIN students s ON s.id = p.student_id
       JOIN users u ON u.id = s.user_id
       LEFT JOIN rooms r ON r.id = s.room_id
       WHERE p.student_id = ?
       ORDER BY p.paid_at DESC`
    )
    .all(student.id);
  res.json({ payments });
});

router.get('/notifications', (req, res) => {
  const notifications = db
    .prepare(
      `SELECT n.id, n.user_id, n.title, n.message, n.type, n.invoice_id, n.reminder_stage, n.created_at,
              CASE
                WHEN (n.user_id = ? AND n.is_read = 1)
                  OR EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id = n.id AND nr.user_id = ?)
                THEN 1 ELSE 0
              END AS is_read
       FROM notifications n
       WHERE n.user_id = ? OR n.user_id IS NULL
       ORDER BY n.created_at DESC
       LIMIT 50`
    )
    .all(req.user.id, req.user.id, req.user.id);
  res.json({ notifications, unreadNotifications: countUnreadForUser(req.user.id) });
});

router.patch('/notifications/:id/read', (req, res) => {
  const notifId = Number(req.params.id);
  const notif = db
    .prepare('SELECT id, user_id FROM notifications WHERE id = ? AND (user_id = ? OR user_id IS NULL)')
    .get(notifId, req.user.id);
  if (!notif) return res.status(404).json({ error: 'Notification not found' });

  db.prepare('INSERT IGNORE INTO notification_reads (notification_id, user_id) VALUES (?, ?)').run(
    notifId,
    req.user.id
  );
  if (notif.user_id === req.user.id) {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(notifId);
  }
  res.json({ ok: true, unreadNotifications: countUnreadForUser(req.user.id) });
});

router.patch('/notifications/read-all', (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  db.prepare(
    `INSERT IGNORE INTO notification_reads (notification_id, user_id)
     SELECT id, ? FROM notifications WHERE user_id = ? OR user_id IS NULL`
  ).run(req.user.id, req.user.id);
  res.json({ ok: true, unreadNotifications: 0 });
});

router.get('/complaints', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const complaints = db
    .prepare('SELECT * FROM complaints WHERE student_id = ? ORDER BY created_at DESC')
    .all(student.id);
  res.json({ complaints });
});

router.post('/complaints', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const { category, title, description, priority = 'medium' } = req.body || {};
  if (!category || !title || !description) {
    return res.status(400).json({ error: 'category, title, and description are required' });
  }
  const r = db
    .prepare('INSERT INTO complaints (student_id, category, title, description, priority) VALUES (?, ?, ?, ?, ?)')
    .run(student.id, category, title.trim(), description.trim(), priority);
  sendToAdmins('admin_update', { type: 'complaint', studentName: student.name, title: title.trim() });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.get('/leaves', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const leaves = db
    .prepare('SELECT * FROM leave_requests WHERE student_id = ? ORDER BY created_at DESC')
    .all(student.id);
  res.json({ leaves });
});

router.post('/leaves', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const { from_date, to_date, reason, destination } = req.body || {};
  if (!from_date || !to_date || !reason || !destination) {
    return res.status(400).json({ error: 'from_date, to_date, reason, and destination are required' });
  }

  const r = db
    .prepare(
      `INSERT INTO leave_requests (student_id, request_type, from_date, to_date, reason, destination)
       VALUES (?, 'leave', ?, ?, ?, ?)`
    )
    .run(student.id, from_date, to_date, reason.trim(), destination.trim());
  sendToAdmins('admin_update', {
    type: 'leave',
    studentName: student.name,
    destination: destination.trim(),
  });
  res.status(201).json({ id: Number(r.lastInsertRowid), request_type: 'leave' });
});

router.get('/visitors', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const visitors = db
    .prepare('SELECT * FROM visitors WHERE student_id = ? ORDER BY entry_time DESC')
    .all(student.id);
  res.json({ visitors });
});

router.get('/mess', (req, res) => {
  const menu = db.prepare('SELECT * FROM mess_menu ORDER BY id ASC').all();
  res.json({ menu });
});

router.post('/mess/feedback', (req, res) => {
  const student = getStudentForUser(req.user.id);
  const { meal_type, rating, comment = '' } = req.body || {};
  if (!meal_type || !rating) {
    return res.status(400).json({ error: 'meal_type and rating are required' });
  }
  const r = db
    .prepare('INSERT INTO mess_feedback (student_id, meal_type, rating, comment) VALUES (?, ?, ?, ?)')
    .run(student.id, meal_type, Number(rating), comment.trim());
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

router.get('/gate-pass', async (req, res) => {
  try {
    const student = getStudentForUser(req.user.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    const data = await generateStudentGatePassQr(student);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;

