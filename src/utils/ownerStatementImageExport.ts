/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { toCanvas, toPng } from 'html-to-image';
import { formatDateDisplay, formatMonthYearDisplay } from './dateFormat';
import {
  extractBillPeriodMonthKey,
  OwnerStatementInvoiceDetail,
  OwnerStatementOwnershipBlock,
} from './reportHelpers';

export interface OwnerStatementPageChunk {
  block: OwnerStatementOwnershipBlock;
  invoices: OwnerStatementInvoiceDetail[];
  isContinuation: boolean;
  isFinalChunkOfBlock: boolean;
}

export interface OwnerStatementRenderedPage {
  pageNumber: number;
  totalPages: number;
  chunks: OwnerStatementPageChunk[];
  showGrandTotal: boolean;
}

const FIRST_PAGE_CAPACITY_UNITS = 25;
const NEXT_PAGE_CAPACITY_UNITS = 31;
const BLOCK_HEADER_UNITS = 3.2;
const TABLE_HEADER_UNITS = 1.4;
const BLOCK_FOOTER_UNITS = 1.4;
const GRAND_TOTAL_UNITS = 2.6;
const INVOICE_ROW_UNITS = 1.05;

export function formatStatementBillingPeriod(fromRaw: unknown, toRaw: unknown): string {
  const fromStr = String(fromRaw || '').trim();
  const toStr = String(toRaw || '').trim();
  if (!fromStr && !toStr) return '—';
  const fromFormatted = fromStr ? formatDateDisplay(fromStr, fromStr) : '';
  const toFormatted = toStr ? formatDateDisplay(toStr, toStr) : '';
  if (fromFormatted && toFormatted && fromFormatted !== toFormatted) {
    return `${fromFormatted} to ${toFormatted}`;
  }
  const monthKey = extractBillPeriodMonthKey(fromStr || toStr);
  if (monthKey) {
    return formatMonthYearDisplay(monthKey, fromFormatted || toFormatted);
  }
  return fromFormatted || toFormatted || '—';
}

/**
 * Splits Ownership_ID blocks and their invoice tables into clean multi-page A4 slices
 * so rows/columns never overflow or get clipped in PNG exports or printed pages.
 */
export function paginateOwnerStatementBlocks(
  blocks: OwnerStatementOwnershipBlock[]
): OwnerStatementRenderedPage[] {
  if (!blocks || blocks.length === 0) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        chunks: [],
        showGrandTotal: true,
      },
    ];
  }

  const rawPages: Array<{ chunks: OwnerStatementPageChunk[] }> = [{ chunks: [] }];
  let currentPageIndex = 0;
  let usedUnits = 0;

  const pageCapacity = (pageIdx: number) =>
    pageIdx === 0 ? FIRST_PAGE_CAPACITY_UNITS : NEXT_PAGE_CAPACITY_UNITS;

  const startNewPage = () => {
    rawPages.push({ chunks: [] });
    currentPageIndex += 1;
    usedUnits = 0;
  };

  blocks.forEach((block) => {
    const invoices = block.invoices || [];
    if (invoices.length === 0) {
      const needed = BLOCK_HEADER_UNITS + 1.5;
      if (usedUnits > 0 && usedUnits + needed > pageCapacity(currentPageIndex)) {
        startNewPage();
      }
      rawPages[currentPageIndex].chunks.push({
        block,
        invoices: [],
        isContinuation: false,
        isFinalChunkOfBlock: true,
      });
      usedUnits += needed;
      return;
    }

    let cursor = 0;
    let isContinuation = false;

    while (cursor < invoices.length) {
      const cap = pageCapacity(currentPageIndex);
      const minNeeded = BLOCK_HEADER_UNITS + TABLE_HEADER_UNITS + INVOICE_ROW_UNITS;
      if (usedUnits > 0 && usedUnits + minNeeded > cap) {
        startNewPage();
      }

      const activeCap = pageCapacity(currentPageIndex);
      const headerOverhead = BLOCK_HEADER_UNITS + TABLE_HEADER_UNITS;
      const availableForRows = Math.max(
        INVOICE_ROW_UNITS,
        activeCap - usedUnits - headerOverhead - BLOCK_FOOTER_UNITS
      );
      const maxRowsHere = Math.max(1, Math.floor(availableForRows / INVOICE_ROW_UNITS));
      const sliceEnd = Math.min(invoices.length, cursor + maxRowsHere);
      const chunkInvoices = invoices.slice(cursor, sliceEnd);
      const isFinalChunkOfBlock = sliceEnd >= invoices.length;

      rawPages[currentPageIndex].chunks.push({
        block,
        invoices: chunkInvoices,
        isContinuation,
        isFinalChunkOfBlock,
      });

      usedUnits +=
        headerOverhead +
        chunkInvoices.length * INVOICE_ROW_UNITS +
        (isFinalChunkOfBlock ? BLOCK_FOOTER_UNITS : 0) +
        0.5;

      cursor = sliceEnd;
      isContinuation = true;

      if (cursor < invoices.length) {
        startNewPage();
      }
    }
  });

  if (usedUnits + GRAND_TOTAL_UNITS > pageCapacity(currentPageIndex) && rawPages[currentPageIndex].chunks.length > 0) {
    startNewPage();
  }

  const totalPages = rawPages.length;
  return rawPages.map((p, idx) => ({
    pageNumber: idx + 1,
    totalPages,
    chunks: p.chunks,
    showGrandTotal: idx === totalPages - 1,
  }));
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1500);
}

const CAPTURE_ROOT_STYLE_RESET: Record<string, string> = {
  margin: '0',
  marginTop: '0',
  marginRight: '0',
  marginBottom: '0',
  marginLeft: '0',
  transform: 'none',
  boxShadow: 'none',
  zoom: '1',
};

async function waitForDocumentFontsReady() {
  try {
    if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
      await (document as any).fonts.ready;
    }
  } catch {
    // Ignore font readiness failures
  }
}

async function captureElementToCanvas(
  element: HTMLElement,
  pixelRatio = 2,
  minWidth = 794
): Promise<HTMLCanvasElement> {
  await waitForDocumentFontsReady();
  const width = Math.max(element.offsetWidth || 0, element.scrollWidth || 0, minWidth);
  const height = Math.max(element.offsetHeight || 0, element.scrollHeight || 0);
  const baseOptions = {
    backgroundColor: '#ffffff',
    pixelRatio,
    width,
    height,
    cacheBust: true,
    style: CAPTURE_ROOT_STYLE_RESET,
  };
  try {
    return await toCanvas(element, baseOptions);
  } catch {
    // Fallback if cross-origin Google Fonts CSS rules throw SecurityError in browser
    return await toCanvas(element, { ...baseOptions, skipFonts: true });
  }
}

async function captureElementToPngDataUrl(
  element: HTMLElement,
  pixelRatio = 2,
  minWidth = 794
): Promise<string> {
  await waitForDocumentFontsReady();
  const width = Math.max(element.offsetWidth || 0, element.scrollWidth || 0, minWidth);
  const height = Math.max(element.offsetHeight || 0, element.scrollHeight || 0);
  const baseOptions = {
    backgroundColor: '#ffffff',
    pixelRatio,
    width,
    height,
    cacheBust: true,
    style: CAPTURE_ROOT_STYLE_RESET,
  };
  try {
    return await toPng(element, baseOptions);
  } catch {
    return await toPng(element, { ...baseOptions, skipFonts: true });
  }
}

export async function exportReportPagesAsPng(params: {
  pageElements: HTMLElement[];
  fileBaseName: string;
  mode?: 'combined' | 'separate';
  pixelRatio?: number;
  minWidth?: number;
  outerPaddingPx?: number;
}): Promise<{ downloadedCount: number; modeUsed: 'combined' | 'separate' }> {
  const {
    pageElements,
    fileBaseName,
    mode = 'combined',
    pixelRatio = 2,
    minWidth = 794,
    outerPaddingPx = 0,
  } = params;
  const validElements = (pageElements || []).filter(Boolean);
  if (validElements.length === 0) {
    throw new Error('No printable report pages available to export.');
  }

  if (validElements.length === 1) {
    if (outerPaddingPx > 0) {
      const sheetCanvas = await captureElementToCanvas(validElements[0], pixelRatio, minWidth);
      if (sheetCanvas.width > 0 && sheetCanvas.height > 0) {
        const pad = Math.round(outerPaddingPx * pixelRatio);
        const framed = document.createElement('canvas');
        framed.width = sheetCanvas.width + pad * 2;
        framed.height = sheetCanvas.height + pad * 2;
        const ctx = framed.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, framed.width, framed.height);
          ctx.drawImage(sheetCanvas, pad, pad);
          const blob = await new Promise<Blob>((resolve, reject) => {
            framed.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png', 1.0);
          });
          triggerBlobDownload(blob, `${fileBaseName}.png`);
          return { downloadedCount: 1, modeUsed: 'combined' };
        }
      }
    }
    const dataUrl = await captureElementToPngDataUrl(validElements[0], pixelRatio, minWidth);
    const blob = await dataUrlToBlob(dataUrl);
    triggerBlobDownload(blob, `${fileBaseName}.png`);
    return { downloadedCount: 1, modeUsed: 'combined' };
  }

  if (mode === 'combined') {
    const canvases: HTMLCanvasElement[] = [];
    for (const el of validElements) {
      canvases.push(await captureElementToCanvas(el, pixelRatio, minWidth));
    }
    const gapPx = Math.round(16 * pixelRatio);
    const maxWidth = Math.max(...canvases.map((c) => c.width));
    const totalHeight = canvases.reduce((sum, c, idx) => sum + c.height + (idx > 0 ? gapPx : 0), 0);

    // Stay safely within mobile & desktop GPU canvas limits (~16384px)
    if (totalHeight <= 14500 && maxWidth <= 8192) {
      const merged = document.createElement('canvas');
      merged.width = maxWidth;
      merged.height = totalHeight;
      const ctx = merged.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(0, 0, maxWidth, totalHeight);
        let y = 0;
        canvases.forEach((c) => {
          const x = Math.round((maxWidth - c.width) / 2);
          ctx.drawImage(c, x, y);
          y += c.height + gapPx;
        });
        const blob = await new Promise<Blob>((resolve, reject) => {
          merged.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))), 'image/png', 1.0);
        });
        triggerBlobDownload(blob, `${fileBaseName}.png`);
        return { downloadedCount: 1, modeUsed: 'combined' };
      }
    }
  }

  // Separate PNG per page (explicit choice or safe fallback for very long reports)
  for (let i = 0; i < validElements.length; i++) {
    const dataUrl = await captureElementToPngDataUrl(validElements[i], pixelRatio);
    const blob = await dataUrlToBlob(dataUrl);
    triggerBlobDownload(blob, `${fileBaseName}_Page_${i + 1}_of_${validElements.length}.png`);
    if (i < validElements.length - 1) {
      await new Promise((r) => window.setTimeout(r, 220));
    }
  }
  return { downloadedCount: validElements.length, modeUsed: 'separate' };
}
