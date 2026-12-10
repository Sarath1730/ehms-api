import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { prisma } from './lib/prisma.js';
import { allotmentRouter } from './routes/allotmentRoutes.js';
import { auditRouter } from './routes/auditRoutes.js';
import { authRouter } from './routes/authRoutes.js';
import { masterRouter } from './routes/masterRoutes.js';
import { publicRouter } from './routes/publicRoutes.js';
import { userRouter } from './routes/userRoutes.js';

export const app = express();
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

app.use(helmet());
app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: '5mb' }));
app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many API requests. Please slow down.' },
  })
);

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', service: 'ehms-api', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'degraded', service: 'ehms-api', database: 'disconnected' });
  }
});

app.use('/api/auth', authRouter);
app.use('/api', publicRouter);
app.use('/api', masterRouter);
app.use('/api/allotments', allotmentRouter);
app.use('/api', userRouter);
app.use('/api', auditRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});
