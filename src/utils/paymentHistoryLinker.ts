/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
} from '../types/database';
import {
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  roundMoney,
  toInvoiceAmount,
} from './invoiceOutstanding';
import { matchesFinancialYearAndMonth } from './registerPeriodFilter';
import { toReportDateKey } from './reportHelpers';

const normUpper = (value: unknown): string => String(value ?? '').trim().toUpperCase();
const normLower = (value: unknown): string => String(value ?? '').trim().toLowerCase();

export interface LinkedBillAllocation {
  allocation: BillWiseDetails;
  allocationId: string;
  transactionId: string;
  receipt: FundInflowRegister | null;
  invoice: InvoiceRegister | null;
  receiptNumber: string;
  receiptDate: string;
  receiptMode: string;
  receiptReference: string;
  receiptStatus: string;
  propertyId: string;
  ownershipId: string;
  flatNo: string;
  ownerName: string;
  invoiceId: string;
  invoiceNumber: string;
  invoicePurpose: string;
  billPeriodFrom: string;
  billPeriodTo: string;
  allocationDate: string;
  invoiceAmount: number;
  previouslyPaid: number;
  outstandingBefore: number;
  allocatedAmount: number;
  outstandingAfter: number;
}

export interface LinkedPaymentHistoryEntry {
  receipt: FundInflowRegister;
  transactionId: string;
  receiptNumber: string;
  dateOfReceived: string;
  propertyId: string;
  ownershipId: string;
  ownerId: string;
  flatNo: string;
  ownerName: string;
  receivedMode: string;
  receivedReference: string;
  receivedAmount: number;
  allocatedAmount: number;
  unallocatedAmount: number;
  sheetUnallocatedAmount: number | null;
  hasAllocationMismatch: boolean;
  status: string;
  remarks: string;
  isConfirmed: boolean;
  isPending: boolean;
  isRejected: boolean;
  linkedAllocations: LinkedBillAllocation[];
}

export interface PaymentHistoryLinkInput {
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  invoices?: InvoiceRegister[];
  properties?: PropertyMaster[];
  owners?: OwnerMaster[];
  ownerships?: OwnershipHistory[];
}

export interface PaymentHistorySummary {
  totalReceiptsCount: number;
  confirmedCount: number;
  pendingCount: number;
  rejectedCount: number;
  confirmedReceivedTotal: number;
  allocatedTotal: number;
  unallocatedTotal: number;
  pendingVerificationAmount: number;
  linkedAllocationsCount: number;
}

export interface PaymentHistoryLinkDiagnostics {
  rawReceiptsCount: number;
  dedupedReceiptsCount: number;
  rawAllocationsCount: number;
  linkedAllocationsCount: number;
  unmatchedAllocationsCount: number;
  unmatchedAllocationTransactionIds: string[];
  unallocatedReceiptsCount: number;
  confirmedCount: number;
  pendingCount: number;
  rejectedOrCancelledCount: number;
}

export interface PaymentHistoryFilterOptions {
  search?: string;
  status?: string;
  paymentMode?: string;
  receiptNumber?: string;
  fromDate?: string;
  toDate?: string;
  fyFromDate?: string;
  fyToDate?: string;
  month?: number;
}

export interface BillAllocationFilterOptions {
  search?: string;
  fyFromDate?: string;
  fyToDate?: string;
  month?: number;
}

function buildLookupMaps(input: PaymentHistoryLinkInput) {
  const invoiceById = new Map<string, InvoiceRegister>();
  const invoiceByNumber = new Map<string, InvoiceRegister>();
  (input.invoices || []).forEach((inv) => {
    const id = normUpper(inv.InvoiceID);
    const num = normUpper(inv.Invoice_Number);
    if (id) invoiceById.set(id, inv);
    if (num) invoiceByNumber.set(num, inv);
  });

  const propertyById = new Map<string, PropertyMaster>();
  (input.properties || []).forEach((prop) => {
    const id = normUpper(prop.PropertyID);
    if (id) propertyById.set(id, prop);
  });

  const ownerById = new Map<string, OwnerMaster>();
  (input.owners || []).forEach((owner) => {
    const id = normUpper(owner.OwnerID);
    if (id) ownerById.set(id, owner);
  });

  const ownershipById = new Map<string, OwnershipHistory>();
  (input.ownerships || []).forEach((own) => {
    const id = normUpper(own.Ownership_ID);
    if (id) ownershipById.set(id, own);
  });

  const receiptByTxnId = new Map<string, FundInflowRegister>();
  const receiptByNumberUnique = new Map<string, FundInflowRegister | null>();
  (input.receipts || []).forEach((rec) => {
    const txn = normUpper(rec.Transaction_ID);
    if (txn) receiptByTxnId.set(txn, rec);
    const recNo = normUpper(rec.Receipt_Number);
    if (recNo) {
      if (!receiptByNumberUnique.has(recNo)) {
        receiptByNumberUnique.set(recNo, rec);
      } else {
        receiptByNumberUnique.set(recNo, null);
      }
    }
  });

  return {
    invoiceById,
    invoiceByNumber,
    propertyById,
    ownerById,
    ownershipById,
    receiptByTxnId,
    receiptByNumberUnique,
  };
}

function resolveReceiptForAllocation(
  alloc: BillWiseDetails,
  maps: ReturnType<typeof buildLookupMaps>
): FundInflowRegister | null {
  const txnKey = normUpper(alloc.Transaction_ID);
  if (!txnKey) return null;
  const direct = maps.receiptByTxnId.get(txnKey);
  if (direct) return direct;
  const byRecNo = maps.receiptByNumberUnique.get(txnKey);
  return byRecNo || null;
}

function isReceiptRejectedLike(statusLower: string): boolean {
  return statusLower === 'rejected' || statusLower === 'cancelled' || statusLower === 'canceled' || statusLower === 'bounced';
}

function toLinkedAllocation(
  alloc: BillWiseDetails,
  receipt: FundInflowRegister | null,
  maps: ReturnType<typeof buildLookupMaps>
): LinkedBillAllocation {
  const rawInvId = String(alloc.InvoiceID || '').trim();
  const rawInvNum = String(alloc.Invoice_Number || '').trim();
  const invoice =
    (rawInvId ? maps.invoiceById.get(normUpper(rawInvId)) : undefined) ||
    (rawInvNum ? maps.invoiceByNumber.get(normUpper(rawInvNum)) : undefined) ||
    null;

  const propertyId = String(alloc.PropertyID || receipt?.PropertyID || invoice?.PropertyID || '').trim();
  const ownershipId = String(alloc.Ownership_ID || receipt?.Ownership_ID || invoice?.Ownership_ID || '').trim();
  const ownership = ownershipId ? maps.ownershipById.get(normUpper(ownershipId)) : undefined;
  const ownerId = String(alloc.OwnerID || receipt?.OwnerID || invoice?.OwnerID || ownership?.OwnerID || '').trim();
  const property = propertyId ? maps.propertyById.get(normUpper(propertyId)) : undefined;
  const owner = ownerId ? maps.ownerById.get(normUpper(ownerId)) : undefined;

  const receiptNumber = String(receipt?.Receipt_Number || receipt?.Transaction_ID || alloc.Transaction_ID || '').trim();
  const receiptDate = String(receipt?.Date_Of_Received || receipt?.Created_At || '').trim();
  const receiptMode = String(receipt?.Received_Mode || '').trim();
  const receiptReference = String(receipt?.Received_Reference || '').trim();
  const receiptStatus = String(receipt?.Receipt_Status || (receipt as any)?.Status || '').trim();
  const flatNo = String(receipt?.Flat_No || property?.Flat_No || propertyId || '').trim();
  const ownerName = String(receipt?.Owner_Name || owner?.Owner_Name || '').trim();

  const invoiceAmount = roundMoney(toInvoiceAmount(alloc.Invoice_Amount ?? invoice?.Net_Charge_Amount));
  const previouslyPaid = roundMoney(toInvoiceAmount(alloc.Previously_Paid));
  const outstandingBefore = roundMoney(toInvoiceAmount(alloc.Outstanding_Before));
  const allocatedAmount = Math.max(0, roundMoney(toInvoiceAmount(alloc.Allocated_Amount)));
  const outstandingAfter = Math.max(0, roundMoney(toInvoiceAmount(alloc.Outstanding_After)));

  return {
    allocation: alloc,
    allocationId: String(alloc.Allocation_ID || '').trim(),
    transactionId: String(alloc.Transaction_ID || receipt?.Transaction_ID || '').trim(),
    receipt,
    invoice,
    receiptNumber,
    receiptDate,
    receiptMode,
    receiptReference,
    receiptStatus,
    propertyId,
    ownershipId,
    flatNo,
    ownerName,
    invoiceId: String(alloc.InvoiceID || invoice?.InvoiceID || '').trim(),
    invoiceNumber: String(alloc.Invoice_Number || invoice?.Invoice_Number || alloc.InvoiceID || '').trim(),
    invoicePurpose: String(invoice?.Purpose || (alloc as any)?.Purpose || (alloc as any)?.Invoice_Purpose || '').trim(),
    billPeriodFrom: String(invoice?.Bill_Period_From || (alloc as any)?.Bill_Period_From || '').trim(),
    billPeriodTo: String(invoice?.Bill_Period_To || (alloc as any)?.Bill_Period_To || '').trim(),
    allocationDate: String(alloc.Allocation_Date || alloc.Created_At || receiptDate || '').trim(),
    invoiceAmount,
    previouslyPaid,
    outstandingBefore,
    allocatedAmount,
    outstandingAfter,
  };
}

/**
 * Joins Fund Inflow Register rows with Bill Wise Details rows (plus optional Invoice/Property/Owner metadata),
 * computing linked allocations, reconciled Allocated/Unallocated amounts, and summary totals.
 */
export function linkPaymentHistoryWithAllocations(input: PaymentHistoryLinkInput): {
  entries: LinkedPaymentHistoryEntry[];
  summary: PaymentHistorySummary;
  diagnostics: PaymentHistoryLinkDiagnostics;
} {
  const dedupedReceipts: FundInflowRegister[] = [];
  const seenTxnKeys = new Set<string>();
  (input.receipts || []).forEach((rec) => {
    const txnKey = normUpper(rec.Transaction_ID);
    if (txnKey) {
      if (seenTxnKeys.has(txnKey)) return;
      seenTxnKeys.add(txnKey);
    }
    dedupedReceipts.push(rec);
  });

  const maps = buildLookupMaps({ ...input, receipts: dedupedReceipts });
  const allocationsByReceiptTxn = new Map<string, LinkedBillAllocation[]>();
  const seenAllocKeys = new Set<string>();
  const unmatchedAllocationTransactionIds: string[] = [];
  let unmatchedAllocationsCount = 0;

  (input.billAllocations || []).forEach((alloc) => {
    if (isExcludedAllocationStatus(alloc as any)) return;
    const allocIdKey = normUpper(alloc.Allocation_ID);
    if (allocIdKey) {
      if (seenAllocKeys.has(allocIdKey)) return;
      seenAllocKeys.add(allocIdKey);
    }
    const matchedReceipt = resolveReceiptForAllocation(alloc, maps);
    if (!matchedReceipt) {
      unmatchedAllocationsCount += 1;
      const rawTxn = String(alloc.Transaction_ID || '').trim();
      if (rawTxn && !unmatchedAllocationTransactionIds.includes(rawTxn)) {
        unmatchedAllocationTransactionIds.push(rawTxn);
      }
      return;
    }
    if (!isConfirmedReceipt(matchedReceipt as any)) {
      return;
    }
    const allocPid = normUpper(alloc.PropertyID);
    const recPid = normUpper(matchedReceipt.PropertyID);
    if (allocPid && recPid && allocPid !== recPid) {
      unmatchedAllocationsCount += 1;
      return;
    }
    const allocOwnerId = normUpper(alloc.OwnerID);
    const recOwnerId = normUpper(matchedReceipt.OwnerID);
    if (allocOwnerId && recOwnerId && allocOwnerId !== recOwnerId) {
      unmatchedAllocationsCount += 1;
      return;
    }
    const targetTxnKey = normUpper(matchedReceipt.Transaction_ID || alloc.Transaction_ID);
    if (!targetTxnKey) return;
    const linked = toLinkedAllocation(alloc, matchedReceipt, maps);
    const bucket = allocationsByReceiptTxn.get(targetTxnKey) || [];
    bucket.push(linked);
    allocationsByReceiptTxn.set(targetTxnKey, bucket);
  });

  const sortedReceipts = [...dedupedReceipts].sort((a, b) => {
    const dateA = toReportDateKey(a.Date_Of_Received) || toReportDateKey(a.Created_At);
    const dateB = toReportDateKey(b.Date_Of_Received) || toReportDateKey(b.Created_At);
    const cmp = dateB.localeCompare(dateA);
    if (cmp !== 0) return cmp;
    return String(b.Receipt_Number || b.Transaction_ID || '').localeCompare(
      String(a.Receipt_Number || a.Transaction_ID || ''),
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
  });

  const entries: LinkedPaymentHistoryEntry[] = sortedReceipts.map((rec) => {
    const txnId = String(rec.Transaction_ID || '').trim();
    const txnKey = normUpper(txnId);
    const statusRaw = String(rec.Receipt_Status || (rec as any).Status || '').trim();
    const statusLower = normLower(statusRaw);
    const isConfirmed = isConfirmedReceipt(rec as any);
    const isPending = statusLower === 'pending verification';
    const isRejected = isReceiptRejectedLike(statusLower);

    const propertyId = String(rec.PropertyID || '').trim();
    const ownershipId = String(rec.Ownership_ID || '').trim();
    const ownership = ownershipId ? maps.ownershipById.get(normUpper(ownershipId)) : undefined;
    const ownerId = String(rec.OwnerID || ownership?.OwnerID || '').trim();
    const property = propertyId ? maps.propertyById.get(normUpper(propertyId)) : undefined;
    const owner = ownerId ? maps.ownerById.get(normUpper(ownerId)) : undefined;

    const rawLinked = isConfirmed ? (allocationsByReceiptTxn.get(txnKey) || []) : [];
    const linkedAllocations = [...rawLinked].sort((a, b) => {
      const da = toReportDateKey(a.allocationDate);
      const db = toReportDateKey(b.allocationDate);
      const cmp = da.localeCompare(db);
      if (cmp !== 0) return cmp;
      return a.invoiceNumber.localeCompare(b.invoiceNumber, undefined, { numeric: true, sensitivity: 'base' });
    });

    const receivedAmount = Math.max(0, roundMoney(toInvoiceAmount(rec.Received_Amount)));
    const allocatedSum = roundMoney(linkedAllocations.reduce((sum, item) => sum + item.allocatedAmount, 0));
    const hasSheetUnallocated = rec.Unallocated_Amount !== undefined && rec.Unallocated_Amount !== null && String(rec.Unallocated_Amount).trim() !== '';
    const sheetUnallocatedAmount = hasSheetUnallocated
      ? Math.max(0, roundMoney(toInvoiceAmount(rec.Unallocated_Amount)))
      : null;

    let allocatedAmount = 0;
    let unallocatedAmount = 0;
    let hasAllocationMismatch = false;

    if (isConfirmed) {
      if (linkedAllocations.length > 0) {
        if (allocatedSum > receivedAmount + 0.01) {
          hasAllocationMismatch = true;
        }
        allocatedAmount = Math.min(receivedAmount, allocatedSum);
        unallocatedAmount = Math.max(0, roundMoney(receivedAmount - allocatedAmount));
        if (sheetUnallocatedAmount !== null && Math.abs(sheetUnallocatedAmount - unallocatedAmount) > 0.01) {
          hasAllocationMismatch = true;
        }
      } else {
        allocatedAmount = 0;
        unallocatedAmount = sheetUnallocatedAmount !== null
          ? Math.min(receivedAmount, sheetUnallocatedAmount)
          : receivedAmount;
        if (sheetUnallocatedAmount !== null && Math.abs(sheetUnallocatedAmount - unallocatedAmount) > 0.01) {
          hasAllocationMismatch = true;
        }
      }
    } else if (isPending) {
      allocatedAmount = 0;
      unallocatedAmount = receivedAmount;
    }

    return {
      receipt: rec,
      transactionId: txnId,
      receiptNumber: String(rec.Receipt_Number || '').trim(),
      dateOfReceived: String(rec.Date_Of_Received || rec.Created_At || '').trim(),
      propertyId,
      ownershipId,
      ownerId,
      flatNo: String((rec as any).Flat_No || (rec as any)['Flat No.'] || property?.Flat_No || propertyId || '').trim(),
      ownerName: String((rec as any).Owner_Name || (rec as any)['Owner Name'] || owner?.Owner_Name || '').trim(),
      receivedMode: String(rec.Received_Mode || '').trim(),
      receivedReference: String(rec.Received_Reference || '').trim(),
      receivedAmount,
      allocatedAmount,
      unallocatedAmount,
      sheetUnallocatedAmount,
      hasAllocationMismatch,
      status: statusRaw,
      remarks: String(rec.Remarks || '').trim(),
      isConfirmed,
      isPending,
      isRejected,
      linkedAllocations,
    };
  });

  const confirmedEntries = entries.filter((e) => e.isConfirmed);
  const pendingEntries = entries.filter((e) => e.isPending);
  const rejectedEntries = entries.filter((e) => e.isRejected);

  const summary: PaymentHistorySummary = {
    totalReceiptsCount: entries.length,
    confirmedCount: confirmedEntries.length,
    pendingCount: pendingEntries.length,
    rejectedCount: rejectedEntries.length,
    confirmedReceivedTotal: roundMoney(confirmedEntries.reduce((sum, e) => sum + e.receivedAmount, 0)),
    allocatedTotal: roundMoney(confirmedEntries.reduce((sum, e) => sum + e.allocatedAmount, 0)),
    unallocatedTotal: roundMoney(confirmedEntries.reduce((sum, e) => sum + e.unallocatedAmount, 0)),
    pendingVerificationAmount: roundMoney(pendingEntries.reduce((sum, e) => sum + e.receivedAmount, 0)),
    linkedAllocationsCount: entries.reduce((sum, e) => sum + e.linkedAllocations.length, 0),
  };

  const diagnostics: PaymentHistoryLinkDiagnostics = {
    rawReceiptsCount: (input.receipts || []).length,
    dedupedReceiptsCount: dedupedReceipts.length,
    rawAllocationsCount: (input.billAllocations || []).length,
    linkedAllocationsCount: summary.linkedAllocationsCount,
    unmatchedAllocationsCount,
    unmatchedAllocationTransactionIds,
    unallocatedReceiptsCount: confirmedEntries.filter((e) => e.unallocatedAmount > 0).length,
    confirmedCount: summary.confirmedCount,
    pendingCount: summary.pendingCount,
    rejectedOrCancelledCount: summary.rejectedCount,
  };

  return { entries, summary, diagnostics };
}

/**
 * Joins Bill Wise Details rows with their parent Fund Inflow Register receipt and Invoice/Property/Owner metadata,
 * sorted newest allocation first.
 */
export function linkBillAllocationsWithReceipts(input: PaymentHistoryLinkInput): LinkedBillAllocation[] {
  const maps = buildLookupMaps(input);
  const linked = (input.billAllocations || [])
    .filter((alloc) => !isExcludedAllocationStatus(alloc as any))
    .map((alloc) => {
      const receipt = resolveReceiptForAllocation(alloc, maps);
      return toLinkedAllocation(alloc, receipt, maps);
    });

  return linked.sort((a, b) => {
    const da = toReportDateKey(a.allocationDate) || toReportDateKey(a.receiptDate);
    const db = toReportDateKey(b.allocationDate) || toReportDateKey(b.receiptDate);
    const cmp = db.localeCompare(da);
    if (cmp !== 0) return cmp;
    return b.allocationId.localeCompare(a.allocationId, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export function filterLinkedPaymentHistory(
  entries: LinkedPaymentHistoryEntry[],
  options: PaymentHistoryFilterOptions = {}
): LinkedPaymentHistoryEntry[] {
  const q = normLower(options.search);
  const receiptNoQ = normLower(options.receiptNumber);
  const modeFilter = normLower(options.paymentMode);
  const statusFilter = String(options.status || 'All').trim();
  const fromDateKey = options.fromDate ? toReportDateKey(options.fromDate) : '';
  const toDateKey = options.toDate ? toReportDateKey(options.toDate) : '';
  const hasPeriodFilter = Boolean(
    options.fyFromDate ||
    options.fyToDate ||
    (typeof options.month === 'number' && options.month >= 1 && options.month <= 12)
  );

  return (entries || []).filter((entry) => {
    if (hasPeriodFilter) {
      const inPeriod = matchesFinancialYearAndMonth(
        entry.dateOfReceived || entry.receipt.Created_At,
        options.fyFromDate || '',
        options.fyToDate || '',
        typeof options.month === 'number' ? options.month : 0
      );
      if (!inPeriod) return false;
    }

    if (fromDateKey || toDateKey) {
      const dk = toReportDateKey(entry.dateOfReceived || entry.receipt.Created_At);
      if (!dk) return false;
      if (fromDateKey && dk < fromDateKey) return false;
      if (toDateKey && dk > toDateKey) return false;
    }

    if (modeFilter && modeFilter !== 'all') {
      if (normLower(entry.receivedMode) !== modeFilter) return false;
    }

    if (receiptNoQ) {
      if (!normLower(entry.receiptNumber).includes(receiptNoQ)) return false;
    }

    if (statusFilter && statusFilter !== 'All') {
      if (statusFilter === 'Unallocated Advance') {
        if (!entry.isConfirmed || entry.unallocatedAmount <= 0) return false;
      } else if (normLower(entry.status) !== normLower(statusFilter)) {
        return false;
      }
    }

    if (q) {
      const matchesReceiptFields =
        normLower(entry.receiptNumber).includes(q) ||
        normLower(entry.transactionId).includes(q) ||
        normLower(entry.flatNo).includes(q) ||
        normLower(entry.ownerName).includes(q) ||
        normLower(entry.receivedReference).includes(q) ||
        normLower(entry.receivedMode).includes(q);
      const matchesLinkedAllocation = entry.linkedAllocations.some(
        (alloc) =>
          normLower(alloc.invoiceNumber).includes(q) ||
          normLower(alloc.invoiceId).includes(q) ||
          normLower(alloc.allocationId).includes(q) ||
          normLower(alloc.invoicePurpose).includes(q)
      );
      if (!matchesReceiptFields && !matchesLinkedAllocation) return false;
    }

    return true;
  });
}

export function filterLinkedBillAllocations(
  allocations: LinkedBillAllocation[],
  options: BillAllocationFilterOptions = {}
): LinkedBillAllocation[] {
  const q = normLower(options.search);
  const hasPeriodFilter = Boolean(
    options.fyFromDate ||
    options.fyToDate ||
    (typeof options.month === 'number' && options.month >= 1 && options.month <= 12)
  );

  return (allocations || []).filter((item) => {
    if (hasPeriodFilter) {
      const inPeriod = matchesFinancialYearAndMonth(
        item.allocationDate || item.receiptDate,
        options.fyFromDate || '',
        options.fyToDate || '',
        typeof options.month === 'number' ? options.month : 0
      );
      if (!inPeriod) return false;
    }

    if (q) {
      const matches =
        normLower(item.allocationId).includes(q) ||
        normLower(item.invoiceNumber).includes(q) ||
        normLower(item.invoiceId).includes(q) ||
        normLower(item.receiptNumber).includes(q) ||
        normLower(item.transactionId).includes(q) ||
        normLower(item.propertyId).includes(q) ||
        normLower(item.flatNo).includes(q) ||
        normLower(item.ownerName).includes(q) ||
        normLower(item.receiptReference).includes(q);
      if (!matches) return false;
    }

    return true;
  });
}
