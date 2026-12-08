/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BankAccountMaster,
  BillWiseDetails,
  FundInflowRegister,
  OwnerMaster,
  OwnershipHistory,
  PaymentMode,
  PropertyMaster,
} from '../types/database';
import {
  isExcludedAllocationStatus,
  roundMoney,
  toInvoiceAmount,
  type ComputedInvoiceOutstanding,
} from './invoiceOutstanding';

export interface AllocationSelectionInput {
  invoiceId: string;
  amount: number;
}

export interface PreviewBillAllocationRow {
  invoiceId: string;
  invoiceNumber: string;
  purpose: string;
  dueDate: string;
  propertyId: string;
  ownershipId: string;
  ownerId: string;
  invoiceAmount: number;
  previouslyPaid: number;
  outstandingBefore: number;
  allocatedAmount: number;
  outstandingAfter: number;
  allocationDate: string;
  remarks: string;
}

export interface RecordPaymentPreviewDraft {
  requestId: string;
  dateOfReceived: string;
  propertyId: string;
  flatNo: string;
  ownershipId: string;
  ownerId: string;
  ownerName: string;
  receivedAmount: number;
  receivedMode: PaymentMode;
  receivedReference: string;
  bankAccountId: string;
  bankAccountLabel: string;
  unallocatedAmount: number;
  totalAllocatedAmount: number;
  remarks: string;
  fileReferenceLabel: string;
  allocations: PreviewBillAllocationRow[];
}

export type RecordPaymentPreviewValidation =
  | { ok: true; draft: RecordPaymentPreviewDraft }
  | { ok: false; error: string };

const ALLOWED_MODES = new Set<PaymentMode>(['UPI', 'NEFT', 'IMPS', 'Cheque', 'Cash', 'Card']);

function normId(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

export function isValidIsoDateString(value: string): boolean {
  const clean = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/**
 * Computes total previously confirmed allocations per InvoiceID from Bill Wise Details,
 * strictly excluding cancelled/reversed allocation rows, non-confirmed receipts, and
 * optionally excluding a specific Transaction_ID.
 */
export function computePreviouslyPaidByInvoiceId(
  billAllocations: BillWiseDetails[],
  receipts: FundInflowRegister[] = [],
  excludeTransactionId?: string
): Map<string, number> {
  const receiptStatusByTxn = new Map<string, string>();
  for (const r of receipts || []) {
    const txn = normId(r.Transaction_ID);
    if (!txn) continue;
    receiptStatusByTxn.set(txn, String(r.Receipt_Status || (r as any).Status || '').trim().toLowerCase());
  }

  const excludedTxn = normId(excludeTransactionId);
  const totals = new Map<string, number>();

  for (const row of billAllocations || []) {
    if (isExcludedAllocationStatus(row as any)) continue;
    const txn = normId(row.Transaction_ID);
    if (excludedTxn && txn === excludedTxn) continue;
    if (txn && receiptStatusByTxn.has(txn) && receiptStatusByTxn.get(txn) !== 'confirmed') {
      continue;
    }

    const invoiceId = normId(row.InvoiceID);
    if (!invoiceId) continue;
    const allocated = Math.max(0, toInvoiceAmount(row.Allocated_Amount));
    if (!Number.isFinite(allocated) || allocated <= 0) continue;
    totals.set(invoiceId, roundMoney((totals.get(invoiceId) || 0) + allocated));
  }

  return totals;
}

/**
 * FIFO-distributes a received amount across selected invoices capped at each invoice's Outstanding_Before.
 */
export function autoAllocateAmountAcrossInvoices(
  receivedAmount: number,
  selectedInvoices: ComputedInvoiceOutstanding[],
  previouslyPaidByInvoice?: Map<string, number>
): Record<string, number> {
  let remaining = Math.max(0, roundMoney(toInvoiceAmount(receivedAmount)));
  const result: Record<string, number> = {};

  for (const inv of selectedInvoices) {
    const invAmount = Math.max(0, roundMoney(toInvoiceAmount(inv.Net_Charge_Amount)));
    const prevPaid = previouslyPaidByInvoice
      ? Math.max(0, roundMoney(previouslyPaidByInvoice.get(normId(inv.InvoiceID)) || 0))
      : Math.max(0, roundMoney(toInvoiceAmount(inv.Allocated_Amount_Total)));
    const outstandingBefore = Math.max(0, roundMoney(invAmount - prevPaid));
    const alloc = remaining > 0 ? Math.min(remaining, outstandingBefore) : 0;
    result[inv.InvoiceID] = roundMoney(alloc);
    remaining = Math.max(0, roundMoney(remaining - alloc));
  }

  return result;
}

export interface BuildPreviewParams {
  requestId: string;
  dateOfReceived: string;
  property: PropertyMaster | undefined;
  ownership: OwnershipHistory | undefined;
  requestedOwnershipId?: string;
  owner: OwnerMaster | undefined;
  receivedAmount: number;
  mode: PaymentMode;
  reference: string;
  bankAccount: BankAccountMaster | undefined;
  activeBankAccountsCount: number;
  remarks: string;
  fileReferenceLabel: string;
  selectedInvoices: ComputedInvoiceOutstanding[];
  allocationAmountsByInvoiceId: Record<string, number>;
  previouslyPaidByInvoice: Map<string, number>;
}

export function buildRecordPaymentPreviewDraft(params: BuildPreviewParams): RecordPaymentPreviewValidation {
  if (!params.property?.PropertyID) {
    return { ok: false, error: 'Selected PropertyID does not exist in Property Master.' };
  }
  const requestedOwnId = String(params.requestedOwnershipId ?? '').trim();
  if (params.requestedOwnershipId !== undefined && !requestedOwnId) {
    return { ok: false, error: 'Please select a valid Ownership_ID from Ownership History.' };
  }
  if (!params.ownership?.Ownership_ID || !params.ownership?.OwnerID) {
    return {
      ok: false,
      error: requestedOwnId
        ? `Ownership_ID ${requestedOwnId} does not exist in Ownership History.`
        : 'Ownership History record for this flat is missing.',
    };
  }
  if (requestedOwnId && normId(params.ownership.Ownership_ID) !== normId(requestedOwnId)) {
    return {
      ok: false,
      error: `Selected Ownership_ID (${requestedOwnId}) does not match Ownership History record (${params.ownership.Ownership_ID}).`,
    };
  }
  if (normId(params.ownership.PropertyID) !== normId(params.property.PropertyID)) {
    return {
      ok: false,
      error: `Ownership_ID ${params.ownership.Ownership_ID} does not belong to PropertyID ${params.property.PropertyID}.`,
    };
  }
  if (!isValidIsoDateString(params.dateOfReceived)) {
    return { ok: false, error: 'Please enter a valid Date of Received.' };
  }
  const amount = roundMoney(toInvoiceAmount(params.receivedAmount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Received amount must be greater than zero.' };
  }
  if (!ALLOWED_MODES.has(params.mode)) {
    return { ok: false, error: 'Please select a valid payment mode.' };
  }
  const cleanRef = String(params.reference || '').trim();
  if (params.mode !== 'Cash' && !cleanRef) {
    return { ok: false, error: 'Payment reference / UTR / cheque number is required for non-cash payments.' };
  }
  if (params.activeBankAccountsCount > 0 && !params.bankAccount?.BankAccount_ID) {
    return { ok: false, error: 'Please select a valid active Bank Account.' };
  }

  const cleanRemarks = String(params.remarks || '').trim();
  const seenInvoices = new Set<string>();
  const allocationRows: PreviewBillAllocationRow[] = [];
  let totalAllocated = 0;

  for (const inv of params.selectedInvoices) {
    const key = normId(inv.InvoiceID);
    if (!key || seenInvoices.has(key)) continue;
    seenInvoices.add(key);

    if (normId(inv.PropertyID) !== normId(params.property.PropertyID)) {
      return { ok: false, error: `Invoice ${inv.Invoice_Number || inv.InvoiceID} does not belong to Flat ${params.property.Flat_No}.` };
    }

    const invoiceAmount = Math.max(0, roundMoney(toInvoiceAmount(inv.Net_Charge_Amount)));
    const previouslyPaid = Math.max(
      0,
      roundMoney(params.previouslyPaidByInvoice.get(key) ?? toInvoiceAmount(inv.Allocated_Amount_Total))
    );
    const outstandingBefore = Math.max(0, roundMoney(invoiceAmount - previouslyPaid));
    const requestedAlloc = roundMoney(toInvoiceAmount(params.allocationAmountsByInvoiceId[inv.InvoiceID] ?? 0));

    if (!Number.isFinite(requestedAlloc) || requestedAlloc < 0) {
      return { ok: false, error: `Invalid allocation amount for invoice ${inv.Invoice_Number}.` };
    }
    if (requestedAlloc === 0) continue;
    if (requestedAlloc > outstandingBefore + 0.005) {
      return {
        ok: false,
        error: `Allocated amount (₹${requestedAlloc.toFixed(2)}) exceeds outstanding balance (₹${outstandingBefore.toFixed(2)}) for ${inv.Invoice_Number}.`,
      };
    }

    const alloc = Math.min(requestedAlloc, outstandingBefore);
    const outstandingAfter = Math.max(0, roundMoney(outstandingBefore - alloc));
    totalAllocated = roundMoney(totalAllocated + alloc);

    allocationRows.push({
      invoiceId: inv.InvoiceID,
      invoiceNumber: inv.Invoice_Number || inv.InvoiceID,
      purpose: String(inv.Purpose || ''),
      dueDate: String(inv.Due_Date || ''),
      propertyId: inv.PropertyID || params.property.PropertyID,
      ownershipId: inv.Ownership_ID || params.ownership.Ownership_ID,
      ownerId: inv.OwnerID || params.ownership.OwnerID,
      invoiceAmount,
      previouslyPaid,
      outstandingBefore,
      allocatedAmount: alloc,
      outstandingAfter,
      allocationDate: params.dateOfReceived,
      remarks: cleanRemarks,
    });
  }

  if (totalAllocated > amount + 0.005) {
    return {
      ok: false,
      error: `Total allocated amount (₹${totalAllocated.toFixed(2)}) cannot exceed Received Amount (₹${amount.toFixed(2)}).`,
    };
  }

  const clampedAllocated = Math.min(totalAllocated, amount);
  const unallocatedAmount = Math.max(0, roundMoney(amount - clampedAllocated));

  return {
    ok: true,
    draft: {
      requestId: params.requestId,
      dateOfReceived: params.dateOfReceived,
      propertyId: params.property.PropertyID,
      flatNo: String(params.property.Flat_No || params.property.PropertyID),
      ownershipId: params.ownership.Ownership_ID,
      ownerId: params.ownership.OwnerID,
      ownerName: String(params.owner?.Owner_Name || params.ownership.OwnerID),
      receivedAmount: amount,
      receivedMode: params.mode,
      receivedReference: cleanRef,
      bankAccountId: String(params.bankAccount?.BankAccount_ID || ''),
      bankAccountLabel: params.bankAccount
        ? `${params.bankAccount.Bank_Name} (${params.bankAccount.BankAccount_ID})`
        : '—',
      unallocatedAmount,
      totalAllocatedAmount: clampedAllocated,
      remarks: cleanRemarks,
      fileReferenceLabel: String(params.fileReferenceLabel || '').trim(),
      allocations: allocationRows,
    },
  };
}
