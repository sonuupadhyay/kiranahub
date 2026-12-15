import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { createApp } from './app.js';
import { attachWebSocketServer } from './services/events.js';
import { ensureEnterpriseDefaults } from './seeds/ensureDefaults.js';

async function bootstrap() {
  await connectDB();
  await ensureEnterpriseDefaults();
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `RashanHub API running on http://localhost:${env.PORT}`);
  });
  attachWebSocketServer(server);

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down server gracefully');
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start RashanHub API');
  process.exit(1);
});
