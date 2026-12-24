process.env.TZ = 'Asia/Kolkata';
import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import { initSchema } from './db.js';
import { seedIfEmpty } from './seed.js';
import { runFeeReminderJob } from './services/reminderService.js';
import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import eventsRoutes from './routes/eventsRoutes.js';

export function createApp() {
  initSchema();
  seedIfEmpty();

  const app = express();
  const configuredOrigins = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const allowedOrigins = new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...configuredOrigins,
  ]);

  app.use(cors({
    origin(origin, callback) {
      let isVercelOrigin = false;
      try {
        isVercelOrigin = /\.vercel\.app$/.test(new URL(origin).hostname);
      } catch {
        isVercelOrigin = false;
      }
      if (!origin || allowedOrigins.has(origin) || isVercelOrigin) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
  }));
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', service: 'HostelHub API', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/webhooks', webhookRoutes);
  app.use('/api/events', eventsRoutes);

  return app;
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectRun || process.env.START_SERVER === 'true') {
  const PORT = process.env.PORT || 5000;
  const app = createApp();

  // Run automated fee reminder check on boot and every hour
  const initialRun = runFeeReminderJob();
  console.log('[FeeReminderJob] Initial run:', initialRun);

  cron.schedule(
    '0 * * * *',
    () => {
      const summary = runFeeReminderJob();
      console.log('[FeeReminderJob] Scheduled run (IST):', summary);
    },
    { timezone: 'Asia/Kolkata' }
  );

  app.listen(PORT, () => {
    console.log(`HostelHub backend running on http://localhost:${PORT}`);
  });
}

