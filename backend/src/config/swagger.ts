export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'RashanHub Enterprise B2B + B2C Grocery & Digital Credit API',
    version: '1.0.0',
    description:
      'Production-oriented modular monolith REST API for RashanHub ("Retail. Wholesale. Credit."), Bhopal launch.',
  },
  servers: [{ url: 'http://localhost:5000', description: 'Local Development Server' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  paths: {
    '/health': { get: { summary: 'Health & MongoDB readiness check', responses: { '200': { description: 'OK' } } } },
    '/api/auth/otp/request': { post: { summary: 'Request mobile OTP', responses: { '200': { description: 'OTP sent' } } } },
    '/api/auth/register': { post: { summary: 'Register multi-role user', responses: { '201': { description: 'Registered' } } } },
    '/api/auth/login': { post: { summary: 'Login with password or OTP', responses: { '200': { description: 'Authenticated' } } } },
    '/api/auth/refresh': { post: { summary: 'Rotate refresh token', responses: { '200': { description: 'Tokens rotated' } } } },
    '/api/auth/switch-role': { post: { summary: 'Switch active dashboard role', responses: { '200': { description: 'Switched' } } } },
    '/api/pincodes/check': { get: { summary: 'Check Bhopal pincode serviceability', responses: { '200': { description: 'Serviceability result' } } } },
    '/api/shops': { get: { summary: 'Discover nearby local kirana shops by pincode or GPS', responses: { '200': { description: 'Shop list' } } } },
    '/api/products': { get: { summary: 'Browse B2C or B2B products with filters & stock', responses: { '200': { description: 'Paginated products' } } } },
    '/api/orders/b2c/checkout': { post: { summary: 'B2C multi-shop split checkout with atomic stock reservation', responses: { '201': { description: 'Orders created' } } } },
    '/api/shopkeeper/pos/bills': { post: { summary: 'Create POS bill with barcode, GST & optional Khata credit', responses: { '201': { description: 'POS bill created' } } } },
    '/api/shopkeeper/khata/accounts': { get: { summary: 'List shopkeeper Digital Khata credit accounts', responses: { '200': { description: 'Accounts' } } } },
    '/api/b2b/wholesalers': { get: { summary: 'Browse verified wholesalers & distributors', responses: { '200': { description: 'Wholesalers' } } } },
    '/api/b2b/compare': { get: { summary: 'Compare wholesaler prices, MOQ & slabs', responses: { '200': { description: 'Comparison table' } } } },
    '/api/b2b/orders/checkout': { post: { summary: 'Place B2B bulk order with slab/contract pricing', responses: { '201': { description: 'B2B order created' } } } },
    '/api/b2b/rfqs': { post: { summary: 'Create B2B Request for Quotation', responses: { '201': { description: 'RFQ created' } } } },
    '/api/lender-applications': { post: { summary: 'Apply for regulated lender financing (Mock Adapter in dev)', responses: { '201': { description: 'Application evaluated' } } } },
    '/api/payments/verify': { post: { summary: 'Server-side payment signature verification', responses: { '200': { description: 'Payment verified' } } } },
    '/api/payments/webhook': { post: { summary: 'HMAC-signed payment webhook with idempotency', responses: { '200': { description: 'Webhook processed' } } } },
    '/api/delivery/available': { get: { summary: 'List unassigned deliveries in partner pincodes', responses: { '200': { description: 'Available jobs' } } } },
    '/api/admin/dashboard': { get: { summary: 'Super Admin platform KPIs & credit monitoring', responses: { '200': { description: 'Admin metrics' } } } },
  },
};
