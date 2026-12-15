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
