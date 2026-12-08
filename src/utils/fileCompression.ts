/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const MAX_PAYMENT_PROOF_BYTES = 512 * 1024; // 0.5 MB (524,288 bytes)

export const OVERSIZE_PAYMENT_PROOF_ERROR =
  'File size exceeds the maximum allowed limit of 0.5 MB even after compression. Please select another file.';

export interface CompressedAttachmentResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
}

export interface ImageRasterizerSurface {
  width: number;
  height: number;
  draw: (sourceWidth: number, sourceHeight: number) => void;
  toJpegBlob: (quality: number) => Promise<Blob | null>;
  toBlob?: (mimeType: string, quality?: number) => Promise<Blob | null>;
}

export interface ImageCompressionDeps {
  loadImage: (file: File) => Promise<{
    width: number;
    height: number;
    createSurface: (targetWidth: number, targetHeight: number) => ImageRasterizerSurface;
    dispose?: () => void;
  }>;
}

export function formatFileSizeLabel(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${Math.round(safe / 1024)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatFileSizeKb(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  return `${Math.max(1, Math.round(safe / 1024))} KB`;
}

export function normalizeJpegFileName(fileName: string): string {
  const clean = String(fileName || 'attachment').trim() || 'attachment';
  if (/\.(jpe?g)$/i.test(clean)) return clean;
  const dotIdx = clean.lastIndexOf('.');
  const base = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  return `${base}.jpg`;
}

export function resolveAttachmentTypeLabel(file: { name?: string; type?: string }): string {
  const mime = String(file.type || '').trim().toLowerCase();
  const name = String(file.name || '').trim().toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (mime === 'image/webp' || name.endsWith('.webp')) return 'WEBP';
  if (mime === 'image/png' || name.endsWith('.png')) return 'PNG';
  if (name.endsWith('.jpeg')) return 'JPEG';
  if (mime === 'image/jpeg' || name.endsWith('.jpg')) return 'JPG';
  return mime ? mime.toUpperCase() : 'FILE';
}

export function resolveAttachmentKind(file: { name?: string; type?: string }): 'image' | 'pdf' | 'unsupported' {
  const mime = String(file.type || '').trim().toLowerCase();
  const name = String(file.name || '').trim().toLowerCase();
  if (mime === 'application/pdf' || (!mime && name.endsWith('.pdf')) || name.endsWith('.pdf')) {
    if (mime.startsWith('image/')) return 'image';
    return 'pdf';
  }
  if (
    mime === 'image/jpeg' ||
    mime === 'image/png' ||
    mime === 'image/webp' ||
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp)$/i.test(name)
  ) {
    return 'image';
  }
  return 'unsupported';
}

function makeFileFromBlob(blob: Blob, fileName: string, mimeType: string): File {
  if (typeof File !== 'undefined') {
    return new File([blob], fileName, { type: mimeType, lastModified: Date.now() });
  }
  return Object.assign(blob, { name: fileName, lastModified: Date.now() }) as unknown as File;
}

const defaultImageDeps: ImageCompressionDeps = {
  loadImage: async (file: File) => {
    const drawOnCanvas = (
      drawable: CanvasImageSource,
      srcW: number,
      srcH: number
    ): {
      width: number;
      height: number;
      createSurface: (targetWidth: number, targetHeight: number) => ImageRasterizerSurface;
      dispose?: () => void;
    } => ({
      width: srcW,
      height: srcH,
      createSurface: (targetWidth: number, targetHeight: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Browser canvas is unavailable for image compression.');
        return {
          width: targetWidth,
          height: targetHeight,
          draw: () => {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetWidth, targetHeight);
            ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);
          },
          toJpegBlob: (quality: number) =>
            new Promise<Blob | null>((resolve) => {
              canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
            }),
          toBlob: (mimeType: string, quality?: number) =>
            new Promise<Blob | null>((resolve) => {
              canvas.toBlob((b) => resolve(b), mimeType, quality);
            }),
        };
      },
    });

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        const info = drawOnCanvas(bitmap, bitmap.width, bitmap.height);
        return {
          ...info,
          dispose: () => {
            try {
              bitmap.close();
            } catch {
              // ignore
            }
          },
        };
      } catch {
        // Fallback to HTMLImageElement below
      }
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode the selected image file.'));
        el.src = objectUrl;
      });
      const info = drawOnCanvas(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
      return {
        ...info,
        dispose: () => URL.revokeObjectURL(objectUrl),
      };
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  },
};

function resolveOriginalImageFormat(file: { name?: string; type?: string }): 'image/jpeg' | 'image/png' | 'image/webp' {
  const mime = String(file.type || '').trim().toLowerCase();
  const name = String(file.name || '').trim().toLowerCase();
  if (mime === 'image/png' || (!mime && name.endsWith('.png')) || name.endsWith('.png')) {
    return 'image/png';
  }
  if (mime === 'image/webp' || (!mime && name.endsWith('.webp')) || name.endsWith('.webp')) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

export async function compressImageWithinLimit(
  file: File,
  maxBytes = MAX_PAYMENT_PROOF_BYTES,
  deps: ImageCompressionDeps = defaultImageDeps
): Promise<CompressedAttachmentResult> {
  const originalSize = file.size;
  const origMime = resolveOriginalImageFormat(file);
  const isNativeAllowedMime =
    origMime === 'image/jpeg' || origMime === 'image/png' || origMime === 'image/webp';

  const loaded = await deps.loadImage(file);
  try {
    const srcW = Math.max(1, loaded.width || 1);
    const srcH = Math.max(1, loaded.height || 1);
    const jpegName = normalizeJpegFileName(file.name);

    const renderCandidate = async (
      maxDim: number,
      quality: number,
      targetMime: 'image/jpeg' | 'image/webp' = 'image/jpeg'
    ): Promise<Blob | null> => {
      const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * ratio));
      const targetH = Math.max(1, Math.round(srcH * ratio));
      const surface = loaded.createSurface(targetW, targetH);
      surface.draw(srcW, srcH);
      if (targetMime === 'image/webp' && typeof surface.toBlob === 'function') {
        return surface.toBlob('image/webp', quality);
      }
      if (targetMime === 'image/jpeg') {
        return surface.toJpegBlob(quality);
      }
      return null;
    };

    // When already within maxBytes and dimensions are reasonable, preserve original format/extension unless converting large PNG to smaller JPEG.
    if (originalSize <= maxBytes && isNativeAllowedMime && Math.max(srcW, srcH) <= 1920) {
      if (origMime === 'image/webp') {
        const optimizedWebp = originalSize > 256 * 1024 ? await renderCandidate(1600, 0.82, 'image/webp') : null;
        if (
          optimizedWebp &&
          optimizedWebp.type === 'image/webp' &&
          optimizedWebp.size > 0 &&
          optimizedWebp.size < originalSize &&
          optimizedWebp.size <= maxBytes
        ) {
          const outFile = makeFileFromBlob(optimizedWebp, file.name, 'image/webp');
          return {
            file: outFile,
            originalSize,
            compressedSize: outFile.size,
            wasCompressed: true,
          };
        }
        return {
          file,
          originalSize,
          compressedSize: originalSize,
          wasCompressed: false,
        };
      }

      if (origMime === 'image/png') {
        if (originalSize > 256 * 1024) {
          const optimizedJpeg = await renderCandidate(1600, 0.84, 'image/jpeg');
          if (
            optimizedJpeg &&
            optimizedJpeg.size > 0 &&
            optimizedJpeg.size < originalSize * 0.75 &&
            optimizedJpeg.size <= maxBytes
          ) {
            const outFile = makeFileFromBlob(optimizedJpeg, jpegName, 'image/jpeg');
            return {
              file: outFile,
              originalSize,
              compressedSize: outFile.size,
              wasCompressed: true,
            };
          }
        }
        return {
          file,
          originalSize,
          compressedSize: originalSize,
          wasCompressed: false,
        };
      }

      // image/jpeg <= maxBytes: optimize slightly if over 256 KB, keeping original filename/extension
      if (originalSize > 256 * 1024) {
        const optimizedJpeg = await renderCandidate(1600, 0.84, 'image/jpeg');
        if (optimizedJpeg && optimizedJpeg.size > 0 && optimizedJpeg.size < originalSize && optimizedJpeg.size <= maxBytes) {
          const outFile = makeFileFromBlob(optimizedJpeg, jpegName, 'image/jpeg');
          return {
            file: outFile,
            originalSize,
            compressedSize: outFile.size,
            wasCompressed: true,
          };
        }
      }
      return {
        file,
        originalSize,
        compressedSize: originalSize,
        wasCompressed: false,
      };
    }

    const dimensionSteps = [1920, 1600, 1280, 1024, 800, 640, 480];
    const qualitySteps = [0.84, 0.74, 0.64, 0.52, 0.42, 0.32, 0.22, 0.16];

    // Preserve WEBP extension when WEBP re-encoding fits within maxBytes.
    if (origMime === 'image/webp') {
      for (const maxDim of dimensionSteps) {
        for (const quality of qualitySteps) {
          const candidate = await renderCandidate(maxDim, quality, 'image/webp');
          if (!candidate || candidate.size <= 0 || candidate.type !== 'image/webp') continue;
          if (candidate.size <= maxBytes) {
            const outFile = makeFileFromBlob(candidate, file.name, 'image/webp');
            return {
              file: outFile,
              originalSize,
              compressedSize: outFile.size,
              wasCompressed: true,
            };
          }
        }
      }
    }

    let smallestBlob: Blob | null = null;
    for (const maxDim of dimensionSteps) {
      for (const quality of qualitySteps) {
        const candidate = await renderCandidate(maxDim, quality, 'image/jpeg');
        if (!candidate || candidate.size <= 0) continue;
        if (!smallestBlob || candidate.size < smallestBlob.size) {
          smallestBlob = candidate;
        }
        if (candidate.size <= maxBytes) {
          const outFile = makeFileFromBlob(candidate, jpegName, 'image/jpeg');
          return {
            file: outFile,
            originalSize,
            compressedSize: outFile.size,
            wasCompressed: true,
          };
        }
      }
    }

    if (smallestBlob && smallestBlob.size <= maxBytes) {
      const outFile = makeFileFromBlob(smallestBlob, jpegName, 'image/jpeg');
      return {
        file: outFile,
        originalSize,
        compressedSize: outFile.size,
        wasCompressed: true,
      };
    }

    throw new Error(OVERSIZE_PAYMENT_PROOF_ERROR);
  } finally {
    loaded.dispose?.();
  }
}

export async function compressPdfWithinLimit(
  file: File,
  maxBytes = MAX_PAYMENT_PROOF_BYTES
): Promise<CompressedAttachmentResult> {
  const originalSize = file.size;
  if (originalSize <= maxBytes) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false,
    };
  }

  const { PDFDocument } = await import('pdf-lib');
  const rawBytes = new Uint8Array(await file.arrayBuffer());

  let pdfDoc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    pdfDoc = await PDFDocument.load(rawBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
  } catch {
    throw new Error(OVERSIZE_PAYMENT_PROOF_ERROR);
  }

  if (pdfDoc.getPageCount() === 0) {
    throw new Error('The selected PDF file contains no readable pages.');
  }

  // Pass 1: lossless object stream compression without converting pages to images or dropping content
  let bestBytes = await pdfDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 100,
  });

  // Pass 2: clear optional document info tags while preserving 100% of page text, stamps, and signatures
  if (bestBytes.byteLength > maxBytes) {
    pdfDoc.setTitle('');
    pdfDoc.setAuthor('');
    pdfDoc.setSubject('');
    pdfDoc.setKeywords([]);
    pdfDoc.setCreator('');
    pdfDoc.setProducer('');
    const strippedBytes = await pdfDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      objectsPerTick: 100,
    });
    if (strippedBytes.byteLength < bestBytes.byteLength) {
      bestBytes = strippedBytes;
    }
  }

  if (bestBytes.byteLength <= maxBytes) {
    const outFile = makeFileFromBlob(
      new Blob([new Uint8Array(bestBytes)], { type: 'application/pdf' }),
      file.name,
      'application/pdf'
    );
    return {
      file: outFile,
      originalSize,
      compressedSize: outFile.size,
      wasCompressed: true,
    };
  }

  throw new Error(OVERSIZE_PAYMENT_PROOF_ERROR);
}

export async function compressAttachmentWithinLimit(
  file: File,
  maxBytes = MAX_PAYMENT_PROOF_BYTES
): Promise<CompressedAttachmentResult> {
  const kind = resolveAttachmentKind(file);
  if (kind === 'image') {
    return compressImageWithinLimit(file, maxBytes);
  }
  if (kind === 'pdf') {
    return compressPdfWithinLimit(file, maxBytes);
  }
  throw new Error('Only PDF, JPG, JPEG, PNG and WEBP attachments are supported.');
}
