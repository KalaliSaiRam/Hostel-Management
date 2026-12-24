import crypto from 'node:crypto';
import QRCode from 'qrcode';
import db, { withTransaction } from '../db.js';
import { PAYMENT_WEBHOOK_SECRET } from '../auth.js';
import { sendToUser, sendToAdmins } from './realtimeService.js';
import { sendEmailToUser } from './emailService.js';
import { nowIST } from '../utils/time.js';

export function createGatewaySignature(orderId, paymentId) {
  return crypto
    .createHmac('sha256', PAYMENT_WEBHOOK_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function verifyGatewaySignature(orderId, paymentId, signature) {
  if (!orderId || !paymentId || !signature) return false;
  const expected = createGatewaySignature(orderId, paymentId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function generateInvoiceQrPayload(invoice, student) {
  let orderId = invoice.gateway_order_id;
  if (!orderId) {
    orderId = `order_${invoice.id}_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('UPDATE fee_invoices SET gateway_order_id = ? WHERE id = ?').run(orderId, invoice.id);
  }

  const upiUri = `upi://pay?pa=sairamgoud12@naviaxis&pn=${encodeURIComponent('HostelHub Residency')}&am=${invoice.amount}&cu=INR&tr=${orderId}&tn=${encodeURIComponent(`${student.student_code} - ${invoice.title}`)}`;
  const qrDataUrl = await QRCode.toDataURL(upiUri, {
    width: 260,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  return {
    orderId,
    upiUri,
    qrDataUrl,
    amount: invoice.amount,
    currency: 'INR',
  };
}

export function settleVerifiedPayment({ invoiceId, gatewayOrderId, gatewayPaymentId, gatewaySignature, method = 'upi_qr' }) {
  const result = withTransaction(() => {
    const invoice = db.prepare('SELECT * FROM fee_invoices WHERE id = ?').get(invoiceId);
    if (!invoice) {
      const err = new Error('Invoice not found');
      err.status = 404;
      throw err;
    }

    // Idempotency check: if already paid or payment ID already recorded, return existing payment
    const existingByGateway = db
      .prepare('SELECT * FROM payments WHERE gateway_payment_id = ?')
      .get(gatewayPaymentId);
    if (existingByGateway) {
      return { alreadyProcessed: true, payment: existingByGateway, invoice };
    }

    if (invoice.status === 'paid') {
      const existingPayment = db.prepare('SELECT * FROM payments WHERE invoice_id = ?').get(invoice.id);
      return { alreadyProcessed: true, payment: existingPayment, invoice };
    }

    const orderToCheck = gatewayOrderId || invoice.gateway_order_id;
    if (!verifyGatewaySignature(orderToCheck, gatewayPaymentId, gatewaySignature)) {
      const err = new Error('Payment signature verification failed');
      err.status = 400;
      throw err;
    }

    const receiptNumber = `RCPT-${new Date().getFullYear()}-${String(invoice.id).padStart(4, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const txRef = `${method === 'upi_qr' ? 'UPI' : 'PAY'}-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const paidAtIst = nowIST();
    const insertPay = db.prepare(`
      INSERT INTO payments (
        invoice_id, student_id, amount, method, transaction_ref,
        gateway_order_id, gateway_payment_id, gateway_signature, receipt_number, verified, paid_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const payRes = insertPay.run(
      invoice.id,
      invoice.student_id,
      invoice.amount,
      method,
      txRef,
      orderToCheck,
      gatewayPaymentId,
      gatewaySignature,
      receiptNumber,
      paidAtIst
    );

    db.prepare("UPDATE fee_invoices SET status = 'paid', paid_at = ? WHERE id = ?").run(paidAtIst, invoice.id);

    const student = db.prepare('SELECT user_id FROM students WHERE id = ?').get(invoice.student_id);
    const notifTitle = 'Payment Confirmed & Receipt Ready';
    const notifMessage = `Your payment of ₹${invoice.amount.toLocaleString('en-IN')} for "${invoice.title}" is verified. Receipt #${receiptNumber} is ready to download.`;
    if (student) {
      db.prepare(`
        INSERT INTO notifications (user_id, title, message, type)
        VALUES (?, ?, ?, 'payment')
      `).run(student.user_id, notifTitle, notifMessage);
    }

    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(Number(payRes.lastInsertRowid));
    const updatedInvoice = db.prepare('SELECT * FROM fee_invoices WHERE id = ?').get(invoice.id);
    return {
      alreadyProcessed: false,
      payment,
      invoice: updatedInvoice,
      studentUserId: student?.user_id,
      notifTitle,
      notifMessage,
    };
  });

  if (!result.alreadyProcessed) {
    if (result.studentUserId) {
      sendToUser(result.studentUserId, 'payment_completed', {
        invoiceId: result.invoice.id,
        payment: result.payment,
        invoice: result.invoice,
      });
      sendToUser(result.studentUserId, 'notification', {
        title: result.notifTitle,
        message: result.notifMessage,
        type: 'payment',
      });
      sendEmailToUser(result.studentUserId, {
        subject: result.notifTitle,
        message: result.notifMessage,
        category: 'payment',
      });
    }
    sendToAdmins('payment_completed', {
      invoiceId: result.invoice.id,
      studentId: result.invoice.student_id,
      payment: result.payment,
    });
  }

  return {
    alreadyProcessed: result.alreadyProcessed,
    payment: result.payment,
    invoice: result.invoice,
  };
}

