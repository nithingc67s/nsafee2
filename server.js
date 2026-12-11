import { startServer } from './server/src/server.js';

startServer().catch((err) => {
  console.error('[NSAFEE] Fatal startup error:', err);
  process.exit(1);
});
