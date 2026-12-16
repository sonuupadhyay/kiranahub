import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

let configured = false;

export function ensureCloudinaryConfigured() {
  if (configured) return true;
  if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
    return true;
  }
  if (env.CLOUDINARY_URL) {
    // Parse cloudinary://key:secret@cloud_name safely
    const match = env.CLOUDINARY_URL.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (match) {
      cloudinary.config({
        api_key: match[1],
        api_secret: match[2],
        cloud_name: match[3],
        secure: true,
      });
      configured = true;
      return true;
    }
  }
  return false;
}

export async function pingCloudinary() {
  if (!ensureCloudinaryConfigured()) {
    return { configured: false, ok: false };
  }
  const res = await cloudinary.api.ping();
  return {
    configured: true,
    ok: res?.status === 'ok',
    cloudName: cloudinary.config().cloud_name,
  };
}

export async function uploadImageBuffer(buffer: Buffer, folder = 'kiranasetu/products') {
  if (!ensureCloudinaryConfigured()) {
    throw new AppError(503, 'Cloudinary media storage is not configured', 'CLOUDINARY_NOT_CONFIGURED');
  }

  return new Promise<{ url: string; publicId: string; width?: number; height?: number }>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
        transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      },
      (error, result) => {
        if (error || !result) {
          return reject(new AppError(502, error?.message || 'Cloudinary upload failed', 'CLOUDINARY_UPLOAD_ERROR'));
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          width: result.width,
          height: result.height,
        });
      }
    );
    stream.end(buffer);
  });
}

const PRIVATE_KYC_DIR = path.resolve(process.cwd(), 'private_kyc');

const MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

export function resolvePrivateKycPath(fileKey: string): string {
  const safeName = path.basename(fileKey).replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeName || safeName !== fileKey) {
    throw new AppError(400, 'Invalid document key', 'INVALID_DOCUMENT_KEY');
  }
  return path.join(PRIVATE_KYC_DIR, safeName);
}

export async function savePrivateKycDocument(params: {
  buffer: Buffer;
  mimetype: string;
  originalName: string;
  folder?: string;
}) {
  const ext = MIME_EXT[params.mimetype];
  if (!ext) {
    throw new AppError(400, 'Only JPG, JPEG, PNG, WEBP, or PDF files are allowed', 'INVALID_FILE_TYPE');
  }
  const fileKey = `kyc_${uuidv4()}${ext}`;

  // Use private local encrypted-path disk storage in test or when Cloudinary is unavailable,
  // and always serve via authenticated/signed KYC proxy so documents are never public directory listings.
  if (env.NODE_ENV !== 'test' && ensureCloudinaryConfigured() && params.mimetype !== 'application/pdf') {
    try {
      const uploaded = await new Promise<{ url: string; publicId: string }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: params.folder || 'kiranasetu/business-docs',
            resource_type: 'image',
            type: 'private',
            allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
          },
          (error, result) => {
            if (error || !result) return reject(error || new Error('Upload failed'));
            resolve({ url: result.secure_url, publicId: result.public_id });
          }
        );
        stream.end(params.buffer);
      });
      return {
        fileKey,
        storageType: 'cloudinary' as const,
        publicId: uploaded.publicId,
        url: uploaded.url,
        mimeType: params.mimetype,
        sizeBytes: params.buffer.length,
        name: params.originalName,
      };
    } catch {
      // Fallback cleanly to private server storage so registration never stalls
    }
  }

  fs.mkdirSync(PRIVATE_KYC_DIR, { recursive: true });
  fs.writeFileSync(path.join(PRIVATE_KYC_DIR, fileKey), params.buffer);

  return {
    fileKey,
    storageType: 'local_private' as const,
    url: `/api/business-buyers/documents/file/${fileKey}`,
    mimeType: params.mimetype,
    sizeBytes: params.buffer.length,
    name: params.originalName,
  };
}
