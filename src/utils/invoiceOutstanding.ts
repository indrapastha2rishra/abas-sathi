/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BillWiseDetails, FundInflowRegister, InvoiceRegister } from '../types/database';
import { toReportDateKey } from './reportHelpers';

export const EXCLUDED_INVOICE_STATUSES = new Set([
  'cancelled',
  'canceled',
  'draft',
  'pending_approval',
  'pending approval',
]);

export const EXCLUDED_ALLOCATION_STATUSES = new Set([
  'cancelled',
  'canceled',
  'rejected',
  'void',
  'reversed',
]);

export function roundMoney(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

export function isExcludedInvoiceStatus(status: unknown): boolean {
  return EXCLUDED_INVOICE_STATUSES.has(String(status ?? '').trim().toLowerCase());
}

const EXCEL_ERROR_TOKENS = new Set([
  '#N/A',
  '#VALUE!',
  '#REF!',
  '#NAME?',
]);

const isExcelErrorToken = (val: string): boolean => EXCEL_ERROR_TOKENS.has(val);

export function isLegacyUnallocatedAdvanceRow(
  row: {
    InvoiceID?: unknown;
    Invoice_ID?: unknown;
    Invoice_Number?: unknown;
    Invoice_No?: unknown;
    Invoice_Amount?: unknown;
  } | null | undefined
): boolean {
  if (!row) return false;
  const invId = String(row.InvoiceID ?? row.Invoice_ID ?? '').trim().toUpperCase();
  const invNum = String(row.Invoice_Number ?? row.Invoice_No ?? '').trim().toUpperCase();
  const invAmt = String(row.Invoice_Amount ?? '').trim().toUpperCase();
  if (invId === 'UNALLOCATED_ADVANCE' || invNum === 'UNALLOCATED_ADVANCE') return true;
  const invIdErr = isExcelErrorToken(invId);
  const invNumErr = isExcelErrorToken(invNum);
  const hasValidInvId = Boolean(invId) && !invIdErr;
  const hasValidInvNum = Boolean(invNum) && !invNumErr;
  if (!hasValidInvId && !hasValidInvNum) {
    if (invIdErr || invNumErr || isExcelErrorToken(invAmt)) return true;
  }
  return false;
}

export function isExcludedAllocationStatus(
  row: {
    Allocation_Status?: unknown;
    Status?: unknown;
    InvoiceID?: unknown;
    Invoice_ID?: unknown;
    Invoice_Number?: unknown;
    Invoice_No?: unknown;
    Invoice_Amount?: unknown;
  } | null | undefined
): boolean {
  const status = String(row?.Allocation_Status || row?.Status || '').trim().toLowerCase();
  if (status && EXCLUDED_ALLOCATION_STATUSES.has(status)) return true;
  return isLegacyUnallocatedAdvanceRow(row);
}

export function isConfirmedReceipt(receipt: { Receipt_Status?: unknown; Status?: unknown } | null | undefined): boolean {
  return String(receipt?.Receipt_Status || receipt?.Status || '').trim().toLowerCase() === 'confirmed';
}

export function isPaidExpense(expense: { Expense_Status?: unknown; Status?: unknown } | null | undefined): boolean {
  return String(expense?.Expense_Status || expense?.Status || '').trim().toLowerCase() === 'paid';
}

export interface ComputedInvoiceOutstanding extends InvoiceRegister {
  Allocated_Amount_Total: number;
  Calculated_Outstanding: number;
}

export function toInvoiceAmount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = String(value ?? '').replace(/[^0-9.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Calculates invoice-wise Outstanding Bills using:
 *   Outstanding Bills = Net_Charge_Amount (Invoice_Register) - SUM(Allocated_Amount from Bill Wise Details by InvoiceID)
 * Multiple payment allocations for the same InvoiceID are summed and deducted from Net_Charge_Amount.
 * Allocations tied to a known non-confirmed receipt (e.g., Pending Verification, Cancelled, Rejected, Bounced)
 * or legacy UNALLOCATED_ADVANCE / #N/A placeholder rows are excluded.
 */
export function computeInvoiceOutstandingBills(
  invoices: InvoiceRegister[],
  billAllocations: BillWiseDetails[],
  receipts: FundInflowRegister[] = [],
  now: Date = new Date()
): ComputedInvoiceOutstanding[] {
  const receiptStatusByTxnId = new Map<string, string>();
  const receiptStatusByReceiptNo = new Map<string, string>();
  (receipts || []).forEach((rec) => {
    const status = String(rec.Receipt_Status || (rec as any).Status || '').trim().toLowerCase();
    const txnId = String(rec.Transaction_ID || (rec as any).TransactionID || (rec as any).Txn_ID || '').trim().toUpperCase();
    if (txnId) {
      const existing = receiptStatusByTxnId.get(txnId);
      if (existing !== 'confirmed' || status === 'confirmed') {
        receiptStatusByTxnId.set(txnId, status);
      }
    }
    const recNo = String(rec.Receipt_Number || (rec as any).Receipt_No || (rec as any).ReceiptNo || '').trim().toUpperCase();
    if (recNo) {
      const existing = receiptStatusByReceiptNo.get(recNo);
      if (existing !== 'confirmed' || status === 'confirmed') {
        receiptStatusByReceiptNo.set(recNo, status);
      }
    }
  });

  const canonicalInvoiceIdByUpper = new Map<string, string>();
  const invoiceIdByNumberUpper = new Map<string, string>();
  (invoices || []).forEach((inv) => {
    const id = String(inv.InvoiceID || (inv as any).Invoice_ID || '').trim();
    const num = String(inv.Invoice_Number || (inv as any).Invoice_No || '').trim();
    if (id && !isExcelErrorToken(id.toUpperCase())) canonicalInvoiceIdByUpper.set(id.toUpperCase(), id);
    if (id && num && !isExcelErrorToken(num.toUpperCase())) invoiceIdByNumberUpper.set(num.toUpperCase(), id);
  });

  const allocatedByInvoiceId = new Map<string, number>();
  (billAllocations || []).forEach((row) => {
    if (isExcludedAllocationStatus(row as any)) return;
    const txnId = String(
      row.Transaction_ID || (row as any).TransactionID || (row as any).Txn_ID || (row as any).Receipt_Transaction_ID || ''
    ).trim().toUpperCase();
    if (txnId) {
      const knownStatus = receiptStatusByTxnId.has(txnId)
        ? receiptStatusByTxnId.get(txnId)
        : receiptStatusByReceiptNo.has(txnId)
          ? receiptStatusByReceiptNo.get(txnId)
          : undefined;
      if (knownStatus !== undefined && knownStatus !== 'confirmed') return;
    }

    const rawInvIdRaw = String(row.InvoiceID || (row as any).Invoice_ID || '').trim();
    const rawInvNumRaw = String(row.Invoice_Number || (row as any).Invoice_No || '').trim();
    const rawInvoiceId = isExcelErrorToken(rawInvIdRaw.toUpperCase()) ? '' : rawInvIdRaw;
    const rawInvoiceNum = isExcelErrorToken(rawInvNumRaw.toUpperCase()) ? '' : rawInvNumRaw;
    const invoiceId =
      (rawInvoiceId ? canonicalInvoiceIdByUpper.get(rawInvoiceId.toUpperCase()) : undefined) ||
      (rawInvoiceNum ? invoiceIdByNumberUpper.get(rawInvoiceNum.toUpperCase()) : undefined) ||
      (rawInvoiceId ? invoiceIdByNumberUpper.get(rawInvoiceId.toUpperCase()) : undefined) ||
      (rawInvoiceNum ? canonicalInvoiceIdByUpper.get(rawInvoiceNum.toUpperCase()) : undefined) ||
      rawInvoiceId;
    if (!invoiceId || isLegacyUnallocatedAdvanceRow({ InvoiceID: invoiceId })) return;
    const allocated = Math.max(
      0,
      toInvoiceAmount(
        row.Allocated_Amount ?? (row as any).Allocation_Amount ?? (row as any).Allocated_Amt ?? (row as any).Allocation_Amt
      )
    );
    if (!Number.isFinite(allocated) || allocated <= 0) return;

    allocatedByInvoiceId.set(
      invoiceId,
      roundMoney((allocatedByInvoiceId.get(invoiceId) || 0) + allocated)
    );
  });

  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  return (invoices || []).map((inv) => {
    const rawStatus = String(inv.Invoice_Status || '').trim();
    const invoiceId = String(inv.InvoiceID || '').trim();
    const netCharge = Math.max(0, roundMoney(toInvoiceAmount(inv.Net_Charge_Amount)));
    const totalAllocated = Math.max(0, roundMoney(allocatedByInvoiceId.get(invoiceId) || 0));

    if (isExcludedInvoiceStatus(rawStatus)) {
      return {
        ...inv,
        Net_Charge_Amount: netCharge,
        Paid_Amount: 0,
        Outstanding_Amount: 0,
        Allocated_Amount_Total: totalAllocated,
        Calculated_Outstanding: 0,
      };
    }

    const outstanding = Math.max(0, roundMoney(netCharge - totalAllocated));
    const paid = Math.min(netCharge, totalAllocated);
    const dueDate = toReportDateKey(inv.Due_Date);
    const derivedStatus: InvoiceRegister['Invoice_Status'] =
      outstanding <= 0
        ? 'Paid'
        : paid > 0
          ? 'Partially Paid'
          : dueDate && dueDate < todayKey
            ? 'Overdue'
            : 'Unpaid';

    return {
      ...inv,
      Net_Charge_Amount: netCharge,
      Paid_Amount: paid,
      Outstanding_Amount: outstanding,
      Allocated_Amount_Total: totalAllocated,
      Calculated_Outstanding: outstanding,
      Invoice_Status: derivedStatus,
    };
  });
}
