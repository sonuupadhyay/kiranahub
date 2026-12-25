import http from 'http';
import mongoose from 'mongoose';
import type { WebSocketServer } from 'ws';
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
  const server = http.createServer(app);
  let wss: WebSocketServer | null = null;
  let cmsSchedulerTimer: NodeJS.Timeout | null = null;
  let isShuttingDown = false;
  let bindAttempts = 0;
  const maxBindRetries = 3;

  const listenOnPort = () => {
    server.listen(env.PORT);
  };

  server.on('listening', () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `RashanHub API running on http://localhost:${env.PORT}`);
    if (!wss) {
      wss = attachWebSocketServer(server);
    }
    if (!cmsSchedulerTimer) {
      cmsSchedulerTimer = setInterval(() => {
        processDueScheduledPublications().catch((err) => logger.warn({ err }, 'CMS scheduled publish tick failed'));
        syncScheduledPricingLifecycles().catch((err) => logger.warn({ err }, 'Wholesale pricing schedule tick failed'));
        syncB2BPromotionLifecycles().catch((err) => logger.warn({ err }, 'Wholesale promo lifecycle tick failed'));
        syncBatchExpiryStatuses().catch((err) => logger.warn({ err }, 'Wholesaler batch expiry check tick failed'));
        processDueWholesalerScheduledReports().catch((err) => logger.warn({ err }, 'Wholesaler scheduled reports tick failed'));
      }, 60_000);
    }
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && !isShuttingDown) {
      bindAttempts += 1;
      if (bindAttempts <= maxBindRetries) {
        logger.warn(
          { port: env.PORT, attempt: bindAttempts, maxBindRetries },
          `Port ${env.PORT} is still releasing from previous restart; retrying in 1s...`
        );
        setTimeout(() => {
          if (!isShuttingDown) listenOnPort();
        }, 1000);
        return;
      }
      logger.error(
        { err, port: env.PORT },
        `Port ${env.PORT} is already in use by another process. Stop the existing backend process before starting RashanHub API.`
      );
      process.exit(1);
    }
    logger.error({ err }, 'HTTP server startup error');
    process.exit(1);
  });

  listenOnPort();

  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info({ signal }, 'Shutting down server gracefully');
    if (cmsSchedulerTimer) {
      clearInterval(cmsSchedulerTimer);
      cmsSchedulerTimer = null;
    }
    if (wss) {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore already closed socket
        }
      }
      wss.close();
    }
    server.closeAllConnections?.();
    server.close(() => {
      void mongoose.disconnect().catch(() => undefined).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 2500).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start RashanHub API');
  process.exit(1);
});
