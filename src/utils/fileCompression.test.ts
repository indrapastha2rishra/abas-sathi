/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  MAX_PAYMENT_PROOF_BYTES,
  OVERSIZE_PAYMENT_PROOF_ERROR,
  compressAttachmentWithinLimit,
  compressImageWithinLimit,
  compressPdfWithinLimit,
  formatFileSizeKb,
  formatFileSizeLabel,
  normalizeJpegFileName,
  resolveAttachmentKind,
  resolveAttachmentTypeLabel,
  type ImageCompressionDeps,
} from './fileCompression';

function makeFakeFile(sizeBytes: number | Uint8Array, name: string, type: string): File {
  const raw = typeof sizeBytes === 'number' ? new Uint8Array(sizeBytes) : new Uint8Array(sizeBytes);
  const blob = new Blob([raw], { type });
  if (typeof File !== 'undefined') {
    return new File([blob], name, { type });
  }
  return Object.assign(blob, { name, type, lastModified: Date.now() }) as unknown as File;
}

test('formatFileSizeLabel and formatFileSizeKb format bytes, KB, and MB cleanly', () => {
  assert.equal(MAX_PAYMENT_PROOF_BYTES, 512 * 1024);
  assert.equal(formatFileSizeLabel(512), '512 B');
  assert.equal(formatFileSizeLabel(2048), '2 KB');
  assert.equal(formatFileSizeLabel(524288), '512 KB');
  assert.equal(formatFileSizeLabel(1048576), '1.00 MB');
  assert.equal(formatFileSizeKb(245760), '240 KB');
});

test('normalizeJpegFileName converts non-JPEG extensions to .jpg and preserves .jpg/.jpeg', () => {
  assert.equal(normalizeJpegFileName('payment_screenshot.png'), 'payment_screenshot.jpg');
  assert.equal(normalizeJpegFileName('receipt.photo.webp'), 'receipt.photo.jpg');
  assert.equal(normalizeJpegFileName('slip.jpg'), 'slip.jpg');
  assert.equal(normalizeJpegFileName('slip.JPEG'), 'slip.JPEG');
  assert.equal(normalizeJpegFileName('scan'), 'scan.jpg');
});

test('resolveAttachmentKind and resolveAttachmentTypeLabel support PDF, JPG, JPEG, PNG, and WEBP', () => {
  assert.equal(resolveAttachmentKind({ name: 'slip.png', type: 'image/png' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'slip.jpg', type: 'image/jpeg' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'photo.webp', type: '' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'receipt.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(resolveAttachmentKind({ name: 'receipt.pdf', type: '' }), 'pdf');
  assert.equal(resolveAttachmentKind({ name: 'notes.txt', type: 'text/plain' }), 'unsupported');

  assert.equal(resolveAttachmentTypeLabel({ name: 'receipt.pdf', type: 'application/pdf' }), 'PDF');
  assert.equal(resolveAttachmentTypeLabel({ name: 'photo.jpeg', type: 'image/jpeg' }), 'JPEG');
  assert.equal(resolveAttachmentTypeLabel({ name: 'photo.jpg', type: 'image/jpeg' }), 'JPG');
  assert.equal(resolveAttachmentTypeLabel({ name: 'shot.png', type: 'image/png' }), 'PNG');
  assert.equal(resolveAttachmentTypeLabel({ name: 'scan.webp', type: 'image/webp' }), 'WEBP');
});

test('compressImageWithinLimit shrinks > 0.5 MB PNG iteratively until <= 512 KB JPEG', async () => {
  const inputFile = makeFakeFile(2_400_000, 'bank_slip.png', 'image/png');
  const attempts: Array<{ targetWidth: number; targetHeight: number; quality: number }> = [];

  const mockDeps: ImageCompressionDeps = {
    loadImage: async () => ({
      width: 3200,
      height: 2400,
      createSurface: (targetWidth, targetHeight) => ({
        width: targetWidth,
        height: targetHeight,
        draw: () => {},
        toJpegBlob: async (quality: number) => {
          attempts.push({ targetWidth, targetHeight, quality });
          const simulatedBytes = Math.round(targetWidth * targetHeight * quality * 0.25);
          return new Blob([new Uint8Array(simulatedBytes)], { type: 'image/jpeg' });
        },
      }),
    }),
  };

  const result = await compressImageWithinLimit(inputFile, MAX_PAYMENT_PROOF_BYTES, mockDeps);
  assert.equal(result.wasCompressed, true);
  assert.equal(result.originalSize, 2_400_000);
  assert.ok(result.compressedSize <= MAX_PAYMENT_PROOF_BYTES, `Expected <= 512 KB, got ${result.compressedSize}`);
  assert.equal(result.file.name, 'bank_slip.jpg');
  assert.equal(result.file.type, 'image/jpeg');
  assert.ok(attempts.length >= 2, 'Expected iterative compression attempts');
});

test('compressImageWithinLimit preserves WEBP extension when compressed WEBP fits within 0.5 MB', async () => {
  const largeWebp = makeFakeFile(900_000, 'upi_proof.webp', 'image/webp');
  const webpDeps: ImageCompressionDeps = {
    loadImage: async () => ({
      width: 2200,
      height: 1600,
      createSurface: (targetWidth, targetHeight) => ({
        width: targetWidth,
        height: targetHeight,
        draw: () => {},
        toJpegBlob: async () => new Blob([new Uint8Array(300_000)], { type: 'image/jpeg' }),
        toBlob: async (mimeType: string) =>
          new Blob([new Uint8Array(210_000)], { type: mimeType }),
      }),
    }),
  };

  const compressedWebp = await compressImageWithinLimit(largeWebp, MAX_PAYMENT_PROOF_BYTES, webpDeps);
  assert.equal(compressedWebp.wasCompressed, true);
  assert.equal(compressedWebp.file.name, 'upi_proof.webp');
  assert.equal(compressedWebp.file.type, 'image/webp');
  assert.equal(compressedWebp.compressedSize, 210_000);
});

test('compressImageWithinLimit preserves original extension when <= 0.5 MB and converts large > 256 KB PNG when JPEG is smaller', async () => {
  const mediumPng = makeFakeFile(420_000, 'upi.png', 'image/png');
  const smallerDeps: ImageCompressionDeps = {
    loadImage: async () => ({
      width: 1080,
      height: 1920,
      createSurface: (targetWidth, targetHeight) => ({
        width: targetWidth,
        height: targetHeight,
        draw: () => {},
        toJpegBlob: async () => new Blob([new Uint8Array(180_000)], { type: 'image/jpeg' }),
      }),
    }),
  };

  const shrunk = await compressImageWithinLimit(mediumPng, MAX_PAYMENT_PROOF_BYTES, smallerDeps);
  assert.equal(shrunk.wasCompressed, true);
  assert.equal(shrunk.compressedSize, 180_000);
  assert.equal(shrunk.file.name, 'upi.jpg');
  assert.equal(shrunk.file.type, 'image/jpeg');

  const smallPng = makeFakeFile(180_000, 'badge.png', 'image/png');
  const keptPng = await compressImageWithinLimit(smallPng, MAX_PAYMENT_PROOF_BYTES, smallerDeps);
  assert.equal(keptPng.wasCompressed, false);
  assert.equal(keptPng.file.name, 'badge.png');
  assert.equal(keptPng.compressedSize, 180_000);

  const tinyJpg = makeFakeFile(95_000, 'already_small.jpg', 'image/jpeg');
  const keptJpg = await compressImageWithinLimit(tinyJpg, MAX_PAYMENT_PROOF_BYTES, smallerDeps);
  assert.equal(keptJpg.wasCompressed, false);
  assert.equal(keptJpg.file, tinyJpg);
  assert.equal(keptJpg.compressedSize, 95_000);
});

test('compressImageWithinLimit throws exact 0.5 MB error when image cannot fit within maxBytes', async () => {
  const hugeImg = makeFakeFile(5_000_000, 'uncompressible.png', 'image/png');
  const alwaysBigDeps: ImageCompressionDeps = {
    loadImage: async () => ({
      width: 4000,
      height: 3000,
      createSurface: (targetWidth, targetHeight) => ({
        width: targetWidth,
        height: targetHeight,
        draw: () => {},
        toJpegBlob: async () => new Blob([new Uint8Array(MAX_PAYMENT_PROOF_BYTES + 1024)], { type: 'image/jpeg' }),
      }),
    }),
  };

  await assert.rejects(
    () => compressImageWithinLimit(hugeImg, MAX_PAYMENT_PROOF_BYTES, alwaysBigDeps),
    (err: Error) => err.message === OVERSIZE_PAYMENT_PROOF_ERROR
  );
});

test('compressPdfWithinLimit optimizes oversized PDF losslessly via pdf-lib without rasterizing or dropping pages, and rejects uncompressible > 0.5 MB PDFs', async () => {
  const smallPdf = makeFakeFile(320_000, 'payment_receipt.pdf', 'application/pdf');
  const pdfResult = await compressPdfWithinLimit(smallPdf, MAX_PAYMENT_PROOF_BYTES);
  assert.equal(pdfResult.wasCompressed, false);
  assert.equal(pdfResult.file, smallPdf);
  assert.equal(pdfResult.compressedSize, 320_000);

  // Build a real 2-page PDF with bloated metadata & uncompressed object streams
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([400, 300]);
  p1.drawText('ABAS SATHI Receipt Signature Stamp', { x: 24, y: 200, size: 12, font });
  const p2 = doc.addPage([400, 300]);
  p2.drawText('Page 2 Transaction Verification', { x: 24, y: 200, size: 12, font });
  doc.setTitle('X'.repeat(4000));
  doc.setSubject('Y'.repeat(4000));
  const bloatedBytes = await doc.save({ useObjectStreams: false });
  const bloatedPdf = makeFakeFile(bloatedBytes, 'multi_page.pdf', 'application/pdf');

  // Force optimization with a tight maxBytes threshold slightly below bloatedBytes
  const tightLimit = bloatedBytes.byteLength - 500;
  const optimized = await compressPdfWithinLimit(bloatedPdf, tightLimit);
  assert.equal(optimized.wasCompressed, true);
  assert.ok(optimized.compressedSize <= tightLimit);
  assert.equal(optimized.file.type, 'application/pdf');

  // Verify optimized PDF keeps all 2 pages and real PDF structure (not converted to image or truncated)
  const reloaded = await PDFDocument.load(new Uint8Array(await optimized.file.arrayBuffer()));
  assert.equal(reloaded.getPageCount(), 2);

  // When PDF still exceeds limit even after pdf-lib compression, exact oversize error is thrown
  await assert.rejects(
    () => compressPdfWithinLimit(bloatedPdf, 128),
    (err: Error) => err.message === OVERSIZE_PAYMENT_PROOF_ERROR
  );

  const unsupported = makeFakeFile(1024, 'archive.zip', 'application/zip');
  await assert.rejects(
    () => compressAttachmentWithinLimit(unsupported, MAX_PAYMENT_PROOF_BYTES),
    /Only PDF, JPG, JPEG, PNG and WEBP attachments are supported/
  );
});
