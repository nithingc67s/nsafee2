process.env.NODE_ENV = 'development';
process.env.SERVE_DIST_STATIC = '1';

const { startServer } = await import('../../server/src/server.js');

startServer({ portOverride: 3101, allowEmbeddedDb: true, seedDev: true }).catch((err) => {
  console.error('[E2E Server Fatal]', err);
  process.exit(1);
});
