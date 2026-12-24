import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmpDb = path.join(os.tmpdir(), `hostel-test-${Date.now()}.db`);
process.env.HOSTEL_DB_PATH = tmpDb;
process.env.DISABLE_SMTP_FOR_TEST = 'true';

const { createApp } = await import('../src/server.js');
const { runFeeReminderJob } = await import('../src/services/reminderService.js');
const { createGatewaySignature } = await import('../src/services/paymentService.js');

const app = createApp();
const server = app.listen(0);
const { port } = server.address();
const baseUrl = `http://localhost:${port}`;

async function req(method, urlPath, body, token) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test.after(() => {
  server.close();
  try {
    fs.unlinkSync(tmpDb);
  } catch {}
});

test('Auth & RBAC: single admin (admin) and student logins work, unauthenticated & cross-role blocked', async () => {
  // Unauthenticated access blocked
  const unauthAdmin = await req('GET', '/api/admin/dashboard');
  assert.equal(unauthAdmin.status, 401);
  const unauthStudent = await req('GET', '/api/student/dashboard');
  assert.equal(unauthStudent.status, 401);

  // Single admin login with username & password
  const adminLogin = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');
  assert.equal(adminLogin.data.user.username, 'admin');

  // Old email admin should not exist
  const oldAdmin = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin@hostelhub.in',
    password: 'admin123',
  });
  assert.equal(oldAdmin.status, 401);

  // Cross-role login rejected (student trying admin role, admin trying student role)
  const crossRole1 = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'CS2024001',
    password: 'student123',
  });
  assert.equal(crossRole1.status, 401);

  const crossRole2 = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'admin',
    password: 'admin@123',
  });
  assert.equal(crossRole2.status, 401);

  // Student login using Student ID
  const studentLogin = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'CS2024001',
    password: 'student123',
  });
  assert.equal(studentLogin.status, 200);
  assert.equal(studentLogin.data.user.role, 'student');

  const forbidden = await req('GET', '/api/admin/dashboard', null, studentLogin.data.token);
  assert.equal(forbidden.status, 403);
});

test('Automated fee reminder job generates stage reminders and is idempotent', async () => {
  const first = runFeeReminderJob();
  assert.ok(first.remindersSent >= 3, 'Should send reminders for 5-day, 2-day, due-date, and overdue invoices');

  const second = runFeeReminderJob();
  assert.equal(second.remindersSent, 0, 'Idempotent: should not duplicate reminders for same stage');
});

test('Room allocation enforces capacity & prevents double booking', async () => {
  const { data: login } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const token = login.token;

  const { data: roomsRes } = await req('GET', '/api/admin/rooms', null, token);
  const fullRoom = roomsRes.rooms.find((r) => r.room_number === 'A-101');
  assert.equal(fullRoom.occupied_beds, 2);
  assert.equal(fullRoom.capacity, 2);

  const { data: studentsRes } = await req('GET', '/api/admin/students', null, token);
  const vikram = studentsRes.students.find((s) => s.email === 'vikram@hostelhub.in');

  const overfill = await req(
    'POST',
    '/api/admin/rooms/assign',
    { student_id: vikram.id, room_id: fullRoom.id },
    token
  );
  assert.equal(overfill.status, 409);
});

test('QR generation, backend signature verification, and idempotent payment settlement', async () => {
  const { data: login } = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'CS2024001',
    password: 'student123',
  });
  const token = login.token;

  const { data: invRes } = await req('GET', '/api/student/invoices', null, token);
  const pendingInv = invRes.invoices.find((i) => i.status === 'pending');
  assert.ok(pendingInv, 'Aarav should have a pending invoice');

  const qrRes = await req('POST', `/api/student/invoices/${pendingInv.id}/qr`, {}, token);
  assert.equal(qrRes.status, 200);
  assert.ok(qrRes.data.qrDataUrl.startsWith('data:image/png;base64,'));

  // Tampered signature must fail
  const badVerify = await req(
    'POST',
    '/api/student/payments/verify',
    {
      invoiceId: pendingInv.id,
      gatewayOrderId: qrRes.data.orderId,
      gatewayPaymentId: 'pay_tampered_1',
      gatewaySignature: 'invalid_sig',
    },
    token
  );
  assert.equal(badVerify.status, 400);

  // Valid signed payment succeeds
  const paymentId = 'pay_valid_test_1';
  const sig = createGatewaySignature(qrRes.data.orderId, paymentId);
  const goodVerify = await req(
    'POST',
    '/api/student/payments/verify',
    {
      invoiceId: pendingInv.id,
      gatewayOrderId: qrRes.data.orderId,
      gatewayPaymentId: paymentId,
      gatewaySignature: sig,
      method: 'upi_qr',
    },
    token
  );
  assert.equal(goodVerify.status, 200);
  assert.equal(goodVerify.data.alreadyProcessed, false);
  assert.equal(goodVerify.data.invoice.status, 'paid');

  // Duplicate webhook event must be idempotent
  const dupWebhook = await req('POST', '/api/webhooks/payment', {
    invoiceId: pendingInv.id,
    gatewayOrderId: qrRes.data.orderId,
    gatewayPaymentId: paymentId,
    gatewaySignature: sig,
  });
  assert.equal(dupWebhook.status, 200);
  assert.equal(dupWebhook.data.alreadyProcessed, true);
});


test('New student gets auto-generated unique Student ID and default password (student@123) and can log in', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });

  const createRes = await req(
    'POST',
    '/api/admin/students',
    {
      name: 'Karan Mehta',
      email: 'karan.mehta@hostelhub.in',
      branch: 'Computer Science',
      year: 2,
    },
    adminLogin.token
  );
  assert.equal(createRes.status, 201);
  assert.ok(createRes.data.student_code.startsWith('STU-'));
  assert.equal(createRes.data.defaultPassword, 'student@123');

  const studentLogin = await req('POST', '/api/auth/login', {
    role: 'student',
    username: createRes.data.student_code,
    password: 'student@123',
  });
  assert.equal(studentLogin.status, 200);
  assert.equal(studentLogin.data.user.role, 'student');
  assert.equal(studentLogin.data.student.student_code, createRes.data.student_code);
});

test('Real-time SSE notifications & payment completion removes pending fees only after verified settlement', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const { data: studentLogin } = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'EC2024002',
    password: 'student123',
  });

  // Check initial pending balance for Rohan (EC2024002)
  const beforeDash = await req('GET', '/api/student/dashboard', null, studentLogin.token);
  assert.ok(beforeDash.data.feeSummary.pendingTotal > 0);
  const pendingInv = beforeDash.data.feeSummary.nextDueInvoice;

  // Open SSE stream for student
  const ac = new AbortController();
  const sseRes = await fetch(`${baseUrl}/api/events/stream?token=${studentLogin.token}`, {
    signal: ac.signal,
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let sseBuffer = '';

  async function readUntil(substring) {
    const deadline = Date.now() + 3000;
    while (!sseBuffer.includes(substring) && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
    }
    return sseBuffer.includes(substring);
  }

  assert.ok(await readUntil('event: connected'));

  // Generating QR must NOT clear pending fees
  const qrRes = await req('POST', `/api/student/invoices/${pendingInv.id}/qr`, {}, studentLogin.token);
  assert.equal(qrRes.status, 200);
  const duringQrDash = await req('GET', '/api/student/dashboard', null, studentLogin.token);
  assert.equal(duringQrDash.data.feeSummary.pendingTotal, beforeDash.data.feeSummary.pendingTotal);

  // Admin sends real-time notification
  await req(
    'POST',
    '/api/admin/notifications',
    { user_id: studentLogin.user.id, title: 'Live Notice', message: 'Check your fee status' },
    adminLogin.token
  );
  assert.ok(await readUntil('Live Notice'), 'Student should receive real-time notification via SSE');

  // Complete verified payment via webhook -> pushes payment_completed & clears pending fee
  const payId = 'pay_realtime_test_1';
  const sig = createGatewaySignature(qrRes.data.orderId, payId);
  const webhookRes = await req('POST', '/api/webhooks/payment', {
    invoiceId: pendingInv.id,
    gatewayOrderId: qrRes.data.orderId,
    gatewayPaymentId: payId,
    gatewaySignature: sig,
  });
  assert.equal(webhookRes.status, 200);
  assert.ok(await readUntil('event: payment_completed'), 'Student should receive payment_completed via SSE');

  // Pending fee is now removed after verified payment completion
  const afterDash = await req('GET', '/api/student/dashboard', null, studentLogin.token);
  assert.equal(afterDash.data.feeSummary.pendingTotal, 0);

  ac.abort();
});

test('Email logs generated for reminders & announcements, and mark-as-read decreases unread count', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const { data: studentLogin } = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'CS2024003',
    password: 'student123',
  });

  // Broadcast announcement sends email to active students
  const annRes = await req(
    'POST',
    '/api/admin/notifications',
    { title: 'Water Maintenance', message: 'Tank cleaning tomorrow at 10 AM.' },
    adminLogin.token
  );
  assert.equal(annRes.status, 201);

  // Check email logs contain Priya's email for Water Maintenance
  const emailLogsRes = await req('GET', '/api/admin/emails', null, adminLogin.token);
  assert.equal(emailLogsRes.status, 200);
  assert.ok(
    emailLogsRes.data.emails.some(
      (e) => e.recipient_email === 'priya@hostelhub.in' && e.subject === 'Water Maintenance'
    ),
    'Email log should record broadcast announcement email to student'
  );

  // Student checks unread count, marks one notification read, and verifies count decreases by 1
  const before = await req('GET', '/api/student/notifications', null, studentLogin.token);
  const initialUnread = before.data.unreadNotifications;
  assert.ok(initialUnread >= 1);

  const firstUnread = before.data.notifications.find((n) => n.is_read === 0);
  const markOne = await req(
    'PATCH',
    `/api/student/notifications/${firstUnread.id}/read`,
    {},
    studentLogin.token
  );
  assert.equal(markOne.status, 200);
  assert.equal(markOne.data.unreadNotifications, initialUnread - 1);

  // Mark all read sets unread count to 0
  const markAll = await req('PATCH', '/api/student/notifications/read-all', {}, studentLogin.token);
  assert.equal(markAll.status, 200);
  assert.equal(markAll.data.unreadNotifications, 0);
});

test('Boys Block & Girls Block enforce gender-matched room allocation', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });

  const { data: roomsRes } = await req('GET', '/api/admin/rooms', null, adminLogin.token);
  const boysRoom = roomsRes.rooms.find((r) => r.block_type === 'boys' && r.vacant_beds > 0);
  const girlsRoom = roomsRes.rooms.find((r) => r.block_type === 'girls' && r.vacant_beds > 0);
  assert.ok(boysRoom && girlsRoom);

  const { data: studentsRes } = await req('GET', '/api/admin/students', null, adminLogin.token);
  const maleStudent = studentsRes.students.find((s) => s.gender === 'male');
  const femaleStudent = studentsRes.students.find((s) => s.gender === 'female');

  const mismatch1 = await req(
    'POST',
    '/api/admin/rooms/assign',
    { student_id: maleStudent.id, room_id: girlsRoom.id },
    adminLogin.token
  );
  assert.equal(mismatch1.status, 400);

  const mismatch2 = await req(
    'POST',
    '/api/admin/rooms/assign',
    { student_id: femaleStudent.id, room_id: boysRoom.id },
    adminLogin.token
  );
  assert.equal(mismatch2.status, 400);
});

test('Admin sender email is ramcharangoud045@gmail.com, IST timestamps used, and Girls Block has extra rooms', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  assert.equal(adminLogin.user.email, 'ramcharangoud045@gmail.com');

  const { data: roomsRes } = await req('GET', '/api/admin/rooms', null, adminLogin.token);
  const girlsRooms = roomsRes.rooms.filter((r) => r.block_type === 'girls');
  assert.ok(girlsRooms.length >= 7, `Expected >= 7 Girls Block rooms, got ${girlsRooms.length}`);

  const { data: emailLogsRes } = await req('GET', '/api/admin/emails', null, adminLogin.token);
  assert.ok(emailLogsRes.emails.length > 0);
  assert.equal(emailLogsRes.emails[0].sender_email, 'ramcharangoud045@gmail.com');
  assert.ok(emailLogsRes.emails[0].sent_at.endsWith('IST'), 'Email sent_at should use IST');
});

test('Admin can view complete 360-degree student history and log In/Out timings in IST', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const { data: studentsRes } = await req('GET', '/api/admin/students', null, adminLogin.token);
  const aarav = studentsRes.students.find((s) => s.student_code === 'CS2024001');

  const logOut = await req(
    'POST',
    `/api/admin/students/${aarav.id}/gate-log`,
    { direction: 'out', reason: 'Evening sports' },
    adminLogin.token
  );
  assert.equal(logOut.status, 201);
  assert.ok(logOut.data.recorded_at.endsWith('IST'));

  const hist = await req('GET', `/api/admin/students/${aarav.id}/history`, null, adminLogin.token);
  assert.equal(hist.status, 200);
  assert.equal(hist.data.student.student_code, 'CS2024001');
  assert.ok(hist.data.payments.length >= 1);
  assert.ok(hist.data.roomAllocations.length >= 1);
  assert.ok(hist.data.gateLogs.some((g) => g.reason === 'Evening sports' && g.direction === 'out'));
});

test('Student can apply for Multi-Day Leave and get Admin approval', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const { data: studentLogin } = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'CS2024001',
    password: 'student123',
  });

  const applyRes = await req(
    'POST',
    '/api/student/leaves',
    {
      from_date: '2026-12-20',
      to_date: '2026-12-23',
      destination: 'Home (Ahmedabad)',
      reason: 'Family function',
    },
    studentLogin.token
  );
  assert.equal(applyRes.status, 201);
  assert.equal(applyRes.data.request_type, 'leave');
  const leaveId = applyRes.data.id;

  const approve = await req(
    'PATCH',
    `/api/admin/leaves/${leaveId}`,
    { status: 'approved', admin_remarks: 'Approved' },
    adminLogin.token
  );
  assert.equal(approve.status, 200);
});

test('Unique student Gate Pass QR toggles Out and In logs on Admin scan and rejects tampered QR', async () => {
  const { data: adminLogin } = await req('POST', '/api/auth/login', {
    role: 'admin',
    username: 'admin',
    password: 'admin@123',
  });
  const { data: studentLogin } = await req('POST', '/api/auth/login', {
    role: 'student',
    username: 'IT2024005',
    password: 'student123',
  });

  const gpRes = await req('GET', '/api/student/gate-pass', null, studentLogin.token);
  assert.equal(gpRes.status, 200);
  assert.ok(gpRes.data.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.ok(gpRes.data.gatePassCode.startsWith('HOSTELHUB:GP:'));
  assert.equal(gpRes.data.currentStatus, 'inside');

  // Tampered QR rejected
  const tampered = await req(
    'POST',
    '/api/admin/gate/scan',
    { qrPayload: gpRes.data.gatePassCode.slice(0, -4) + '0000' },
    adminLogin.token
  );
  assert.equal(tampered.status, 403);

  // First scan -> CHECK OUT
  const scanOut = await req(
    'POST',
    '/api/admin/gate/scan',
    { qrPayload: gpRes.data.gatePassCode, reason: 'Evening walk' },
    adminLogin.token
  );
  assert.equal(scanOut.status, 200);
  assert.equal(scanOut.data.direction, 'out');
  assert.equal(scanOut.data.newStatus, 'outside');

  // Second scan -> CHECK IN
  const scanIn = await req(
    'POST',
    '/api/admin/gate/scan',
    { qrPayload: gpRes.data.gatePassCode, reason: 'Returned' },
    adminLogin.token
  );
  assert.equal(scanIn.status, 200);
  assert.equal(scanIn.data.direction, 'in');
  assert.equal(scanIn.data.newStatus, 'inside');
});
