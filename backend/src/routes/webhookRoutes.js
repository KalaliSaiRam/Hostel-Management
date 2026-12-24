import { Router } from 'express';
import { settleVerifiedPayment } from '../services/paymentService.js';

const router = Router();

// Idempotent payment gateway webhook
router.post('/payment', (req, res) => {
  try {
    const { invoiceId, gatewayOrderId, gatewayPaymentId, gatewaySignature, method } = req.body || {};
    if (!invoiceId || !gatewayPaymentId || !gatewaySignature) {
      return res.status(400).json({ error: 'Missing required webhook payment fields' });
    }
    const result = settleVerifiedPayment({
      invoiceId: Number(invoiceId),
      gatewayOrderId,
      gatewayPaymentId,
      gatewaySignature,
      method: method || 'upi_qr',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

export default router;

