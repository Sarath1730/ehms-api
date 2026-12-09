import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { allotmentRouter } from './routes/allotmentRoutes.js';
import { authRouter } from './routes/authRoutes.js';
import { masterRouter } from './routes/masterRoutes.js';
import { publicRouter } from './routes/publicRoutes.js';
import { userRouter } from './routes/userRoutes.js';

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'ehms-api' });
});

app.use('/api/auth', authRouter);
app.use('/api', publicRouter);
app.use('/api', masterRouter);
app.use('/api/allotments', allotmentRouter);
app.use('/api', userRouter);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`ehms-api listening on http://localhost:${PORT}`);
});
