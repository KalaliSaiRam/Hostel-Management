import { Router } from 'express';
const router = Router();

// Idempotent payment gateway webhook
router.post('/payment', (req, res) => {
  res.status(503).json({
    error: 'Automatic payment verification is disabled. Payments must be verified through the admin approval workflow.',
  });
});

export default router;

