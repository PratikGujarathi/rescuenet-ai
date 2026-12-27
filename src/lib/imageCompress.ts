export const MAX_RAW_PHOTO_BYTES = 15 * 1024 * 1024; // 15 MB decode safeguard
export const MAX_COMPRESSED_PHOTO_BYTES = 100 * 1024; // 100 KB strict ceiling
export const MAX_PHOTO_DATA_URL_LENGTH = 140000; // Matches firestore.rules
export const MAX_THUMBNAIL_BYTES = 40 * 1024; // 40 KB strict ceiling for missingIndex thumbnail
export const MAX_THUMBNAIL_DATA_URL_LENGTH = 55000; // Matches firestore.rules

export interface CompressedPhotoResult {
  dataUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export class PhotoValidationError extends Error {
  readonly code: 'INVALID_TYPE' | 'FILE_TOO_LARGE' | 'COMPRESS_TOO_LARGE' | 'DECODE_FAILED';

  constructor(code: PhotoValidationError['code'], message: string) {
    super(message);
    this.name = 'PhotoValidationError';
    this.code = code;
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new PhotoValidationError('DECODE_FAILED', 'Could not read image file.'));
    };
    img.src = objectUrl;
  });
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new PhotoValidationError('DECODE_FAILED', 'Could not decode stored photo.'));
    img.src = dataUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new PhotoValidationError('DECODE_FAILED', 'Could not encode compressed image.'));
      }
    };
    reader.onerror = () => {
      reject(new PhotoValidationError('DECODE_FAILED', 'Could not encode compressed image.'));
    };
    reader.readAsDataURL(blob);
  });
}

async function compressImageWithSteps(
  img: HTMLImageElement,
  attempts: Array<{ maxEdge: number; quality: number }>,
  maxBytes: number,
  maxDataUrlLen: number
): Promise<CompressedPhotoResult> {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW <= 0 || srcH <= 0) {
    throw new PhotoValidationError('DECODE_FAILED', 'Image has invalid dimensions.');
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new PhotoValidationError('DECODE_FAILED', 'Canvas context is unavailable.');
  }

  for (const { maxEdge, quality } of attempts) {
    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    canvas.width = width;
    canvas.height = height;

    // Paint white background so transparent PNGs become clean JPEGs
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToJpegBlob(canvas, quality);
    if (!blob) {
      continue;
    }

    if (blob.size < maxBytes) {
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl.startsWith('data:image/jpeg;base64,') && dataUrl.length <= maxDataUrlLen) {
        return {
          dataUrl,
          sizeBytes: blob.size,
          width,
          height,
        };
      }
    }
  }

  throw new PhotoValidationError(
    'COMPRESS_TOO_LARGE',
    `Photo could not be compressed under ${Math.round(maxBytes / 1024)} KB.`
  );
}

/**
 * Compresses an image File in the browser to a JPEG data URL strictly under 100 KB.
 * Rejects non-image files, excessively large raw files, or files that remain >= 100 KB.
 */
export async function compressPhotoToJpegUnder100KB(file: File): Promise<CompressedPhotoResult> {
  if (!file.type.startsWith('image/')) {
    throw new PhotoValidationError('INVALID_TYPE', 'Only image files are supported.');
  }
  if (file.size > MAX_RAW_PHOTO_BYTES) {
    throw new PhotoValidationError('FILE_TOO_LARGE', 'Selected image file is too large.');
  }

  const img = await loadImage(file);
  return compressImageWithSteps(
    img,
    [
      { maxEdge: 720, quality: 0.78 },
      { maxEdge: 640, quality: 0.68 },
      { maxEdge: 540, quality: 0.56 },
      { maxEdge: 440, quality: 0.44 },
      { maxEdge: 360, quality: 0.34 },
    ],
    MAX_COMPRESSED_PHOTO_BYTES,
    MAX_PHOTO_DATA_URL_LENGTH
  );
}

/**
 * Generates a small JPEG thumbnail strictly under 40 KB from an existing image data URL.
 * Used when a coordinator verifies an 18+ case where photo consent was granted.
 */
export async function createThumbnailUnder40KB(
  sourceDataUrl: string
): Promise<CompressedPhotoResult> {
  const img = await loadImageFromDataUrl(sourceDataUrl);
  return compressImageWithSteps(
    img,
    [
      { maxEdge: 420, quality: 0.76 },
      { maxEdge: 360, quality: 0.68 },
      { maxEdge: 320, quality: 0.6 },
      { maxEdge: 260, quality: 0.5 },
      { maxEdge: 200, quality: 0.42 },
      { maxEdge: 160, quality: 0.35 },
    ],
    MAX_THUMBNAIL_BYTES,
    MAX_THUMBNAIL_DATA_URL_LENGTH
  );
}
