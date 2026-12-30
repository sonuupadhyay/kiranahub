import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler, ok } from '../../utils/errors.js';
import {
  getAllIndianBanks,
  lookupIfscDetails,
  searchIndianBanks,
} from '../../services/bankLookupService.js';

const router = Router();

const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
});

// GET /api/banks -> returns complete Indian bank directory (popular banks prioritized, paginated optional)
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const limit = Math.min(2000, Math.max(10, Number(req.query.limit) || 2000));
    const banks = getAllIndianBanks();
    return ok(res, {
      total: banks.length,
      banks: banks.slice(0, limit),
    });
  })
);

// GET /api/banks/search?q= -> fast searchable filtered Indian bank directory
router.get(
  '/search',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(500, Math.max(10, Number(req.query.limit) || 100));
    const matches = searchIndianBanks(q, limit);
    return ok(res, {
      query: q,
      total: matches.length,
      banks: matches,
    });
  })
);

// GET /api/banks/ifsc/:ifscCode -> real-time RBI/NPCI IFSC lookup & validation
router.get(
  '/ifsc/:ifscCode',
  lookupLimiter,
  asyncHandler(async (req, res) => {
    const details = await lookupIfscDetails(String(req.params.ifscCode || ''));
    return ok(res, details, 'IFSC details retrieved successfully');
  })
);

export default router;
