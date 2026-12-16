import { Router } from 'express';
import multer from 'multer';
import { authenticate, AuthenticatedRequest } from '../../middleware/auth.js';
import { AppError, asyncHandler, ok } from '../../utils/errors.js';
import { pingCloudinary, savePrivateKycDocument, uploadImageBuffer } from '../../integrations/cloudinary.js';

const router = Router();

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_DOC_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_FOLDERS = new Set(['kiranasetu/products', 'kiranasetu/delivery-proofs', 'kiranasetu/business-docs']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      return cb(new AppError(400, 'Only JPEG, PNG, or WEBP images are allowed', 'INVALID_FILE_TYPE'));
    }
    cb(null, true);
  },
});

const uploadDoc = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
      return cb(new AppError(400, 'Only JPG, JPEG, PNG, WEBP, or PDF files (max 5MB) are allowed', 'INVALID_FILE_TYPE'));
    }
    cb(null, true);
  },
});

router.get(
  '/status',
  authenticate,
  asyncHandler(async (_req, res) => {
    const status = await pingCloudinary();
    return ok(res, status);
  })
);

router.post(
  '/image',
  authenticate,
  upload.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new AppError(400, 'No image file provided (field name: file)', 'MISSING_FILE');
    }
    const requestedFolder = String(req.body?.folder || 'kiranasetu/products');
    const folder = ALLOWED_FOLDERS.has(requestedFolder) ? requestedFolder : 'kiranasetu/products';
    const result = await uploadImageBuffer(req.file.buffer, folder);
    return ok(res, result, 'Image uploaded to Cloudinary', 201);
  })
);

router.post(
  '/document',
  authenticate,
  uploadDoc.single('file'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new AppError(400, 'No document file provided (field name: file)', 'MISSING_FILE');
    }
    const result = await savePrivateKycDocument({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      originalName: req.file.originalname || 'kyc-document',
      folder: 'kiranasetu/business-docs',
    });
    return ok(res, result, 'Document uploaded securely', 201);
  })
);

export default router;
