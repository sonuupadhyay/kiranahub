import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { createApp } from './app.js';
import { attachWebSocketServer } from './services/events.js';
import { ensureEnterpriseDefaults } from './seeds/ensureDefaults.js';
import { processDueScheduledPublications } from './services/cmsService.js';
import { syncScheduledPricingLifecycles } from './services/wholesalePricingEngine.js';
import { syncB2BPromotionLifecycles } from './services/b2bPromotionEngine.js';
import { syncBatchExpiryStatuses } from './services/wholesaleInventoryEngine.js';
import { processDueWholesalerScheduledReports } from './services/wholesaleReportEngine.js';

async function bootstrap() {
  await connectDB();
  await ensureEnterpriseDefaults();
  await syncB2BPromotionLifecycles(true).catch((err) => logger.warn({ err }, 'Startup promo lifecycle catch-up failed'));
  await processDueWholesalerScheduledReports().catch((err) => logger.warn({ err }, 'Startup scheduled reports tick failed'));
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `RashanHub API running on http://localhost:${env.PORT}`);
  });
  attachWebSocketServer(server);

  const cmsSchedulerTimer = setInterval(() => {
    processDueScheduledPublications().catch((err) => logger.warn({ err }, 'CMS scheduled publish tick failed'));
    syncScheduledPricingLifecycles().catch((err) => logger.warn({ err }, 'Wholesale pricing schedule tick failed'));
    syncB2BPromotionLifecycles().catch((err) => logger.warn({ err }, 'Wholesale promo lifecycle tick failed'));
    syncBatchExpiryStatuses().catch((err) => logger.warn({ err }, 'Wholesaler batch expiry check tick failed'));
    processDueWholesalerScheduledReports().catch((err) => logger.warn({ err }, 'Wholesaler scheduled reports tick failed'));
  }, 60_000);

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down server gracefully');
    clearInterval(cmsSchedulerTimer);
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
