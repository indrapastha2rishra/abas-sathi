/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ActivityRequestRegister,
  BillWiseDetails,
  FundInflowRegister,
  GalleryMaster,
  GalleryPhoto,
  InvoiceRegister,
  NoticeMaster,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
  PropertyUtilityDetails,
  TenantMaster,
} from '../types/database';
import { calculateResidentInvoiceMetrics } from './residentBilling';
import { buildActiveGalleryEvents, filterActiveNotices, type ActiveGalleryEvent } from './dashboardHelpers';
import {
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  isExcludedInvoiceStatus,
  roundMoney,
} from './invoiceOutstanding';
import { matchesFinancialYearAndMonth } from './registerPeriodFilter';
import { toReportAmount, toReportDateKey } from './reportHelpers';

export const normId = (value: unknown): string => String(value ?? '').trim().toUpperCase();
export const normText = (value: unknown): string => String(value ?? '').trim().toLowerCase();

export interface ResidentScopeOptions {
  allowBlankOwnership?: boolean;
  allowBlankOwnershipIfOwnerMatches?: boolean;
  ownerIds?: string[];
  requestedByUserId?: string;
}

export function filterResidentScopedRecords<
  T extends {
    PropertyID?: string | null;
    Ownership_ID?: string | null;
    OwnerID?: string | null;
    Owner_ID?: string | null;
    Requested_By?: string | null;
  }
>(
  rows: T[],
  propertyId?: string | null,
  ownershipId?: string | null,
  options: ResidentScopeOptions = {}
): T[] {
  const pid = normId(propertyId);
  if (!pid) return [];
  const oid = normId(ownershipId);
  const reqBy = normId(options.requestedByUserId);
  const ownerSet = new Set((options.ownerIds || []).map(normId).filter(Boolean));

  return (rows || []).filter((row) => {
    if (normId(row?.PropertyID) !== pid) return false;
    const rowOwnerId = normId(row?.OwnerID ?? row?.Owner_ID);
    if (!oid) {
      if (ownerSet.size > 0 && rowOwnerId !== '' && !ownerSet.has(rowOwnerId)) return false;
      return true;
    }
    const rowOid = normId(row?.Ownership_ID);
    if (!rowOid) {
      if (options.allowBlankOwnership) return true;
      if (reqBy && normId(row?.Requested_By) === reqBy) return true;
      if (options.allowBlankOwnershipIfOwnerMatches && ownerSet.size > 0 && rowOwnerId !== '' && ownerSet.has(rowOwnerId)) {
        return true;
      }
      return false;
    }
    if (rowOid === oid) {
      if (ownerSet.size > 0 && rowOwnerId !== '' && !ownerSet.has(rowOwnerId)) return false;
      return true;
    }
    if (reqBy && normId(row?.Requested_By) === reqBy) return true;
    return false;
  });
}

/**
 * Resolves Bill Wise Details belonging to a resident's scoped PropertyID/Ownership_ID,
 * also including allocations referencing the resident's scoped InvoiceID/Invoice_Number
 * or Transaction_ID (so legacy/split allocations without Ownership_ID match Admin's ledger),
 * while excluding cancelled/rejected/void/reversed allocations.
 */
export function filterScopedAllocationsForInvoices(
  billAllocations: BillWiseDetails[],
  propertyId?: string | null,
  ownershipId?: string | null,
  scopedInvoices: InvoiceRegister[] = [],
  scopedReceipts: FundInflowRegister[] = [],
  ownerIds: string[] = []
): BillWiseDetails[] {
  const pid = normId(propertyId);
  const oid = normId(ownershipId);
  const ownerSet = new Set((ownerIds || []).map(normId).filter(Boolean));
  const invIds = new Set(scopedInvoices.map((i) => normId(i.InvoiceID)).filter(Boolean));
  const invNums = new Set(scopedInvoices.map((i) => normId(i.Invoice_Number)).filter(Boolean));
  const txnIds = new Set(scopedReceipts.map((r) => normId(r.Transaction_ID)).filter(Boolean));

  return (billAllocations || []).filter((row) => {
    if (isExcludedAllocationStatus(row as any)) return false;
    const rowPid = normId(row?.PropertyID);
    const rowOid = normId(row?.Ownership_ID);
    const rowOwnerId = normId((row as any)?.OwnerID ?? (row as any)?.Owner_ID);
    if (rowPid && pid && rowPid !== pid) return false;
    if (ownerSet.size > 0 && rowOwnerId && !ownerSet.has(rowOwnerId)) return false;
    if (pid && rowPid === pid && (!oid || rowOid === oid)) {
      return true;
    }
    if (pid && rowPid === pid && !rowOid && ownerSet.size > 0 && rowOwnerId && ownerSet.has(rowOwnerId)) {
      return true;
    }
    const rowInvId = normId(row?.InvoiceID);
    const rowInvNum = normId(row?.Invoice_Number);
    const rowTxnId = normId(row?.Transaction_ID);
    if ((rowInvId && invIds.has(rowInvId)) || (rowInvNum && invNums.has(rowInvNum))) {
      return true;
    }
    if (!rowOid && rowTxnId && txnIds.has(rowTxnId)) {
      return true;
    }
    return false;
  });
}

export function summarizeReceipts(receipts: FundInflowRegister[]) {
  const list = receipts || [];
  const confirmedReceipts = list.filter((r) => isConfirmedReceipt(r as any));
  const pendingReceipts = list.filter(
    (r) => normText(r.Receipt_Status || (r as any).Status) === 'pending verification'
  );
  const confirmedReceivedTotal = roundMoney(
    confirmedReceipts.reduce((s, r) => s + Math.max(0, toReportAmount(r.Received_Amount)), 0)
  );
  const pendingVerificationAmount = roundMoney(
    pendingReceipts.reduce((s, r) => s + Math.max(0, toReportAmount(r.Received_Amount)), 0)
  );
  const advanceCreditTotal = roundMoney(
    confirmedReceipts.reduce((s, r) => s + Math.max(0, toReportAmount(r.Unallocated_Amount)), 0)
  );

  return {
    confirmedReceipts,
    pendingReceipts,
    confirmedReceiptsCount: confirmedReceipts.length,
    confirmedReceivedTotal,
    pendingVerificationCount: pendingReceipts.length,
    pendingVerificationAmount,
    advanceCreditTotal,
  };
}

const RESTRICTED_VISIBILITIES = new Set([
  'committee',
  'committee only',
  'admin',
  'admin only',
  'staff',
  'staff only',
]);

const SHARED_RESIDENT_VISIBILITIES = new Set([
  '',
  'all',
  'public',
  'all residents',
  'residents only',
  'residents',
  'all owners',
  'all members',
]);

export interface ResidentVisibilityContext {
  isOwner?: boolean;
  isTenant?: boolean;
  propertyId?: string | null;
}

export function isResidentVisibleNotice(
  notice: Partial<NoticeMaster> & Record<string, any>,
  context: ResidentVisibilityContext = {}
): boolean {
  const vis = normText(notice?.Visibility);
  if (RESTRICTED_VISIBILITIES.has(vis)) return false;
  if (SHARED_RESIDENT_VISIBILITIES.has(vis)) return true;
  if (vis === 'owners only' || vis === 'owner only') {
    return context.isOwner !== false;
  }
  if (vis === 'tenants only' || vis === 'tenant only') {
    return Boolean(context.isTenant);
  }
  if (vis === 'selected properties' || vis === 'selected flats') {
    const pid = normId(context.propertyId);
    const targetRaw = String(
      notice?.Selected_Properties ||
        notice?.['Selected Properties'] ||
        notice?.Target_Properties ||
        notice?.PropertyIDs ||
        notice?.PropertyID ||
        ''
    ).trim();
    if (!targetRaw) return true;
    if (!pid) return false;
    return targetRaw
      .split(/[,;|]+/)
      .map((s) => normId(s))
      .filter(Boolean)
      .includes(pid);
  }
  return false;
}

export function isResidentVisibleGallery(
  event: Partial<GalleryMaster> & Record<string, any>
): boolean {
  const vis = normText(event?.Visibility);
  if (RESTRICTED_VISIBILITIES.has(vis)) return false;
  if (SHARED_RESIDENT_VISIBILITIES.has(vis) || vis === 'owners only') return true;
  return true;
}

export function filterResidentNotices(
  notices: NoticeMaster[],
  todayKey: string,
  context: ResidentVisibilityContext = {}
): NoticeMaster[] {
  return filterActiveNotices(notices, todayKey).filter((n) => isResidentVisibleNotice(n, context));
}

export function filterResidentGalleryEvents(
  gallery: GalleryMaster[],
  galleryPhotos: GalleryPhoto[] = []
): ActiveGalleryEvent[] {
  const visibleGallery = (gallery || []).filter((g) => isResidentVisibleGallery(g));
  return buildActiveGalleryEvents(visibleGallery, galleryPhotos);
}

export type SortableInvoiceLike = Omit<Partial<InvoiceRegister>, 'Invoice_Status'> & {
  Invoice_Status?: InvoiceRegister['Invoice_Status'] | string;
};

export function sortResidentInvoicesNewestFirst<T extends SortableInvoiceLike>(invoices: T[]): T[] {
  return [...(invoices || [])].sort((a, b) => {
    const dateA =
      toReportDateKey(a.Billing_Date) ||
      toReportDateKey(a.Bill_Period_From) ||
      toReportDateKey(a.Created_At) ||
      toReportDateKey(a.Due_Date);
    const dateB =
      toReportDateKey(b.Billing_Date) ||
      toReportDateKey(b.Bill_Period_From) ||
      toReportDateKey(b.Created_At) ||
      toReportDateKey(b.Due_Date);
    const cmp = dateB.localeCompare(dateA);
    if (cmp !== 0) return cmp;
    return String(b.Invoice_Number || b.InvoiceID || '').localeCompare(
      String(a.Invoice_Number || a.InvoiceID || ''),
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
  });
}

export function sortResidentReceiptsNewestFirst<T extends Partial<FundInflowRegister>>(receipts: T[]): T[] {
  return [...(receipts || [])].sort((a, b) => {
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
}

export function sortActivityRequestsNewestFirst<T extends Partial<ActivityRequestRegister>>(requests: T[]): T[] {
  return [...(requests || [])].sort((a, b) => {
    const dateA = toReportDateKey(a.Request_Date) || toReportDateKey(a.Created_At);
    const dateB = toReportDateKey(b.Request_Date) || toReportDateKey(b.Created_At);
    const cmp = dateB.localeCompare(dateA);
    if (cmp !== 0) return cmp;
    return String(b.Request_Number || b.Request_ID || '').localeCompare(
      String(a.Request_Number || a.Request_ID || ''),
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
  });
}

export interface ActiveFinancialYearRef {
  fyId?: string;
  fyName?: string;
  startDate: string;
  endDate: string;
}

export interface ResidentFinancialSummaryData {
  activeFyId?: string;
  activeFyName?: string;
  activeFyStartDate?: string;
  activeFyEndDate?: string;
  previousFyOutstanding: number;
  previousFyOpeningUnpaid?: number;
  currentFyOutstanding: number;
  totalOutstanding: number;
  previousFyUnpaidCount?: number;
  currentFyUnpaidCount?: number;
  unpaidOrPartialCount?: number;
  overdueCount?: number;
  nextDueDate?: string;
  activeFyBilled?: number;
  activeFyPaidAgainstBills?: number;
  activeFyConfirmedReceiptsCount?: number;
  activeFyConfirmedReceivedTotal?: number;
  activeFyPendingVerificationCount?: number;
  activeFyPendingVerificationAmount?: number;
  activeFyAdvanceCreditTotal?: number;
  unpaidPreviousFyInvoices?: InvoiceRegister[];
}

export function summarizeResidentPortalData(params: {
  property: PropertyMaster | null;
  ownershipId?: string | null;
  ownerIds?: string[];
  userId?: string | null;
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  activityRequests: ActivityRequestRegister[];
  ownerships: OwnershipHistory[];
  owners: OwnerMaster[];
  tenants: TenantMaster[];
  propertyUtilities: PropertyUtilityDetails[];
  notices: NoticeMaster[];
  gallery: GalleryMaster[];
  galleryPhotos: GalleryPhoto[];
  activeFy?: ActiveFinancialYearRef | null;
  residentFinancialSummary?: ResidentFinancialSummaryData | null;
  unpaidPreviousFyInvoices?: InvoiceRegister[];
  now?: Date;
}) {
  const now = params.now || new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const pid = params.property?.PropertyID || null;

  const propertyOwnerships = (params.ownerships || []).filter((o) => normId(o.PropertyID) === normId(pid));
  const currentOwnership =
    (params.ownershipId
      ? propertyOwnerships.find((o) => normId(o.Ownership_ID) === normId(params.ownershipId))
      : undefined) ||
    propertyOwnerships.find((o) => normText(o.Ownership_Status) === 'current') ||
    propertyOwnerships[0] ||
    null;

  const effectiveOwnershipId = params.ownershipId || currentOwnership?.Ownership_ID || null;
  const currentOwner = currentOwnership
    ? (params.owners || []).find((o) => normId(o.OwnerID) === normId(currentOwnership.OwnerID)) || null
    : null;
  const verifiedOwnerIds = Array.from(
    new Set(
      [
        ...(params.ownerIds || []),
        ...(currentOwnership?.OwnerID ? [String(currentOwnership.OwnerID).trim()] : []),
      ].filter(Boolean)
    )
  );

  const myInvoicesRaw = filterResidentScopedRecords(params.invoices, pid, effectiveOwnershipId, {
    ownerIds: verifiedOwnerIds,
  });
  const myReceiptsRaw = filterResidentScopedRecords(params.receipts, pid, effectiveOwnershipId, {
    ownerIds: verifiedOwnerIds,
    allowBlankOwnershipIfOwnerMatches: true,
  });
  const myAllocations = filterScopedAllocationsForInvoices(
    params.billAllocations,
    pid,
    effectiveOwnershipId,
    myInvoicesRaw,
    myReceiptsRaw,
    verifiedOwnerIds
  );
  const myRequestsRaw = filterResidentScopedRecords(params.activityRequests, pid, effectiveOwnershipId, {
    allowBlankOwnership: true,
    requestedByUserId: params.userId || undefined,
  });

  const allBillMetrics = calculateResidentInvoiceMetrics(myInvoicesRaw, myReceiptsRaw, myAllocations, now);
  const activeFy =
    params.activeFy && params.activeFy.startDate && params.activeFy.endDate ? params.activeFy : null;

  const billMetricsRaw = activeFy
    ? allBillMetrics.filter((inv) =>
        matchesFinancialYearAndMonth(
          inv.Billing_Date || inv.Bill_Period_From || inv.Created_At,
          activeFy.startDate,
          activeFy.endDate,
          0
        )
      )
    : allBillMetrics;
  const billMetrics = sortResidentInvoicesNewestFirst(billMetricsRaw);

  const receiptsRawForList = activeFy
    ? myReceiptsRaw.filter((rec) =>
        matchesFinancialYearAndMonth(
          rec.Date_Of_Received || (rec as any).Date_of_Received || (rec as any).Received_Date || rec.Created_At,
          activeFy.startDate,
          activeFy.endDate,
          0
        )
      )
    : myReceiptsRaw;
  const sortedReceipts = sortResidentReceiptsNewestFirst(receiptsRawForList);
  const sortedRequests = sortActivityRequestsNewestFirst(myRequestsRaw);

  const totalBilled = roundMoney(billMetrics.reduce((s, i) => s + Math.max(0, toReportAmount(i.Net_Charge_Amount)), 0));
  const totalPaidAgainstBills = roundMoney(billMetrics.reduce((s, i) => s + Math.max(0, toReportAmount(i.Paid_Amount)), 0));
  const currentFyOutstanding = roundMoney(
    billMetrics.reduce((s, i) => s + Math.max(0, toReportAmount(i.Outstanding_Amount)), 0)
  );

  // Preserve unpaid previous FY invoices from either server-computed unpaidPreviousFyInvoices OR full-history myInvoicesRaw
  const activeInvoiceKeys = new Set(
    billMetrics.map((i) => normId(i.InvoiceID || i.Invoice_Number)).filter(Boolean)
  );
  const prevUnpaidMap = new Map<string, { invoice: InvoiceRegister; outstanding: number; dueDate: string }>();
  const hasServerPrevUnpaid =
    Array.isArray(params.unpaidPreviousFyInvoices) ||
    Array.isArray(params.residentFinancialSummary?.unpaidPreviousFyInvoices);

  if (activeFy && !hasServerPrevUnpaid) {
    allBillMetrics.forEach((inv) => {
      const key = normId(inv.InvoiceID || inv.Invoice_Number);
      if (!key || activeInvoiceKeys.has(key)) return;
      if (isExcludedInvoiceStatus(inv.Invoice_Status) || normText(inv.Invoice_Status) === 'paid') return;
      const out = roundMoney(Math.max(0, toReportAmount(inv.Outstanding_Amount)));
      if (out <= 0) return;
      prevUnpaidMap.set(key, {
        invoice: inv as unknown as InvoiceRegister,
        outstanding: out,
        dueDate: toReportDateKey(inv.Due_Date) || '',
      });
    });
  }

  const rawPrevSummaryList =
    params.unpaidPreviousFyInvoices ??
    params.residentFinancialSummary?.unpaidPreviousFyInvoices ??
    [];
  const scopedPrevSummaryList = filterResidentScopedRecords(
    rawPrevSummaryList,
    pid,
    effectiveOwnershipId,
    { ownerIds: verifiedOwnerIds }
  );
  scopedPrevSummaryList.forEach((inv) => {
    const key = normId(inv.InvoiceID || inv.Invoice_Number);
    if (!key || activeInvoiceKeys.has(key) || prevUnpaidMap.has(key)) return;
    if (isExcludedInvoiceStatus(inv.Invoice_Status)) return;
    const out = roundMoney(
      Math.max(0, toReportAmount((inv as any).Calculated_Outstanding ?? inv.Outstanding_Amount))
    );
    if (out <= 0) return;
    prevUnpaidMap.set(key, {
      invoice: inv,
      outstanding: out,
      dueDate: toReportDateKey(inv.Due_Date) || '',
    });
  });

  const previousFyUnpaidRows = Array.from(prevUnpaidMap.values());
  const previousFyOutstanding =
    previousFyUnpaidRows.length > 0
      ? roundMoney(previousFyUnpaidRows.reduce((s, r) => s + r.outstanding, 0))
      : activeFy && params.residentFinancialSummary
      ? roundMoney(Math.max(0, toReportAmount(params.residentFinancialSummary.previousFyOutstanding)))
      : 0;
  const previousFyUnpaidCount =
    previousFyUnpaidRows.length > 0
      ? previousFyUnpaidRows.length
      : activeFy && params.residentFinancialSummary
      ? Math.max(0, Number(params.residentFinancialSummary.previousFyUnpaidCount || 0))
      : 0;
  const previousFyOpeningUnpaid =
    activeFy && params.residentFinancialSummary && typeof params.residentFinancialSummary.previousFyOpeningUnpaid === 'number'
      ? roundMoney(Math.max(0, toReportAmount(params.residentFinancialSummary.previousFyOpeningUnpaid)))
      : previousFyOutstanding;

  const totalOutstanding = roundMoney(previousFyOutstanding + currentFyOutstanding);

  const unpaidMetrics = billMetrics.filter((i) => toReportAmount(i.Outstanding_Amount) > 0);
  const dueDateCandidates: string[] = [
    ...unpaidMetrics.map((i) => toReportDateKey(i.Due_Date)).filter(Boolean),
    ...previousFyUnpaidRows.map((r) => r.dueDate).filter(Boolean),
  ];
  if (dueDateCandidates.length === 0 && activeFy && params.residentFinancialSummary?.nextDueDate) {
    dueDateCandidates.push(toReportDateKey(params.residentFinancialSummary.nextDueDate));
  }
  const earliestUnpaidDue = dueDateCandidates.filter(Boolean).sort((a, b) => a.localeCompare(b))[0] || '';
  const prevOverdueCount = previousFyUnpaidRows.filter((r) => r.dueDate && r.dueDate < todayKey).length;

  const {
    confirmedReceipts,
    pendingReceipts,
    confirmedReceivedTotal,
    pendingVerificationAmount,
    advanceCreditTotal,
  } = summarizeReceipts(sortedReceipts);

  const activeTenants = filterResidentScopedRecords(params.tenants || [], pid, effectiveOwnershipId, {
    allowBlankOwnership: true,
  }).filter((t) => {
    const st = normText(t.Status);
    return !st || st === 'active' || st === 'notice period';
  });

  const activeUtilities = (params.propertyUtilities || []).filter((u) => normId(u.PropertyID) === normId(pid));

  const visibilityContext: ResidentVisibilityContext = {
    isOwner: Boolean(currentOwnership) || activeTenants.length === 0,
    isTenant: activeTenants.length > 0,
    propertyId: pid,
  };
  const activeNotices = filterResidentNotices(params.notices, todayKey, visibilityContext);
  const activeGalleryEvents = filterResidentGalleryEvents(params.gallery, params.galleryPhotos);

  const pendingReqCount = sortedRequests.filter((r) => normText(r.Request_Status) === 'pending').length;
  const inProgressReqCount = sortedRequests.filter((r) => normText(r.Request_Status) === 'in progress').length;
  const completedReqCount = sortedRequests.filter((r) => normText(r.Request_Status) === 'completed').length;
  const openReqCount = pendingReqCount + inProgressReqCount;

  return {
    todayKey,
    currentOwnership,
    currentOwner,
    propertyOwnerships,
    billMetrics,
    sortedReceipts,
    myAllocations,
    sortedRequests,
    activeTenants,
    activeUtilities,
    activeNotices,
    activeGalleryEvents,
    totalBilled,
    totalPaidAgainstBills,
    previousFyOutstanding,
    previousFyOpeningUnpaid,
    currentFyOutstanding,
    totalOutstanding,
    previousFyUnpaidCount,
    unpaidPreviousFyInvoices: previousFyUnpaidRows.map((r) => r.invoice),
    nextDueDate: earliestUnpaidDue,
    paidBillCount: billMetrics.filter((i) => i.Invoice_Status === 'Paid').length,
    unpaidOrPartialCount: unpaidMetrics.length + previousFyUnpaidCount,
    overdueCount: billMetrics.filter((i) => i.Invoice_Status === 'Overdue').length + prevOverdueCount,
    confirmedReceiptsCount: confirmedReceipts.length,
    confirmedReceivedTotal,
    pendingVerificationCount: pendingReceipts.length,
    pendingVerificationAmount,
    advanceCreditTotal,
    pendingReqCount,
    inProgressReqCount,
    completedReqCount,
    openReqCount,
  };
}

export interface ResidentStatementRow {
  id: string;
  date: string;
  refNo: string;
  entryType: 'Invoice' | 'Receipt (Confirmed)' | 'Receipt (Pending)' | 'Receipt (Reversed)';
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  status: string;
}

export function buildResidentStatementLedger(
  invoices: SortableInvoiceLike[],
  receipts: Array<Partial<FundInflowRegister>>,
  options: { fromDate?: string; toDate?: string; previousBalanceOpening?: number } = {}
) {
  const events: Array<Omit<ResidentStatementRow, 'runningBalance'> & { sortOrder: number }> = [];

  (invoices || []).forEach((inv) => {
    if (isExcludedInvoiceStatus(inv.Invoice_Status)) return;
    const date = toReportDateKey(inv.Billing_Date) || toReportDateKey(inv.Bill_Period_From) || toReportDateKey(inv.Created_At);
    const amount = Math.max(0, roundMoney(toReportAmount(inv.Net_Charge_Amount)));
    events.push({
      id: `INV:${inv.InvoiceID || inv.Invoice_Number}`,
      date,
      refNo: String(inv.Invoice_Number || inv.InvoiceID || ''),
      entryType: 'Invoice',
      description: String(inv.Purpose || inv.Invoice_Description || 'Maintenance Bill'),
      debit: amount,
      credit: 0,
      status: String(inv.Invoice_Status || 'Unpaid'),
      sortOrder: 0,
    });
  });

  (receipts || []).forEach((rec) => {
    const rawStatus = rec.Receipt_Status || (rec as any).Status || '';
    const statusLower = normText(rawStatus);
    const isConfirmed = isConfirmedReceipt(rec as any);
    const isPending = statusLower === 'pending verification';
    const date = toReportDateKey(rec.Date_Of_Received) || toReportDateKey(rec.Created_At);
    const amount = Math.max(0, roundMoney(toReportAmount(rec.Received_Amount)));
    events.push({
      id: `REC:${rec.Transaction_ID || rec.Receipt_Number}`,
      date,
      refNo: String(rec.Receipt_Number || rec.Transaction_ID || ''),
      entryType: isConfirmed
        ? 'Receipt (Confirmed)'
        : isPending
        ? 'Receipt (Pending)'
        : 'Receipt (Reversed)',
      description: `${rec.Received_Mode || 'Payment'}${rec.Received_Reference ? ` (${rec.Received_Reference})` : ''}`,
      debit: 0,
      credit: isConfirmed ? amount : 0,
      status: String(rawStatus || ''),
      sortOrder: 1,
    });
  });

  events.sort((a, b) => {
    const cmp = (a.date || '').localeCompare(b.date || '');
    if (cmp !== 0) return cmp;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.refNo.localeCompare(b.refNo, undefined, { numeric: true, sensitivity: 'base' });
  });

  const initialOpening = roundMoney(Math.max(0, Number(options.previousBalanceOpening || 0)));
  let runningBalance = initialOpening;
  let openingBalance = initialOpening;
  const fromKey = toReportDateKey(options.fromDate);
  const toKey = toReportDateKey(options.toDate);
  const rows: ResidentStatementRow[] = [];

  events.forEach((ev) => {
    const nextBalance = Math.round((runningBalance + ev.debit - ev.credit) * 100) / 100;
    if (fromKey && ev.date && ev.date < fromKey) {
      openingBalance = nextBalance;
      runningBalance = nextBalance;
      return;
    }
    if (toKey && ev.date && ev.date > toKey) {
      runningBalance = nextBalance;
      return;
    }
    runningBalance = nextBalance;
    rows.push({
      id: ev.id,
      date: ev.date,
      refNo: ev.refNo,
      entryType: ev.entryType,
      description: ev.description,
      debit: ev.debit,
      credit: ev.credit,
      runningBalance,
      status: ev.status,
    });
  });

  const periodDebit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const periodCredit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;
  const closingBalance = rows.length > 0 ? rows[rows.length - 1].runningBalance : openingBalance;

  return {
    rows,
    openingBalance,
    periodDebit,
    periodCredit,
    closingBalance,
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toResidentStatementCsv(rows: ResidentStatementRow[]): string {
  const header = ['Date', 'Reference No', 'Type', 'Description', 'Billed (Debit)', 'Confirmed Paid (Credit)', 'Balance', 'Status'];
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...(rows || []).map((r) =>
      [
        r.date,
        r.refNo,
        r.entryType,
        r.description,
        r.debit.toFixed(2),
        r.credit.toFixed(2),
        r.runningBalance.toFixed(2),
        r.status,
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ];
  return lines.join('\r\n');
}

export const RESIDENT_OWNERSHIP_TYPES = ['Sole', 'Joint', 'Inherited', 'Purchased'] as const;

export interface ResidentOwnershipEditableFields {
  Ownership_Type: OwnershipHistory['Ownership_Type'];
  Deed_No: string;
  Municipality_Assessee_No: string;
  Municipality_Holding_No: string;
  Khatian: string;
  JL_No: string;
  Remarks: string;
}

export function buildResidentOwnershipDraft(
  ownership?: Partial<OwnershipHistory> | null
): ResidentOwnershipEditableFields {
  const rawType = String(ownership?.Ownership_Type || '').trim();
  const safeType = (RESIDENT_OWNERSHIP_TYPES as readonly string[]).includes(rawType)
    ? (rawType as OwnershipHistory['Ownership_Type'])
    : 'Sole';
  return {
    Ownership_Type: safeType,
    Deed_No: String(ownership?.Deed_No ?? '').trim(),
    Municipality_Assessee_No: String(ownership?.Municipality_Assessee_No ?? '').trim(),
    Municipality_Holding_No: String(ownership?.Municipality_Holding_No ?? '').trim(),
    Khatian: String(ownership?.Khatian ?? '').trim(),
    JL_No: String(ownership?.JL_No ?? '').trim(),
    Remarks: String(ownership?.Remarks ?? '').trim(),
  };
}

export function validateAndNormalizeResidentOwnershipUpdate(
  draft: Partial<ResidentOwnershipEditableFields>
):
  | { valid: true; payload: ResidentOwnershipEditableFields }
  | { valid: false; error: string } {
  const rawType = String(draft.Ownership_Type || '').trim();
  if (!rawType || !(RESIDENT_OWNERSHIP_TYPES as readonly string[]).includes(rawType)) {
    return {
      valid: false,
      error: 'Please select a valid Ownership Type (Sole, Joint, Inherited, or Purchased).',
    };
  }
  const cleanField = (val: unknown, maxLen: number) => String(val ?? '').trim().slice(0, maxLen);
  const payload: ResidentOwnershipEditableFields = {
    Ownership_Type: rawType as OwnershipHistory['Ownership_Type'],
    Deed_No: cleanField(draft.Deed_No, 100),
    Municipality_Assessee_No: cleanField(draft.Municipality_Assessee_No, 100),
    Municipality_Holding_No: cleanField(draft.Municipality_Holding_No, 100),
    Khatian: cleanField(draft.Khatian, 100),
    JL_No: cleanField(draft.JL_No, 100),
    Remarks: cleanField(draft.Remarks, 300),
  };
  return { valid: true, payload };
}

export type PaymentHistoryIssueKind =
  | 'auth_failed'
  | 'missing_sheet_or_column'
  | 'sheets_api_failed'
  | 'missing_property_id'
  | 'missing_ownership_id'
  | 'no_active_ownership'
  | 'filters_excluded'
  | 'no_records';

export interface PaymentHistoryIssueResolution {
  kind: PaymentHistoryIssueKind;
  isError: boolean;
  messageEn: string;
  messageBn: string;
}

export function classifyResidentPaymentHistoryIssue(params: {
  dataLoadError?: string;
  isResident: boolean;
  isLoading?: boolean;
  propertyId?: string | null;
  ownershipId?: string | null;
  ownerships?: OwnershipHistory[];
  scopedReceiptsCount: number;
  filteredEntriesCount: number;
}): PaymentHistoryIssueResolution | null {
  const err = String(params.dataLoadError || '').trim();
  const lower = err.toLowerCase();

  if (err) {
    if (
      lower.includes('propertyid is not assigned') ||
      lower.includes('assigned propertyid')
    ) {
      return {
        kind: 'missing_property_id',
        isError: true,
        messageEn: err,
        messageBn: 'আপনার PropertyID নির্ধারিত হয়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
      };
    }
    if (
      lower.includes('ownership_id is not assigned') ||
      lower.includes('assigned ownership')
    ) {
      return {
        kind: 'missing_ownership_id',
        isError: true,
        messageEn: err,
        messageBn: 'আপনার Ownership_ID নির্ধারিত হয়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
      };
    }
    if (
      lower.includes('ownership mapping') ||
      lower.includes('ownerid does not match')
    ) {
      return {
        kind: 'no_active_ownership',
        isError: true,
        messageEn: err,
        messageBn: 'আপনার ফ্ল্যাটের জন্য সক্রিয় মালিকানা তথ্য মেলেনি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
      };
    }
    if (
      lower.includes('required sheet is missing') ||
      lower.includes('missing required column') ||
      lower.includes('required column(s) missing') ||
      lower.includes('header row is missing')
    ) {
      return {
        kind: 'missing_sheet_or_column',
        isError: true,
        messageEn: err,
        messageBn: `ডেটাবেস শীট বা কলাম অনুপস্থিত: ${err}`,
      };
    }
    if (
      lower.includes('permission denied') ||
      lower.includes('authentication') ||
      lower.includes('session') ||
      lower.includes('sign in') ||
      lower.includes('account is inactive') ||
      lower.includes('resident profile not found') ||
      lower.includes('unauthorized')
    ) {
      return {
        kind: 'auth_failed',
        isError: true,
        messageEn: err,
        messageBn: `অনুমোদন বা সেশন যাচাই ব্যর্থ হয়েছে: ${err}`,
      };
    }
    return {
      kind: 'sheets_api_failed',
      isError: true,
      messageEn: err,
      messageBn: `Google Sheets ডেটা লোড করা যায়নি: ${err}`,
    };
  }

  if (!params.isResident) {
    return null;
  }

  if (params.filteredEntriesCount > 0) {
    return null;
  }

  const pid = normId(params.propertyId);
  const oid = normId(params.ownershipId);

  if (!pid) {
    return {
      kind: 'missing_property_id',
      isError: true,
      messageEn: 'Your PropertyID is not assigned. Please contact your Society Admin.',
      messageBn: 'আপনার PropertyID নির্ধারিত হয়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
    };
  }

  if (!oid) {
    return {
      kind: 'missing_ownership_id',
      isError: true,
      messageEn: 'Your Ownership_ID is not assigned. Please contact your Society Admin.',
      messageBn: 'আপনার Ownership_ID নির্ধারিত হয়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
    };
  }

  const ownRows = params.ownerships || [];
  if (!params.isLoading && ownRows.length > 0) {
    const hasActiveMatch = ownRows.some((o) => {
      const st = normId(o.Ownership_Status);
      return (
        normId(o.PropertyID) === pid &&
        normId(o.Ownership_ID) === oid &&
        (st === 'CURRENT' || st === 'ACTIVE')
      );
    });
    if (!hasActiveMatch) {
      return {
        kind: 'no_active_ownership',
        isError: true,
        messageEn: 'No matching active Ownership History record found for your flat and Ownership_ID. Please contact your Society Admin.',
        messageBn: 'আপনার ফ্ল্যাট ও Ownership_ID-এর জন্য কোনো সক্রিয় মালিকানা রেকর্ড পাওয়া যায়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন।',
      };
    }
  }

  if (params.scopedReceiptsCount > 0) {
    return {
      kind: 'filters_excluded',
      isError: false,
      messageEn: 'No payment records match the applied filters.',
      messageBn: 'প্রয়োগকৃত ফিল্টারের সাথে কোনো পেমেন্ট রেকর্ড মেলেনি।',
    };
  }

  return {
    kind: 'no_records',
    isError: false,
    messageEn: 'No payment records found for your flat and active ownership.',
    messageBn: 'আপনার ফ্ল্যাট বা সক্রিয় মালিকানার জন্য কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।',
  };
}


