/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AreaBasis,
  CalculationMethod,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
  RateMaster,
  RatePropertyMapping,
  UserRole,
} from '../types/database';
import {
  calculateChargeAmount,
  calculateElectricityConsumption,
  isElectricityPurpose,
  normalizeCalculationMethod,
  validateInvoiceFinancialInputs,
} from './calculations';
import { roundMoney, toInvoiceAmount } from './invoiceOutstanding';
import { toReportDateKey } from './reportHelpers';

export interface ElectricityReadingSnapshot {
  propertyId: string;
  ownershipId: string;
  reading: number;
  readingDate: string;
  invoiceNumber: string;
  billPeriodTo: string;
  billingDate: string;
}

export interface ElectricityReadingLookupResult {
  found: boolean;
  reading: number | null;
  readingDate: string;
  invoiceNumber: string;
  billPeriodTo: string;
  priorOwnerHint: {
    reading: number;
    readingDate: string;
    ownershipId: string;
    invoiceNumber: string;
  } | null;
}

export interface PropertyEligibilityResult {
  property: PropertyMaster;
  eligible: boolean;
  reason?: string;
  ownership: OwnershipHistory | null;
  owner: OwnerMaster | null;
  rate: RateMaster | null;
  previousElectricity: ElectricityReadingLookupResult | null;
}

export interface BatchInvoiceRowDraft {
  propertyId: string;
  lateFee: number;
  discount: number;
  adjustment: number;
  previousReadingInput: string;
  currentReadingInput: string;
  readingDate: string;
  meterResetApproved: boolean;
  meterResetReason: string;
  remarks?: string;
}

export interface ComputedInvoicePreviewRow {
  property: PropertyMaster;
  ownership: OwnershipHistory | null;
  owner: OwnerMaster | null;
  rate: RateMaster | null;
  isElectricity: boolean;
  areaBasis: AreaBasis;
  areaSqFt: number;
  quantity: number;
  unitOfMeasure: string;
  ratePerUnit: number;
  calculationMethod: CalculationMethod;
  chargeAmount: number;
  lateFee: number;
  originalDiscount: number;
  roundOffAdjustment: number;
  discount: number;
  adjustment: number;
  calculatedNetChargeAmount: number;
  netChargeAmount: number;
  previousReading: number | null;
  previousReadingDate: string;
  hasPreviousReadingHistory: boolean;
  priorOwnerHint: ElectricityReadingLookupResult['priorOwnerHint'];
  currentReading: number | null;
  readingDate: string;
  unitsConsumed: number | null;
  meterResetApproved: boolean;
  meterResetReason: string;
  valid: boolean;
  error?: string;
}

const normUpper = (val: unknown): string => String(val ?? '').trim().toUpperCase();

export function toIsoDateOnly(val: unknown): string {
  const key = toReportDateKey(val);
  if (key && /^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  const raw = String(val ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return '';
}

export function isRateActive(rate: Partial<RateMaster> & { Rate_Status?: unknown }): boolean {
  const status = String(rate.Status ?? rate.Rate_Status ?? '').trim().toLowerCase();
  return status === 'active';
}

export function isDateInEffectiveRange(
  referenceDate: string,
  effectiveFrom?: string | null,
  effectiveTo?: string | null
): boolean {
  const ref = toIsoDateOnly(referenceDate);
  if (!ref) return false;
  const from = toIsoDateOnly(effectiveFrom);
  const to = toIsoDateOnly(effectiveTo);
  if (from && from > ref) return false;
  if (to && to < ref) return false;
  return true;
}

export function getActiveInvoicePurposes(rates: RateMaster[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  (rates || []).forEach((rate) => {
    if (!isRateActive(rate)) return;
    const purpose = String(rate.Purpose || '').trim();
    if (!purpose) return;
    const key = purpose.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(purpose);
    }
  });
  return out;
}

export function getRatesForPurpose(rates: RateMaster[], purpose: string): RateMaster[] {
  const target = String(purpose || '').trim().toLowerCase();
  if (!target) return [];
  return (rates || []).filter(
    (r) => isRateActive(r) && String(r.Purpose || '').trim().toLowerCase() === target
  );
}

export function isRateApplicableToProperty(params: {
  rate: RateMaster;
  propertyId: string;
  rateMappings?: RatePropertyMapping[];
  referenceDate: string;
}): boolean {
  const { rate, propertyId, rateMappings = [], referenceDate } = params;
  if (!isRateActive(rate)) return false;
  if (!isDateInEffectiveRange(referenceDate, rate.Effective_From, rate.Effective_To)) return false;

  const propUpper = normUpper(propertyId);
  const rateUpper = normUpper(rate.RateID);
  const applicableTo = String(rate.Applicable_To || 'All Properties').trim();
  const applicableUpper = applicableTo.toUpperCase();

  if (applicableUpper === 'ALL PROPERTIES' || applicableUpper === 'ALL' || applicableTo === '') {
    return true;
  }

  if (applicableUpper === propUpper) {
    return true;
  }

  return rateMappings.some((m) => {
    const mapStatus = String(m.Status || 'Active').trim().toLowerCase();
    if (mapStatus !== 'active') return false;
    if (normUpper(m.RateID) !== rateUpper) return false;
    if (normUpper(m.PropertyID) !== propUpper) return false;
    return isDateInEffectiveRange(referenceDate, m.Effective_From, m.Effective_To);
  });
}

export function resolveApplicableRateForProperty(params: {
  propertyId: string;
  purpose: string;
  rates: RateMaster[];
  rateMappings?: RatePropertyMapping[];
  referenceDate: string;
  preferredRateId?: string;
}): RateMaster | null {
  const { propertyId, purpose, rates, rateMappings = [], referenceDate, preferredRateId } = params;
  const activePurposeRates = getRatesForPurpose(rates, purpose);
  if (activePurposeRates.length === 0) return null;

  if (preferredRateId && preferredRateId !== 'AUTO') {
    const selected = activePurposeRates.find((r) => normUpper(r.RateID) === normUpper(preferredRateId));
    if (!selected) return null;
    return isRateApplicableToProperty({ rate: selected, propertyId, rateMappings, referenceDate })
      ? selected
      : null;
  }

  const propUpper = normUpper(propertyId);

  // Prefer explicit Rate Property Mapping or property-specific Applicable_To before All Properties fallback
  const mappedSpecific = activePurposeRates.find((rate) => {
    const app = String(rate.Applicable_To || '').trim().toUpperCase();
    if (app === 'ALL PROPERTIES' || app === 'ALL' || !app) return false;
    return isRateApplicableToProperty({ rate, propertyId, rateMappings, referenceDate });
  });
  if (mappedSpecific) return mappedSpecific;

  const mappedExplicit = activePurposeRates.find((rate) => {
    const rateUpper = normUpper(rate.RateID);
    return (
      isDateInEffectiveRange(referenceDate, rate.Effective_From, rate.Effective_To) &&
      rateMappings.some(
        (m) =>
          String(m.Status || 'Active').trim().toLowerCase() === 'active' &&
          normUpper(m.RateID) === rateUpper &&
          normUpper(m.PropertyID) === propUpper &&
          isDateInEffectiveRange(referenceDate, m.Effective_From, m.Effective_To)
      )
    );
  });
  if (mappedExplicit) return mappedExplicit;

  return (
    activePurposeRates.find((rate) =>
      isRateApplicableToProperty({ rate, propertyId, rateMappings, referenceDate })
    ) || null
  );
}

export function resolveSingleOwnershipForPeriod(params: {
  propertyId: string;
  billPeriodFrom: string;
  billPeriodTo: string;
  ownerships: OwnershipHistory[];
}): { ownership: OwnershipHistory | null; error?: string } {
  const { propertyId, billPeriodFrom, billPeriodTo, ownerships } = params;
  const propUpper = normUpper(propertyId);
  const from = toIsoDateOnly(billPeriodFrom);
  const to = toIsoDateOnly(billPeriodTo);
  if (!from || !to || from > to) {
    return { ownership: null, error: 'Invalid billing period dates.' };
  }

  const candidates = (ownerships || []).filter((o) => {
    if (normUpper(o.PropertyID) !== propUpper) return false;
    const start = toIsoDateOnly(o.Ownership_Start_Date);
    const end = toIsoDateOnly(o.Ownership_End_Date);
    if (start && start > from) return false;
    if (end && end < to) return false;
    return true;
  });

  if (candidates.length === 0) {
    return {
      ownership: null,
      error: 'No single ownership record covers the full billing period.',
    };
  }
  if (candidates.length > 1) {
    return {
      ownership: null,
      error: 'Billing period overlaps multiple/joint ownership rows.',
    };
  }
  return { ownership: candidates[0] };
}

export function hasDuplicateInvoiceForPeriod(params: {
  invoices: Array<Partial<InvoiceRegister>>;
  propertyId: string;
  ownershipId: string;
  rateId: string;
  purpose: string;
  billPeriodFrom: string;
  billPeriodTo: string;
}): boolean {
  const { invoices, propertyId, ownershipId, rateId, purpose, billPeriodFrom, billPeriodTo } = params;
  const propUpper = normUpper(propertyId);
  const ownUpper = normUpper(ownershipId);
  const rateUpper = normUpper(rateId);
  const purposeLower = String(purpose || '').trim().toLowerCase();
  const from = toIsoDateOnly(billPeriodFrom);
  const to = toIsoDateOnly(billPeriodTo);

  return (invoices || []).some((inv) => {
    if (String(inv.Invoice_Status || '').trim().toLowerCase() === 'cancelled') return false;
    if (normUpper(inv.PropertyID) !== propUpper) return false;
    if (normUpper(inv.Ownership_ID) !== ownUpper) return false;
    if (toIsoDateOnly(inv.Bill_Period_From) !== from) return false;
    if (toIsoDateOnly(inv.Bill_Period_To) !== to) return false;
    const sameRate = rateUpper && normUpper(inv.RateID) === rateUpper;
    const samePurpose = purposeLower && String(inv.Purpose || '').trim().toLowerCase() === purposeLower;
    return Boolean(sameRate || samePurpose);
  });
}

function parseNumericReading(value: unknown): number | null {
  if (value === '' || value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? roundMoney(num) : null;
}

function compareReadingRowsDesc(a: Partial<InvoiceRegister>, b: Partial<InvoiceRegister>): number {
  const aReadDate = toIsoDateOnly(a.Electricity_Meter_Reading_Date) || '';
  const bReadDate = toIsoDateOnly(b.Electricity_Meter_Reading_Date) || '';
  if (aReadDate !== bReadDate) return bReadDate.localeCompare(aReadDate);

  const aPeriodTo = toIsoDateOnly(a.Bill_Period_To) || '';
  const bPeriodTo = toIsoDateOnly(b.Bill_Period_To) || '';
  if (aPeriodTo !== bPeriodTo) return bPeriodTo.localeCompare(aPeriodTo);

  const aBillDate = toIsoDateOnly(a.Billing_Date) || '';
  const bBillDate = toIsoDateOnly(b.Billing_Date) || '';
  if (aBillDate !== bBillDate) return bBillDate.localeCompare(aBillDate);

  return String(b.Created_At || '').localeCompare(String(a.Created_At || ''));
}

export function extractLatestElectricityReadingsFromInvoices(
  invoices: Array<Partial<InvoiceRegister>>
): Record<string, ElectricityReadingSnapshot> {
  const sorted = [...(invoices || [])]
    .filter((inv) => {
      if (String(inv.Invoice_Status || '').trim().toLowerCase() === 'cancelled') return false;
      if (!isElectricityPurpose(inv.Purpose)) return false;
      return parseNumericReading(inv.Electricity_Meter_Reading) !== null;
    })
    .sort(compareReadingRowsDesc);

  const byKey: Record<string, ElectricityReadingSnapshot> = {};
  sorted.forEach((inv) => {
    const prop = normUpper(inv.PropertyID);
    const own = normUpper(inv.Ownership_ID);
    if (!prop || !own) return;
    const key = `${prop}|${own}`;
    if (byKey[key]) return;
    const reading = parseNumericReading(inv.Electricity_Meter_Reading);
    if (reading === null) return;
    byKey[key] = {
      propertyId: String(inv.PropertyID || '').trim(),
      ownershipId: String(inv.Ownership_ID || '').trim(),
      reading,
      readingDate: toIsoDateOnly(inv.Electricity_Meter_Reading_Date) || toIsoDateOnly(inv.Bill_Period_To),
      invoiceNumber: String(inv.Invoice_Number || inv.InvoiceID || '').trim(),
      billPeriodTo: toIsoDateOnly(inv.Bill_Period_To),
      billingDate: toIsoDateOnly(inv.Billing_Date),
    };
  });
  return byKey;
}

export function lookupLatestElectricityReading(params: {
  propertyId: string;
  ownershipId: string;
  invoices?: Array<Partial<InvoiceRegister>>;
  backendReadingsMap?: Record<string, ElectricityReadingSnapshot>;
}): ElectricityReadingLookupResult {
  const { propertyId, ownershipId, invoices = [], backendReadingsMap } = params;
  const propUpper = normUpper(propertyId);
  const ownUpper = normUpper(ownershipId);
  const key = `${propUpper}|${ownUpper}`;

  const fromInvoicesMap = extractLatestElectricityReadingsFromInvoices(invoices);
  const directMatch = backendReadingsMap?.[key] || fromInvoicesMap[key] || null;

  // Check if any OTHER ownership on the same PropertyID has a reading (strictly for informational hint only!)
  let priorOwnerHint: ElectricityReadingLookupResult['priorOwnerHint'] = null;
  if (!directMatch && propUpper) {
    const allMaps = { ...fromInvoicesMap, ...(backendReadingsMap || {}) };
    const otherSnapshots = Object.values(allMaps)
      .filter((s) => normUpper(s.propertyId) === propUpper && normUpper(s.ownershipId) !== ownUpper)
      .sort((a, b) => {
        if (a.readingDate !== b.readingDate) return b.readingDate.localeCompare(a.readingDate);
        return b.billPeriodTo.localeCompare(a.billPeriodTo);
      });
    if (otherSnapshots[0]) {
      priorOwnerHint = {
        reading: otherSnapshots[0].reading,
        readingDate: otherSnapshots[0].readingDate,
        ownershipId: otherSnapshots[0].ownershipId,
        invoiceNumber: otherSnapshots[0].invoiceNumber,
      };
    }
  }

  if (directMatch) {
    return {
      found: true,
      reading: directMatch.reading,
      readingDate: directMatch.readingDate,
      invoiceNumber: directMatch.invoiceNumber,
      billPeriodTo: directMatch.billPeriodTo,
      priorOwnerHint: null,
    };
  }

  return {
    found: false,
    reading: null,
    readingDate: '',
    invoiceNumber: '',
    billPeriodTo: '',
    priorOwnerHint,
  };
}

export function validateElectricityMeterInputs(params: {
  previousReading: number | null;
  currentReading: number | null;
  previousReadingDate?: string;
  currentReadingDate: string;
  allowMeterReset?: boolean;
  meterResetReason?: string;
  userRole: UserRole;
}): { valid: boolean; error?: string; unitsConsumed: number } {
  const {
    previousReading,
    currentReading,
    previousReadingDate = '',
    currentReadingDate,
    allowMeterReset = false,
    meterResetReason = '',
    userRole,
  } = params;

  if (previousReading === null || !Number.isFinite(previousReading) || previousReading < 0) {
    return {
      valid: false,
      error: 'Enter a valid non-negative previous/opening meter reading.',
      unitsConsumed: 0,
    };
  }
  if (currentReading === null || !Number.isFinite(currentReading) || currentReading < 0) {
    return {
      valid: false,
      error: 'Enter a valid non-negative current meter reading.',
      unitsConsumed: 0,
    };
  }
  const cleanReadDate = toIsoDateOnly(currentReadingDate);
  if (!cleanReadDate) {
    return {
      valid: false,
      error: 'Meter Reading Date is required.',
      unitsConsumed: 0,
    };
  }

  const prevDate = toIsoDateOnly(previousReadingDate);
  const resetMode = Boolean(allowMeterReset);

  if (resetMode) {
    if (userRole !== 'Admin') {
      return {
        valid: false,
        error: 'Only Admin can enable Meter Reset / Reading Correction.',
        unitsConsumed: 0,
      };
    }
    if (!String(meterResetReason || '').trim()) {
      return {
        valid: false,
        error: 'Meter Reset / Correction reason is required.',
        unitsConsumed: 0,
      };
    }
    const units = currentReading >= previousReading
      ? calculateElectricityConsumption(currentReading, previousReading)
      : roundMoney(currentReading);
    return { valid: true, unitsConsumed: units };
  }

  if (prevDate && cleanReadDate < prevDate) {
    return {
      valid: false,
      error: `Meter Reading Date (${cleanReadDate}) cannot be earlier than previous reading date (${prevDate}).`,
      unitsConsumed: 0,
    };
  }

  if (currentReading < previousReading) {
    return {
      valid: false,
      error: `Current reading (${currentReading}) cannot be lower than previous reading (${previousReading}). Enable Admin Meter Reset if meter was replaced.`,
      unitsConsumed: 0,
    };
  }

  const unitsConsumed = calculateElectricityConsumption(currentReading, previousReading);
  return { valid: true, unitsConsumed };
}

function parseAreaNumeric(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined || value === '') return 0;
  const cleaned = String(value)
    .replace(/,/g, '')
    .replace(/\s*sq\.?\s*ft\.?$/i, '')
    .trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeAreaBasis(areaBasis: unknown): AreaBasis {
  const raw = String(areaBasis ?? '').trim();
  if (!raw) return 'None';
  const normalizedKey = raw.toLowerCase().replace(/[ _-]+/g, ' ').replace(/\./g, '').trim();

  const aliasMap: Record<string, AreaBasis> = {
    'carpet': 'Carpet_Area',
    'carpet area': 'Carpet_Area',
    'cover': 'Carpet_Area',
    'cover area': 'Carpet_Area',
    'allocated common': 'Allocated_Common_Area',
    'allocated common area': 'Allocated_Common_Area',
    'common': 'Allocated_Common_Area',
    'common area': 'Allocated_Common_Area',
    'corridor': 'Allocated_Common_Area',
    'corridor area': 'Allocated_Common_Area',
    'coridoor': 'Allocated_Common_Area',
    'coridoor area': 'Allocated_Common_Area',
    'structural': 'Structural_Area',
    'structural area': 'Structural_Area',
    'super builtup': 'Structural_Area',
    'super builtup area': 'Structural_Area',
    'super buildup': 'Structural_Area',
    'super buildup area': 'Structural_Area',
    'built up': 'Structural_Area',
    'built up area': 'Structural_Area',
    'super built up': 'Super_Built-up_Area',
    'super built up area': 'Super_Built-up_Area',
    'super built-up': 'Super_Built-up_Area',
    'super built-up area': 'Super_Built-up_Area',
    'total area': 'Super_Built-up_Area',
    'total': 'Super_Built-up_Area',
    'none': 'None',
    'not applicable': 'None',
    'n/a': 'None',
    'na': 'None',
  };

  if (aliasMap[normalizedKey]) return aliasMap[normalizedKey];

  // Fallback substring matching for unexpected spacing/hyphen variants
  if (/super[\s_-]+built[\s_-]+up/i.test(raw)) return 'Super_Built-up_Area';
  if (/carpet|cover/i.test(raw)) return 'Carpet_Area';
  if (/structural|super[\s_-]*builtup|super[\s_-]*buildup/i.test(raw)) return 'Structural_Area';
  if (/allocated[\s_-]*common|common[\s_-]*area|corridor|coridoor/i.test(raw)) return 'Allocated_Common_Area';

  return 'None';
}

export function resolveRateUnitAmount(
  rate: (Partial<RateMaster> & Record<string, unknown>) | null | undefined
): number {
  if (!rate) return 0;
  const candidates = [
    rate.Rate_Per_SqFt_Unit,
    rate.Rate_Sq_Ft_Unit,
    rate.Rate_Per_Sq_Ft_Unit,
    rate.Rate_Per_SqFt,
    rate.Rate_Per_Unit,
    rate.Rate_Unit,
    rate.Rate,
  ];
  for (const cand of candidates) {
    if (cand !== undefined && cand !== null && cand !== '') {
      const amt = toInvoiceAmount(cand);
      if (Number.isFinite(amt) && amt !== 0) return amt;
    }
  }
  return toInvoiceAmount(rate.Rate_Per_SqFt_Unit);
}

function readPropertyFieldByAliases(
  property: PropertyMaster | Record<string, unknown>,
  aliases: string[]
): number {
  const raw = property as Record<string, unknown>;
  for (const key of aliases) {
    const val = raw[key];
    if (val !== undefined && val !== null && val !== '') {
      const parsed = parseAreaNumeric(val);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const normalizedLookup = new Set(aliases.map((a) => a.toLowerCase().replace(/[^a-z0-9]/g, '')));
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null || v === '') continue;
    const cleanKey = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normalizedLookup.has(cleanKey)) {
      const parsed = parseAreaNumeric(v);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return 0;
}

export function resolvePropertyAreaForBasis(
  property: PropertyMaster | Record<string, unknown>,
  areaBasis: AreaBasis | string
): number {
  const canonicalBasis = normalizeAreaBasis(areaBasis);
  switch (canonicalBasis) {
    case 'Structural_Area':
      return readPropertyFieldByAliases(property, [
        'Structural_Area',
        'Structural Area',
        'Structural',
        'Super_Builtup_Area',
        'Super_Buildup_Area',
        'Built_up_Area',
        'Built-up_Area',
      ]);
    case 'Carpet_Area':
      return readPropertyFieldByAliases(property, [
        'Carpet_Area',
        'Carpet Area',
        'Carpet',
        'Cover_Area',
        'Cover Area',
        'Cover',
      ]);
    case 'Allocated_Common_Area':
      return readPropertyFieldByAliases(property, [
        'Allocated_Common_Area',
        'Allocated Common Area',
        'Allocated_Common',
        'Allocated Common',
        'Common_Area',
        'Common Area',
        'Corridor_Area',
        'Corridor Area',
        'Coridoor_Area',
      ]);
    case 'Super_Built-up_Area':
      return readPropertyFieldByAliases(property, [
        'Super_Built_up_Area',
        'Super_Built-up_Area',
        'Super_Built-up',
        'Super Built-up',
        'Super_Built_up',
        'Super Built up',
        'Super Built-up Area',
        'Super Built up Area',
        'Total_Area',
        'Total Area',
      ]);
    default:
      return 0;
  }
}

export function evaluatePropertyEligibilityForBatch(params: {
  property: PropertyMaster;
  purpose: string;
  rates: RateMaster[];
  rateMappings?: RatePropertyMapping[];
  ownerships: OwnershipHistory[];
  owners: OwnerMaster[];
  invoices: InvoiceRegister[];
  backendReadingsMap?: Record<string, ElectricityReadingSnapshot>;
  billPeriodFrom: string;
  billPeriodTo: string;
  billingDate: string;
  preferredRateId?: string;
}): PropertyEligibilityResult {
  const {
    property,
    purpose,
    rates,
    rateMappings = [],
    ownerships,
    owners,
    invoices,
    backendReadingsMap,
    billPeriodFrom,
    billPeriodTo,
    preferredRateId,
  } = params;

  const propStatus = String(property.Property_Status || 'Active').trim().toLowerCase();
  if (propStatus !== 'active') {
    return {
      property,
      eligible: false,
      reason: `Property status is ${property.Property_Status}`,
      ownership: null,
      owner: null,
      rate: null,
      previousElectricity: null,
    };
  }

  const ownCheck = resolveSingleOwnershipForPeriod({
    propertyId: property.PropertyID,
    billPeriodFrom,
    billPeriodTo,
    ownerships,
  });
  if (!ownCheck.ownership) {
    return {
      property,
      eligible: false,
      reason: ownCheck.error || 'Ownership missing',
      ownership: null,
      owner: null,
      rate: null,
      previousElectricity: null,
    };
  }

  const owner =
    owners.find((o) => normUpper(o.OwnerID) === normUpper(ownCheck.ownership!.OwnerID)) || null;
  if (owner && String(owner.Owner_Status || 'Active').trim().toLowerCase() !== 'active') {
    return {
      property,
      eligible: false,
      reason: 'Linked owner is inactive',
      ownership: ownCheck.ownership,
      owner,
      rate: null,
      previousElectricity: null,
    };
  }

  const referenceDate = toIsoDateOnly(billPeriodFrom) || toIsoDateOnly(params.billingDate);
  const matchedRate = resolveApplicableRateForProperty({
    propertyId: property.PropertyID,
    purpose,
    rates,
    rateMappings,
    referenceDate,
    preferredRateId,
  });
  if (!matchedRate) {
    return {
      property,
      eligible: false,
      reason: 'No active rate matches this flat and period',
      ownership: ownCheck.ownership,
      owner,
      rate: null,
      previousElectricity: null,
    };
  }

  const dup = hasDuplicateInvoiceForPeriod({
    invoices,
    propertyId: property.PropertyID,
    ownershipId: ownCheck.ownership.Ownership_ID,
    rateId: matchedRate.RateID,
    purpose: matchedRate.Purpose,
    billPeriodFrom,
    billPeriodTo,
  });
  if (dup) {
    return {
      property,
      eligible: false,
      reason: 'Invoice already exists for this period',
      ownership: ownCheck.ownership,
      owner,
      rate: matchedRate,
      previousElectricity: null,
    };
  }

  const isElectric = isElectricityPurpose(purpose || matchedRate.Purpose);
  const effectiveMethod = normalizeCalculationMethod(matchedRate.Calculation_Method, matchedRate.Area_Basis);
  if (!isElectric && effectiveMethod === 'Area × Rate') {
    const area = resolvePropertyAreaForBasis(property, matchedRate.Area_Basis);
    if (!Number.isFinite(area) || area <= 0) {
      const normalizedBasis = normalizeAreaBasis(matchedRate.Area_Basis);
      const basisLabel =
        normalizedBasis !== 'None'
          ? normalizedBasis.replace(/_/g, ' ')
          : String(matchedRate.Area_Basis || 'Area').replace(/_/g, ' ');
      return {
        property,
        eligible: false,
        reason: `Missing ${basisLabel}`,
        ownership: ownCheck.ownership,
        owner,
        rate: matchedRate,
        previousElectricity: null,
      };
    }
  }

  const previousElectricity = isElectric
    ? lookupLatestElectricityReading({
        propertyId: property.PropertyID,
        ownershipId: ownCheck.ownership.Ownership_ID,
        invoices,
        backendReadingsMap,
      })
    : null;

  return {
    property,
    eligible: true,
    ownership: ownCheck.ownership,
    owner,
    rate: matchedRate,
    previousElectricity,
  };
}

export function computePropertyInvoicePreviewRow(params: {
  eligibility: PropertyEligibilityResult;
  draft: BatchInvoiceRowDraft;
  userRole: UserRole;
  purpose: string;
}): ComputedInvoicePreviewRow {
  const { eligibility, draft, userRole, purpose } = params;
  const { property, ownership, owner, rate, previousElectricity } = eligibility;
  const effectivePurpose = rate?.Purpose || purpose;
  const isElectric = isElectricityPurpose(effectivePurpose);

  const lateFee = draft.lateFee;
  const discount = draft.discount;
  const adjustment = draft.adjustment;

  if (!eligibility.eligible || !ownership || !rate) {
    return {
      property,
      ownership,
      owner,
      rate,
      isElectricity: isElectric,
      areaBasis: rate?.Area_Basis || 'None',
      areaSqFt: 0,
      quantity: 1,
      unitOfMeasure: isElectric ? 'Unit' : 'Sq.Ft.',
      ratePerUnit: toInvoiceAmount(rate?.Rate_Per_SqFt_Unit),
      calculationMethod: rate?.Calculation_Method || 'Area × Rate',
      chargeAmount: 0,
      lateFee,
      originalDiscount: discount,
      roundOffAdjustment: 0,
      discount,
      adjustment,
      calculatedNetChargeAmount: 0,
      netChargeAmount: 0,
      previousReading: previousElectricity?.reading ?? null,
      previousReadingDate: previousElectricity?.readingDate || '',
      hasPreviousReadingHistory: Boolean(previousElectricity?.found),
      priorOwnerHint: previousElectricity?.priorOwnerHint || null,
      currentReading: null,
      readingDate: draft.readingDate,
      unitsConsumed: null,
      meterResetApproved: draft.meterResetApproved,
      meterResetReason: draft.meterResetReason,
      valid: false,
      error: eligibility.reason || 'Property is not eligible for this billing run.',
    };
  }

  const normalizedBasis = normalizeAreaBasis(rate.Area_Basis);
  const effectiveMethod = normalizeCalculationMethod(rate.Calculation_Method, normalizedBasis);
  const ratePerUnit = resolveRateUnitAmount(rate as unknown as Record<string, unknown>);
  if (!Number.isFinite(ratePerUnit) || ratePerUnit <= 0) {
    return {
      property,
      ownership,
      owner,
      rate,
      isElectricity: isElectric,
      areaBasis: normalizedBasis,
      areaSqFt: 0,
      quantity: 1,
      unitOfMeasure: isElectric ? 'Unit' : effectiveMethod === 'Area × Rate' ? 'Sq.Ft.' : 'Unit',
      ratePerUnit,
      calculationMethod: effectiveMethod,
      chargeAmount: 0,
      lateFee,
      originalDiscount: discount,
      roundOffAdjustment: 0,
      discount,
      adjustment,
      calculatedNetChargeAmount: 0,
      netChargeAmount: 0,
      previousReading: previousElectricity?.reading ?? null,
      previousReadingDate: previousElectricity?.readingDate || '',
      hasPreviousReadingHistory: Boolean(previousElectricity?.found),
      priorOwnerHint: previousElectricity?.priorOwnerHint || null,
      currentReading: null,
      readingDate: draft.readingDate,
      unitsConsumed: null,
      meterResetApproved: draft.meterResetApproved,
      meterResetReason: draft.meterResetReason,
      valid: false,
      error: 'Rate must be greater than zero.',
    };
  }

  if (isElectric) {
    const hasHistory = Boolean(previousElectricity?.found && previousElectricity.reading !== null);
    const prevReading =
      hasHistory && !draft.meterResetApproved
        ? previousElectricity!.reading
        : parseNumericReading(draft.previousReadingInput);
    const currReading = parseNumericReading(draft.currentReadingInput);

    const meterCheck = validateElectricityMeterInputs({
      previousReading: prevReading,
      currentReading: currReading,
      previousReadingDate: previousElectricity?.readingDate || '',
      currentReadingDate: draft.readingDate,
      allowMeterReset: draft.meterResetApproved,
      meterResetReason: draft.meterResetReason,
      userRole,
    });

    const unitsConsumed = meterCheck.valid ? meterCheck.unitsConsumed : null;
    const chargeAmount = unitsConsumed !== null ? roundMoney(unitsConsumed * ratePerUnit) : 0;
    const finCheck = validateInvoiceFinancialInputs({
      chargeAmount,
      lateFee,
      discountAmount: discount,
      adjustmentAmount: adjustment,
    });

    const valid = meterCheck.valid && finCheck.valid;
    const error = !meterCheck.valid ? meterCheck.error : finCheck.error;

    return {
      property,
      ownership,
      owner,
      rate,
      isElectricity: true,
      areaBasis: rate.Area_Basis,
      areaSqFt: unitsConsumed ?? 0,
      quantity: unitsConsumed ?? 0,
      unitOfMeasure: 'Unit',
      ratePerUnit,
      calculationMethod: 'Quantity × Rate',
      chargeAmount,
      lateFee,
      originalDiscount: finCheck.originalDiscountAmount,
      roundOffAdjustment: finCheck.roundOffAdjustment,
      discount: finCheck.finalDiscountAmount,
      adjustment,
      calculatedNetChargeAmount: finCheck.calculatedNetAmount,
      netChargeAmount: finCheck.netChargeAmount,
      previousReading: prevReading,
      previousReadingDate: previousElectricity?.readingDate || '',
      hasPreviousReadingHistory: hasHistory,
      priorOwnerHint: previousElectricity?.priorOwnerHint || null,
      currentReading: currReading,
      readingDate: draft.readingDate,
      unitsConsumed,
      meterResetApproved: draft.meterResetApproved,
      meterResetReason: draft.meterResetReason,
      valid,
      error,
    };
  }

  const areaSqFt = resolvePropertyAreaForBasis(property, normalizedBasis);
  const chargeAmount = calculateChargeAmount(
    effectiveMethod,
    ratePerUnit,
    areaSqFt,
    1,
    normalizedBasis
  );
  const finCheck = validateInvoiceFinancialInputs({
    chargeAmount,
    lateFee,
    discountAmount: discount,
    adjustmentAmount: adjustment,
  });

  return {
    property,
    ownership,
    owner,
    rate,
    isElectricity: false,
    areaBasis: normalizedBasis,
    areaSqFt: effectiveMethod === 'Area × Rate' ? areaSqFt : 1,
    quantity: 1,
    unitOfMeasure: effectiveMethod === 'Area × Rate' ? 'Sq.Ft.' : 'Unit',
    ratePerUnit,
    calculationMethod: effectiveMethod,
    chargeAmount,
    lateFee,
    originalDiscount: finCheck.originalDiscountAmount,
    roundOffAdjustment: finCheck.roundOffAdjustment,
    discount: finCheck.finalDiscountAmount,
    adjustment,
    calculatedNetChargeAmount: finCheck.calculatedNetAmount,
    netChargeAmount: finCheck.netChargeAmount,
    previousReading: null,
    previousReadingDate: '',
    hasPreviousReadingHistory: false,
    priorOwnerHint: null,
    currentReading: null,
    readingDate: '',
    unitsConsumed: null,
    meterResetApproved: false,
    meterResetReason: '',
    valid: finCheck.valid,
    error: finCheck.error,
  };
}
