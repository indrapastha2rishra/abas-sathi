/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BillWiseDetails,
  FundInflowRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
} from '../types/database';
import {
  EXCLUDED_ALLOCATION_STATUSES,
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  isLegacyUnallocatedAdvanceRow,
  roundMoney,
  toInvoiceAmount,
} from './invoiceOutstanding';
import { toReportDateKey } from './reportHelpers';

export interface AdvanceRegisterRow {
  transactionId: string;
  receiptNumber: string;
  propertyId: string;
  flatNo: string;
  ownerId: string;
  ownerName: string;
  ownershipId: string;
  dateReceived: string;
  createdAt: string;
  originalReceivedAmount: number;
  totalAllocatedAmount: number;
  persistedUnallocatedAmount: number | null;
  formulaAvailableAdvance: number;
  availableAdvanceBalance: number;
  paymentMode: string;
  receivedReference: string;
  hasLegacyInvalidRows: boolean;
  legacyInvalidAmount: number;
  needsReconciliation: boolean;
  reconciliationNote: string;
  receipt: FundInflowRegister;
}

export interface AdvanceReconciliationIssue {
  allocationId: string;
  transactionId: string;
  propertyId: string;
  ownershipId: string;
  invoiceId: string;
  invoiceNumber: string;
  allocatedAmount: number;
}

export interface AdvanceReceiptMismatch {
  transactionId: string;
  receiptNumber: string;
  propertyId: string;
  ownershipId: string;
  receivedAmount: number;
  validAllocatedAmount: number;
  persistedUnallocated: number;
  reconciledUnallocated: number;
}

export interface AdvanceRegisterSummary {
  rows: AdvanceRegisterRow[];
  totalAvailableAdvance: number;
  totalOriginalReceived: number;
  totalAllocated: number;
  legacyInvalidRows: AdvanceReconciliationIssue[];
  receiptMismatches: AdvanceReceiptMismatch[];
  needsReconciliation: boolean;
}

export interface AdvanceReceiptUsageItem {
  transactionId: string;
  receiptNumber: string;
  dateOfReceived: string;
  receivedMode: string;
  availableBefore: number;
  usedAmount: number;
  remainingAfter: number;
}

export interface AdvanceAdjustmentPreview {
  propertyId: string;
  ownershipId: string;
  invoiceAmount: number;
  availableAdvance: number;
  adjustedAmount: number;
  remainingAdvance: number;
  outstandingInvoiceAmount: number;
  receiptUsages: AdvanceReceiptUsageItem[];
}

export interface BatchAdvanceAdjustmentPreview {
  byPropertyId: Record<string, AdvanceAdjustmentPreview>;
  totalInvoiceAmount: number;
  totalAvailableAdvance: number;
  totalAdjustedAmount: number;
  totalRemainingAdvance: number;
  totalOutstandingInvoiceAmount: number;
}

const normUpper = (v: unknown): string => String(v ?? '').trim().toUpperCase();

function toTimestampMs(val: unknown): number {
  const key = toReportDateKey(val);
  if (key && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }
  const dt = new Date(String(val ?? ''));
  return Number.isNaN(dt.getTime()) ? Number.MAX_SAFE_INTEGER : dt.getTime();
}

function isRowAlreadyVoidedOrCancelled(row: BillWiseDetails): boolean {
  const st = String((row as any)?.Allocation_Status || (row as any)?.Status || '').trim().toLowerCase();
  if (st && EXCLUDED_ALLOCATION_STATUSES.has(st)) return true;
  const remarks = String((row as any)?.Remarks || '');
  return remarks.includes('[RECONCILED_LEGACY_ADVANCE]');
}

/**
 * Computes authoritative Advance Register entries from Fund Inflow Register + valid Bill Wise Details.
 * - Only Confirmed receipts contribute to available advance.
 * - Ignores legacy UNALLOCATED_ADVANCE / #N/A / Void / Cancelled / Rejected / Reversed rows.
 * - Never double-counts unallocated advance and flags legacy rows / mismatches for safe reconciliation.
 */
export function buildAdvanceRegisterSummary(params: {
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  properties?: PropertyMaster[];
  owners?: OwnerMaster[];
  ownerships?: OwnershipHistory[];
}): AdvanceRegisterSummary {
  const { receipts = [], billAllocations = [], properties = [], owners = [], ownerships = [] } = params;

  const propById = new Map<string, PropertyMaster>();
  properties.forEach((p) => {
    const k = normUpper(p.PropertyID);
    if (k) propById.set(k, p);
  });

  const ownerById = new Map<string, OwnerMaster>();
  owners.forEach((o) => {
    const k = normUpper(o.OwnerID);
    if (k) ownerById.set(k, o);
  });

  const ownershipById = new Map<string, OwnershipHistory>();
  ownerships.forEach((o) => {
    const k = normUpper(o.Ownership_ID);
    if (k) ownershipById.set(k, o);
  });

  const validAllocatedByTxn = new Map<string, number>();
  const validAllocCountByTxn = new Map<string, number>();
  const legacyInvalidRows: AdvanceReconciliationIssue[] = [];
  const legacyByTxn = new Map<string, { anyCount: number; activeCount: number; amount: number }>();
  const seenAllocIds = new Set<string>();

  (billAllocations || []).forEach((row) => {
    const allocId = String(row.Allocation_ID || '').trim();
    const allocIdKey = normUpper(allocId);
    if (allocIdKey) {
      if (seenAllocIds.has(allocIdKey)) return;
      seenAllocIds.add(allocIdKey);
    }

    const txnKey = normUpper(row.Transaction_ID);
    const amt = Math.max(0, roundMoney(toInvoiceAmount(row.Allocated_Amount)));

    if (isLegacyUnallocatedAdvanceRow(row as any)) {
      const alreadyVoided = isRowAlreadyVoidedOrCancelled(row);
      if (txnKey) {
        const cur = legacyByTxn.get(txnKey) || { anyCount: 0, activeCount: 0, amount: 0 };
        cur.anyCount += 1;
        if (!alreadyVoided) {
          cur.activeCount += 1;
          cur.amount = roundMoney(cur.amount + amt);
        }
        legacyByTxn.set(txnKey, cur);
      }
      if (!alreadyVoided) {
        legacyInvalidRows.push({
          allocationId: allocId,
          transactionId: String(row.Transaction_ID || '').trim(),
          propertyId: String(row.PropertyID || '').trim(),
          ownershipId: String(row.Ownership_ID || '').trim(),
          invoiceId: String(row.InvoiceID || '').trim(),
          invoiceNumber: String(row.Invoice_Number || '').trim(),
          allocatedAmount: amt,
        });
      }
      return;
    }

    if (isExcludedAllocationStatus(row as any)) return;
    if (!txnKey || amt <= 0) return;
    validAllocatedByTxn.set(txnKey, roundMoney((validAllocatedByTxn.get(txnKey) || 0) + amt));
    validAllocCountByTxn.set(txnKey, (validAllocCountByTxn.get(txnKey) || 0) + 1);
  });

  const dedupedReceipts: FundInflowRegister[] = [];
  const seenTxn = new Set<string>();
  (receipts || []).forEach((rec) => {
    const k = normUpper(rec.Transaction_ID);
    if (k) {
      if (seenTxn.has(k)) return;
      seenTxn.add(k);
    }
    dedupedReceipts.push(rec);
  });

  const rows: AdvanceRegisterRow[] = [];
  const receiptMismatches: AdvanceReceiptMismatch[] = [];

  dedupedReceipts.forEach((rec) => {
    if (!isConfirmedReceipt(rec as any)) return;

    const txnId = String(rec.Transaction_ID || '').trim();
    const txnKey = normUpper(txnId);
    const originalReceivedAmount = Math.max(0, roundMoney(toInvoiceAmount(rec.Received_Amount)));
    const validAllocated = Math.max(0, roundMoney(validAllocatedByTxn.get(txnKey) || 0));
    const validAllocCount = validAllocCountByTxn.get(txnKey) || 0;
    const legacyInfo = legacyByTxn.get(txnKey) || { anyCount: 0, activeCount: 0, amount: 0 };

    const hasPersisted =
      rec.Unallocated_Amount !== undefined &&
      rec.Unallocated_Amount !== null &&
      String(rec.Unallocated_Amount).trim() !== '';
    const persistedUnallocated = hasPersisted
      ? Math.max(0, roundMoney(toInvoiceAmount(rec.Unallocated_Amount)))
      : null;

    const formulaAvailable = Math.max(0, roundMoney(originalReceivedAmount - validAllocated));
    const authoritativeAvailable =
      persistedUnallocated !== null
        ? Math.min(persistedUnallocated, formulaAvailable)
        : formulaAvailable;

    let mismatch = false;
    let reconciliationNote = '';
    const reconciledTarget =
      validAllocCount > 0 || legacyInfo.anyCount > 0
        ? formulaAvailable
        : persistedUnallocated !== null
          ? Math.min(originalReceivedAmount, persistedUnallocated)
          : formulaAvailable;

    if (legacyInfo.activeCount > 0) {
      mismatch = true;
      reconciliationNote = 'Contains legacy UNALLOCATED_ADVANCE placeholder row(s)';
    }
    if (persistedUnallocated !== null && Math.abs(persistedUnallocated - reconciledTarget) > 0.01) {
      mismatch = true;
      reconciliationNote = reconciliationNote
        ? `${reconciliationNote}; persisted Unallocated_Amount (${persistedUnallocated.toFixed(2)}) differs from reconciled balance (${reconciledTarget.toFixed(2)})`
        : `Persisted Unallocated_Amount (${persistedUnallocated.toFixed(2)}) differs from reconciled balance (${reconciledTarget.toFixed(2)})`;
      receiptMismatches.push({
        transactionId: txnId,
        receiptNumber: String(rec.Receipt_Number || '').trim(),
        propertyId: String(rec.PropertyID || '').trim(),
        ownershipId: String(rec.Ownership_ID || '').trim(),
        receivedAmount: originalReceivedAmount,
        validAllocatedAmount: validAllocated,
        persistedUnallocated,
        reconciledUnallocated: reconciledTarget,
      });
    }

    const totalAllocatedAmount =
      validAllocCount > 0
        ? Math.min(originalReceivedAmount, validAllocated)
        : Math.max(0, roundMoney(originalReceivedAmount - authoritativeAvailable));

    const prop = propById.get(normUpper(rec.PropertyID));
    const ownership = ownershipById.get(normUpper(rec.Ownership_ID));
    const resolvedOwnerId = String(rec.OwnerID || ownership?.OwnerID || '').trim();
    const owner = ownerById.get(normUpper(resolvedOwnerId));

    const showInRegister = authoritativeAvailable > 0 || mismatch;
    if (!showInRegister) return;

    rows.push({
      transactionId: txnId,
      receiptNumber: String(rec.Receipt_Number || '').trim(),
      propertyId: String(rec.PropertyID || '').trim(),
      flatNo: String((rec as any).Flat_No || (rec as any)['Flat No.'] || prop?.Flat_No || rec.PropertyID || '').trim(),
      ownerId: resolvedOwnerId,
      ownerName: String((rec as any).Owner_Name || (rec as any)['Owner Name'] || owner?.Owner_Name || '').trim(),
      ownershipId: String(rec.Ownership_ID || ownership?.Ownership_ID || '').trim(),
      dateReceived: String(rec.Date_Of_Received || rec.Created_At || '').trim(),
      createdAt: String(rec.Created_At || '').trim(),
      originalReceivedAmount,
      totalAllocatedAmount,
      persistedUnallocatedAmount: persistedUnallocated,
      formulaAvailableAdvance: formulaAvailable,
      availableAdvanceBalance: authoritativeAvailable,
      paymentMode: String(rec.Received_Mode || '').trim(),
      receivedReference: String(rec.Received_Reference || '').trim(),
      hasLegacyInvalidRows: legacyInfo.activeCount > 0,
      legacyInvalidAmount: legacyInfo.amount,
      needsReconciliation: mismatch,
      reconciliationNote,
      receipt: rec,
    });
  });

  // Sort FIFO (oldest available advance receipt first) for predictable operational inspection
  rows.sort((a, b) => {
    const ta = toTimestampMs(a.dateReceived || a.createdAt);
    const tb = toTimestampMs(b.dateReceived || b.createdAt);
    if (ta !== tb) return ta - tb;
    return (a.receiptNumber || a.transactionId).localeCompare(b.receiptNumber || b.transactionId, undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });

  const activeRows = rows.filter((r) => r.availableAdvanceBalance > 0 || r.needsReconciliation);
  const totalAvailableAdvance = roundMoney(
    activeRows.reduce((sum, r) => sum + r.availableAdvanceBalance, 0)
  );
  const totalOriginalReceived = roundMoney(
    activeRows.reduce((sum, r) => sum + r.originalReceivedAmount, 0)
  );
  const totalAllocated = roundMoney(
    activeRows.reduce((sum, r) => sum + r.totalAllocatedAmount, 0)
  );

  return {
    rows: activeRows,
    totalAvailableAdvance,
    totalOriginalReceived,
    totalAllocated,
    legacyInvalidRows,
    receiptMismatches,
    needsReconciliation: legacyInvalidRows.length > 0 || receiptMismatches.length > 0,
  };
}

/**
 * Plans FIFO advance adjustment for a single invoice strictly matching BOTH exact PropertyID and exact Ownership_ID.
 * Only Confirmed receipts with positive available advance are eligible.
 */
export function computeFifoAdvancePreviewForProperty(params: {
  propertyId: string;
  ownershipId: string;
  invoiceAmount: number;
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
}): AdvanceAdjustmentPreview {
  const { propertyId, ownershipId, invoiceAmount, receipts = [], billAllocations = [] } = params;
  const targetProp = normUpper(propertyId);
  const targetOwn = normUpper(ownershipId);
  const cleanInvoiceAmt = Math.max(0, roundMoney(toInvoiceAmount(invoiceAmount)));

  if (!targetProp || !targetOwn) {
    return {
      propertyId: String(propertyId || '').trim(),
      ownershipId: String(ownershipId || '').trim(),
      invoiceAmount: cleanInvoiceAmt,
      availableAdvance: 0,
      adjustedAmount: 0,
      remainingAdvance: 0,
      outstandingInvoiceAmount: cleanInvoiceAmt,
      receiptUsages: [],
    };
  }

  const register = buildAdvanceRegisterSummary({ receipts, billAllocations });
  const matchingReceipts = register.rows.filter(
    (r) =>
      r.availableAdvanceBalance > 0 &&
      normUpper(r.propertyId) === targetProp &&
      normUpper(r.ownershipId) === targetOwn
  );

  const availableAdvance = roundMoney(
    matchingReceipts.reduce((sum, r) => sum + r.availableAdvanceBalance, 0)
  );

  let remainingNeed = cleanInvoiceAmt;
  let adjustedAmount = 0;
  const receiptUsages: AdvanceReceiptUsageItem[] = [];

  for (const r of matchingReceipts) {
    if (remainingNeed <= 0) break;
    const avail = r.availableAdvanceBalance;
    if (avail <= 0) continue;
    const used = roundMoney(Math.min(avail, remainingNeed));
    if (used <= 0) continue;
    receiptUsages.push({
      transactionId: r.transactionId,
      receiptNumber: r.receiptNumber || r.transactionId,
      dateOfReceived: r.dateReceived,
      receivedMode: r.paymentMode,
      availableBefore: avail,
      usedAmount: used,
      remainingAfter: Math.max(0, roundMoney(avail - used)),
    });
    adjustedAmount = roundMoney(adjustedAmount + used);
    remainingNeed = Math.max(0, roundMoney(remainingNeed - used));
  }

  return {
    propertyId: String(propertyId || '').trim(),
    ownershipId: String(ownershipId || '').trim(),
    invoiceAmount: cleanInvoiceAmt,
    availableAdvance,
    adjustedAmount,
    remainingAdvance: Math.max(0, roundMoney(availableAdvance - adjustedAmount)),
    outstandingInvoiceAmount: Math.max(0, roundMoney(cleanInvoiceAmt - adjustedAmount)),
    receiptUsages,
  };
}

/**
 * Plans FIFO advance adjustments across a batch of invoices without double-spending any receipt.
 */
export function computeBatchFifoAdvancePreview(params: {
  items: Array<{ propertyId: string; ownershipId: string; invoiceAmount: number; valid?: boolean }>;
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
}): BatchAdvanceAdjustmentPreview {
  const { items = [], receipts = [], billAllocations = [] } = params;
  const register = buildAdvanceRegisterSummary({ receipts, billAllocations });

  // Track mutable pool per receipt so repeated properties in the same batch cannot double-spend
  const pool = register.rows
    .filter((r) => r.availableAdvanceBalance > 0 && normUpper(r.propertyId) && normUpper(r.ownershipId))
    .map((r) => ({
      ...r,
      remainingPool: r.availableAdvanceBalance,
    }));

  const byPropertyId: Record<string, AdvanceAdjustmentPreview> = {};
  let totalInvoiceAmount = 0;
  let totalAdjustedAmount = 0;
  let totalOutstandingInvoiceAmount = 0;

  // Compute unique (PropertyID, Ownership_ID) total available advance across selected properties
  const seenOwnerPropKeys = new Set<string>();
  let totalAvailableAdvance = 0;

  items.forEach((item) => {
    const pid = String(item.propertyId || '').trim();
    const oid = String(item.ownershipId || '').trim();
    const pidKey = normUpper(pid);
    const oidKey = normUpper(oid);
    const invAmt = item.valid === false ? 0 : Math.max(0, roundMoney(toInvoiceAmount(item.invoiceAmount)));
    const matching = pidKey && oidKey
      ? pool.filter((r) => normUpper(r.propertyId) === pidKey && normUpper(r.ownershipId) === oidKey)
      : [];

    const pairKey = `${pidKey}::${oidKey}`;
    const availableForPropertyNow = roundMoney(
      matching.reduce((sum, r) => sum + r.remainingPool, 0)
    );
    if (pidKey && oidKey && !seenOwnerPropKeys.has(pairKey)) {
      seenOwnerPropKeys.add(pairKey);
      totalAvailableAdvance = roundMoney(totalAvailableAdvance + availableForPropertyNow);
    }

    let remainingNeed = invAmt;
    let adjusted = 0;
    const receiptUsages: AdvanceReceiptUsageItem[] = [];

    for (const r of matching) {
      if (remainingNeed <= 0) break;
      if (r.remainingPool <= 0) continue;
      const before = r.remainingPool;
      const used = roundMoney(Math.min(before, remainingNeed));
      if (used <= 0) continue;
      r.remainingPool = Math.max(0, roundMoney(before - used));
      receiptUsages.push({
        transactionId: r.transactionId,
        receiptNumber: r.receiptNumber || r.transactionId,
        dateOfReceived: r.dateReceived,
        receivedMode: r.paymentMode,
        availableBefore: before,
        usedAmount: used,
        remainingAfter: r.remainingPool,
      });
      adjusted = roundMoney(adjusted + used);
      remainingNeed = Math.max(0, roundMoney(remainingNeed - used));
    }

    const remainingAdvance = Math.max(0, roundMoney(availableForPropertyNow - adjusted));
    const outstandingInvoiceAmount = Math.max(0, roundMoney(invAmt - adjusted));

    byPropertyId[pid] = {
      propertyId: pid,
      ownershipId: oid,
      invoiceAmount: invAmt,
      availableAdvance: availableForPropertyNow,
      adjustedAmount: adjusted,
      remainingAdvance,
      outstandingInvoiceAmount,
      receiptUsages,
    };

    totalInvoiceAmount = roundMoney(totalInvoiceAmount + invAmt);
    totalAdjustedAmount = roundMoney(totalAdjustedAmount + adjusted);
    totalOutstandingInvoiceAmount = roundMoney(totalOutstandingInvoiceAmount + outstandingInvoiceAmount);
  });

  const totalRemainingAdvance = Math.max(0, roundMoney(totalAvailableAdvance - totalAdjustedAmount));

  return {
    byPropertyId,
    totalInvoiceAmount,
    totalAvailableAdvance,
    totalAdjustedAmount,
    totalRemainingAdvance,
    totalOutstandingInvoiceAmount,
  };
}
