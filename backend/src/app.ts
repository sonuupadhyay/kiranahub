import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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
import { authenticate } from './middleware/auth.js';
import { createRetailerDashboardRouter } from './modules/shopkeeper/shopkeeperErp.routes.js';
import { createRetailerStoreRouter } from './modules/shopkeeper/retailerStore.routes.js';
import { createRetailerCatalogueRouter } from './modules/shopkeeper/retailerCatalogue.routes.js';
import { createRetailerInventoryRouter } from './modules/shopkeeper/retailerInventory.routes.js';
import { createRetailerB2cOrdersRouter } from './modules/shopkeeper/retailerB2cOrders.routes.js';
import { createRetailerCustomersRouter } from './modules/shopkeeper/retailerCustomers.routes.js';
import { createRetailerCreditRouter } from './modules/shopkeeper/retailerCredit.routes.js';
import { createRetailerB2bMarketplaceRouter } from './modules/shopkeeper/retailerB2bMarketplace.routes.js';
import { createRetailerWholesalerCreditRouter } from './modules/shopkeeper/retailerWholesalerCredit.routes.js';
import { createRetailerFinanceRouter } from './modules/shopkeeper/retailerFinance.routes.js';
import { createRetailerDeliveryRouter } from './modules/shopkeeper/retailerDelivery.routes.js';
import { createRetailerReportsRouter } from './modules/shopkeeper/retailerReports.routes.js';
import {
  createRetailerStaffInvitationPublicRouter,
  createRetailerStaffRouter,
} from './modules/shopkeeper/retailerStaff.routes.js';
import { createRetailerSettingsRouter } from './modules/shopkeeper/retailerSettings.routes.js';
import b2bRoutes from './modules/b2b/b2b.routes.js';
import b2bMarketplaceRoutes from './modules/b2b/b2bMarketplace.routes.js';
import businessBuyersRoutes from './modules/b2b/businessBuyers.routes.js';
import pricingPublicRoutes from './modules/b2b/pricingPublic.routes.js';
import wholesalersRoutes from './modules/b2b/wholesalers.routes.js';
import retailerPromotionsRoutes from './modules/b2b/retailerPromotions.routes.js';
import lenderRoutes from './modules/finance/lender.routes.js';
import paymentRoutes from './modules/finance/payments.routes.js';
import deliveryRoutes from './modules/delivery/delivery.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import uploadRoutes from './modules/uploads/uploads.routes.js';
import portalAgreementsRoutes from './modules/agreements/portalAgreements.routes.js';
import portalSupportRoutes from './modules/support/portalSupport.routes.js';
import banksRoutes from './modules/banking/banks.routes.js';
import { FAVICON_ICO_BUFFER } from './assets/faviconData.js';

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
        if (
          !origin ||
          env.corsOriginsList.includes(origin) ||
          env.NODE_ENV === 'development' ||
          /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin) ||
          /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)
        ) {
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

  const appDir = path.dirname(fileURLToPath(import.meta.url));
  const faviconPath = path.resolve(appDir, '../public/favicon.ico');

  app.get('/', (_req, res) => {
    res.status(200).json({
      success: true,
      application: 'RasahanHub',
      displayName: 'RashanHub — Enterprise B2B + B2C Grocery & Digital Credit API',
      status: 'operational',
      environment: env.NODE_ENV,
      apiVersion: '1.0.0',
      healthEndpoint: '/health',
      apiHealthEndpoint: '/api/health',
      documentationUrl: '/api/docs',
      openApiSpecUrl: '/api/openapi.json',
    });
  });

  app.get('/favicon.ico', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/x-icon');
    if (fs.existsSync(faviconPath)) {
      return res.sendFile(faviconPath);
    }
    return res.status(200).send(FAVICON_ICO_BUFFER);
  });

  const handleHealthCheck = async (_req: Request, res: Response) => {
    const mongoReady = mongoose.connection.readyState === 1;
    let dbPingOk = false;
    if (mongoReady && mongoose.connection.db) {
      try {
        await mongoose.connection.db.admin().ping();
        dbPingOk = true;
      } catch {
        dbPingOk = false;
      }
    }

    const authConfigured = Boolean(env.JWT_ACCESS_SECRET && env.JWT_REFRESH_SECRET);
    const ready = mongoReady && dbPingOk && authConfigured;

    res.status(ready ? 200 : 503).json({
      success: ready,
      status: ready ? 'healthy' : 'degraded',
      ready,
      service: 'rashanhub-api',
      application: 'RasahanHub',
      environment: env.NODE_ENV,
      apiVersion: '1.0.0',
      uptimeSeconds: Math.round(process.uptime()),
      dependencies: {
        database: mongoReady && dbPingOk ? 'connected' : 'unavailable',
        auth: authConfigured ? 'ready' : 'misconfigured',
        cloudinary: Boolean((env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY) || env.CLOUDINARY_URL)
          ? 'configured'
          : 'sandbox_fallback',
      },
      mongoState: mongoose.connection.readyState,
      timestamp: new Date().toISOString(),
    });
  };

  app.get('/health', handleHealthCheck);
  app.get('/api/health', handleHealthCheck);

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
  app.use('/api/banks', banksRoutes);
  app.use('/api/support', portalSupportRoutes);
  app.use('/api/users', userAddressRoutes);
  app.use('/api', userAddressRoutes); // exposes /api/addresses
  app.use('/api', catalogRoutes);
  app.use('/api/customer', catalogRoutes); // customer storefront aliases (/api/customer/stores, /api/customer/products, ...)
  app.use('/api', b2cOrderRoutes);
  app.use('/api/shopkeeper', shopkeeperRoutes);
  app.use('/api/retailer/dashboard', authenticate, createRetailerDashboardRouter());
  app.use('/api/retailer/store', authenticate, createRetailerStoreRouter());
  app.use('/api/retailer/catalogue', authenticate, createRetailerCatalogueRouter());
  app.use('/api/retailer/inventory', authenticate, createRetailerInventoryRouter());
  app.use('/api/retailer/b2c-orders', authenticate, createRetailerB2cOrdersRouter());
  app.use('/api/retailer/customers', authenticate, createRetailerCustomersRouter());
  app.use('/api/retailer/credit', authenticate, createRetailerCreditRouter());
  const retailerB2bMarketplaceRouter = createRetailerB2bMarketplaceRouter();
  app.use('/api/retailer/marketplace', authenticate, retailerB2bMarketplaceRouter);
  app.use('/api/retailer/b2b', authenticate, retailerB2bMarketplaceRouter);
  app.use('/api/retailer/wholesaler-credit', authenticate, createRetailerWholesalerCreditRouter());
  app.use('/api/retailer/finance', authenticate, createRetailerFinanceRouter());
  app.use('/api/retailer/delivery', authenticate, createRetailerDeliveryRouter());
  app.use('/api/retailer/reports', authenticate, createRetailerReportsRouter());
  app.use('/api/retailer/staff-invitations', createRetailerStaffInvitationPublicRouter());
  app.use('/api/retailer/staff', authenticate, createRetailerStaffRouter());
  app.use('/api/retailer/settings', authenticate, createRetailerSettingsRouter());
  app.use('/api/business-buyers', businessBuyersRoutes);
  app.use('/api/wholesalers', wholesalersRoutes);
  app.use('/api/wholesaler', wholesalersRoutes);
  app.use('/api/b2b', b2bMarketplaceRoutes);
  app.use('/api/b2b', b2bRoutes);
  app.use('/api/b2b/promotions', retailerPromotionsRoutes);
  app.use('/api/retailer/promotions', retailerPromotionsRoutes);
  app.use('/api/pricing', pricingPublicRoutes);
  app.use('/api', lenderRoutes);
  app.use('/api', paymentRoutes);
  app.use('/api/delivery', deliveryRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/agreements', portalAgreementsRoutes);
  app.use('/api/uploads', uploadRoutes);

  app.use((_req, res) => {
    res.status(404).json({ success: false, code: 'ROUTE_NOT_FOUND', message: 'API route not found' });
  });

  app.use(errorHandler);
  return app;
}
