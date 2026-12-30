import crypto from 'crypto';
import { env } from '../config/env';
import { BadRequestError } from '../utils/errors';
import { ErrorCode } from '../constants/error-codes';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]);

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ImageUploadDescriptor {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface SignedUploadResponse {
  provider: 'cloudinary' | 'local-dev';
  publicId: string;
  uploadUrl: string;
  assetUrl: string;
  expiresAt: string;
  signature?: string;
  apiKey?: string;
  cloudName?: string;
  timestamp?: number;
  devOnlyNotice?: string;
}

function isRealCloudinaryConfigured(): boolean {
  const name = env.CLOUDINARY_CLOUD_NAME?.trim() || '';
  const key = env.CLOUDINARY_API_KEY?.trim() || '';
  const secret = env.CLOUDINARY_API_SECRET?.trim() || '';
  if (!name || !key || !secret) return false;
  if (
    name.includes('placeholder') ||
    key.includes('placeholder') ||
    secret.includes('placeholder')
  ) {
    return false;
  }
  return true;
}

/**
 * Clean image-storage abstraction:
 * - Validates MIME type allowlist and max upload size.
 * - Uses Cloudinary signed direct upload when real credentials are configured (never leaks apiSecret).
 * - Falls back to clearly-marked development-only asset descriptors when Cloudinary is unconfigured.
 * - Never fetches arbitrary remote URLs from the backend.
 */
export class ImageStorageService {
  public static validateUploadInput(input: ImageUploadDescriptor): void {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(input.mimeType.toLowerCase())) {
      throw new BadRequestError(
        `Unsupported image MIME type "${input.mimeType}". Allowed: ${[...ALLOWED_IMAGE_MIME_TYPES].join(', ')}`,
        ErrorCode.VALIDATION_ERROR
      );
    }

    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new BadRequestError(
        'Image sizeBytes must be a positive number',
        ErrorCode.VALIDATION_ERROR
      );
    }

    if (input.sizeBytes > MAX_IMAGE_SIZE_BYTES) {
      throw new BadRequestError(
        `Image exceeds maximum allowed size of ${MAX_IMAGE_SIZE_BYTES / (1024 * 1024)} MB`,
        ErrorCode.VALIDATION_ERROR
      );
    }
  }

  public static createSignedUpload(
    storeId: string,
    productId: string,
    input: ImageUploadDescriptor
  ): SignedUploadResponse {
    this.validateUploadInput(input);

    const safeExt =
      input.mimeType === 'image/png'
        ? 'png'
        : input.mimeType === 'image/webp'
          ? 'webp'
          : input.mimeType === 'image/avif'
            ? 'avif'
            : 'jpg';
    const randomKey = crypto.randomBytes(12).toString('hex');
    const publicId = `kivora/stores/${storeId}/products/${productId}/${randomKey}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    if (isRealCloudinaryConfigured()) {
      const timestamp = Math.floor(Date.now() / 1000);
      const cloudName = env.CLOUDINARY_CLOUD_NAME!;
      const apiKey = env.CLOUDINARY_API_KEY!;
      const apiSecret = env.CLOUDINARY_API_SECRET!;

      // Cloudinary SHA-1 signature over sorted params (never sends apiSecret to client)
      const paramsToSign = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
      const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

      return {
        provider: 'cloudinary',
        publicId,
        uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        assetUrl: `https://res.cloudinary.com/${cloudName}/image/upload/f_auto,q_auto/${publicId}.${safeExt}`,
        expiresAt,
        signature,
        apiKey,
        cloudName,
        timestamp,
      };
    }

    // Development-only placeholder (no arbitrary remote fetching, no secret exposure)
    return {
      provider: 'local-dev',
      publicId,
      uploadUrl: `http://localhost:${env.PORT}/api/v1/dev-media-disabled`,
      assetUrl: `https://placehold.co/800x800/F2E8DA/3B2418.png?text=Kivora+${randomKey.slice(0, 6)}`,
      expiresAt,
      devOnlyNotice:
        'Cloudinary credentials are not configured; generated a development-only image descriptor. Do not use in production.',
    };
  }

  /**
   * Validates persisted product image URL/publicId pair so arbitrary dangerous schemes are rejected.
   */
  public static validateAssetReference(url: string, publicId: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestError('Invalid product image URL', ErrorCode.VALIDATION_ERROR);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestError(
        'Product image URL must use http or https protocol',
        ErrorCode.VALIDATION_ERROR
      );
    }
    if (!publicId || publicId.trim().length === 0 || publicId.length > 255) {
      throw new BadRequestError('Invalid image publicId', ErrorCode.VALIDATION_ERROR);
    }
  }
}
