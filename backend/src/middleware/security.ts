import { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { ZodSchema } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { AppError } from '../utils/errors.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

export function requestCorrelation(req: Request, res: Response, next: NextFunction) {
  const reqId = (req.headers['x-request-id'] as string) || uuidv4();
  (req as Request & { requestId: string }).requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  next();
}

function sanitizeObject(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }
  if (obj !== null && typeof obj === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (k.startsWith('$') || k.includes('.')) {
        continue;
      }
      clean[k] = sanitizeObject(v);
    }
    return clean;
  }
  return obj;
}

export function sanitizeNoSql(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.params && typeof req.params === 'object') {
    for (const [k, v] of Object.entries(req.params)) {
      if (typeof v === 'string' && v.startsWith('$')) {
        req.params[k] = '';
      }
    }
  }
  next();
}

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === 'test' ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, please slow down.' },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 1000 : 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many authentication attempts. Try again later.' },
});

export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: env.NODE_ENV === 'production' ? 8 : env.NODE_ENV === 'test' ? 500 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'OTP rate limit exceeded. Wait 10 minutes.' },
});

export const couponApplyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === 'test' ? 500 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many coupon attempts. Please wait a minute before trying again.' },
});

export function validate(schema: ZodSchema, source: 'body' | 'query' | 'params' = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      return next(
        new AppError(400, 'Validation failed', 'VALIDATION_ERROR', result.error.flatten().fieldErrors)
      );
    }
    if (source === 'body') {
      req.body = result.data;
    }
    next();
  };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    const field =
      err.details && typeof err.details === 'object' && 'field' in err.details
        ? (err.details as { field?: string }).field
        : undefined;
    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      ...(field ? { field } : {}),
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  const mongooseErr = err as { code?: number; name?: string; message?: string };
  if (mongooseErr?.code === 11000) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_RECORD',
      message: 'A record with the same unique identifier already exists.',
    });
  }
  if (mongooseErr?.name === 'CastError') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_ID',
      message: 'Invalid resource identifier.',
    });
  }

  const errMsg = String(mongooseErr?.message || '');
  const isTransientDbNet =
    mongooseErr?.name === 'MongoNetworkError' ||
    mongooseErr?.name === 'MongoServerSelectionError' ||
    /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|topology/i.test(errMsg);
  if (isTransientDbNet) {
    logger.warn({ err, path: req.path, method: req.method }, 'Transient database connectivity issue');
    return res.status(503).json({
      success: false,
      code: 'DB_TEMPORARY_UNAVAILABLE',
      message: 'Database connection was temporarily interrupted due to network change. Please retry in a moment.',
    });
  }

  logger.error({ err, path: req.path, method: req.method }, 'Unhandled server error');
  return res.status(500).json({
    success: false,
    code: 'INTERNAL_SERVER_ERROR',
    message: env.NODE_ENV === 'production' ? 'An unexpected error occurred' : mongooseErr?.message || 'Internal error',
  });
}
