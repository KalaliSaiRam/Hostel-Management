import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import db from '../db.js';
import { nowIST } from '../utils/time.js';
import { sendToAdmins } from './realtimeService.js';

export const ADMIN_EMAIL = 'ramcharangoud045@gmail.com';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.resolve(__dirname, '../../.env');

function loadEnvFile() {
  if (!fs.existsSync(ENV_PATH)) return;
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

let transporter = null;

function isSmtpReady() {
  if (process.env.DISABLE_SMTP_FOR_TEST === 'true') return false;
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (transporter) return transporter;
  if (isSmtpReady()) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS.replace(/\s+/g, ''),
      },
    });
  }
  return transporter;
}

export function getEmailConfigStatus() {
  return {
    smtpConfigured: isSmtpReady(),
    senderEmail: ADMIN_EMAIL,
    smtpHost: process.env.SMTP_HOST || null,
    smtpUser: process.env.SMTP_USER || null,
  };
}

export async function sendEmail({ to, name = '', subject, message, category = 'general' }) {
  if (!to) return null;
  const senderEmail = process.env.SMTP_FROM || ADMIN_EMAIL;
  const from = `HostelHub Admin <${senderEmail}>`;
  const sentAtIst = nowIST();
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 8px;color:#4f46e5;">HostelHub Notification</h2>
      <p style="margin:0 0 16px;color:#64748b;font-size:13px;">From: ${ADMIN_EMAIL} · Category: ${category.replace('_', ' ').toUpperCase()} · ${sentAtIst}</p>
      <h3 style="margin:0 0 10px;color:#0f172a;">${subject}</h3>
      <p style="margin:0 0 20px;color:#334155;line-height:1.6;">${message}</p>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
      <p style="margin:0;color:#94a3b8;font-size:12px;">This is an automated message from HostelHub (${ADMIN_EMAIL}).</p>
    </div>
  `;

  let status = 'queued_local';
  let errorMessage = null;

  const smtp = getTransporter();
  if (smtp) {
    try {
      await smtp.sendMail({
        from,
        replyTo: ADMIN_EMAIL,
        to,
        subject: `[HostelHub] ${subject}`,
        text: message,
        html,
      });
      status = 'sent';
    } catch (err) {
      status = 'failed';
      errorMessage = err.message;
      console.error(`[EmailError] To: ${to} | ${err.message}`);
    }
  } else {
    console.log(`[EmailOutbox] From: ${ADMIN_EMAIL} -> To: ${to} | Subject: ${subject} | ${sentAtIst}`);
  }

  const res = db
    .prepare(
      `INSERT INTO email_logs (sender_email, recipient_email, recipient_name, subject, body, category, status, error_message, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(ADMIN_EMAIL, to, name, subject, message, category, status, errorMessage, sentAtIst);

  const entry = {
    id: Number(res.lastInsertRowid),
    sender_email: ADMIN_EMAIL,
    to,
    subject,
    category,
    status,
    error_message: errorMessage,
    sent_at: sentAtIst,
  };
  sendToAdmins('email_sent', entry);
  return entry;
}

export function sendEmailToUser(userId, { subject, message, category = 'general' }) {
  const user = db.prepare('SELECT email, name FROM users WHERE id = ?').get(Number(userId));
  if (!user?.email) return Promise.resolve(null);
  return sendEmail({ to: user.email, name: user.name, subject, message, category });
}

export function sendEmailToAllActiveStudents({ subject, message, category = 'announcement' }) {
  const students = db
    .prepare(
      `SELECT u.email, u.name
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE s.status = 'active' AND u.email IS NOT NULL`
    )
    .all();

  return Promise.all(
    students.map((s) =>
      sendEmail({ to: s.email, name: s.name, subject, message, category })
    )
  );
}
