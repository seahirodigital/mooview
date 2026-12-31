import express from 'express';
import router from './sectorFlowRoutes.js';

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((request, response, next) => {
  const origin = request.get('origin');
  if (origin) {
    try { if (new URL(origin).host !== request.get('host')) return response.status(403).json({ error: '許可されていないオリジンです。' }); }
    catch { return response.status(403).json({ error: '許可されていないオリジンです。' }); }
  }
  response.setHeader('Cache-Control', 'no-store, private');
  next();
});
app.use('/api/news-sector-flow', router);
export default app;
