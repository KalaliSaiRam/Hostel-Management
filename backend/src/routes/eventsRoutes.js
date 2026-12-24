import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../auth.js';
import { addSseClient } from '../services/realtimeService.js';

const router = Router();

router.get('/stream', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const token = req.query.token || bearerToken;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required for event stream' });
  }

  let user;
  try {
    user = jwt.verify(String(token), JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id, role: user.role })}\n\n`);

  const removeClient = addSseClient(user.id, user.role, res);
  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    removeClient();
  });
});

export default router;

