import db, { withTransaction } from '../db.js';
import { sendToUser } from './realtimeService.js';
import { sendEmailToUser } from './emailService.js';
import { todayIST, nowIST } from '../utils/time.js';

function daysBetweenTodayAnd(dateStr) {
  const [ty, tm, td] = todayIST().split('-').map(Number);
  const today = new Date(ty, tm - 1, td);
  const [y, m, d] = dateStr.split('-').map(Number);
  const due = new Date(y, m - 1, d);
  return Math.round((due - today) / (1000 * 60 * 60 * 24));
}

export function runFeeReminderJob() {
  const unpaidInvoices = db
    .prepare(
      `SELECT fi.id, fi.student_id, fi.title, fi.amount, fi.due_date, fi.status,
              s.user_id, u.name AS student_name
       FROM fee_invoices fi
       JOIN students s ON s.id = fi.student_id
       JOIN users u ON u.id = s.user_id
       WHERE fi.status IN ('pending', 'overdue') AND s.status = 'active'`
    )
    .all();

  let remindersSent = 0;
  let markedOverdue = 0;
  const pushedReminders = [];

  withTransaction(() => {
    const insertNotif = db.prepare(`
      INSERT IGNORE INTO notifications (user_id, title, message, type, invoice_id, reminder_stage)
      VALUES (?, ?, ?, 'fee_reminder', ?, ?)
    `);
    const markOverdueStmt = db.prepare(`UPDATE fee_invoices SET status = 'overdue' WHERE id = ? AND status = 'pending'`);

    for (const inv of unpaidInvoices) {
      const daysLeft = daysBetweenTodayAnd(inv.due_date);
      let stage = null;
      let title = '';
      let message = '';

      if (daysLeft < 0) {
        stage = 'overdue';
        if (inv.status === 'pending') {
          markOverdueStmt.run(inv.id);
          markedOverdue++;
        }
        title = 'Fee Overdue Notice';
        message = `Your invoice "${inv.title}" (₹${inv.amount.toLocaleString('en-IN')}) was due on ${inv.due_date} and is now overdue by ${Math.abs(daysLeft)} day(s). Please pay immediately.`;
      } else if (daysLeft === 0) {
        stage = 'due_date';
        title = 'Final Fee Reminder: Due Today';
        message = `Final reminder: Your hostel fee "${inv.title}" of ₹${inv.amount.toLocaleString('en-IN')} is due today (${inv.due_date}). Pay now via QR/online to avoid overdue status.`;
      } else if (daysLeft <= 2) {
        stage = '2_days';
        title = `Fee Due in ${daysLeft} Day${daysLeft > 1 ? 's' : ''}`;
        message = `Reminder: Your hostel fee "${inv.title}" of ₹${inv.amount.toLocaleString('en-IN')} is due on ${inv.due_date}.`;
      } else if (daysLeft <= 5) {
        stage = '5_days';
        title = `Upcoming Fee Due in ${daysLeft} Days`;
        message = `Your hostel fee "${inv.title}" of ₹${inv.amount.toLocaleString('en-IN')} is due in ${daysLeft} days (${inv.due_date}).`;
      }

      if (stage) {
        const res = insertNotif.run(inv.user_id, title, message, inv.id, stage);
        if (res.changes > 0) {
          remindersSent++;
          pushedReminders.push({ userId: inv.user_id, title, message, type: 'fee_reminder', invoiceId: inv.id });
        }
      }
    }
  });

  for (const r of pushedReminders) {
    sendToUser(r.userId, 'notification', r);
    sendEmailToUser(r.userId, { subject: r.title, message: r.message, category: 'fee_reminder' });
  }

  return {
    checkedAt: nowIST(),
    unpaidChecked: unpaidInvoices.length,
    remindersSent,
    markedOverdue,
  };
}

