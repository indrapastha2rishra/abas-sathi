import type {
  BillWiseDetails,
  FinancialYearMaster,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
  RateMaster,
} from '../types/database';
import {
  computeInvoiceOutstandingBills,
  isExcludedAllocationStatus,
  isExcludedInvoiceStatus,
  roundMoney,
} from './invoiceOutstanding';

export type ReportKey =
  | 'monthly'
  | 'fy'
  | 'property_due'
  | 'owner_due'
  | 'ownership_due'
  | 'expense_summary'
  | 'balancesheet'
  | 'year_end';

export function resolveReportKey(tab?: string): ReportKey {
  switch (tab) {
    case 'reports_property_due':
      return 'property_due';
    case 'reports_balancesheet':
      return 'balancesheet';
    case 'reports_fy':
      return 'fy';
    case 'reports_expense_summary':
      return 'expense_summary';
    case 'reports_owner_due':
      return 'owner_due';
    case 'reports_ownership_due':
      return 'ownership_due';
    case 'reports_year_end':
      return 'year_end';
    case 'reports_monthly':
    default:
      return 'monthly';
  }
}

export function tabForReportKey(key: ReportKey): string {
  switch (key) {
    case 'property_due':
      return 'reports_property_due';
    case 'balancesheet':
      return 'reports_balancesheet';
    case 'fy':
      return 'reports_fy';
    case 'expense_summary':
      return 'reports_expense_summary';
    case 'owner_due':
      return 'reports_owner_due';
    case 'ownership_due':
      return 'reports_ownership_due';
    case 'year_end':
      return 'reports_year_end';
    case 'monthly':
    default:
      return 'reports_monthly';
  }
}

export function toReportAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? '').replace(/[^0-9.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const MONTH_NAME_TO_NUM: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function toReportDateKey(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : localDateKey(value);
  }
  const raw = String(value).trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(raw)) return raw.replace(/\//g, '-');
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const dMonY = raw.match(/^(\d{1,2})[\s/-]([A-Za-z]{3,9})[\s/-](\d{4})(?:[T ,]+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (dMonY) {
    const mm = MONTH_NAME_TO_NUM[dMonY[2].toLowerCase()];
    if (mm) return `${dMonY[3]}-${mm}-${dMonY[1].padStart(2, '0')}`;
  }
  if (raw.includes('T') || /[Zz]|[+-]\d{2}:?\d{2}$/.test(raw) || /\b(?:GMT|UTC)\b/i.test(raw)) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return localDateKey(parsed);
  }
  const ymdPrefix = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdPrefix) {
    return `${ymdPrefix[1]}-${ymdPrefix[2].padStart(2, '0')}-${ymdPrefix[3].padStart(2, '0')}`;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : localDateKey(parsed);
}

/**
 * Extracts a canonical YYYY-MM key strictly from Bill_Period_From.
 * Never falls back to Billing_Date or Due_Date.
 */
export function extractBillPeriodMonthKey(billPeriodFrom: unknown): string {
  if (billPeriodFrom === null || billPeriodFrom === undefined || billPeriodFrom === '') return '';
  if (billPeriodFrom instanceof Date) {
    return Number.isNaN(billPeriodFrom.getTime()) ? '' : localDateKey(billPeriodFrom).slice(0, 7);
  }
  const raw = String(billPeriodFrom).trim();
  if (!raw) return '';
  const ym = raw.match(/^(\d{4})[-/](\d{1,2})$/);
  if (ym) {
    const monthNum = Number(ym[2]);
    if (monthNum >= 1 && monthNum <= 12) {
      return `${ym[1]}-${String(monthNum).padStart(2, '0')}`;
    }
  }
  const myName = raw.match(/^([A-Za-z]{3,9})[\s/-](\d{4})$/);
  if (myName) {
    const mm = MONTH_NAME_TO_NUM[myName[1].toLowerCase()];
    if (mm) return `${myName[2]}-${mm}`;
  }
  const dateKey = toReportDateKey(raw);
  return /^\d{4}-\d{2}-\d{2}/.test(dateKey) ? dateKey.slice(0, 7) : '';
}

export const DUE_MONTH_ELIGIBILITY_THRESHOLD_PERCENT = 50;

/**
 * Calculates calendar-month Due Months strictly from Bill_Period_From and Bill_Period_To.
 * Formula: MAX(1, ((YEAR(To) - YEAR(From)) * 12) + (MONTH(To) - MONTH(From))).
 * Returns 0 safely if either date is missing or invalid.
 */
export function calculateInvoiceDueMonths(billPeriodFrom: unknown, billPeriodTo: unknown): number {
  const fromKey = extractBillPeriodMonthKey(billPeriodFrom);
  const toKey = extractBillPeriodMonthKey(billPeriodTo);
  const fromMatch = fromKey.match(/^(\d{4})-(\d{2})$/);
  const toMatch = toKey.match(/^(\d{4})-(\d{2})$/);
  if (!fromMatch || !toMatch) return 0;

  const fromYear = Number(fromMatch[1]);
  const fromMonth = Number(fromMatch[2]);
  const toYear = Number(toMatch[1]);
  const toMonth = Number(toMatch[2]);
  if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) return 0;

  const monthDiff = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  return Math.max(1, monthDiff);
}

/**
 * Checks whether an invoice qualifies for Due Month aggregation based on its
 * post-allocation outstanding percentage against the 50% eligibility threshold.
 */
export function isInvoiceDueMonthEligible(invoiceAmount: unknown, outstandingAmount: unknown): boolean {
  const invAmt = toReportAmount(invoiceAmount);
  const outAmt = toReportAmount(outstandingAmount);
  if (invAmt <= 0 || outAmt <= 0) return false;
  const outstandingPct = (outAmt / invAmt) * 100;
  return outstandingPct + 1e-9 >= DUE_MONTH_ELIGIBILITY_THRESHOLD_PERCENT;
}

export function formatDueMonthsLabel(dueMonths: unknown, language: 'en' | 'bn' = 'en'): string {
  const rawNum = Number(dueMonths);
  const count = Number.isFinite(rawNum) ? Math.max(0, Math.floor(rawNum)) : 0;
  if (language === 'bn') {
    return `${count} মাস`;
  }
  return count === 1 ? '1 Month' : `${count} Months`;
}

export function computeConfirmedInvoiceMetrics(
  invoices: InvoiceRegister[],
  receipts: FundInflowRegister[],
  billAllocations: BillWiseDetails[],
  now: Date = new Date()
) {
  return computeInvoiceOutstandingBills(invoices, billAllocations, receipts, now)
    .filter((inv) => !isExcludedInvoiceStatus(inv.Invoice_Status))
    .map((inv) => ({
      inv,
      net: inv.Net_Charge_Amount,
      paid: inv.Paid_Amount,
      due: inv.Calculated_Outstanding,
    }));
}

export interface PropertyOutstandingRow {
  propertyId: string;
  flatNo: string;
  tower: string;
  ownerName: string;
  invoiceCount: number;
  dueMonths: number;
  totalBilled: number;
  totalPaid: number;
  totalDue: number;
  status: 'Clear' | 'Pending';
}

export function computePropertyOutstandingRows(params: {
  properties: PropertyMaster[];
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  owners: OwnerMaster[];
  ownerships: OwnershipHistory[];
}): PropertyOutstandingRow[] {
  const { properties, invoices, receipts, billAllocations, owners, ownerships } = params;
  const ownerById = new Map<string, OwnerMaster>();
  (owners || []).forEach((o) => {
    if (o.OwnerID) ownerById.set(String(o.OwnerID), o);
  });
  const currentOwnByProp = new Map<string, OwnershipHistory>();
  (ownerships || []).forEach((h) => {
    if (h.PropertyID && String(h.Ownership_Status || '').trim().toLowerCase() === 'current') {
      currentOwnByProp.set(String(h.PropertyID), h);
    }
  });

  const grouped = new Map<string, PropertyOutstandingRow>();
  const dueMonthKeysByProp = new Map<string, Set<string>>();

  (properties || []).forEach((prop) => {
    const pid = String(prop.PropertyID || '');
    if (!pid) return;
    const curOwn = currentOwnByProp.get(pid);
    const owner = curOwn ? ownerById.get(String(curOwn.OwnerID || '')) : undefined;
    grouped.set(pid, {
      propertyId: pid,
      flatNo: String(prop.Flat_No || ''),
      tower: String(prop.Block_Tower || ''),
      ownerName: String(owner?.Owner_Name || ''),
      invoiceCount: 0,
      dueMonths: 0,
      totalBilled: 0,
      totalPaid: 0,
      totalDue: 0,
      status: 'Clear',
    });
  });

  computeConfirmedInvoiceMetrics(invoices, receipts, billAllocations).forEach(({ inv, net, paid, due }) => {
    const pid = String(inv.PropertyID || '');
    if (!pid) return;
    let entry = grouped.get(pid);
    if (!entry) {
      const owner = ownerById.get(String(inv.OwnerID || ''));
      entry = {
        propertyId: pid,
        flatNo: String(inv.Flat_Number || (inv as any).Flat_No || pid),
        tower: '',
        ownerName: String(inv.Owner_Name || owner?.Owner_Name || ''),
        invoiceCount: 0,
        dueMonths: 0,
        totalBilled: 0,
        totalPaid: 0,
        totalDue: 0,
        status: 'Clear',
      };
      grouped.set(pid, entry);
    }
    if (!entry.ownerName) {
      const owner = ownerById.get(String(inv.OwnerID || ''));
      entry.ownerName = String(inv.Owner_Name || owner?.Owner_Name || '');
    }
    entry.invoiceCount += 1;
    entry.totalBilled = Math.round((entry.totalBilled + net) * 100) / 100;
    entry.totalPaid = Math.round((entry.totalPaid + paid) * 100) / 100;
    entry.totalDue = Math.round((entry.totalDue + due) * 100) / 100;
    entry.status = entry.totalDue > 0 ? 'Pending' : 'Clear';
    if (due > 0) {
      const billMonth = extractBillPeriodMonthKey(inv.Bill_Period_From);
      if (billMonth) {
        let monthSet = dueMonthKeysByProp.get(pid);
        if (!monthSet) {
          monthSet = new Set<string>();
          dueMonthKeysByProp.set(pid, monthSet);
        }
        monthSet.add(billMonth);
      }
    }
  });

  return Array.from(grouped.values()).map((r) => ({
    ...r,
    dueMonths: dueMonthKeysByProp.get(r.propertyId)?.size || 0,
    ownerName: r.ownerName || 'Registered Owner',
  }));
}

function matchesOwnerFilterKey(
  inv: InvoiceRegister,
  selectedOwnerKey: string,
  ownerByIdUpper: Map<string, OwnerMaster>
): boolean {
  const target = String(selectedOwnerKey || '').trim();
  if (!target || target.toLowerCase() === 'all') return true;
  const targetUpper = target.toUpperCase();
  const invOwnerId = String(inv.OwnerID || (inv as any).Owner_ID || '').trim();
  const fallbackKey = String(invOwnerId || inv.Owner_Name || inv.PropertyID || 'UNMAPPED').trim();
  if (fallbackKey.toUpperCase() === targetUpper) return true;
  if (invOwnerId && invOwnerId.toUpperCase() === targetUpper) return true;
  const ownerRec = invOwnerId ? ownerByIdUpper.get(invOwnerId.toUpperCase()) : undefined;
  const invOwnerName = String(inv.Owner_Name || ownerRec?.Owner_Name || '').trim().toUpperCase();
  return Boolean(invOwnerName && invOwnerName === targetUpper);
}

export function computeOwnerOutstandingRows(params: {
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  owners: OwnerMaster[];
  properties: PropertyMaster[];
  fyStartDate?: string;
  fyEndDate?: string;
  selectedOwnerKey?: string;
}) {
  const {
    invoices,
    receipts,
    billAllocations,
    owners,
    properties,
    fyStartDate = '',
    fyEndDate = '',
    selectedOwnerKey = 'all',
  } = params;
  const fyStart = toReportDateKey(fyStartDate);
  const fyEnd = toReportDateKey(fyEndDate);
  const hasFyBounds = Boolean(fyStart && fyEnd);
  const ownerById = new Map((owners || []).map((o) => [String(o.OwnerID || ''), o]));
  const ownerByIdUpper = new Map((owners || []).map((o) => [String(o.OwnerID || '').trim().toUpperCase(), o]));
  const propById = new Map((properties || []).map((p) => [String(p.PropertyID || ''), p]));
  const grouped = new Map<
    string,
    {
      OwnerID: string;
      Owner_Name: string;
      flats: Set<string>;
      dueMonthKeys: Set<string>;
      Invoice_Count: number;
      Total_Billed: number;
      Total_Paid: number;
      Outstanding: number;
    }
  >();

  computeConfirmedInvoiceMetrics(invoices, receipts, billAllocations).forEach(({ inv, net, paid, due }) => {
    if (due <= 0) return;
    if (hasFyBounds) {
      const invDate =
        toReportDateKey(inv.Billing_Date) ||
        toReportDateKey(inv.Bill_Period_From) ||
        toReportDateKey(inv.Due_Date) ||
        toReportDateKey(inv.Created_At);
      if (!invDate || invDate < fyStart || invDate > fyEnd) return;
    }
    if (!matchesOwnerFilterKey(inv, selectedOwnerKey, ownerByIdUpper)) return;

    const key = String(inv.OwnerID || inv.Owner_Name || inv.PropertyID || 'UNMAPPED');
    const owner = ownerById.get(String(inv.OwnerID || ''));
    const prop = propById.get(String(inv.PropertyID || ''));
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        OwnerID: String(inv.OwnerID || '—'),
        Owner_Name: String(inv.Owner_Name || owner?.Owner_Name || 'Registered Owner'),
        flats: new Set<string>(),
        dueMonthKeys: new Set<string>(),
        Invoice_Count: 0,
        Total_Billed: 0,
        Total_Paid: 0,
        Outstanding: 0,
      };
      grouped.set(key, entry);
    }
    const flatLabel = String(inv.Flat_Number || (inv as any).Flat_No || prop?.Flat_No || inv.PropertyID || '');
    if (flatLabel) entry.flats.add(flatLabel);
    const billMonth = extractBillPeriodMonthKey(inv.Bill_Period_From);
    if (billMonth) entry.dueMonthKeys.add(billMonth);
    entry.Invoice_Count += 1;
    entry.Total_Billed = Math.round((entry.Total_Billed + net) * 100) / 100;
    entry.Total_Paid = Math.round((entry.Total_Paid + paid) * 100) / 100;
    entry.Outstanding = Math.round((entry.Outstanding + due) * 100) / 100;
  });

  return Array.from(grouped.values())
    .map((e) => ({
      OwnerID: e.OwnerID,
      Owner_Name: e.Owner_Name,
      Property_Count: e.flats.size,
      Flat_Numbers: Array.from(e.flats).join(', '),
      Invoice_Count: e.Invoice_Count,
      Due_Months: e.dueMonthKeys.size,
      Total_Billed: e.Total_Billed,
      Total_Paid: e.Total_Paid,
      Outstanding: e.Outstanding,
    }))
    .sort((a, b) => b.Outstanding - a.Outstanding);
}

export interface OwnerStatementInvoiceDetail {
  InvoiceID: string;
  Invoice_Number: string;
  Billing_Date: string;
  Bill_Period_From: string;
  Bill_Period_To: string;
  Purpose: string;
  Invoice_Amount: number;
  Paid_Amount: number;
  Outstanding_Amount: number;
}

export interface OwnerStatementOwnershipBlock {
  Ownership_ID: string;
  PropertyID: string;
  Flat_No: string;
  Floor_No: number | string;
  OwnerID: string;
  Owner_Name: string;
  Ownership_Start_Date: string;
  Ownership_End_Date: string;
  Ownership_Status: string;
  Invoice_Count: number;
  Total_Invoice_Amount: number;
  Total_Paid_Amount: number;
  Total_Outstanding_Amount: number;
  invoices: OwnerStatementInvoiceDetail[];
}

export interface OwnerOutstandingStatementPrintData {
  blocks: OwnerStatementOwnershipBlock[];
  selectedOwnerName: string;
  totals: {
    ownerCount: number;
    ownershipCount: number;
    invoiceCount: number;
    totalInvoiceAmount: number;
    totalPaidAmount: number;
    totalOutstandingAmount: number;
  };
}

export function buildOwnerOutstandingStatementPrintData(params: {
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  ownerships: OwnershipHistory[];
  properties: PropertyMaster[];
  owners: OwnerMaster[];
  rates?: RateMaster[];
  fyStartDate?: string;
  fyEndDate?: string;
  selectedOwnerKey?: string;
}): OwnerOutstandingStatementPrintData {
  const {
    invoices = [],
    receipts = [],
    billAllocations = [],
    ownerships = [],
    properties = [],
    owners = [],
    rates = [],
    fyStartDate = '',
    fyEndDate = '',
    selectedOwnerKey = 'all',
  } = params;

  const fyStart = toReportDateKey(fyStartDate);
  const fyEnd = toReportDateKey(fyEndDate);
  const hasFyBounds = Boolean(fyStart && fyEnd);

  const ownershipByIdUpper = new Map<string, OwnershipHistory>();
  (ownerships || []).forEach((o) => {
    const id = String(o.Ownership_ID || (o as any).OwnershipID || '').trim();
    if (id) ownershipByIdUpper.set(id.toUpperCase(), o);
  });

  const propByIdUpper = new Map<string, PropertyMaster>();
  (properties || []).forEach((p) => {
    const id = String(p.PropertyID || (p as any).Property_ID || '').trim();
    if (id) propByIdUpper.set(id.toUpperCase(), p);
  });

  const ownerByIdUpper = new Map<string, OwnerMaster>();
  (owners || []).forEach((o) => {
    const id = String(o.OwnerID || (o as any).Owner_ID || '').trim();
    if (id) ownerByIdUpper.set(id.toUpperCase(), o);
  });

  const rateByIdUpper = new Map<string, RateMaster>();
  (rates || []).forEach((r) => {
    const id = String(r.RateID || (r as any).Rate_ID || '').trim();
    if (id) rateByIdUpper.set(id.toUpperCase(), r);
  });

  const blockMap = new Map<
    string,
    OwnerStatementOwnershipBlock & {
      _sortableInvoices: Array<OwnerStatementInvoiceDetail & { _sortDate: string }>;
    }
  >();

  computeConfirmedInvoiceMetrics(invoices, receipts, billAllocations).forEach(({ inv, net, paid, due }) => {
    if (due <= 0) return;

    const invDateKey =
      toReportDateKey(inv.Billing_Date) ||
      toReportDateKey(inv.Bill_Period_From) ||
      toReportDateKey(inv.Due_Date) ||
      toReportDateKey(inv.Created_At);
    if (hasFyBounds && (!invDateKey || invDateKey < fyStart || invDateKey > fyEnd)) return;
    if (!matchesOwnerFilterKey(inv, selectedOwnerKey, ownerByIdUpper)) return;

    const rawOwnershipId = String(inv.Ownership_ID || (inv as any).OwnershipID || '').trim();
    const history = rawOwnershipId ? ownershipByIdUpper.get(rawOwnershipId.toUpperCase()) : undefined;
    const ownershipId = String(history?.Ownership_ID || rawOwnershipId).trim();
    const propertyId = String(inv.PropertyID || (inv as any).Property_ID || history?.PropertyID || '').trim();
    const ownerId = String(inv.OwnerID || (inv as any).Owner_ID || history?.OwnerID || '').trim();
    const prop = propertyId ? propByIdUpper.get(propertyId.toUpperCase()) : undefined;
    const owner = ownerId ? ownerByIdUpper.get(ownerId.toUpperCase()) : undefined;
    const ownerName = String(inv.Owner_Name || owner?.Owner_Name || 'Registered Owner').trim();
    const flatNo = String(inv.Flat_Number || (inv as any).Flat_No || prop?.Flat_No || (prop as any)?.['Flat No.'] || propertyId || '—').trim();
    const floorNo = resolveFloorValue(prop, inv, history);

    // Maintain strict Ownership_ID grouping so different ownership periods never mix
    const groupKey = ownershipId ? ownershipId.toUpperCase() : `UNLINKED:${propertyId.toUpperCase()}:${ownerId.toUpperCase() || ownerName.toUpperCase()}`;

    let block = blockMap.get(groupKey);
    if (!block) {
      block = {
        Ownership_ID: ownershipId || 'Unlinked',
        PropertyID: propertyId,
        Flat_No: flatNo,
        Floor_No: floorNo,
        OwnerID: ownerId || '—',
        Owner_Name: ownerName,
        Ownership_Start_Date: String(history?.Ownership_Start_Date || ''),
        Ownership_End_Date: String(history?.Ownership_End_Date || ''),
        Ownership_Status: String(history?.Ownership_Status || (ownershipId ? 'Historical' : 'Unlinked')),
        Invoice_Count: 0,
        Total_Invoice_Amount: 0,
        Total_Paid_Amount: 0,
        Total_Outstanding_Amount: 0,
        invoices: [],
        _sortableInvoices: [],
      };
      blockMap.set(groupKey, block);
    }

    const rateId = String(inv.RateID || (inv as any).Rate_ID || '').trim();
    const rateObj = rateId ? rateByIdUpper.get(rateId.toUpperCase()) : undefined;
    const billingDate = toReportDateKey(inv.Billing_Date) || toReportDateKey(inv.Created_At);

    block.Invoice_Count += 1;
    block.Total_Invoice_Amount = roundMoney(block.Total_Invoice_Amount + net);
    block.Total_Paid_Amount = roundMoney(block.Total_Paid_Amount + paid);
    block.Total_Outstanding_Amount = roundMoney(block.Total_Outstanding_Amount + due);
    block._sortableInvoices.push({
      InvoiceID: String(inv.InvoiceID || ''),
      Invoice_Number: String(inv.Invoice_Number || inv.InvoiceID || '—'),
      Billing_Date: billingDate,
      Bill_Period_From: String(inv.Bill_Period_From || ''),
      Bill_Period_To: String(inv.Bill_Period_To || ''),
      Purpose: normalizePurposeLabel(inv.Purpose || rateObj?.Purpose),
      Invoice_Amount: roundMoney(net),
      Paid_Amount: roundMoney(paid),
      Outstanding_Amount: roundMoney(due),
      _sortDate: invDateKey,
    });
  });

  const blocks: OwnerStatementOwnershipBlock[] = Array.from(blockMap.values())
    .map(({ _sortableInvoices, ...block }) => ({
      ...block,
      invoices: [..._sortableInvoices]
        .sort((a, b) => {
          const cmp = a._sortDate.localeCompare(b._sortDate);
          if (cmp !== 0) return cmp;
          return String(a.Invoice_Number).localeCompare(String(b.Invoice_Number), undefined, { numeric: true });
        })
        .map(({ _sortDate: _ignore, ...detail }) => detail),
    }))
    .sort((a, b) => {
      const floorA = getFloorMeta(a.Floor_No);
      const floorB = getFloorMeta(b.Floor_No);
      if (floorA.floorRank !== floorB.floorRank) return floorA.floorRank - floorB.floorRank;
      const flatCmp = String(a.Flat_No || a.PropertyID || '').localeCompare(
        String(b.Flat_No || b.PropertyID || ''),
        undefined,
        { numeric: true, sensitivity: 'base' }
      );
      if (flatCmp !== 0) return flatCmp;
      const startCmp = toReportDateKey(a.Ownership_Start_Date).localeCompare(toReportDateKey(b.Ownership_Start_Date));
      if (startCmp !== 0) return startCmp;
      return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
    });

  const uniqueOwners = new Set<string>();
  let invoiceCount = 0;
  let totalInvoiceAmount = 0;
  let totalPaidAmount = 0;
  let totalOutstandingAmount = 0;
  blocks.forEach((b) => {
    uniqueOwners.add(b.OwnerID && b.OwnerID !== '—' ? b.OwnerID.toUpperCase() : b.Owner_Name.toUpperCase());
    invoiceCount += b.Invoice_Count;
    totalInvoiceAmount = roundMoney(totalInvoiceAmount + b.Total_Invoice_Amount);
    totalPaidAmount = roundMoney(totalPaidAmount + b.Total_Paid_Amount);
    totalOutstandingAmount = roundMoney(totalOutstandingAmount + b.Total_Outstanding_Amount);
  });

  const normalizedFilter = String(selectedOwnerKey || '').trim();
  let selectedOwnerName = '';
  if (normalizedFilter && normalizedFilter.toLowerCase() !== 'all') {
    const matchedOwner = ownerByIdUpper.get(normalizedFilter.toUpperCase());
    selectedOwnerName = matchedOwner?.Owner_Name || blocks[0]?.Owner_Name || normalizedFilter;
  }

  return {
    blocks,
    selectedOwnerName,
    totals: {
      ownerCount: uniqueOwners.size,
      ownershipCount: blocks.length,
      invoiceCount,
      totalInvoiceAmount,
      totalPaidAmount,
      totalOutstandingAmount,
    },
  };
}

export function resolveFloorValue(
  prop?: Partial<PropertyMaster> | Record<string, any> | null,
  inv?: Partial<InvoiceRegister> | Record<string, any> | null,
  history?: Partial<OwnershipHistory> | Record<string, any> | null
): number | string {
  const candidates = [
    prop?.Floor_No,
    (prop as any)?.['Floor No.'],
    (prop as any)?.['Floor No'],
    (inv as any)?.Floor_No,
    (history as any)?.Floor_No,
  ];
  for (const raw of candidates) {
    if (raw === undefined || raw === null) continue;
    const str = String(raw).trim();
    if (str === '') continue;
    const num = Number(str);
    return Number.isFinite(num) ? num : str;
  }
  return '';
}

export function getFloorMeta(floorNo: unknown): { floorKey: string; floorLabel: string; floorRank: number } {
  if (floorNo === undefined || floorNo === null || String(floorNo).trim() === '') {
    return { floorKey: '__UNASSIGNED__', floorLabel: 'Unassigned Floor', floorRank: Number.MAX_SAFE_INTEGER };
  }
  const str = String(floorNo).trim();
  const num = Number(str);
  if (Number.isFinite(num)) {
    return {
      floorKey: String(num),
      floorLabel: `Floor ${num}`,
      floorRank: num,
    };
  }
  return {
    floorKey: str,
    floorLabel: /^floor\b/i.test(str) ? str : `Floor ${str}`,
    floorRank: Number.MAX_SAFE_INTEGER - 1,
  };
}

export interface OwnershipFloorGroup<T = any> {
  floorKey: string;
  floorLabel: string;
  floorRank: number;
  ownershipCount: number;
  invoiceCount: number;
  totalBilled: number;
  totalReceived?: number;
  totalPaid: number;
  totalOutstanding: number;
  totalAdvance?: number;
  rows: T[];
}

export function groupOwnershipOutstandingByFloor<T extends Record<string, any>>(
  rows: T[],
  properties: PropertyMaster[] = []
): OwnershipFloorGroup<T>[] {
  const propById = new Map<string, PropertyMaster>();
  const propByFlat = new Map<string, PropertyMaster>();
  (properties || []).forEach((p) => {
    if (p.PropertyID) propById.set(String(p.PropertyID).trim(), p);
    if (p.Flat_No) propByFlat.set(String(p.Flat_No).trim().toLowerCase(), p);
  });

  const groups = new Map<string, OwnershipFloorGroup<T>>();

  (rows || []).forEach((row) => {
    const prop =
      propById.get(String(row.PropertyID || '').trim()) ||
      propByFlat.get(String(row.Flat_No || '').trim().toLowerCase());
    const floorVal =
      row.Floor_No !== undefined && row.Floor_No !== null && String(row.Floor_No).trim() !== ''
        ? row.Floor_No
        : resolveFloorValue(prop);
    const meta = getFloorMeta(floorVal);
    let grp = groups.get(meta.floorKey);
    if (!grp) {
      grp = {
        floorKey: meta.floorKey,
        floorLabel: meta.floorLabel,
        floorRank: meta.floorRank,
        ownershipCount: 0,
        invoiceCount: 0,
        totalBilled: 0,
        totalReceived: 0,
        totalPaid: 0,
        totalOutstanding: 0,
        totalAdvance: 0,
        rows: [],
      };
      groups.set(meta.floorKey, grp);
    }
    const enriched =
      row.Floor_No === floorVal
        ? row
        : ({ ...row, Floor_No: floorVal } as T);
    grp.rows.push(enriched);
    grp.ownershipCount += 1;
    grp.invoiceCount += Number(row.Invoice_Count || 0);
    grp.totalBilled = Math.round((grp.totalBilled + toReportAmount(row.Total_Billed)) * 100) / 100;
    grp.totalReceived = Math.round(((grp.totalReceived || 0) + toReportAmount(row.Total_Received)) * 100) / 100;
    grp.totalPaid = Math.round((grp.totalPaid + toReportAmount(row.Total_Paid)) * 100) / 100;
    grp.totalOutstanding = Math.round((grp.totalOutstanding + toReportAmount(row.Outstanding)) * 100) / 100;
    grp.totalAdvance = Math.round(((grp.totalAdvance || 0) + toReportAmount(row.Advance_Balance)) * 100) / 100;
  });

  return Array.from(groups.values())
    .sort((a, b) => {
      if (a.floorRank !== b.floorRank) return a.floorRank - b.floorRank;
      return a.floorLabel.localeCompare(b.floorLabel, undefined, { numeric: true, sensitivity: 'base' });
    })
    .map((grp) => ({
      ...grp,
      rows: [...grp.rows].sort((a, b) => {
        const flatA = String(a.Flat_No || a.PropertyID || '').trim();
        const flatB = String(b.Flat_No || b.PropertyID || '').trim();
        const flatCmp = flatA.localeCompare(flatB, undefined, { numeric: true, sensitivity: 'base' });
        if (flatCmp !== 0) return flatCmp;
        const dateCmp = toReportDateKey(a.Ownership_Start_Date).localeCompare(toReportDateKey(b.Ownership_Start_Date));
        if (dateCmp !== 0) return dateCmp;
        return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
      }),
    }));
}

export interface OwnershipPurposeGroup<T = any> {
  purposeKey: string;
  purposeLabel: string;
  ownershipCount: number;
  invoiceCount: number;
  pendingInvoiceCount: number;
  totalBilled: number;
  totalPaid: number;
  totalOutstanding: number;
  lastInvoicePeriod?: string;
  lastInvoicePeriodFrom?: string;
  lastInvoicePeriodTo?: string;
  rows: T[];
}

export function normalizePurposeLabel(raw: unknown): string {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
  return cleaned || 'General / Unspecified';
}

export function groupOwnershipOutstandingByPurpose<T extends Record<string, any>>(
  rows: T[]
): OwnershipPurposeGroup<T>[] {
  const groups = new Map<string, OwnershipPurposeGroup<T>>();

  (rows || []).forEach((row) => {
    const purposeLabel = normalizePurposeLabel(row.Purpose);
    const purposeKey = purposeLabel.toLowerCase();
    let grp = groups.get(purposeKey);
    if (!grp) {
      grp = {
        purposeKey,
        purposeLabel,
        ownershipCount: 0,
        invoiceCount: 0,
        pendingInvoiceCount: 0,
        totalBilled: 0,
        totalPaid: 0,
        totalOutstanding: 0,
        lastInvoicePeriod: '',
        lastInvoicePeriodFrom: '',
        lastInvoicePeriodTo: '',
        rows: [],
      };
      groups.set(purposeKey, grp);
    }
    const enriched = row.Purpose === purposeLabel ? row : ({ ...row, Purpose: purposeLabel } as T);
    grp.rows.push(enriched);
    grp.ownershipCount += 1;
    grp.invoiceCount += Number(row.Invoice_Count || 0);
    grp.pendingInvoiceCount += Number(row.Pending_Invoice_Count ?? row.Invoice_Count ?? 0);
    grp.totalBilled = Math.round((grp.totalBilled + toReportAmount(row.Total_Billed)) * 100) / 100;
    grp.totalPaid = Math.round((grp.totalPaid + toReportAmount(row.Total_Paid)) * 100) / 100;
    grp.totalOutstanding = Math.round((grp.totalOutstanding + toReportAmount(row.Outstanding)) * 100) / 100;
    const rowToKey = extractBillPeriodMonthKey(
      row.Last_Invoice_Period_To ?? row.lastInvoicePeriodTo ?? row.Last_Invoice_Period ?? row.lastInvoicePeriod
    );
    const rowFromKey = extractBillPeriodMonthKey(
      row.Last_Invoice_Period_From ?? row.lastInvoicePeriodFrom
    );
    const effectiveTo = rowToKey || rowFromKey;
    const effectiveFrom = rowFromKey || rowToKey;
    if (
      effectiveTo &&
      (!grp.lastInvoicePeriodTo ||
        effectiveTo > grp.lastInvoicePeriodTo ||
        (effectiveTo === grp.lastInvoicePeriodTo &&
          Boolean(rowFromKey) &&
          (!grp.lastInvoicePeriodFrom || effectiveFrom > grp.lastInvoicePeriodFrom)))
    ) {
      grp.lastInvoicePeriod = effectiveTo;
      grp.lastInvoicePeriodTo = effectiveTo;
      grp.lastInvoicePeriodFrom = effectiveFrom;
    }
  });

  return Array.from(groups.values())
    .sort((a, b) => {
      if (b.totalOutstanding !== a.totalOutstanding) return b.totalOutstanding - a.totalOutstanding;
      return a.purposeLabel.localeCompare(b.purposeLabel, undefined, { sensitivity: 'base' });
    })
    .map((grp) => ({
      ...grp,
      rows: [...grp.rows].sort((a, b) => {
        const floorA = getFloorMeta(a.Floor_No);
        const floorB = getFloorMeta(b.Floor_No);
        if (floorA.floorRank !== floorB.floorRank) return floorA.floorRank - floorB.floorRank;
        const flatCmp = String(a.Flat_No || a.PropertyID || '').localeCompare(
          String(b.Flat_No || b.PropertyID || ''),
          undefined,
          { numeric: true, sensitivity: 'base' }
        );
        if (flatCmp !== 0) return flatCmp;
        return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
      }),
    }));
}

export interface FloorSummaryRow {
  floorKey: string;
  floorLabel: string;
  floorRank: number;
  ownershipCount: number;
  totalBilled: number;
  totalPaid: number;
  totalOutstanding: number;
}

export function computeFloorSummaryFromPurposeGroups(
  purposeGroups: Array<{ floorGroups: Array<{ floorKey: string; floorLabel: string; floorRank: number; rows: any[] }> }> = []
): FloorSummaryRow[] {
  const byFloor = new Map<
    string,
    {
      floorKey: string;
      floorLabel: string;
      floorRank: number;
      ownershipKeys: Set<string>;
      totalBilled: number;
      totalPaid: number;
      totalOutstanding: number;
    }
  >();

  (purposeGroups || []).forEach((pGrp) => {
    (pGrp.floorGroups || []).forEach((fGrp) => {
      let entry = byFloor.get(fGrp.floorKey);
      if (!entry) {
        entry = {
          floorKey: fGrp.floorKey,
          floorLabel: fGrp.floorLabel,
          floorRank: fGrp.floorRank,
          ownershipKeys: new Set<string>(),
          totalBilled: 0,
          totalPaid: 0,
          totalOutstanding: 0,
        };
        byFloor.set(fGrp.floorKey, entry);
      }
      (fGrp.rows || []).forEach((row: any, idx: number) => {
        const ownKey = String(row.Ownership_ID || '').trim().toUpperCase() ||
          `UNLINKED:${String(row.PropertyID || '').trim().toUpperCase()}:${String(row.OwnerID || row.Owner_Name || idx).trim().toUpperCase()}`;
        entry!.ownershipKeys.add(ownKey);
        entry!.totalBilled = roundMoney(entry!.totalBilled + toReportAmount(row.Total_Billed));
        entry!.totalPaid = roundMoney(entry!.totalPaid + toReportAmount(row.Total_Paid));
        entry!.totalOutstanding = roundMoney(entry!.totalOutstanding + toReportAmount(row.Outstanding));
      });
    });
  });

  return Array.from(byFloor.values())
    .map(({ ownershipKeys, ...rest }) => ({
      ...rest,
      ownershipCount: ownershipKeys.size,
    }))
    .sort((a, b) => {
      if (a.floorRank !== b.floorRank) return a.floorRank - b.floorRank;
      return a.floorLabel.localeCompare(b.floorLabel, undefined, { numeric: true, sensitivity: 'base' });
    });
}

const ALLOC_ERR_TOKENS = new Set(['UNALLOCATED_ADVANCE', '#N/A', '#VALUE!', '#REF!', '#NAME?']);
const cleanAllocInvoiceRef = (raw: unknown): string => {
  const s = String(raw || '').trim();
  if (!s) return '';
  return ALLOC_ERR_TOKENS.has(s.toUpperCase()) ? '' : s;
};

export interface OwnershipBalanceValidationResult {
  valid: boolean;
  checkedCount: number;
  discrepancyCount: number;
  discrepancies: Array<{
    Ownership_ID: string;
    PropertyID: string;
    Total_Billed: number;
    Total_Paid: number;
    Outstanding: number;
    Expected_Outstanding: number;
  }>;
}

export function validateOwnershipBalanceEquations(
  rows: Array<{
    Ownership_ID?: unknown;
    PropertyID?: unknown;
    Total_Billed?: unknown;
    Total_Paid?: unknown;
    Outstanding?: unknown;
  }>
): OwnershipBalanceValidationResult {
  const discrepancies: OwnershipBalanceValidationResult['discrepancies'] = [];
  const list = rows || [];
  list.forEach((r) => {
    const billed = roundMoney(Math.max(0, toReportAmount(r.Total_Billed)));
    const paid = roundMoney(Math.max(0, toReportAmount(r.Total_Paid)));
    const actualOutstanding = roundMoney(Math.max(0, toReportAmount(r.Outstanding)));
    const expectedOutstanding = roundMoney(Math.max(0, roundMoney(billed - paid)));
    if (Math.abs(actualOutstanding - expectedOutstanding) > 0.01) {
      discrepancies.push({
        Ownership_ID: String(r.Ownership_ID || ''),
        PropertyID: String(r.PropertyID || ''),
        Total_Billed: billed,
        Total_Paid: paid,
        Outstanding: actualOutstanding,
        Expected_Outstanding: expectedOutstanding,
      });
    }
  });
  return {
    valid: discrepancies.length === 0,
    checkedCount: list.length,
    discrepancyCount: discrepancies.length,
    discrepancies,
  };
}

export function computeOwnershipOutstandingClient(params: {
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  ownerships: OwnershipHistory[];
  properties: PropertyMaster[];
  owners: OwnerMaster[];
  rates?: RateMaster[];
  asOfDate?: string | Date;
}) {
  const { invoices, receipts, billAllocations, ownerships, properties, owners, rates = [] } = params;
  const normName = (v: unknown) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();

  const ownershipByIdUpper = new Map<string, OwnershipHistory>();
  (ownerships || []).forEach((o) => {
    const id = String(o.Ownership_ID || (o as any).OwnershipID || '').trim();
    if (id) ownershipByIdUpper.set(id.toUpperCase(), o);
  });

  const propByIdUpper = new Map<string, PropertyMaster>();
  const flatToPropIdsUpper = new Map<string, Set<string>>();
  (properties || []).forEach((p) => {
    const id = String(p.PropertyID || (p as any).Property_ID || '').trim();
    if (id) propByIdUpper.set(id.toUpperCase(), p);
    const flat = String(p.Flat_No || (p as any)['Flat No.'] || '').trim().toLowerCase();
    if (id && flat) {
      const set = flatToPropIdsUpper.get(flat) || new Set<string>();
      set.add(id);
      flatToPropIdsUpper.set(flat, set);
    }
  });

  const resolveCanonicalPropertyId = (rawProp: string): string => {
    const trimmed = String(rawProp || '').trim();
    if (!trimmed) return '';
    if (propByIdUpper.has(trimmed.toUpperCase())) {
      const matched = propByIdUpper.get(trimmed.toUpperCase());
      return String(matched?.PropertyID || (matched as any)?.Property_ID || trimmed).trim();
    }
    const candidates = flatToPropIdsUpper.get(trimmed.toLowerCase());
    if (candidates && candidates.size === 1) {
      return Array.from(candidates)[0];
    }
    return trimmed;
  };

  const ownerByIdUpper = new Map<string, OwnerMaster>();
  (owners || []).forEach((o) => {
    const id = String(o.OwnerID || (o as any).Owner_ID || '').trim();
    if (id) ownerByIdUpper.set(id.toUpperCase(), o);
  });

  const rateByIdUpper = new Map<string, RateMaster>();
  (rates || []).forEach((rt) => {
    const id = String(rt.RateID || (rt as any).Rate_ID || '').trim();
    if (id) rateByIdUpper.set(id.toUpperCase(), rt);
  });

  interface ReceiptLookupMeta {
    status: string;
    ownerId: string;
    ownerName: string;
    ownershipId: string;
    propertyId: string;
    recDate: string;
  }
  const receiptByTxnIdUpper = new Map<string, ReceiptLookupMeta>();
  const receiptByReceiptNoUpper = new Map<string, ReceiptLookupMeta>();
  const lastConfirmedReceiptDateByOwnershipUpper = new Map<string, string>();
  const lastConfirmedReceiptDateByPropOwnerUpper = new Map<string, string>();
  const maxDateStr = (a: string | undefined, b: string | undefined): string => {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sa) return sb;
    if (!sb) return sa;
    return sb > sa ? sb : sa;
  };
  const upsertReceiptLookup = (map: Map<string, ReceiptLookupMeta>, key: string, meta: ReceiptLookupMeta) => {
    if (!key) return;
    const existing = map.get(key);
    if (!existing || existing.status !== 'confirmed' || meta.status === 'confirmed') {
      map.set(key, meta);
    }
  };
  (receipts || []).forEach((r) => {
    const recDate =
      toReportDateKey(r.Date_Of_Received) ||
      toReportDateKey((r as any).Receipt_Date) ||
      toReportDateKey((r as any).Date_Of_Receipt) ||
      toReportDateKey((r as any).Payment_Date) ||
      toReportDateKey(r.Created_At);
    const meta: ReceiptLookupMeta = {
      status: String(r.Receipt_Status || (r as any).Status || '').trim().toLowerCase(),
      ownerId: String(r.OwnerID || (r as any).Owner_ID || '').trim(),
      ownerName: String(r.Owner_Name || '').trim(),
      ownershipId: String(r.Ownership_ID || (r as any).OwnershipID || '').trim(),
      propertyId: resolveCanonicalPropertyId(String(r.PropertyID || (r as any).Property_ID || '').trim()),
      recDate,
    };
    const txnId = String(r.Transaction_ID || (r as any).TransactionID || (r as any).Txn_ID || '').trim().toUpperCase();
    const recNo = String(r.Receipt_Number || (r as any).Receipt_No || (r as any).ReceiptNo || '').trim().toUpperCase();
    upsertReceiptLookup(receiptByTxnIdUpper, txnId, meta);
    upsertReceiptLookup(receiptByReceiptNoUpper, recNo, meta);
    if (meta.status === 'confirmed' && recDate) {
      if (meta.ownershipId) {
        const ownUp = meta.ownershipId.toUpperCase();
        lastConfirmedReceiptDateByOwnershipUpper.set(
          ownUp,
          maxDateStr(lastConfirmedReceiptDateByOwnershipUpper.get(ownUp), recDate)
        );
      } else if (meta.propertyId && meta.ownerId) {
        const poKey = `${meta.propertyId.toUpperCase()}::${meta.ownerId.toUpperCase()}`;
        lastConfirmedReceiptDateByPropOwnerUpper.set(
          poKey,
          maxDateStr(lastConfirmedReceiptDateByPropOwnerUpper.get(poKey), recDate)
        );
      }
    }
  });

  interface IssuedInvoiceMeta {
    key: string;
    invId: string;
    invNum: string;
    ownershipId: string;
    propertyId: string;
    ownerId: string;
    ownerName: string;
  }

  const issuedInvoiceByIdUpper = new Map<string, IssuedInvoiceMeta>();
  const issuedInvoicesByNumberUpper = new Map<string, IssuedInvoiceMeta[]>();
  const excludedInvoiceByIdUpper = new Set<string>();
  const excludedInvoiceByNumberUpper = new Set<string>();
  const keyByUpperKey = new Map<string, string>();
  const keysByPropertyAndOwnerUpper = new Map<string, Set<string>>();
  const keysByPropertyUpper = new Map<string, Set<string>>();
  const grouped = new Map<string, any>();
  const lastInvoicePeriodByPurpose = new Map<string, { from: string; to: string; hasExplicitFrom: boolean }>();

  (invoices || []).forEach((inv) => {
    const invIdRaw = cleanAllocInvoiceRef(inv.InvoiceID || (inv as any).Invoice_ID);
    const invNumRaw = cleanAllocInvoiceRef(inv.Invoice_Number || (inv as any).Invoice_No);
    if (isExcludedInvoiceStatus(inv.Invoice_Status)) {
      if (invIdRaw) excludedInvoiceByIdUpper.add(invIdRaw.toUpperCase());
      if (invNumRaw) excludedInvoiceByNumberUpper.add(invNumRaw.toUpperCase());
      return;
    }

    const rawOwnershipId = String(inv.Ownership_ID || (inv as any).OwnershipID || '').trim();
    const history = rawOwnershipId ? ownershipByIdUpper.get(rawOwnershipId.toUpperCase()) : undefined;
    const ownershipId = String(history?.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId(
      String(inv.PropertyID || (inv as any).Property_ID || history?.PropertyID || '').trim()
    );
    const ownerId = String(inv.OwnerID || (inv as any).Owner_ID || history?.OwnerID || '').trim();
    const key = ownershipId || `UNLINKED:${propertyId}:${ownerId}`;
    keyByUpperKey.set(key.toUpperCase(), key);

    if (propertyId) {
      const propSet = keysByPropertyUpper.get(propertyId.toUpperCase()) || new Set<string>();
      propSet.add(key);
      keysByPropertyUpper.set(propertyId.toUpperCase(), propSet);
    }
    if (propertyId && ownerId) {
      const poKey = `${propertyId.toUpperCase()}::${ownerId.toUpperCase()}`;
      const set = keysByPropertyAndOwnerUpper.get(poKey) || new Set<string>();
      set.add(key);
      keysByPropertyAndOwnerUpper.set(poKey, set);
    }

    const prop = propertyId ? propByIdUpper.get(propertyId.toUpperCase()) : undefined;
    const owner = ownerId ? ownerByIdUpper.get(ownerId.toUpperCase()) : undefined;
    const ownerName = String(inv.Owner_Name || owner?.Owner_Name || '').trim();
    const invId = invIdRaw;
    const invNum = invNumRaw;

    const meta: IssuedInvoiceMeta = {
      key,
      invId,
      invNum,
      ownershipId,
      propertyId,
      ownerId,
      ownerName,
    };
    if (invId) issuedInvoiceByIdUpper.set(invId.toUpperCase(), meta);
    if (invNum) {
      const list = issuedInvoicesByNumberUpper.get(invNum.toUpperCase()) || [];
      list.push(meta);
      issuedInvoicesByNumberUpper.set(invNum.toUpperCase(), list);
    }

    const floorNo = resolveFloorValue(prop, inv, history);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        Ownership_ID: ownershipId || 'Not linked',
        PropertyID: propertyId,
        Flat_No: String(inv.Flat_Number || (inv as any).Flat_No || prop?.Flat_No || ''),
        Floor_No: floorNo,
        OwnerID: ownerId,
        Owner_Name: ownerName,
        Ownership_Start_Date: history?.Ownership_Start_Date || '',
        Ownership_End_Date: history?.Ownership_End_Date || '',
        Ownership_Status: history?.Ownership_Status || 'Historical record not found',
        Invoice_Count: 0,
        Total_Billed: 0,
        Total_Paid: 0,
        Outstanding: 0,
        Data_Link_Status: ownershipId && history?.Ownership_ID ? 'Linked' : 'Needs review',
        _legacyPaid: 0,
        _hasOwnershipId: Boolean(ownershipId),
        _invoices: [] as Array<{
          invId: string;
          invNum: string;
          net: number;
          refDate: string;
          billPeriodFrom: unknown;
          billPeriodTo: unknown;
          purpose: string;
        }>,
      };
      grouped.set(key, entry);
    } else {
      if (entry.Floor_No === '' && floorNo !== '') entry.Floor_No = floorNo;
      if (!entry.OwnerID && ownerId) entry.OwnerID = ownerId;
      if (!entry.Owner_Name && ownerName) entry.Owner_Name = ownerName;
      if (!entry.PropertyID && propertyId) entry.PropertyID = propertyId;
    }

    const net = Math.max(0, toReportAmount(inv.Net_Charge_Amount));
    const legacyPaid = Math.max(0, toReportAmount(inv.Paid_Amount));
    const refDate =
      toReportDateKey(inv.Billing_Date) ||
      toReportDateKey(inv.Bill_Period_From) ||
      toReportDateKey(inv.Due_Date) ||
      toReportDateKey(inv.Created_At);
    const rateId = String(inv.RateID || (inv as any).Rate_ID || '').trim();
    const rateObj = rateId ? rateByIdUpper.get(rateId.toUpperCase()) : undefined;
    const purpose = normalizePurposeLabel(inv.Purpose || rateObj?.Purpose);
    const invFromMonth = extractBillPeriodMonthKey(inv.Bill_Period_From);
    const invToMonth = extractBillPeriodMonthKey(inv.Bill_Period_To);
    const effectiveTo = invToMonth || invFromMonth;
    const effectiveFrom = invFromMonth || invToMonth;
    const hasExplicitFrom = Boolean(invFromMonth);
    if (effectiveTo) {
      const pKey = purpose.toLowerCase();
      const prev = lastInvoicePeriodByPurpose.get(pKey);
      if (
        !prev ||
        effectiveTo > prev.to ||
        (effectiveTo === prev.to &&
          ((hasExplicitFrom && !prev.hasExplicitFrom) ||
            (hasExplicitFrom === prev.hasExplicitFrom && effectiveFrom > prev.from)))
      ) {
        lastInvoicePeriodByPurpose.set(pKey, { from: effectiveFrom, to: effectiveTo, hasExplicitFrom });
      }
    }
    entry.Invoice_Count += 1;
    entry.Total_Billed = Math.round((entry.Total_Billed + net) * 100) / 100;
    entry._legacyPaid = Math.round((entry._legacyPaid + legacyPaid) * 100) / 100;
    entry._invoices.push({
      invId,
      invNum,
      net,
      refDate,
      billPeriodFrom: inv.Bill_Period_From,
      billPeriodTo: inv.Bill_Period_To,
      purpose,
    });
  });

  const pickBestInvoiceByNumber = (
    candidates: IssuedInvoiceMeta[] | undefined,
    rowOwnershipId: string,
    rowPropId: string,
    rowOwnerId: string
  ): IssuedInvoiceMeta | undefined => {
    if (!candidates || candidates.length === 0) return undefined;
    if (candidates.length === 1) return candidates[0];
    if (rowOwnershipId) {
      const byOwn = candidates.find(
        (c) => c.ownershipId && c.ownershipId.toUpperCase() === rowOwnershipId.toUpperCase()
      );
      if (byOwn) return byOwn;
    }
    if (rowPropId && rowOwnerId) {
      const byPropOwner = candidates.find(
        (c) =>
          c.propertyId.toUpperCase() === rowPropId.toUpperCase() &&
          c.ownerId.toUpperCase() === rowOwnerId.toUpperCase()
      );
      if (byPropOwner) return byPropOwner;
    }
    if (rowPropId) {
      const byProp = candidates.find((c) => c.propertyId.toUpperCase() === rowPropId.toUpperCase());
      if (byProp) return byProp;
    }
    return candidates[0];
  };

  // Check Paid from Bill Wise Details against mentioned Invoice (InvoiceID / Invoice_Number) and Owner wise
  const allocatedByOwnership = new Map<string, number>();
  const allocatedByInvoiceKey = new Map<string, number>();
  const unassignedAllocatedByOwnership = new Map<string, number>();
  const lastPaymentDateByOwnership = new Map<string, string>();
  const lastPaymentDateByInvoiceKey = new Map<string, string>();
  const unassignedLastPaymentDateByOwnership = new Map<string, string>();
  (billAllocations || []).forEach((row) => {
    if (isExcludedAllocationStatus(row as any)) return;

    const txnIdUpper = String(
      row.Transaction_ID || (row as any).TransactionID || (row as any).Txn_ID || (row as any).Receipt_Transaction_ID || ''
    )
      .trim()
      .toUpperCase();
    const recInfo = txnIdUpper
      ? receiptByTxnIdUpper.get(txnIdUpper) || receiptByReceiptNoUpper.get(txnIdUpper)
      : undefined;
    if (recInfo && recInfo.status !== 'confirmed') return;

    const allocatedAmt = Math.max(
      0,
      toReportAmount(
        row.Allocated_Amount ?? (row as any).Allocation_Amount ?? (row as any).Allocated_Amt ?? (row as any).Allocation_Amt
      )
    );
    if (allocatedAmt <= 0) return;

    const rowInvId = cleanAllocInvoiceRef(row.InvoiceID || (row as any).Invoice_ID);
    const rowInvNum = cleanAllocInvoiceRef(row.Invoice_Number || (row as any).Invoice_No);
    const rowOwnershipId = String(row.Ownership_ID || (row as any).OwnershipID || '').trim() || recInfo?.ownershipId || '';
    const rowPropId = resolveCanonicalPropertyId(
      String(row.PropertyID || (row as any).Property_ID || '').trim() || recInfo?.propertyId || ''
    );
    const rowOwnerId = String(row.OwnerID || (row as any).Owner_ID || '').trim() || recInfo?.ownerId || '';
    const resolvedRowOwner = rowOwnerId ? ownerByIdUpper.get(rowOwnerId.toUpperCase()) : undefined;
    const rowOwnerName =
      String((row as any).Owner_Name || '').trim() || recInfo?.ownerName || String(resolvedRowOwner?.Owner_Name || '').trim();

    let resolvedKey = '';
    const matchedInv =
      (rowInvId ? issuedInvoiceByIdUpper.get(rowInvId.toUpperCase()) : undefined) ||
      (rowInvNum
        ? pickBestInvoiceByNumber(
            issuedInvoicesByNumberUpper.get(rowInvNum.toUpperCase()),
            rowOwnershipId,
            rowPropId,
            rowOwnerId
          )
        : undefined) ||
      (rowInvId
        ? pickBestInvoiceByNumber(
            issuedInvoicesByNumberUpper.get(rowInvId.toUpperCase()),
            rowOwnershipId,
            rowPropId,
            rowOwnerId
          )
        : undefined) ||
      (rowInvNum ? issuedInvoiceByIdUpper.get(rowInvNum.toUpperCase()) : undefined);

    if ((rowInvId || rowInvNum) && !matchedInv) {
      const refsExcluded =
        (rowInvId &&
          (excludedInvoiceByIdUpper.has(rowInvId.toUpperCase()) ||
            excludedInvoiceByNumberUpper.has(rowInvId.toUpperCase()))) ||
        (rowInvNum &&
          (excludedInvoiceByNumberUpper.has(rowInvNum.toUpperCase()) ||
            excludedInvoiceByIdUpper.has(rowInvNum.toUpperCase())));
      if (refsExcluded) return;
    }

    if (matchedInv) {
      const entry = grouped.get(matchedInv.key);
      const targetOwnerId = matchedInv.ownerId || String(entry?.OwnerID || '').trim();
      const targetOwnerFromMaster = targetOwnerId ? ownerByIdUpper.get(targetOwnerId.toUpperCase()) : undefined;
      const targetOwnerName =
        matchedInv.ownerName || String(entry?.Owner_Name || targetOwnerFromMaster?.Owner_Name || '').trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId &&
          matchedInv.ownershipId &&
          rowOwnershipId.toUpperCase() === matchedInv.ownershipId.toUpperCase()
      );

      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (
        !matchedOwnershipPair &&
        (!rowOwnerId || !targetOwnerId) &&
        rowOwnerName &&
        targetOwnerName &&
        normName(rowOwnerName) !== normName(targetOwnerName)
      ) {
        return;
      }
      if (rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() !== matchedInv.ownershipId.toUpperCase()) {
        return;
      }
      if (rowPropId && matchedInv.propertyId && rowPropId.toUpperCase() !== matchedInv.propertyId.toUpperCase()) {
        return;
      }
      resolvedKey = matchedInv.key;
      const invAllocKey = matchedInv.invId
        ? `ID:${matchedInv.invId.toUpperCase()}`
        : matchedInv.invNum
          ? `NUM:${matchedInv.invNum.toUpperCase()}`
          : '';
      if (invAllocKey) {
        allocatedByInvoiceKey.set(
          invAllocKey,
          Math.round(((allocatedByInvoiceKey.get(invAllocKey) || 0) + allocatedAmt) * 100) / 100
        );
        const allocPayDate =
          recInfo?.recDate ||
          toReportDateKey(row.Allocation_Date) ||
          toReportDateKey((row as any).Payment_Date) ||
          toReportDateKey((row as any).Receipt_Date) ||
          toReportDateKey(row.Created_At);
        if (allocPayDate) {
          lastPaymentDateByInvoiceKey.set(
            invAllocKey,
            maxDateStr(lastPaymentDateByInvoiceKey.get(invAllocKey), allocPayDate)
          );
        }
      }
    } else {
      // Fallback: match Ownership_ID (or unique Property+Owner / Property+OwnerName / single-ownership Property)
      if (rowOwnershipId) {
        resolvedKey = keyByUpperKey.get(rowOwnershipId.toUpperCase()) || '';
      } else if (rowPropId && rowOwnerId) {
        const unlinkedKey = keyByUpperKey.get(`UNLINKED:${rowPropId}:${rowOwnerId}`.toUpperCase());
        if (unlinkedKey) {
          resolvedKey = unlinkedKey;
        } else {
          const candidates = keysByPropertyAndOwnerUpper.get(`${rowPropId.toUpperCase()}::${rowOwnerId.toUpperCase()}`);
          if (candidates && candidates.size === 1) {
            resolvedKey = Array.from(candidates)[0];
          }
        }
      } else if (rowPropId && rowOwnerName) {
        const propCandidates = keysByPropertyUpper.get(rowPropId.toUpperCase());
        if (propCandidates) {
          const nameMatches = Array.from(propCandidates).filter((k) => {
            const g = grouped.get(k);
            return g && normName(g.Owner_Name) === normName(rowOwnerName);
          });
          if (nameMatches.length === 1) resolvedKey = nameMatches[0];
        }
      } else if (rowPropId) {
        const propCandidates = keysByPropertyUpper.get(rowPropId.toUpperCase());
        if (propCandidates && propCandidates.size === 1) {
          resolvedKey = Array.from(propCandidates)[0];
        }
      }
      if (!resolvedKey) return;
      const entry = grouped.get(resolvedKey);
      if (!entry) return;

      const targetOwnerId = String(entry.OwnerID || '').trim();
      const targetOwnerName = String(entry.Owner_Name || '').trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId &&
          entry._hasOwnershipId &&
          rowOwnershipId.toUpperCase() === String(entry.Ownership_ID || '').trim().toUpperCase()
      );
      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (
        !matchedOwnershipPair &&
        (!rowOwnerId || !targetOwnerId) &&
        rowOwnerName &&
        targetOwnerName &&
        normName(rowOwnerName) !== normName(targetOwnerName)
      ) {
        return;
      }
      if (rowPropId && entry.PropertyID && rowPropId.toUpperCase() !== String(entry.PropertyID).trim().toUpperCase()) {
        return;
      }
      unassignedAllocatedByOwnership.set(
        resolvedKey,
        Math.round(((unassignedAllocatedByOwnership.get(resolvedKey) || 0) + allocatedAmt) * 100) / 100
      );
      const unassignedPayDate =
        recInfo?.recDate || toReportDateKey(row.Allocation_Date) || toReportDateKey(row.Created_At);
      if (unassignedPayDate) {
        unassignedLastPaymentDateByOwnership.set(
          resolvedKey,
          maxDateStr(unassignedLastPaymentDateByOwnership.get(resolvedKey), unassignedPayDate)
        );
      }
    }

    allocatedByOwnership.set(
      resolvedKey,
      Math.round(((allocatedByOwnership.get(resolvedKey) || 0) + allocatedAmt) * 100) / 100
    );
    const payDate =
      recInfo?.recDate || toReportDateKey(row.Allocation_Date) || toReportDateKey(row.Created_At);
    if (payDate) {
      lastPaymentDateByOwnership.set(
        resolvedKey,
        maxDateStr(lastPaymentDateByOwnership.get(resolvedKey), payDate)
      );
    }
  });

  let unlinkedInvoiceCount = 0;
  const purposeRows: any[] = [];

  const allEvaluatedRows = Array.from(grouped.entries()).map(([key, entry]) => {
    const paid = allocatedByOwnership.get(key) || 0;
    const totalPaid = Math.round(Math.max(0, paid) * 100) / 100;
    const outstanding = Math.max(0, Math.round((entry.Total_Billed - totalPaid) * 100) / 100);
    if (!entry._hasOwnershipId && outstanding > 0) {
      unlinkedInvoiceCount += entry.Invoice_Count;
    }

    const sortedInvoices = [...entry._invoices].sort((a, b) => {
      if (a.refDate && b.refDate) return a.refDate.localeCompare(b.refDate);
      if (a.refDate) return -1;
      if (b.refDate) return 1;
      return 0;
    });
    let remainingUnassigned = unassignedAllocatedByOwnership.get(key) || 0;
    const unassignedPayDate = unassignedLastPaymentDateByOwnership.get(key) || '';
    const poKey =
      entry.PropertyID && entry.OwnerID
        ? `${String(entry.PropertyID).trim().toUpperCase()}::${String(entry.OwnerID).trim().toUpperCase()}`
        : '';
    const uniquePropOwnerReceiptDate =
      poKey && (keysByPropertyAndOwnerUpper.get(poKey)?.size || 0) === 1
        ? lastConfirmedReceiptDateByPropOwnerUpper.get(poKey) || ''
        : '';
    const ownershipPayDate = maxDateStr(
      lastPaymentDateByOwnership.get(key),
      maxDateStr(
        entry._hasOwnershipId
          ? lastConfirmedReceiptDateByOwnershipUpper.get(String(entry.Ownership_ID || '').trim().toUpperCase())
          : '',
        uniquePropOwnerReceiptDate
      )
    );
    const remainingByInvKey = new Map<string, number>();

    const invoiceOutcomes: Array<{
      invId: string;
      invNum: string;
      purpose: string;
      net: number;
      paid: number;
      due: number;
      refDate: string;
      billPeriodFrom: unknown;
      billPeriodTo: unknown;
      lastPaymentDate: string;
    }> = [];

    sortedInvoices.forEach((invItem) => {
      const invAllocKey = invItem.invId
        ? `ID:${invItem.invId.toUpperCase()}`
        : invItem.invNum
          ? `NUM:${invItem.invNum.toUpperCase()}`
          : '';
      if (invAllocKey && !remainingByInvKey.has(invAllocKey)) {
        remainingByInvKey.set(invAllocKey, allocatedByInvoiceKey.get(invAllocKey) || 0);
      }
      const availAlloc = invAllocKey ? remainingByInvKey.get(invAllocKey) || 0 : 0;
      const appliedDirect = Math.min(invItem.net, availAlloc);
      if (invAllocKey) {
        remainingByInvKey.set(invAllocKey, Math.round((availAlloc - appliedDirect) * 100) / 100);
      }
      let invDue = Math.max(0, Math.round((invItem.net - appliedDirect) * 100) / 100);
      let appliedUnassigned = 0;
      if (invDue > 0 && remainingUnassigned > 0) {
        appliedUnassigned = Math.min(invDue, remainingUnassigned);
        invDue = Math.round((invDue - appliedUnassigned) * 100) / 100;
        remainingUnassigned = Math.round((remainingUnassigned - appliedUnassigned) * 100) / 100;
      }
      const directPayDate = invAllocKey ? lastPaymentDateByInvoiceKey.get(invAllocKey) || '' : '';
      const invPayDate = maxDateStr(
        appliedDirect > 0 || directPayDate ? directPayDate : '',
        appliedUnassigned > 0 ? unassignedPayDate : ''
      );
      invoiceOutcomes.push({
        invId: invItem.invId,
        invNum: invItem.invNum,
        purpose: invItem.purpose,
        net: invItem.net,
        paid: Math.max(0, Math.round((invItem.net - invDue) * 100) / 100),
        due: invDue,
        refDate: invItem.refDate,
        billPeriodFrom: invItem.billPeriodFrom,
        billPeriodTo: invItem.billPeriodTo,
        lastPaymentDate: invPayDate,
      });
    });

    // Reconcile any over-allocation on an individual invoice so sum of purpose outstandings === ownership Outstanding
    const outcomeDueSum = roundMoney(invoiceOutcomes.reduce((s, it) => s + it.due, 0));
    let residualCredit = Math.max(0, roundMoney(outcomeDueSum - outstanding));
    if (residualCredit > 0) {
      invoiceOutcomes.forEach((it) => {
        if (it.due > 0 && residualCredit > 0) {
          const absorb = Math.min(it.due, residualCredit);
          it.due = roundMoney(it.due - absorb);
          it.paid = roundMoney(it.net - it.due);
          residualCredit = roundMoney(residualCredit - absorb);
        }
      });
    }

    let pendingInvoiceCount = 0;
    let oldestPendingDate = '';
    let dueMonths = 0;
    const countedDueInvoiceKeys = new Set<string>();

    const purposeBuckets = new Map<
      string,
      {
        purpose: string;
        invoiceCount: number;
        pendingInvoiceCount: number;
        totalBilled: number;
        totalPaid: number;
        outstanding: number;
        oldestPendingDate: string;
        lastPaymentDate: string;
        dueMonths: number;
        countedDueInvoiceKeys: Set<string>;
      }
    >();
    invoiceOutcomes.forEach((it, idx) => {
      const pKey = it.purpose.toLowerCase();
      let pb = purposeBuckets.get(pKey);
      if (!pb) {
        pb = {
          purpose: it.purpose,
          invoiceCount: 0,
          pendingInvoiceCount: 0,
          totalBilled: 0,
          totalPaid: 0,
          outstanding: 0,
          oldestPendingDate: '',
          lastPaymentDate: '',
          dueMonths: 0,
          countedDueInvoiceKeys: new Set<string>(),
        };
        purposeBuckets.set(pKey, pb);
      }
      pb.invoiceCount += 1;
      pb.totalBilled = roundMoney(pb.totalBilled + it.net);
      pb.totalPaid = roundMoney(pb.totalPaid + it.paid);
      pb.outstanding = roundMoney(pb.outstanding + it.due);
      if (it.lastPaymentDate) {
        pb.lastPaymentDate = maxDateStr(pb.lastPaymentDate, it.lastPaymentDate);
      }
      if (it.due > 0) {
        pendingInvoiceCount += 1;
        if (it.refDate && (!oldestPendingDate || it.refDate < oldestPendingDate)) {
          oldestPendingDate = it.refDate;
        }
        pb.pendingInvoiceCount += 1;
        if (it.refDate && (!pb.oldestPendingDate || it.refDate < pb.oldestPendingDate)) {
          pb.oldestPendingDate = it.refDate;
        }

        if (isInvoiceDueMonthEligible(it.net, it.due)) {
          const invDueMonths = calculateInvoiceDueMonths(it.billPeriodFrom, it.billPeriodTo);
          if (invDueMonths > 0) {
            const dedupeKey = it.invId
              ? `ID:${it.invId.toUpperCase()}`
              : it.invNum
                ? `NUM:${it.invNum.toUpperCase()}`
                : `IDX:${idx}`;
            if (!countedDueInvoiceKeys.has(dedupeKey)) {
              countedDueInvoiceKeys.add(dedupeKey);
              dueMonths += invDueMonths;
            }
            if (!pb.countedDueInvoiceKeys.has(dedupeKey)) {
              pb.countedDueInvoiceKeys.add(dedupeKey);
              pb.dueMonths += invDueMonths;
            }
          }
        }
      }
    });

    const purposeBreakdown = Array.from(purposeBuckets.values())
      .filter((pb) => pb.outstanding > 0)
      .map(({ countedDueInvoiceKeys: _ignored, ...pb }) => ({
        ...pb,
        lastPaymentDate:
          pb.lastPaymentDate || (pb.totalPaid > 0 ? maxDateStr(unassignedPayDate, ownershipPayDate) : ''),
      }));

    const { _legacyPaid, _hasOwnershipId, _invoices, ...publicRow } = entry;
    let combinedLastPaymentDate = ownershipPayDate;
    purposeBreakdown.forEach((pb) => {
      combinedLastPaymentDate = maxDateStr(combinedLastPaymentDate, pb.lastPaymentDate);
    });

    if (outstanding > 0) {
      purposeBreakdown.forEach((pb) => {
        purposeRows.push({
          ...publicRow,
          Purpose: pb.purpose,
          Invoice_Count: pb.invoiceCount,
          Pending_Invoice_Count: pb.pendingInvoiceCount,
          Due_Months: pb.dueMonths,
          Oldest_Pending_Date: pb.oldestPendingDate,
          Last_Payment_Date: pb.lastPaymentDate,
          Last_Invoice_Period: lastInvoicePeriodByPurpose.get(pb.purpose.toLowerCase())?.to || '',
          Last_Invoice_Period_From: lastInvoicePeriodByPurpose.get(pb.purpose.toLowerCase())?.from || '',
          Last_Invoice_Period_To: lastInvoicePeriodByPurpose.get(pb.purpose.toLowerCase())?.to || '',
          Total_Billed: pb.totalBilled,
          Total_Paid: pb.totalPaid,
          Outstanding: pb.outstanding,
        });
      });
    }

    return {
      ...publicRow,
      Purposes: purposeBreakdown.map((pb) => pb.purpose),
      Purpose_Breakdown: purposeBreakdown,
      Pending_Invoice_Count: pendingInvoiceCount,
      Due_Months: dueMonths,
      Oldest_Pending_Date: oldestPendingDate,
      Last_Payment_Date: combinedLastPaymentDate,
      Total_Paid: totalPaid,
      Outstanding: outstanding,
    };
  });

  const validation = validateOwnershipBalanceEquations(allEvaluatedRows);

  const data = allEvaluatedRows
    .filter((r) => r.Outstanding > 0)
    .sort((a, b) => {
      const floorA = getFloorMeta(a.Floor_No);
      const floorB = getFloorMeta(b.Floor_No);
      if (floorA.floorRank !== floorB.floorRank) return floorA.floorRank - floorB.floorRank;
      const flatCmp = String(a.Flat_No || a.PropertyID || '').localeCompare(
        String(b.Flat_No || b.PropertyID || ''),
        undefined,
        { numeric: true, sensitivity: 'base' }
      );
      if (flatCmp !== 0) return flatCmp;
      return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
    });

  const byPurpose = groupOwnershipOutstandingByPurpose(purposeRows).map((g) => {
    const purposeRange = lastInvoicePeriodByPurpose.get(g.purposeKey);
    const existingTo = g.lastInvoicePeriodTo || g.lastInvoicePeriod || '';
    const existingFrom = g.lastInvoicePeriodFrom || existingTo;
    if (purposeRange && (!existingTo || purposeRange.to >= existingTo)) {
      return {
        ...g,
        lastInvoicePeriod: purposeRange.to,
        lastInvoicePeriodFrom: purposeRange.from,
        lastInvoicePeriodTo: purposeRange.to,
      };
    }
    return existingTo
      ? {
          ...g,
          lastInvoicePeriod: existingTo,
          lastInvoicePeriodFrom: existingFrom,
          lastInvoicePeriodTo: existingTo,
        }
      : g;
  });
  const purposeRankMap = new Map(byPurpose.map((g, idx) => [g.purposeKey, idx]));
  const sortedPurposeRows = [...purposeRows].sort((a, b) => {
    const rankA = purposeRankMap.get(normalizePurposeLabel(a.Purpose).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    const rankB = purposeRankMap.get(normalizePurposeLabel(b.Purpose).toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    const floorA = getFloorMeta(a.Floor_No);
    const floorB = getFloorMeta(b.Floor_No);
    if (floorA.floorRank !== floorB.floorRank) return floorA.floorRank - floorB.floorRank;
    const flatCmp = String(a.Flat_No || a.PropertyID || '').localeCompare(
      String(b.Flat_No || b.PropertyID || ''),
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
    if (flatCmp !== 0) return flatCmp;
    return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
  });

  const totalOutstanding = roundMoney(data.reduce((s, r) => s + r.Outstanding, 0));
  return {
    data,
    purposeRows: sortedPurposeRows,
    byPurpose,
    validation,
    summary: {
      ownershipCount: data.length,
      purposeCount: byPurpose.length,
      totalOutstanding,
      unlinkedInvoiceCount,
      validationValid: validation.valid,
      validationDiscrepancies: validation.discrepancyCount,
    },
  };
}

export type OwnershipBalanceStatus = 'Outstanding' | 'Zero Balance' | 'Advance' | 'Outstanding & Advance';

export interface OwnershipStatementRow {
  Ownership_ID: string;
  PropertyID: string;
  Flat_No: string;
  Floor_No: number | string;
  OwnerID: string;
  Owner_Name: string;
  Ownership_Start_Date: string;
  Ownership_End_Date: string;
  Ownership_Status: string;
  Purposes: string[];
  Invoice_Count: number;
  Pending_Invoice_Count: number;
  Due_Months: number;
  Oldest_Pending_Date: string;
  Total_Billed: number;
  Total_Received: number;
  Total_Paid: number;
  Outstanding: number;
  Advance_Balance: number;
  Balance_Status: OwnershipBalanceStatus;
  Data_Link_Status: string;
}

export interface OwnershipStatementSummary {
  ownershipCount: number;
  outstandingOwnersCount: number;
  zeroBalanceOwnersCount: number;
  advanceBalanceOwnersCount: number;
  totalBilled: number;
  totalReceived: number;
  totalAllocatedPaid: number;
  totalOutstanding: number;
  totalAdvanceBalance: number;
  unlinkedInvoiceCount: number;
  validationValid?: boolean;
  validationDiscrepancies?: number;
}

export function summarizeOwnershipStatementRows(
  rows: OwnershipStatementRow[],
  unlinkedInvoiceCount = 0
): OwnershipStatementSummary {
  const safeRows = rows || [];
  let outstandingOwnersCount = 0;
  let zeroBalanceOwnersCount = 0;
  let advanceBalanceOwnersCount = 0;
  let totalBilled = 0;
  let totalReceived = 0;
  let totalAllocatedPaid = 0;
  let totalOutstanding = 0;
  let totalAdvanceBalance = 0;

  safeRows.forEach((r) => {
    const out = roundMoney(Math.max(0, toReportAmount(r.Outstanding)));
    const adv = roundMoney(Math.max(0, toReportAmount(r.Advance_Balance)));
    totalBilled = roundMoney(totalBilled + toReportAmount(r.Total_Billed));
    totalReceived = roundMoney(totalReceived + toReportAmount(r.Total_Received));
    totalAllocatedPaid = roundMoney(totalAllocatedPaid + toReportAmount(r.Total_Paid));
    totalOutstanding = roundMoney(totalOutstanding + out);
    totalAdvanceBalance = roundMoney(totalAdvanceBalance + adv);
    if (out > 0) outstandingOwnersCount += 1;
    if (out === 0 && adv === 0) zeroBalanceOwnersCount += 1;
    if (adv > 0) advanceBalanceOwnersCount += 1;
  });

  return {
    ownershipCount: safeRows.length,
    outstandingOwnersCount,
    zeroBalanceOwnersCount,
    advanceBalanceOwnersCount,
    totalBilled,
    totalReceived,
    totalAllocatedPaid,
    totalOutstanding,
    totalAdvanceBalance,
    unlinkedInvoiceCount,
  };
}

/**
 * Computes Ownership-wise Statement across ALL ownerships & owners:
 * - Includes owners with outstanding dues, zero balance, advance balance, fully paid bills, or no invoices.
 * - Uses Ownership_ID as the unique grouping key (never transfers liability across ownership changes, never duplicates rows).
 * - Excludes Draft, Pending_Approval, Cancelled invoices; non-Confirmed receipts; Void/Reversed/legacy UNALLOCATED_ADVANCE allocations.
 */
export function computeOwnershipStatementClient(params: {
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  ownerships: OwnershipHistory[];
  properties: PropertyMaster[];
  owners: OwnerMaster[];
  rates?: RateMaster[];
  fyStartDate?: string;
  fyEndDate?: string;
  asOfDate?: string;
}): {
  data: OwnershipStatementRow[];
  summary: OwnershipStatementSummary;
  validation: OwnershipBalanceValidationResult;
} {
  const {
    invoices = [],
    receipts = [],
    billAllocations = [],
    ownerships = [],
    properties = [],
    owners = [],
    rates = [],
    fyStartDate = '',
    fyEndDate = '',
    asOfDate = '',
  } = params;

  const normName = (v: unknown) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const fyStart = toReportDateKey(fyStartDate);
  const fyEnd = toReportDateKey(fyEndDate);
  const asOf = toReportDateKey(asOfDate);
  const hasFyBounds = Boolean(fyStart && fyEnd);

  const isDateInScope = (dateKey: string, enforceFy: boolean): boolean => {
    if (asOf && dateKey && dateKey > asOf) return false;
    if (enforceFy && hasFyBounds) {
      if (!dateKey) return false;
      if (dateKey < fyStart || dateKey > fyEnd) return false;
    }
    return true;
  };

  const ownershipByIdUpper = new Map<string, OwnershipHistory>();
  (ownerships || []).forEach((o) => {
    const id = String(o.Ownership_ID || (o as any).OwnershipID || '').trim();
    if (id) ownershipByIdUpper.set(id.toUpperCase(), o);
  });

  const propByIdUpper = new Map<string, PropertyMaster>();
  const flatToPropIdsUpper = new Map<string, Set<string>>();
  (properties || []).forEach((p) => {
    const id = String(p.PropertyID || (p as any).Property_ID || '').trim();
    if (id) propByIdUpper.set(id.toUpperCase(), p);
    const flat = String(p.Flat_No || (p as any)['Flat No.'] || '').trim().toLowerCase();
    if (id && flat) {
      const set = flatToPropIdsUpper.get(flat) || new Set<string>();
      set.add(id);
      flatToPropIdsUpper.set(flat, set);
    }
  });

  const resolveCanonicalPropertyId = (rawProp: string): string => {
    const trimmed = String(rawProp || '').trim();
    if (!trimmed) return '';
    if (propByIdUpper.has(trimmed.toUpperCase())) {
      const matched = propByIdUpper.get(trimmed.toUpperCase());
      return String(matched?.PropertyID || (matched as any)?.Property_ID || trimmed).trim();
    }
    const candidates = flatToPropIdsUpper.get(trimmed.toLowerCase());
    if (candidates && candidates.size === 1) {
      return Array.from(candidates)[0];
    }
    return trimmed;
  };

  const ownerByIdUpper = new Map<string, OwnerMaster>();
  (owners || []).forEach((o) => {
    const id = String(o.OwnerID || (o as any).Owner_ID || '').trim();
    if (id) ownerByIdUpper.set(id.toUpperCase(), o);
  });

  const rateByIdUpper = new Map<string, RateMaster>();
  (rates || []).forEach((rt) => {
    const id = String(rt.RateID || (rt as any).Rate_ID || '').trim();
    if (id) rateByIdUpper.set(id.toUpperCase(), rt);
  });

  const keyByUpperKey = new Map<string, string>();
  const keysByPropertyAndOwnerUpper = new Map<string, Set<string>>();
  const keysByPropertyUpper = new Map<string, Set<string>>();
  const representedOwnerIdsUpper = new Set<string>();
  const grouped = new Map<string, any>();

  const registerPropertyOwnerMapping = (propertyId: string, ownerId: string, key: string) => {
    if (ownerId) representedOwnerIdsUpper.add(ownerId.toUpperCase());
    if (propertyId) {
      const propSet = keysByPropertyUpper.get(propertyId.toUpperCase()) || new Set<string>();
      propSet.add(key);
      keysByPropertyUpper.set(propertyId.toUpperCase(), propSet);
    }
    if (propertyId && ownerId) {
      const poKey = `${propertyId.toUpperCase()}::${ownerId.toUpperCase()}`;
      const set = keysByPropertyAndOwnerUpper.get(poKey) || new Set<string>();
      set.add(key);
      keysByPropertyAndOwnerUpper.set(poKey, set);
    }
  };

  const ensureGroupEntry = (opts: {
    key: string;
    ownershipId: string;
    propertyId: string;
    ownerId: string;
    flatNo?: string;
    floorNo?: unknown;
    ownerName?: string;
    history?: OwnershipHistory;
    linkStatus?: string;
  }) => {
    const { key, ownershipId, propertyId, ownerId, flatNo, floorNo, ownerName, history, linkStatus } = opts;
    keyByUpperKey.set(key.toUpperCase(), key);
    const prop = propertyId ? propByIdUpper.get(propertyId.toUpperCase()) : undefined;
    const owner = ownerId ? ownerByIdUpper.get(ownerId.toUpperCase()) : undefined;
    const resolvedOwnerName = String(ownerName || owner?.Owner_Name || '').trim();
    const resolvedFloor =
      floorNo !== undefined && floorNo !== null && String(floorNo).trim() !== ''
        ? floorNo
        : resolveFloorValue(prop, undefined, history);
    const resolvedFlat = String(flatNo || prop?.Flat_No || (prop as any)?.['Flat No.'] || '').trim();

    registerPropertyOwnerMapping(propertyId, ownerId, key);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        Ownership_ID: ownershipId || 'Not linked',
        PropertyID: propertyId,
        Flat_No: resolvedFlat,
        Floor_No: resolvedFloor,
        OwnerID: ownerId,
        Owner_Name: resolvedOwnerName,
        Ownership_Start_Date: history?.Ownership_Start_Date || '',
        Ownership_End_Date: history?.Ownership_End_Date || '',
        Ownership_Status: history?.Ownership_Status || (ownershipId ? 'Current' : 'Unlinked'),
        Invoice_Count: 0,
        Total_Billed: 0,
        Total_Received: 0,
        Total_Paid: 0,
        Outstanding: 0,
        Advance_Balance: 0,
        Data_Link_Status: linkStatus || (ownershipId && history?.Ownership_ID ? 'Linked' : 'Needs review'),
        _hasOwnershipId: Boolean(ownershipId),
        _invoices: [] as Array<{
          invId: string;
          invNum: string;
          net: number;
          refDate: string;
          billPeriodMonth: string;
          purpose: string;
        }>,
        _confirmedReceipts: [] as Array<{
          txnIdUpper: string;
          receivedAmount: number;
        }>,
      };
      grouped.set(key, entry);
    } else {
      if (entry.Floor_No === '' && resolvedFloor !== '') entry.Floor_No = resolvedFloor;
      if (!entry.Flat_No && resolvedFlat) entry.Flat_No = resolvedFlat;
      if (!entry.OwnerID && ownerId) entry.OwnerID = ownerId;
      if (!entry.Owner_Name && resolvedOwnerName) entry.Owner_Name = resolvedOwnerName;
      if (!entry.PropertyID && propertyId) entry.PropertyID = propertyId;
    }
    return entry;
  };

  // 1. Seed ALL Ownership History records so zero-invoice / zero-balance / historical ownerships always appear
  (ownerships || []).forEach((hist) => {
    const ownershipId = String(hist.Ownership_ID || (hist as any).OwnershipID || '').trim();
    const propertyId = resolveCanonicalPropertyId(String(hist.PropertyID || (hist as any).Property_ID || '').trim());
    const ownerId = String(hist.OwnerID || (hist as any).Owner_ID || '').trim();
    const key = ownershipId || `UNLINKED:${propertyId}:${ownerId}`;
    ensureGroupEntry({
      key,
      ownershipId,
      propertyId,
      ownerId,
      history: hist,
      linkStatus: ownershipId ? 'Linked' : 'Needs review',
    });
  });

  interface IssuedInvoiceMeta {
    key: string;
    invId: string;
    invNum: string;
    ownershipId: string;
    propertyId: string;
    ownerId: string;
    ownerName: string;
  }

  const issuedInvoiceByIdUpper = new Map<string, IssuedInvoiceMeta>();
  const issuedInvoicesByNumberUpper = new Map<string, IssuedInvoiceMeta[]>();
  const excludedOrOutOfScopeInvoiceByIdUpper = new Set<string>();
  const excludedOrOutOfScopeInvoiceByNumberUpper = new Set<string>();

  // 2. Process Issued Invoices within reporting period / As on Date
  (invoices || []).forEach((inv) => {
    const invIdRaw = cleanAllocInvoiceRef(inv.InvoiceID || (inv as any).Invoice_ID);
    const invNumRaw = cleanAllocInvoiceRef(inv.Invoice_Number || (inv as any).Invoice_No);
    const invDate =
      toReportDateKey(inv.Billing_Date) ||
      toReportDateKey(inv.Bill_Period_From) ||
      toReportDateKey(inv.Due_Date) ||
      toReportDateKey(inv.Created_At);
    if (isExcludedInvoiceStatus(inv.Invoice_Status) || !isDateInScope(invDate, true)) {
      if (invIdRaw) excludedOrOutOfScopeInvoiceByIdUpper.add(invIdRaw.toUpperCase());
      if (invNumRaw) excludedOrOutOfScopeInvoiceByNumberUpper.add(invNumRaw.toUpperCase());
      return;
    }

    const rawOwnershipId = String(inv.Ownership_ID || (inv as any).OwnershipID || '').trim();
    const history = rawOwnershipId ? ownershipByIdUpper.get(rawOwnershipId.toUpperCase()) : undefined;
    const ownershipId = String(history?.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId(
      String(inv.PropertyID || (inv as any).Property_ID || history?.PropertyID || '').trim()
    );
    const ownerId = String(inv.OwnerID || (inv as any).Owner_ID || history?.OwnerID || '').trim();
    const key = ownershipId || `UNLINKED:${propertyId}:${ownerId}`;

    const entry = ensureGroupEntry({
      key,
      ownershipId,
      propertyId,
      ownerId,
      flatNo: String(inv.Flat_Number || (inv as any).Flat_No || ''),
      floorNo: (inv as any).Floor_No,
      ownerName: String(inv.Owner_Name || '').trim(),
      history,
    });

    const invId = invIdRaw;
    const invNum = invNumRaw;
    const meta: IssuedInvoiceMeta = {
      key,
      invId,
      invNum,
      ownershipId,
      propertyId,
      ownerId,
      ownerName: entry.Owner_Name,
    };
    if (invId) issuedInvoiceByIdUpper.set(invId.toUpperCase(), meta);
    if (invNum) {
      const list = issuedInvoicesByNumberUpper.get(invNum.toUpperCase()) || [];
      list.push(meta);
      issuedInvoicesByNumberUpper.set(invNum.toUpperCase(), list);
    }

    const net = Math.max(0, toReportAmount(inv.Net_Charge_Amount));
    const billPeriodMonth = extractBillPeriodMonthKey(inv.Bill_Period_From);
    const rateId = String(inv.RateID || (inv as any).Rate_ID || '').trim();
    const rateObj = rateId ? rateByIdUpper.get(rateId.toUpperCase()) : undefined;
    const purpose = normalizePurposeLabel(inv.Purpose || rateObj?.Purpose);

    entry.Invoice_Count += 1;
    entry.Total_Billed = roundMoney(entry.Total_Billed + net);
    entry._invoices.push({ invId, invNum, net, refDate: invDate, billPeriodMonth, purpose });
  });

  // 3. Process ALL Receipts (track status & date for allocation validation; Confirmed receipts in scope accumulate Total_Received)
  interface StatementReceiptMeta {
    status: string;
    recDate: string;
    ownerId: string;
    ownerName: string;
    ownershipId: string;
    propertyId: string;
    receivedAmount: number;
  }
  const allReceiptMetaByTxnUpper = new Map<string, StatementReceiptMeta>();
  const allReceiptMetaByReceiptNoUpper = new Map<string, StatementReceiptMeta>();
  const upsertStmtReceipt = (map: Map<string, StatementReceiptMeta>, key: string, meta: StatementReceiptMeta) => {
    if (!key) return;
    const existing = map.get(key);
    if (!existing || existing.status !== 'confirmed' || meta.status === 'confirmed') {
      map.set(key, meta);
    }
  };
  const seenConfirmedTxnUpper = new Set<string>();

  (receipts || []).forEach((r) => {
    const txnIdUpper = String(r.Transaction_ID || (r as any).TransactionID || (r as any).Txn_ID || '').trim().toUpperCase();
    const recNoUpper = String(r.Receipt_Number || (r as any).Receipt_No || (r as any).ReceiptNo || '').trim().toUpperCase();
    const status = String(r.Receipt_Status || (r as any).Status || '').trim().toLowerCase();
    const recDate = toReportDateKey(r.Date_Of_Received) || toReportDateKey(r.Created_At);
    const rawOwnershipId = String(r.Ownership_ID || (r as any).OwnershipID || '').trim();
    const history = rawOwnershipId ? ownershipByIdUpper.get(rawOwnershipId.toUpperCase()) : undefined;
    const ownershipId = String(history?.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId(
      String(r.PropertyID || (r as any).Property_ID || history?.PropertyID || '').trim()
    );
    const ownerId = String(r.OwnerID || (r as any).Owner_ID || history?.OwnerID || '').trim();
    const ownerName = String(r.Owner_Name || '').trim();
    const receivedAmount = Math.max(0, toReportAmount(r.Received_Amount));

    const recMeta: StatementReceiptMeta = {
      status,
      recDate,
      ownerId,
      ownerName,
      ownershipId,
      propertyId,
      receivedAmount,
    };
    upsertStmtReceipt(allReceiptMetaByTxnUpper, txnIdUpper, recMeta);
    upsertStmtReceipt(allReceiptMetaByReceiptNoUpper, recNoUpper, recMeta);

    if (status !== 'confirmed') return;
    if (!isDateInScope(recDate, true)) return;
    if (txnIdUpper) {
      if (seenConfirmedTxnUpper.has(txnIdUpper)) return;
      seenConfirmedTxnUpper.add(txnIdUpper);
    }

    let resolvedKey = '';
    if (ownershipId) {
      resolvedKey = keyByUpperKey.get(ownershipId.toUpperCase()) || ownershipId;
    } else if (propertyId && ownerId) {
      const candidates = keysByPropertyAndOwnerUpper.get(`${propertyId.toUpperCase()}::${ownerId.toUpperCase()}`);
      if (candidates && candidates.size === 1) {
        resolvedKey = Array.from(candidates)[0];
      } else {
        resolvedKey = `UNLINKED:${propertyId}:${ownerId}`;
      }
    } else {
      resolvedKey = `UNLINKED:${propertyId}:${ownerId || ownerName || txnIdUpper}`;
    }

    const entry = ensureGroupEntry({
      key: resolvedKey,
      ownershipId,
      propertyId,
      ownerId,
      flatNo: String(r.Flat_No || (r as any).Flat_Number || ''),
      ownerName,
      history,
    });

    entry.Total_Received = roundMoney(entry.Total_Received + receivedAmount);
    if (txnIdUpper) {
      entry._confirmedReceipts.push({ txnIdUpper, receivedAmount });
    }
  });

  // 4. Include any Owner Master record with no Ownership History, Invoice, or Receipt
  (owners || []).forEach((o) => {
    const ownerId = String(o.OwnerID || (o as any).Owner_ID || '').trim();
    if (!ownerId) return;
    if (representedOwnerIdsUpper.has(ownerId.toUpperCase())) return;
    const key = `NO-OWNERSHIP:${ownerId}`;
    ensureGroupEntry({
      key,
      ownershipId: '',
      propertyId: '',
      ownerId,
      ownerName: String(o.Owner_Name || '').trim(),
      linkStatus: 'No ownership record',
    });
    const entry = grouped.get(key);
    if (entry) {
      entry.Ownership_Status = String(o.Owner_Status || 'Active');
    }
  });

  const pickBestStmtInvoiceByNumber = (
    candidates: IssuedInvoiceMeta[] | undefined,
    rowOwnershipId: string,
    rowPropId: string,
    rowOwnerId: string
  ): IssuedInvoiceMeta | undefined => {
    if (!candidates || candidates.length === 0) return undefined;
    if (candidates.length === 1) return candidates[0];
    if (rowOwnershipId) {
      const byOwn = candidates.find(
        (c) => c.ownershipId && c.ownershipId.toUpperCase() === rowOwnershipId.toUpperCase()
      );
      if (byOwn) return byOwn;
    }
    if (rowPropId && rowOwnerId) {
      const byPropOwner = candidates.find(
        (c) =>
          c.propertyId.toUpperCase() === rowPropId.toUpperCase() &&
          c.ownerId.toUpperCase() === rowOwnerId.toUpperCase()
      );
      if (byPropOwner) return byPropOwner;
    }
    if (rowPropId) {
      const byProp = candidates.find((c) => c.propertyId.toUpperCase() === rowPropId.toUpperCase());
      if (byProp) return byProp;
    }
    return candidates[0];
  };

  // 5. Process valid Bill Wise Details allocations
  const allocatedByOwnership = new Map<string, number>();
  const allocatedByInvoiceKey = new Map<string, number>();
  const unassignedAllocatedByOwnership = new Map<string, number>();
  const allocatedByReceiptTxnUpper = new Map<string, number>();

  (billAllocations || []).forEach((row) => {
    if (isExcludedAllocationStatus(row as any)) return;

    const txnIdUpper = String(
      row.Transaction_ID || (row as any).TransactionID || (row as any).Txn_ID || (row as any).Receipt_Transaction_ID || ''
    )
      .trim()
      .toUpperCase();
    const recInfo = txnIdUpper
      ? allReceiptMetaByTxnUpper.get(txnIdUpper) || allReceiptMetaByReceiptNoUpper.get(txnIdUpper)
      : undefined;
    if (recInfo && recInfo.status !== 'confirmed') return;

    const allocDate = toReportDateKey(row.Allocation_Date) || toReportDateKey(row.Created_At);
    if (asOf && allocDate && allocDate > asOf) return;
    if (asOf && recInfo?.recDate && recInfo.recDate > asOf) return;

    const allocatedAmt = Math.max(
      0,
      toReportAmount(
        row.Allocated_Amount ?? (row as any).Allocation_Amount ?? (row as any).Allocated_Amt ?? (row as any).Allocation_Amt
      )
    );
    if (allocatedAmt <= 0) return;

    const rowInvId = cleanAllocInvoiceRef(row.InvoiceID || (row as any).Invoice_ID);
    const rowInvNum = cleanAllocInvoiceRef(row.Invoice_Number || (row as any).Invoice_No);
    const rowOwnershipId = String(row.Ownership_ID || (row as any).OwnershipID || '').trim() || recInfo?.ownershipId || '';
    const rowPropId = resolveCanonicalPropertyId(
      String(row.PropertyID || (row as any).Property_ID || '').trim() || recInfo?.propertyId || ''
    );
    const rowOwnerId = String(row.OwnerID || (row as any).Owner_ID || '').trim() || recInfo?.ownerId || '';
    const resolvedRowOwner = rowOwnerId ? ownerByIdUpper.get(rowOwnerId.toUpperCase()) : undefined;
    const rowOwnerName =
      String((row as any).Owner_Name || '').trim() || recInfo?.ownerName || String(resolvedRowOwner?.Owner_Name || '').trim();

    if (txnIdUpper) {
      // Track receipt-level valid utilization up to asOfDate against non-excluded invoices
      allocatedByReceiptTxnUpper.set(
        txnIdUpper,
        roundMoney((allocatedByReceiptTxnUpper.get(txnIdUpper) || 0) + allocatedAmt)
      );
    }

    let resolvedKey = '';
    const matchedInv =
      (rowInvId ? issuedInvoiceByIdUpper.get(rowInvId.toUpperCase()) : undefined) ||
      (rowInvNum
        ? pickBestStmtInvoiceByNumber(
            issuedInvoicesByNumberUpper.get(rowInvNum.toUpperCase()),
            rowOwnershipId,
            rowPropId,
            rowOwnerId
          )
        : undefined) ||
      (rowInvId
        ? pickBestStmtInvoiceByNumber(
            issuedInvoicesByNumberUpper.get(rowInvId.toUpperCase()),
            rowOwnershipId,
            rowPropId,
            rowOwnerId
          )
        : undefined) ||
      (rowInvNum ? issuedInvoiceByIdUpper.get(rowInvNum.toUpperCase()) : undefined);

    if ((rowInvId || rowInvNum) && !matchedInv) {
      const refsExcludedOrOutOfScope =
        (rowInvId &&
          (excludedOrOutOfScopeInvoiceByIdUpper.has(rowInvId.toUpperCase()) ||
            excludedOrOutOfScopeInvoiceByNumberUpper.has(rowInvId.toUpperCase()))) ||
        (rowInvNum &&
          (excludedOrOutOfScopeInvoiceByNumberUpper.has(rowInvNum.toUpperCase()) ||
            excludedOrOutOfScopeInvoiceByIdUpper.has(rowInvNum.toUpperCase())));
      if (refsExcludedOrOutOfScope) return;
    }

    if (matchedInv) {
      const entry = grouped.get(matchedInv.key);
      const targetOwnerId = matchedInv.ownerId || String(entry?.OwnerID || '').trim();
      const targetOwnerFromMaster = targetOwnerId ? ownerByIdUpper.get(targetOwnerId.toUpperCase()) : undefined;
      const targetOwnerName =
        matchedInv.ownerName || String(entry?.Owner_Name || targetOwnerFromMaster?.Owner_Name || '').trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId &&
          matchedInv.ownershipId &&
          rowOwnershipId.toUpperCase() === matchedInv.ownershipId.toUpperCase()
      );

      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (
        !matchedOwnershipPair &&
        (!rowOwnerId || !targetOwnerId) &&
        rowOwnerName &&
        targetOwnerName &&
        normName(rowOwnerName) !== normName(targetOwnerName)
      ) {
        return;
      }
      if (rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() !== matchedInv.ownershipId.toUpperCase()) {
        return;
      }
      if (rowPropId && matchedInv.propertyId && rowPropId.toUpperCase() !== matchedInv.propertyId.toUpperCase()) {
        return;
      }
      resolvedKey = matchedInv.key;
      const invAllocKey = matchedInv.invId
        ? `ID:${matchedInv.invId.toUpperCase()}`
        : matchedInv.invNum
          ? `NUM:${matchedInv.invNum.toUpperCase()}`
          : '';
      if (invAllocKey) {
        allocatedByInvoiceKey.set(invAllocKey, roundMoney((allocatedByInvoiceKey.get(invAllocKey) || 0) + allocatedAmt));
      }
    } else {
      if (hasFyBounds && allocDate && (allocDate < fyStart || allocDate > fyEnd)) return;
      if (rowOwnershipId) {
        resolvedKey = keyByUpperKey.get(rowOwnershipId.toUpperCase()) || '';
      } else if (rowPropId && rowOwnerId) {
        const unlinkedKey = keyByUpperKey.get(`UNLINKED:${rowPropId}:${rowOwnerId}`.toUpperCase());
        if (unlinkedKey) {
          resolvedKey = unlinkedKey;
        } else {
          const candidates = keysByPropertyAndOwnerUpper.get(`${rowPropId.toUpperCase()}::${rowOwnerId.toUpperCase()}`);
          if (candidates && candidates.size === 1) {
            resolvedKey = Array.from(candidates)[0];
          }
        }
      } else if (rowPropId && rowOwnerName) {
        const propCandidates = keysByPropertyUpper.get(rowPropId.toUpperCase());
        if (propCandidates) {
          const nameMatches = Array.from(propCandidates).filter((k) => {
            const g = grouped.get(k);
            return g && normName(g.Owner_Name) === normName(rowOwnerName);
          });
          if (nameMatches.length === 1) resolvedKey = nameMatches[0];
        }
      } else if (rowPropId) {
        const propCandidates = keysByPropertyUpper.get(rowPropId.toUpperCase());
        if (propCandidates && propCandidates.size === 1) {
          resolvedKey = Array.from(propCandidates)[0];
        }
      }
      if (!resolvedKey) return;
      const entry = grouped.get(resolvedKey);
      if (!entry) return;

      const targetOwnerId = String(entry.OwnerID || '').trim();
      const targetOwnerName = String(entry.Owner_Name || '').trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId &&
          entry._hasOwnershipId &&
          rowOwnershipId.toUpperCase() === String(entry.Ownership_ID || '').trim().toUpperCase()
      );
      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (
        !matchedOwnershipPair &&
        (!rowOwnerId || !targetOwnerId) &&
        rowOwnerName &&
        targetOwnerName &&
        normName(rowOwnerName) !== normName(targetOwnerName)
      ) {
        return;
      }
      if (rowPropId && entry.PropertyID && rowPropId.toUpperCase() !== String(entry.PropertyID).trim().toUpperCase()) {
        return;
      }
      unassignedAllocatedByOwnership.set(
        resolvedKey,
        roundMoney((unassignedAllocatedByOwnership.get(resolvedKey) || 0) + allocatedAmt)
      );
    }

    allocatedByOwnership.set(resolvedKey, roundMoney((allocatedByOwnership.get(resolvedKey) || 0) + allocatedAmt));
  });

  // 6. Build ALL ownership statement rows (never filtering out 0-balance or advance-balance rows)
  let unlinkedInvoiceCount = 0;

  const data: OwnershipStatementRow[] = Array.from(grouped.entries())
    .map(([key, entry]) => {
      const totalPaid = roundMoney(Math.max(0, allocatedByOwnership.get(key) || 0));
      const outstanding = roundMoney(Math.max(0, entry.Total_Billed - totalPaid));
      if (!entry._hasOwnershipId && entry.Invoice_Count > 0) {
        unlinkedInvoiceCount += entry.Invoice_Count;
      }

      // Compute Advance Balance = Confirmed Received Amount - Total Valid Allocations per receipt (no double counting)
      let advanceBalance = 0;
      if (entry._confirmedReceipts.length > 0) {
        advanceBalance = roundMoney(
          entry._confirmedReceipts.reduce((sum: number, rec: { txnIdUpper: string; receivedAmount: number }) => {
            const used = allocatedByReceiptTxnUpper.get(rec.txnIdUpper) || 0;
            return sum + Math.max(0, roundMoney(rec.receivedAmount - used));
          }, 0)
        );
      } else if (entry.Total_Received > 0) {
        advanceBalance = roundMoney(Math.max(0, entry.Total_Received - totalPaid));
      }

      // Compute FIFO Due Months across unpaid issued invoices
      const sortedInvoices = [...entry._invoices].sort((a, b) => {
        if (a.refDate && b.refDate) return a.refDate.localeCompare(b.refDate);
        if (a.refDate) return -1;
        if (b.refDate) return 1;
        return 0;
      });
      let remainingUnassigned = unassignedAllocatedByOwnership.get(key) || 0;
      const remainingByInvKey = new Map<string, number>();
      const invoiceOutcomes: Array<{ due: number; refDate: string; billPeriodMonth: string; purpose: string }> = [];

      sortedInvoices.forEach((invItem) => {
        const invAllocKey = invItem.invId
          ? `ID:${invItem.invId.toUpperCase()}`
          : invItem.invNum
            ? `NUM:${invItem.invNum.toUpperCase()}`
            : '';
        if (invAllocKey && !remainingByInvKey.has(invAllocKey)) {
          remainingByInvKey.set(invAllocKey, allocatedByInvoiceKey.get(invAllocKey) || 0);
        }
        const availAlloc = invAllocKey ? (remainingByInvKey.get(invAllocKey) || 0) : 0;
        const appliedDirect = Math.min(invItem.net, availAlloc);
        if (invAllocKey) {
          remainingByInvKey.set(invAllocKey, roundMoney(availAlloc - appliedDirect));
        }
        let invDue = Math.max(0, roundMoney(invItem.net - appliedDirect));
        if (invDue > 0 && remainingUnassigned > 0) {
          const appliedUnassigned = Math.min(invDue, remainingUnassigned);
          invDue = roundMoney(invDue - appliedUnassigned);
          remainingUnassigned = roundMoney(remainingUnassigned - appliedUnassigned);
        }
        invoiceOutcomes.push({
          due: invDue,
          refDate: invItem.refDate,
          billPeriodMonth: invItem.billPeriodMonth,
          purpose: invItem.purpose,
        });
      });

      const outcomeDueSum = roundMoney(invoiceOutcomes.reduce((s, it) => s + it.due, 0));
      let residualCredit = Math.max(0, roundMoney(outcomeDueSum - outstanding));
      if (residualCredit > 0) {
        invoiceOutcomes.forEach((it) => {
          if (it.due > 0 && residualCredit > 0) {
            const absorb = Math.min(it.due, residualCredit);
            it.due = roundMoney(it.due - absorb);
            residualCredit = roundMoney(residualCredit - absorb);
          }
        });
      }

      let pendingInvoiceCount = 0;
      let oldestPendingDate = '';
      const dueMonthKeys = new Set<string>();
      const purposesSet = new Set<string>();
      invoiceOutcomes.forEach((it) => {
        if (it.purpose) purposesSet.add(it.purpose);
        if (it.due > 0) {
          pendingInvoiceCount += 1;
          if (it.refDate && (!oldestPendingDate || it.refDate < oldestPendingDate)) {
            oldestPendingDate = it.refDate;
          }
          if (it.billPeriodMonth) dueMonthKeys.add(it.billPeriodMonth);
        }
      });

      let balanceStatus: OwnershipBalanceStatus = 'Zero Balance';
      if (outstanding > 0 && advanceBalance > 0) {
        balanceStatus = 'Outstanding & Advance';
      } else if (outstanding > 0) {
        balanceStatus = 'Outstanding';
      } else if (advanceBalance > 0) {
        balanceStatus = 'Advance';
      }

      return {
        Ownership_ID: entry.Ownership_ID,
        PropertyID: entry.PropertyID,
        Flat_No: entry.Flat_No,
        Floor_No: entry.Floor_No,
        OwnerID: entry.OwnerID,
        Owner_Name: entry.Owner_Name,
        Ownership_Start_Date: entry.Ownership_Start_Date,
        Ownership_End_Date: entry.Ownership_End_Date,
        Ownership_Status: entry.Ownership_Status,
        Purposes: Array.from(purposesSet),
        Invoice_Count: entry.Invoice_Count,
        Pending_Invoice_Count: pendingInvoiceCount,
        Due_Months: dueMonthKeys.size,
        Oldest_Pending_Date: oldestPendingDate,
        Total_Billed: roundMoney(entry.Total_Billed),
        Total_Received: roundMoney(entry.Total_Received),
        Total_Paid: totalPaid,
        Outstanding: outstanding,
        Advance_Balance: advanceBalance,
        Balance_Status: balanceStatus,
        Data_Link_Status: entry.Data_Link_Status,
      };
    })
    .sort((a, b) => {
      const floorA = getFloorMeta(a.Floor_No);
      const floorB = getFloorMeta(b.Floor_No);
      if (floorA.floorRank !== floorB.floorRank) return floorA.floorRank - floorB.floorRank;
      const flatCmp = String(a.Flat_No || a.PropertyID || '').localeCompare(
        String(b.Flat_No || b.PropertyID || ''),
        undefined,
        { numeric: true, sensitivity: 'base' }
      );
      if (flatCmp !== 0) return flatCmp;
      const startCmp = toReportDateKey(a.Ownership_Start_Date).localeCompare(toReportDateKey(b.Ownership_Start_Date));
      if (startCmp !== 0) return startCmp;
      return String(a.Ownership_ID || '').localeCompare(String(b.Ownership_ID || ''));
    });

  const validation = validateOwnershipBalanceEquations(data);
  const summary = summarizeOwnershipStatementRows(data, unlinkedInvoiceCount);
  summary.validationValid = validation.valid;
  summary.validationDiscrepancies = validation.discrepancyCount;

  return {
    data,
    summary,
    validation,
  };
}

export function resolveFYRangeForMonth(selectedMonth: string, financialYears: FinancialYearMaster[]) {
  const monthStart = `${selectedMonth}-01`;
  const matched = (financialYears || []).find((fy) => {
    const start = toReportDateKey(fy.Start_Date);
    const end = toReportDateKey(fy.End_Date);
    return start && end && monthStart >= start && monthStart <= end;
  });
  if (matched) {
    return {
      fyId: matched.FY_ID,
      fyName: matched.FY_Name,
      startDate: toReportDateKey(matched.Start_Date),
      endDate: toReportDateKey(matched.End_Date),
    };
  }
  const year = Number(selectedMonth.slice(0, 4)) || new Date().getFullYear();
  const monthNum = Number(selectedMonth.slice(5, 7)) || (new Date().getMonth() + 1);
  const fyStart = monthNum >= 4 ? year : year - 1;
  return {
    fyId: '',
    fyName: `FY ${fyStart}-${fyStart + 1}`,
    startDate: `${fyStart}-04-01`,
    endDate: `${fyStart + 1}-03-31`,
  };
}
