import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1).optional(),
  MONGO_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/kiranasetu_dev'),
  JWT_ACCESS_SECRET: z.string().min(16).default('kiranasetu_dev_access_secret_9a8b7c6d5e4f3a2b1c'),
  JWT_REFRESH_SECRET: z.string().min(16).default('kiranasetu_dev_refresh_secret_1c2b3a4f5e6d7c8b9a'),
  JWT_ACCESS_TTL: z.string().default('30m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGINS: z
    .string()
    .default(
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5175,http://127.0.0.1:5175,http://localhost:5176,http://127.0.0.1:5176,http://localhost:5177,http://127.0.0.1:5177,http://localhost:5178,http://127.0.0.1:5178,http://localhost:5179,http://127.0.0.1:5179,https://kiranahub-customer.vercel.app,https://kiranahub-admin.vercel.app,https://kiranahub-wholesaler.vercel.app,https://retailerkiranahub.vercel.app'
    ),
  SUPER_ADMIN_MOBILE: z.string().regex(/^[6-9]\d{9}$/).default('8319955741'),
  SUPER_ADMIN_PASSWORD: z.string().min(6).optional(),
  OTP_MODE: z.enum(['mock', 'live']).default('mock'),
  SMS_PROVIDER_URL: z.string().url().optional(),
  SMS_PROVIDER_API_KEY: z.string().min(4).optional(),
  SMS_PROVIDER_SENDER_ID: z.string().max(16).optional(),
  PAYMENT_MODE: z.enum(['sandbox', 'live']).default('sandbox'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(8).default('kiranasetu_dev_webhook_secret_xyz123'),
  LENDER_MODE: z.enum(['mock', 'live']).default('mock'),
  DATA_ENCRYPTION_KEY: z.string().min(32).default('0123456789abcdef0123456789abcdef'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  CLOUDINARY_URL: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  MONGO_URI: parsed.data.MONGODB_URI || parsed.data.MONGO_URI,
  corsOriginsList: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
};
