/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PAYMENT_PROOF_BYTES,
  compressAttachmentWithinLimit,
  compressImageWithinLimit,
  compressPdfWithinLimit,
  formatFileSizeLabel,
  normalizeJpegFileName,
  resolveAttachmentKind,
  type ImageCompressionDeps,
} from './fileCompression';

function makeFakeFile(sizeBytes: number, name: string, type: string): File {
  const bytes = new Uint8Array(sizeBytes);
  const blob = new Blob([bytes], { type });
  if (typeof File !== 'undefined') {
    return new File([blob], name, { type });
  }
  return Object.assign(blob, { name, type, lastModified: Date.now() }) as unknown as File;
}

test('formatFileSizeLabel formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSizeLabel(512), '512 B');
  assert.equal(formatFileSizeLabel(2048), '2 KB');
  assert.equal(formatFileSizeLabel(1048576), '1.00 MB');
  assert.equal(formatFileSizeLabel(2621440), '2.50 MB');
});

test('normalizeJpegFileName converts non-JPEG extensions to .jpg and preserves .jpg/.jpeg', () => {
  assert.equal(normalizeJpegFileName('payment_screenshot.png'), 'payment_screenshot.jpg');
  assert.equal(normalizeJpegFileName('receipt.photo.webp'), 'receipt.photo.jpg');
  assert.equal(normalizeJpegFileName('slip.jpg'), 'slip.jpg');
  assert.equal(normalizeJpegFileName('slip.JPEG'), 'slip.JPEG');
  assert.equal(normalizeJpegFileName('scan'), 'scan.jpg');
});

test('resolveAttachmentKind identifies image, pdf, and unsupported files', () => {
  assert.equal(resolveAttachmentKind({ name: 'slip.png', type: 'image/png' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'slip.jpg', type: 'image/jpeg' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'photo.webp', type: '' }), 'image');
  assert.equal(resolveAttachmentKind({ name: 'receipt.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(resolveAttachmentKind({ name: 'receipt.pdf', type: '' }), 'pdf');
  assert.equal(resolveAttachmentKind({ name: 'notes.txt', type: 'text/plain' }), 'unsupported');
});

test('compressImageWithinLimit shrinks > 1 MB image iteratively until <= 1 MB JPEG', async () => {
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
          // First few high-res/high-quality attempts stay over 1 MB; smaller ones drop under 1 MB.
          const simulatedBytes = Math.round(targetWidth * targetHeight * quality * 0.65);
          return new Blob([new Uint8Array(simulatedBytes)], { type: 'image/jpeg' });
        },
      }),
    }),
  };

  const result = await compressImageWithinLimit(inputFile, MAX_PAYMENT_PROOF_BYTES, mockDeps);
  assert.equal(result.wasCompressed, true);
  assert.equal(result.originalSize, 2_400_000);
  assert.ok(result.compressedSize <= MAX_PAYMENT_PROOF_BYTES, `Expected <= 1 MB, got ${result.compressedSize}`);
  assert.equal(result.file.name, 'bank_slip.jpg');
  assert.equal(result.file.type, 'image/jpeg');
  assert.ok(attempts.length >= 2, 'Expected iterative compression attempts');
});

test('compressImageWithinLimit optimizes <= 1 MB PNG/JPEG when compressed JPEG is smaller, or keeps original otherwise', async () => {
  const smallPng = makeFakeFile(600_000, 'upi.png', 'image/png');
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

  const shrunk = await compressImageWithinLimit(smallPng, MAX_PAYMENT_PROOF_BYTES, smallerDeps);
  assert.equal(shrunk.wasCompressed, true);
  assert.equal(shrunk.compressedSize, 180_000);
  assert.equal(shrunk.file.name, 'upi.jpg');
  assert.equal(shrunk.file.type, 'image/jpeg');

  const tinyJpg = makeFakeFile(95_000, 'already_small.jpg', 'image/jpeg');
  const largerDeps: ImageCompressionDeps = {
    loadImage: async () => ({
      width: 800,
      height: 600,
      createSurface: (targetWidth, targetHeight) => ({
        width: targetWidth,
        height: targetHeight,
        draw: () => {},
        toJpegBlob: async () => new Blob([new Uint8Array(120_000)], { type: 'image/jpeg' }),
      }),
    }),
  };

  const kept = await compressImageWithinLimit(tinyJpg, MAX_PAYMENT_PROOF_BYTES, largerDeps);
  assert.equal(kept.wasCompressed, false);
  assert.equal(kept.file, tinyJpg);
  assert.equal(kept.compressedSize, 95_000);
});

test('compressImageWithinLimit throws clear error when image cannot fit within maxBytes', async () => {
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
    /Could not reduce "uncompressible\.png" within 1\.00 MB/
  );
});

test('compressPdfWithinLimit returns PDF unchanged when <= 1 MB and rejects unsupported attachments', async () => {
  const smallPdf = makeFakeFile(420_000, 'payment_receipt.pdf', 'application/pdf');
  const pdfResult = await compressPdfWithinLimit(smallPdf, MAX_PAYMENT_PROOF_BYTES);
  assert.equal(pdfResult.wasCompressed, false);
  assert.equal(pdfResult.file, smallPdf);
  assert.equal(pdfResult.compressedSize, 420_000);

  const viaDispatch = await compressAttachmentWithinLimit(smallPdf, MAX_PAYMENT_PROOF_BYTES);
  assert.equal(viaDispatch.file, smallPdf);

  const unsupported = makeFakeFile(1024, 'archive.zip', 'application/zip');
  await assert.rejects(
    () => compressAttachmentWithinLimit(unsupported, MAX_PAYMENT_PROOF_BYTES),
    /Only PDF, JPG and PNG attachments are supported/
  );
});
