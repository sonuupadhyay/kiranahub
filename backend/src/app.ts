import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import swaggerUi from 'swagger-ui-express';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { openApiSpec } from './config/swagger.js';
import { apiLimiter, errorHandler, requestCorrelation, sanitizeNoSql } from './middleware/security.js';
import authRoutes from './modules/auth/auth.routes.js';
import userAddressRoutes from './modules/users/addresses.routes.js';
import catalogRoutes from './modules/marketplace/catalog.routes.js';
import b2cOrderRoutes from './modules/orders/b2c.routes.js';
import shopkeeperRoutes from './modules/shopkeeper/shopkeeper.routes.js';
import b2bRoutes from './modules/b2b/b2b.routes.js';
import lenderRoutes from './modules/finance/lender.routes.js';
import paymentRoutes from './modules/finance/payments.routes.js';
import deliveryRoutes from './modules/delivery/delivery.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import uploadRoutes from './modules/uploads/uploads.routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(requestCorrelation);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'],
        },
      },
    })
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOriginsList.includes(origin) || env.NODE_ENV === 'development') {
          return callback(null, true);
        }
        return callback(new Error('CORS policy denied origin'));
      },
      credentials: true,
    })
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());
  app.use(sanitizeNoSql);

  if (env.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger }));
  }

  app.get('/health', (_req, res) => {
    const mongoReady = mongoose.connection.readyState === 1;
    res.status(mongoReady ? 200 : 503).json({
      status: mongoReady ? 'healthy' : 'degraded',
      service: 'rashanhub-api',
      uptimeSeconds: Math.round(process.uptime()),
      mongoState: mongoose.connection.readyState,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/metrics', (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      uptimeSeconds: process.uptime(),
      memoryRssMB: Math.round(mem.rss / 1024 / 1024),
      heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
      mongoConnected: mongoose.connection.readyState === 1,
    });
  });

  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api', apiLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userAddressRoutes);
  app.use('/api', userAddressRoutes); // exposes /api/addresses
  app.use('/api', catalogRoutes);
  app.use('/api', b2cOrderRoutes);
  app.use('/api/shopkeeper', shopkeeperRoutes);
  app.use('/api/b2b', b2bRoutes);
  app.use('/api', lenderRoutes);
  app.use('/api', paymentRoutes);
  app.use('/api/delivery', deliveryRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/uploads', uploadRoutes);

  app.use((_req, res) => {
    res.status(404).json({ success: false, code: 'ROUTE_NOT_FOUND', message: 'API route not found' });
  });

  app.use(errorHandler);
  return app;
}
