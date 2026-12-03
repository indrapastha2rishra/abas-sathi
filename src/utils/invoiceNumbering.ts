/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { toReportDateKey } from './reportHelpers';

export const DEFAULT_INVOICE_PURPOSE_CODES: Record<string, string> = {
  Maintenance: 'MNT',
  Electricity: 'ELE',
  'Festival Fund': 'FST',
  'Water Charges': 'WTR',
  'Other Charges': 'OTH',
};

function normalizePurposeLookupKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Resolves an Invoice Purpose string to a 3-letter Purpose Code using a
 * configurable mapping table (defaulting to Maintenance->MNT, Electricity->ELE,
 * Festival Fund->FST, Water Charges->WTR, Other Charges->OTH).
 */
export function resolveInvoicePurposeCode(
  purpose: unknown,
  customMap?: Record<string, string>
): string {
  const mergedMap: Record<string, string> = {
    ...DEFAULT_INVOICE_PURPOSE_CODES,
    ...(customMap || {}),
  };

  const raw = String(purpose ?? '').trim();
  const normalized = normalizePurposeLookupKey(raw);
  if (!normalized) return mergedMap['Other Charges'] || 'OTH';

  for (const [label, code] of Object.entries(mergedMap)) {
    if (normalizePurposeLookupKey(label) === normalized) {
      return String(code).trim().toUpperCase() || 'OTH';
    }
  }

  // Fallback keyword matching for common Rate Master purpose naming variants
  if (normalized.includes('electric')) return mergedMap.Electricity || 'ELE';
  if (normalized.includes('maint')) return mergedMap.Maintenance || 'MNT';
  if (normalized.includes('festival') || normalized.includes('puja')) {
    return mergedMap['Festival Fund'] || 'FST';
  }
  if (normalized.includes('water')) return mergedMap['Water Charges'] || 'WTR';

  return mergedMap['Other Charges'] || 'OTH';
}

/**
 * Derives the Indian Financial Year short code (e.g. "26-27") strictly from the
 * Invoice Billing Date (April 1 to March 31). Never uses current calendar year.
 */
export function getIndianFinancialYearCodeFromBillingDate(billingDate: unknown): string {
  const isoDate = toReportDateKey(billingDate);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error('Valid Billing Date (YYYY-MM-DD) is required to determine Financial Year.');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    throw new Error('Valid Billing Date (YYYY-MM-DD) is required to determine Financial Year.');
  }

  const fyStartYear = month >= 4 ? year : year - 1;
  const fyEndYear = fyStartYear + 1;
  const startShort = String(((fyStartYear % 100) + 100) % 100).padStart(2, '0');
  const endShort = String(((fyEndYear % 100) + 100) % 100).padStart(2, '0');
  return `${startShort}-${endShort}`;
}

export function buildInvoiceNumberPrefix(params: {
  societyCode: string;
  purpose: string;
  billingDate: string;
  customPurposeMap?: Record<string, string>;
}): string {
  const societyCode = String(params.societyCode ?? '').trim().toUpperCase();
  if (!societyCode) {
    throw new Error('Society Code is required to generate Invoice Number.');
  }
  const purposeCode = resolveInvoicePurposeCode(params.purpose, params.customPurposeMap);
  const fyCode = getIndianFinancialYearCodeFromBillingDate(params.billingDate);
  return `${societyCode}/${purposeCode}/${fyCode}`;
}

export function extractMaxInvoiceSerialForPrefix(
  existingInvoices: Array<{ Invoice_Number?: unknown }>,
  prefix: string
): number {
  const targetPrefix = `${String(prefix || '').trim().toUpperCase()}/`;
  let maxSerial = 0;

  (existingInvoices || []).forEach((inv) => {
    const num = String(inv?.Invoice_Number ?? '').trim().toUpperCase();
    if (!num.startsWith(targetPrefix)) return;
    const suffix = num.slice(targetPrefix.length).trim();
    if (!/^\d+$/.test(suffix)) return;
    const parsed = parseInt(suffix, 10);
    if (Number.isFinite(parsed) && parsed > maxSerial) {
      maxSerial = parsed;
    }
  });

  return maxSerial;
}

export function formatInvoiceSerial(serial: number): string {
  const safe = Number.isFinite(serial) && serial > 0 ? Math.floor(serial) : 1;
  return String(safe).padStart(4, '0');
}

export function generateNextFormattedInvoiceNumber(params: {
  existingInvoices: Array<{ Invoice_Number?: unknown }>;
  societyCode: string;
  purpose: string;
  billingDate: string;
  customPurposeMap?: Record<string, string>;
}): string {
  const prefix = buildInvoiceNumberPrefix({
    societyCode: params.societyCode,
    purpose: params.purpose,
    billingDate: params.billingDate,
    customPurposeMap: params.customPurposeMap,
  });
  // Scan all invoices (including Cancelled) so cancelled numbers are never reused.
  const nextSerial = extractMaxInvoiceSerialForPrefix(params.existingInvoices, prefix) + 1;
  return `${prefix}/${formatInvoiceSerial(nextSerial)}`;
}
