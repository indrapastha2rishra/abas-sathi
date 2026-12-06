/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const MAX_PAYMENT_PROOF_BYTES = 1 * 1024 * 1024; // 1 MB (1,048,576 bytes)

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

export function normalizeJpegFileName(fileName: string): string {
  const clean = String(fileName || 'attachment').trim() || 'attachment';
  if (/\.(jpe?g)$/i.test(clean)) return clean;
  const dotIdx = clean.lastIndexOf('.');
  const base = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  return `${base}.jpg`;
}

export function resolveAttachmentKind(file: { name?: string; type?: string }): 'image' | 'pdf' | 'unsupported' {
  const mime = String(file.type || '').trim().toLowerCase();
  const name = String(file.name || '').trim().toLowerCase();
  if (mime === 'application/pdf' || (!mime && name.endsWith('.pdf')) || name.endsWith('.pdf')) {
    if (mime.startsWith('image/')) return 'image';
    return 'pdf';
  }
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|heic|heif|avif)$/i.test(name)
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
            // Paint white background first so transparent PNG screenshots stay crisp in JPEG
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetWidth, targetHeight);
            ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);
          },
          toJpegBlob: (quality: number) =>
            new Promise<Blob | null>((resolve) => {
              canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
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

export async function compressImageWithinLimit(
  file: File,
  maxBytes = MAX_PAYMENT_PROOF_BYTES,
  deps: ImageCompressionDeps = defaultImageDeps
): Promise<CompressedAttachmentResult> {
  const originalSize = file.size;
  const mime = String(file.type || '').trim().toLowerCase();
  const isNativeAllowedMime = mime === 'image/jpeg' || mime === 'image/png';

  const loaded = await deps.loadImage(file);
  try {
    const srcW = Math.max(1, loaded.width || 1);
    const srcH = Math.max(1, loaded.height || 1);
    const jpegName = normalizeJpegFileName(file.name);

    const renderCandidate = async (maxDim: number, quality: number): Promise<Blob | null> => {
      const ratio = Math.min(1, maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * ratio));
      const targetH = Math.max(1, Math.round(srcH * ratio));
      const surface = loaded.createSurface(targetW, targetH);
      surface.draw(srcW, srcH);
      return surface.toJpegBlob(quality);
    };

    // Fast optimization pass when already <= maxBytes and supported MIME: keep whichever is smaller
    if (originalSize <= maxBytes && isNativeAllowedMime) {
      const optimized = await renderCandidate(1600, 0.82);
      if (optimized && optimized.size > 0 && optimized.size < originalSize && optimized.size <= maxBytes) {
        const outFile = makeFileFromBlob(optimized, jpegName, 'image/jpeg');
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

    const dimensionSteps = [1920, 1600, 1280, 1024, 800, 640, 480];
    const qualitySteps = [0.82, 0.70, 0.58, 0.45, 0.34, 0.24, 0.16];
    let smallestBlob: Blob | null = null;

    for (const maxDim of dimensionSteps) {
      for (const quality of qualitySteps) {
        const candidate = await renderCandidate(maxDim, quality);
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

    throw new Error(
      `Could not reduce "${file.name}" within ${formatFileSizeLabel(maxBytes)}. Please attach a smaller or clearer image.`
    );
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

  const [{ jsPDF }, pdfjsLib, workerUrlMod] = await Promise.all([
    import('jspdf'),
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  if (pdfjsLib.GlobalWorkerOptions && workerUrlMod?.default) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: rawBytes });
  const pdfDoc = await loadingTask.promise;

  try {
    const numPages = pdfDoc.numPages;
    if (!numPages) {
      throw new Error('The selected PDF file contains no readable pages.');
    }

    const attempts: Array<{ scale: number; quality: number }> = [
      { scale: 1.35, quality: 0.75 },
      { scale: 1.1, quality: 0.62 },
      { scale: 0.95, quality: 0.50 },
      { scale: 0.8, quality: 0.38 },
      { scale: 0.65, quality: 0.28 },
      { scale: 0.5, quality: 0.20 },
    ];

    for (const { scale, quality } of attempts) {
      let outPdf: InstanceType<typeof jsPDF> | null = null;

      for (let pageNo = 1; pageNo <= numPages; pageNo += 1) {
        const page = await pdfDoc.getPage(pageNo);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Browser canvas is unavailable to compress the PDF attachment.');
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const imgDataUrl = canvas.toDataURL('image/jpeg', quality);
        const ptW = (viewport.width / scale) * 0.75;
        const ptH = (viewport.height / scale) * 0.75;
        const orientation = ptW >= ptH ? 'landscape' : 'portrait';

        if (!outPdf) {
          outPdf = new jsPDF({ orientation, unit: 'pt', format: [ptW, ptH], compress: true });
        } else {
          outPdf.addPage([ptW, ptH], orientation);
        }
        outPdf.addImage(imgDataUrl, 'JPEG', 0, 0, ptW, ptH, undefined, 'FAST');
        page.cleanup();
      }

      if (outPdf) {
        const outputBytes = new Uint8Array(outPdf.output('arraybuffer'));
        if (outputBytes.byteLength <= maxBytes) {
          const outFile = makeFileFromBlob(
            new Blob([outputBytes], { type: 'application/pdf' }),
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
      }
    }

    throw new Error(
      `PDF "${file.name}" (${formatFileSizeLabel(originalSize)}) could not be reduced within ${formatFileSizeLabel(maxBytes)}. Please split or scan at lower resolution.`
    );
  } finally {
    try {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    } catch {
      // ignore
    }
  }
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
  throw new Error('Only PDF, JPG and PNG attachments are supported.');
}
