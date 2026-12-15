/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  FileText,
  Layers,
  Loader2,
  MessageCircle,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  BatchInvoiceRowDraft,
  ComputedInvoicePreviewRow,
  ElectricityReadingSnapshot,
  PropertyEligibilityResult,
  computePropertyInvoicePreviewRow,
  evaluatePropertyEligibilityForBatch,
  getActiveInvoicePurposes,
  getRatesForPurpose,
  lookupLatestElectricityReading,
  resolveRateUnitAmount,
  toIsoDateOnly,
} from '../../utils/invoiceGenerationHelpers';
import {
  AdvanceReceiptUsageItem,
  computeBatchFifoAdvancePreview,
  computeFifoAdvancePreviewForProperty,
} from '../../utils/advancePaymentHelpers';
import { isElectricityPurpose, normalizeCalculationMethod } from '../../utils/calculations';
import { formatDateDisplay } from '../../utils/dateFormat';
import { generateNextFormattedInvoiceNumber } from '../../utils/invoiceNumbering';
import { roundMoney, toInvoiceAmount } from '../../utils/invoiceOutstanding';
import type { InvoiceRegister } from '../../types/database';
import {
  BulkWhatsAppRecipientInput,
  buildInvoiceWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { tx, translations } from '../../utils/i18n';

interface BatchInvoiceGeneratorProps {
  onCancel?: () => void;
  onOpenBulkWhatsApp: (
    items: BulkWhatsAppRecipientInput[],
    title: string,
    previousReadingByInvoiceId?: Record<string, number | null>
  ) => void;
  onInvoicesGenerated?: () => void;
}

type AdvanceUsageResultItem = Partial<AdvanceReceiptUsageItem> & {
  transactionId: string;
  receiptNumber: string;
  dateOfReceived?: string;
  adjustedAmount?: number;
  remainingAdvance?: number;
};

interface BatchGenerationResult {
  summary: {
    totalSelected: number;
    successCount: number;
    failedCount: number;
    duplicateCount: number;
    totalAmount: number;
    totalAdvanceAdjusted?: number;
    totalOutstandingAmount?: number;
  };
  generatedInvoices: InvoiceRegister[];
  failures: Array<{ propertyId: string; flatNo: string; reason: string }>;
  duplicates: Array<{ propertyId: string; flatNo: string; reason: string }>;
  previousReadingByInvoiceId: Record<string, number | null>;
  advanceUsageByInvoiceId?: Record<string, AdvanceUsageResultItem[]>;
}

interface SingleGenerationResult {
  invoice: InvoiceRegister;
  advanceAdjusted: number;
  advanceUsage: AdvanceUsageResultItem[];
  previousReading: number | null;
}

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getFirstDayOfMonthIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function getLastDayOfMonthIso(): string {
  const d = new Date();
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!parts) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const dt = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export const BatchInvoiceGenerator: React.FC<BatchInvoiceGeneratorProps> = ({
  onCancel,
  onOpenBulkWhatsApp,
  onInvoicesGenerated,
}) => {
  const {
    properties,
    owners,
    ownerships,
    rates,
    ratePropertyMappings,
    invoices,
    receipts,
    billAllocations,
    societySettings,
    activeRole,
    actualRole,
    generateInvoice,
    generateInvoicesBatch,
    fetchElectricityPreviousReadings,
    setPreviewInvoice,
    hasPermission,
    language,
    t,
  } = useApp();

  const [generationMode, setGenerationMode] = useState<'batch' | 'single'>('batch');
  const canAdjustAdvance = hasPermission('Bill Wise Details', 'Can_Edit');
  const [adjustAdvance, setAdjustAdvance] = useState<boolean>(false);
  const effectiveAdjustAdvance = canAdjustAdvance && adjustAdvance;

  const activePurposes = useMemo(() => getActiveInvoicePurposes(rates), [rates]);
  const [purpose, setPurpose] = useState<string>(() => {
    const maint = activePurposes.find((p) => p.toLowerCase().includes('maintenance'));
    return maint || activePurposes[0] || '';
  });

  useEffect(() => {
    if (!activePurposes.length) return;
    if (!purpose || !activePurposes.some((p) => p.toLowerCase() === purpose.toLowerCase())) {
      const maint = activePurposes.find((p) => p.toLowerCase().includes('maintenance'));
      setPurpose(maint || activePurposes[0]);
    }
  }, [activePurposes, purpose]);

  const purposeRates = useMemo(() => getRatesForPurpose(rates, purpose), [rates, purpose]);
  const [selectedRateScheduleId, setSelectedRateScheduleId] = useState<string>('AUTO');

  useEffect(() => {
    if (
      selectedRateScheduleId !== 'AUTO' &&
      !purposeRates.some((r) => r.RateID === selectedRateScheduleId)
    ) {
      setSelectedRateScheduleId('AUTO');
    }
  }, [purposeRates, selectedRateScheduleId]);

  const isElectric = isElectricityPurpose(purpose);

  // Step 1: Common info
  const [billingDate, setBillingDate] = useState<string>(() => getTodayIso());
  const [billPeriodFrom, setBillPeriodFrom] = useState<string>(() => getFirstDayOfMonthIso());
  const [billPeriodTo, setBillPeriodTo] = useState<string>(() => getLastDayOfMonthIso());
  const [dueDate, setDueDate] = useState<string>(() => addDaysIso(getTodayIso(), 30));
  const [commonDescription, setCommonDescription] = useState<string>('');
  const [commonRemarks, setCommonRemarks] = useState<string>('');

  const nextInvoicePreview = useMemo(() => {
    const code = String(societySettings.societyCode || '').trim().toUpperCase();
    if (!code || !purpose || !billingDate) return '';
    try {
      return generateNextFormattedInvoiceNumber({
        existingInvoices: invoices,
        societyCode: code,
        purpose,
        billingDate,
      });
    } catch {
      return '';
    }
  }, [societySettings.societyCode, purpose, billingDate, invoices]);

  // Electricity previous readings cache
  const [backendReadingsMap, setBackendReadingsMap] = useState<Record<string, ElectricityReadingSnapshot>>({});
  const [readingsLoading, setReadingsLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!isElectric) return;
    let cancelled = false;
    setReadingsLoading(true);
    fetchElectricityPreviousReadings()
      .then((map) => {
        if (!cancelled) setBackendReadingsMap(map || {});
      })
      .catch(() => {
        // Fallback smoothly to loaded invoices snapshot via helper
      })
      .finally(() => {
        if (!cancelled) setReadingsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isElectric]);

  // Step 2: Property filters & selection
  const [propertySearch, setPropertySearch] = useState<string>('');
  const [blockFilter, setBlockFilter] = useState<string>('ALL');
  const [showEligibleOnly, setShowEligibleOnly] = useState<boolean>(false);
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]);

  const blockOptions = useMemo(() => {
    const set = new Set<string>();
    properties.forEach((p) => {
      const b = String(p.Block_Tower || '').trim();
      if (b) set.add(b);
    });
    return Array.from(set).sort();
  }, [properties]);

  const eligibilityList = useMemo<PropertyEligibilityResult[]>(() => {
    return properties.map((property) =>
      evaluatePropertyEligibilityForBatch({
        property,
        purpose,
        rates,
        rateMappings: ratePropertyMappings,
        ownerships,
        owners,
        invoices,
        backendReadingsMap,
        billPeriodFrom,
        billPeriodTo,
        billingDate,
        preferredRateId: selectedRateScheduleId,
      })
    );
  }, [
    properties,
    purpose,
    rates,
    ratePropertyMappings,
    ownerships,
    owners,
    invoices,
    backendReadingsMap,
    billPeriodFrom,
    billPeriodTo,
    billingDate,
    selectedRateScheduleId,
  ]);

  const eligibilityByPropId = useMemo(() => {
    const map = new Map<string, PropertyEligibilityResult>();
    eligibilityList.forEach((e) => map.set(e.property.PropertyID, e));
    return map;
  }, [eligibilityList]);

  // Prune ineligible selections when parameters change
  useEffect(() => {
    setSelectedPropertyIds((prev) =>
      prev.filter((pid) => eligibilityByPropId.get(pid)?.eligible)
    );
  }, [eligibilityByPropId]);

  const filteredEligibilityList = useMemo(() => {
    const q = propertySearch.trim().toLowerCase();
    return eligibilityList.filter((item) => {
      if (showEligibleOnly && !item.eligible) return false;
      if (blockFilter !== 'ALL' && String(item.property.Block_Tower || '').trim() !== blockFilter) {
        return false;
      }
      if (!q) return true;
      const flat = String(item.property.Flat_No || '').toLowerCase();
      const block = String(item.property.Block_Tower || '').toLowerCase();
      const ownerName = String(item.owner?.Owner_Name || '').toLowerCase();
      const propId = String(item.property.PropertyID || '').toLowerCase();
      return flat.includes(q) || block.includes(q) || ownerName.includes(q) || propId.includes(q);
    });
  }, [eligibilityList, showEligibleOnly, blockFilter, propertySearch]);

  // Step 3: Row drafts & bulk defaults
  const [defaultLateFee, setDefaultLateFee] = useState<string>('0');
  const [defaultDiscount, setDefaultDiscount] = useState<string>('0');
  const [defaultAdjustment, setDefaultAdjustment] = useState<string>('0');
  const [defaultReadingDate, setDefaultReadingDate] = useState<string>(() =>
    billPeriodTo || getTodayIso()
  );

  useEffect(() => {
    setDefaultReadingDate(billPeriodTo || getTodayIso());
  }, [billPeriodTo]);

  const [rowDrafts, setRowDrafts] = useState<Record<string, BatchInvoiceRowDraft>>({});

  const getDraftForProperty = (propertyId: string): BatchInvoiceRowDraft => {
    const existing = rowDrafts[propertyId];
    const elig = eligibilityByPropId.get(propertyId);
    const prevReading =
      elig?.previousElectricity?.found && elig.previousElectricity.reading !== null
        ? String(elig.previousElectricity.reading)
        : '';
    if (existing) {
      return {
        ...existing,
        readingDate: existing.readingDate || defaultReadingDate || getTodayIso(),
      };
    }
    return {
      propertyId,
      lateFee: Number(defaultLateFee || 0) || 0,
      discount: Number(defaultDiscount || 0) || 0,
      adjustment: Number(defaultAdjustment || 0) || 0,
      previousReadingInput: prevReading,
      currentReadingInput: '',
      readingDate: defaultReadingDate || billPeriodTo || getTodayIso(),
      meterResetApproved: false,
      meterResetReason: '',
    };
  };

  const updateRowDraft = (propertyId: string, patch: Partial<BatchInvoiceRowDraft>) => {
    setRowDrafts((prev) => {
      const base = getDraftForProperty(propertyId);
      return {
        ...prev,
        [propertyId]: {
          ...base,
          ...patch,
          propertyId,
        },
      };
    });
  };

  const handleApplyDefaultsToSelected = () => {
    const lf = Number(defaultLateFee || 0);
    const disc = Number(defaultDiscount || 0);
    const adj = Number(defaultAdjustment || 0);
    const rDate = defaultReadingDate || billPeriodTo || getTodayIso();
    setRowDrafts((prev) => {
      const next = { ...prev };
      selectedPropertyIds.forEach((pid) => {
        const base = next[pid] || getDraftForProperty(pid);
        next[pid] = {
          ...base,
          lateFee: Number.isFinite(lf) ? lf : 0,
          discount: Number.isFinite(disc) ? disc : 0,
          adjustment: Number.isFinite(adj) ? adj : 0,
          readingDate: isElectric ? rDate : base.readingDate,
        };
      });
      return next;
    });
  };

  const previewRows = useMemo<ComputedInvoicePreviewRow[]>(() => {
    return selectedPropertyIds
      .map((pid) => {
        const eligibility = eligibilityByPropId.get(pid);
        if (!eligibility) return null;
        const draft = getDraftForProperty(pid);
        return computePropertyInvoicePreviewRow({
          eligibility,
          draft,
          userRole: actualRole,
          purpose,
        });
      })
      .filter((row): row is ComputedInvoicePreviewRow => Boolean(row));
  }, [selectedPropertyIds, eligibilityByPropId, rowDrafts, defaultLateFee, defaultDiscount, defaultAdjustment, defaultReadingDate, actualRole, purpose]);

  const invalidPreviewCount = previewRows.filter((r) => !r.valid).length;
  const totalEstimatedAmount = roundMoney(
    previewRows.reduce((sum, r) => sum + (r.valid ? r.netChargeAmount : 0), 0)
  );

  // Batch advance preview (FIFO across selected flats without double-spending any receipt)
  const batchAdvancePreview = useMemo(
    () =>
      computeBatchFifoAdvancePreview({
        items: previewRows.map((row) => ({
          propertyId: row.property.PropertyID,
          ownershipId: String(row.ownership?.Ownership_ID || ''),
          invoiceAmount: row.netChargeAmount,
          valid: row.valid,
        })),
        receipts,
        billAllocations,
      }),
    [previewRows, receipts, billAllocations]
  );

  // Single-mode flat selection & live preview
  const [singlePropertyId, setSinglePropertyId] = useState<string>('');
  useEffect(() => {
    if (!eligibilityList.length) return;
    const stillValid = singlePropertyId && eligibilityByPropId.has(singlePropertyId);
    if (!stillValid) {
      const firstEligible = eligibilityList.find((e) => e.eligible) || eligibilityList[0];
      if (firstEligible) setSinglePropertyId(firstEligible.property.PropertyID);
    }
  }, [eligibilityList, eligibilityByPropId, singlePropertyId]);

  const singleEligibility = useMemo(
    () => (singlePropertyId ? eligibilityByPropId.get(singlePropertyId) || null : null),
    [singlePropertyId, eligibilityByPropId]
  );

  const singlePreviewRow = useMemo<ComputedInvoicePreviewRow | null>(() => {
    if (!singleEligibility) return null;
    const draft = getDraftForProperty(singleEligibility.property.PropertyID);
    return computePropertyInvoicePreviewRow({
      eligibility: singleEligibility,
      draft,
      userRole: actualRole,
      purpose,
    });
  }, [singleEligibility, rowDrafts, defaultLateFee, defaultDiscount, defaultAdjustment, defaultReadingDate, actualRole, purpose]);

  const singleAdvancePreview = useMemo(() => {
    const pid = singleEligibility?.property.PropertyID || '';
    const oid = String(singleEligibility?.ownership?.Ownership_ID || '');
    const invAmt = singlePreviewRow?.valid ? singlePreviewRow.netChargeAmount : 0;
    return computeFifoAdvancePreviewForProperty({
      propertyId: pid,
      ownershipId: oid,
      invoiceAmount: invAmt,
      receipts,
      billAllocations,
    });
  }, [singleEligibility, singlePreviewRow, receipts, billAllocations]);

  // Step 4: Submission & Result
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string>('');
  const [batchResult, setBatchResult] = useState<BatchGenerationResult | null>(null);
  const [singleResult, setSingleResult] = useState<SingleGenerationResult | null>(null);

  const toggleSelectProperty = (propertyId: string, checked: boolean) => {
    setBatchResult(null);
    setSubmitError('');
    setSelectedPropertyIds((prev) => {
      if (checked) {
        return prev.includes(propertyId) ? prev : [...prev, propertyId];
      }
      return prev.filter((id) => id !== propertyId);
    });
  };

  const handleSelectAllEligible = () => {
    setBatchResult(null);
    setSubmitError('');
    const eligibleIds = filteredEligibilityList
      .filter((item) => item.eligible)
      .map((item) => item.property.PropertyID);
    setSelectedPropertyIds((prev) => Array.from(new Set([...prev, ...eligibleIds])));
  };

  const handleClearSelection = () => {
    setBatchResult(null);
    setSubmitError('');
    setSelectedPropertyIds([]);
  };

  const handleGenerateSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSingleResult(null);

    if (!purpose) {
      setSubmitError(tx(language, 'Please select an active billing Purpose.', 'একটি সক্রিয় বিলিং উদ্দেশ্য নির্বাচন করুন।'));
      return;
    }
    if (!billPeriodFrom || !billPeriodTo || !dueDate || !billingDate) {
      setSubmitError(
        tx(language, 'Billing Date, Period From, Period To, and Due Date are required.', 'বিলিং তারিখ, সময়কাল শুরু, শেষ এবং শেষ তারিখ আবশ্যক।')
      );
      return;
    }
    if (toIsoDateOnly(billPeriodFrom) > toIsoDateOnly(billPeriodTo)) {
      setSubmitError(
        tx(language, 'Period From date cannot be later than Period To date.', 'সময়কাল শুরুর তারিখ শেষ তারিখের পর হতে পারে না।')
      );
      return;
    }
    if (!singleEligibility || !singleEligibility.eligible || !singleEligibility.rate) {
      setSubmitError(
        singleEligibility?.reason ||
          tx(language, 'Please select an eligible flat before generating the invoice.', 'ইনভয়েস তৈরির আগে অনুগ্রহ করে একটি যোগ্য ফ্ল্যাট নির্বাচন করুন।')
      );
      return;
    }
    if (!singlePreviewRow || !singlePreviewRow.valid) {
      setSubmitError(
        singlePreviewRow?.error ||
          tx(language, 'Please fix the validation issue before generating the invoice.', 'ইনভয়েস তৈরির আগে অনুগ্রহ করে ত্রুটিটি সংশোধন করুন।')
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await generateInvoice({
        propertyId: singlePreviewRow.property.PropertyID,
        rateId: singleEligibility.rate.RateID,
        billingDate,
        billPeriodFrom,
        billPeriodTo,
        dueDate,
        lateFee: singlePreviewRow.lateFee,
        discount: singlePreviewRow.originalDiscount,
        adjustment: singlePreviewRow.adjustment,
        invoiceDescription: commonDescription.trim() || undefined,
        remarks: commonRemarks.trim() || undefined,
        quantity: singlePreviewRow.isElectricity ? (singlePreviewRow.unitsConsumed ?? 0) : 1,
        electricityMeterReading:
          singlePreviewRow.isElectricity && singlePreviewRow.currentReading !== null
            ? singlePreviewRow.currentReading
            : undefined,
        electricityMeterReadingDate: singlePreviewRow.isElectricity ? singlePreviewRow.readingDate : undefined,
        previousMeterReading:
          singlePreviewRow.isElectricity && singlePreviewRow.previousReading !== null
            ? singlePreviewRow.previousReading
            : undefined,
        meterResetApproved: singlePreviewRow.isElectricity && singlePreviewRow.meterResetApproved ? true : undefined,
        meterResetReason:
          singlePreviewRow.isElectricity && singlePreviewRow.meterResetApproved
            ? singlePreviewRow.meterResetReason.trim()
            : undefined,
        adjustAdvance: effectiveAdjustAdvance,
      });

      setSingleResult({
        invoice: created,
        advanceAdjusted: Number(created.advanceAdjusted || 0),
        advanceUsage: Array.isArray(created.advanceUsage) ? created.advanceUsage : [],
        previousReading: singlePreviewRow.previousReading ?? null,
      });
      if (isElectric) {
        fetchElectricityPreviousReadings()
          .then((map) => setBackendReadingsMap(map || {}))
          .catch(() => undefined);
      }
      onInvoicesGenerated?.();
    } catch (err: any) {
      setSubmitError(
        err?.message || tx(language, 'Single invoice generation failed. Please review and retry.', 'একক ইনভয়েস তৈরি ব্যর্থ হয়েছে। তথ্য যাচাই করে আবার চেষ্টা করুন।')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setBatchResult(null);

    if (!purpose) {
      setSubmitError(tx(language, 'Please select an active billing Purpose.', 'একটি সক্রিয় বিলিং উদ্দেশ্য নির্বাচন করুন।'));
      return;
    }
    if (!billPeriodFrom || !billPeriodTo || !dueDate || !billingDate) {
      setSubmitError(
        tx(language, 'Billing Date, Period From, Period To, and Due Date are required.', 'বিলিং তারিখ, সময়কাল শুরু, শেষ এবং শেষ তারিখ আবশ্যক।')
      );
      return;
    }
    if (toIsoDateOnly(billPeriodFrom) > toIsoDateOnly(billPeriodTo)) {
      setSubmitError(
        tx(language, 'Period From date cannot be later than Period To date.', 'সময়কাল শুরুর তারিখ শেষ তারিখের পর হতে পারে না।')
      );
      return;
    }
    if (!previewRows.length) {
      setSubmitError(
        tx(language, 'Select at least one eligible flat in Step 2 before generating invoices.', 'ইনভয়েস তৈরির আগে ধাপ ২-এ অন্তত একটি যোগ্য ফ্ল্যাট নির্বাচন করুন।')
      );
      return;
    }
    if (invalidPreviewCount > 0) {
      setSubmitError(
        tx(
          language,
          `Please fix ${invalidPreviewCount} validation issue(s) highlighted in Step 3 before generating invoices.`,
          `ইনভয়েস তৈরির আগে ধাপ ৩-এ চিহ্নিত ${invalidPreviewCount}টি ত্রুটি সংশোধন করুন।`
        )
      );
      return;
    }

    const prevReadingDraftByProp = new Map<string, number | null>();
    const payloadItems = previewRows.map((row) => {
      prevReadingDraftByProp.set(
        String(row.property.PropertyID || '').trim().toUpperCase(),
        row.previousReading
      );
      return {
        propertyId: row.property.PropertyID,
        flatNo: row.property.Flat_No,
        rateId: row.rate!.RateID,
        billingDate,
        billPeriodFrom,
        billPeriodTo,
        dueDate,
        lateFee: row.lateFee,
        discount: row.originalDiscount,
        adjustment: row.adjustment,
        invoiceDescription: commonDescription.trim() || undefined,
        remarks: commonRemarks.trim() || undefined,
        quantity: row.isElectricity ? (row.unitsConsumed ?? 0) : 1,
        electricityMeterReading:
          row.isElectricity && row.currentReading !== null ? row.currentReading : undefined,
        electricityMeterReadingDate: row.isElectricity ? row.readingDate : undefined,
        previousMeterReading:
          row.isElectricity && row.previousReading !== null ? row.previousReading : undefined,
        meterResetApproved: row.isElectricity && row.meterResetApproved ? true : undefined,
        meterResetReason:
          row.isElectricity && row.meterResetApproved
            ? row.meterResetReason.trim()
            : undefined,
        adjustAdvance: effectiveAdjustAdvance,
      };
    });

    setSubmitting(true);
    try {
      const result = await generateInvoicesBatch(payloadItems, {
        adjustAdvance: effectiveAdjustAdvance,
      });
      const previousReadingByInvoiceId: Record<string, number | null> = {};
      (result.generatedInvoices || []).forEach((inv) => {
        const key = String(inv.PropertyID || '').trim().toUpperCase();
        previousReadingByInvoiceId[inv.InvoiceID] = prevReadingDraftByProp.get(key) ?? null;
      });
      setBatchResult({
        ...result,
        previousReadingByInvoiceId,
      });
      setSelectedPropertyIds([]);
      if (isElectric) {
        fetchElectricityPreviousReadings()
          .then((map) => setBackendReadingsMap(map || {}))
          .catch(() => undefined);
      }
      onInvoicesGenerated?.();
    } catch (err: any) {
      setSubmitError(
        err?.message || tx(language, 'Batch invoice generation failed. Please review and retry.', 'একসাথে ইনভয়েস তৈরি ব্যর্থ হয়েছে। তথ্য যাচাই করে আবার চেষ্টা করুন।')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenWhatsAppForGeneratedInvoices = (
    generatedList: InvoiceRegister[],
    previousReadingByInvoiceId: Record<string, number | null>
  ) => {
    if (!generatedList.length) return;
    const socName = societySettings.societyName || translations.en.appName;
    const bulkItems: BulkWhatsAppRecipientInput[] = generatedList.map((inv, idx) => {
      const contact = resolveOwnerContactForRecord(inv, owners, ownerships);
      const prevReading =
        previousReadingByInvoiceId[inv.InvoiceID] ??
        lookupLatestElectricityReading({
          propertyId: inv.PropertyID,
          ownershipId: inv.Ownership_ID,
          invoices: invoices.filter((x) => x.InvoiceID !== inv.InvoiceID),
          backendReadingsMap,
        }).reading;
      const units =
        isElectricityPurpose(inv.Purpose) && Number.isFinite(Number(inv.Quantity))
          ? roundMoney(Number(inv.Quantity))
          : null;
      return {
        id: String(inv.InvoiceID || inv.Invoice_Number || `inv-${idx}`),
        invoice: inv,
        recipientName: contact.ownerName,
        flatNo: String(inv.Flat_Number || inv.PropertyID || ''),
        initialPhone: contact.mobileNo,
        initialMessage: buildInvoiceWhatsAppMessage({
          invoice: inv,
          societyName: socName,
          ownerName: contact.ownerName,
          paidAmount: toInvoiceAmount(inv.Paid_Amount),
          outstandingAmount: toInvoiceAmount(
            inv.Outstanding_Amount !== undefined && inv.Outstanding_Amount !== null && String(inv.Outstanding_Amount).trim() !== ''
              ? inv.Outstanding_Amount
              : inv.Net_Charge_Amount
          ),
          previousMeterReading: prevReading,
          unitsConsumed: units,
        }),
        previousMeterReading: prevReading,
      };
    });

    onOpenBulkWhatsApp(
      bulkItems,
      `Send Generated Invoices via WhatsApp (${bulkItems.length})`,
      previousReadingByInvoiceId
    );
  };

  const handleOpenBatchWhatsApp = () => {
    if (!batchResult || !batchResult.generatedInvoices.length) return;
    handleOpenWhatsAppForGeneratedInvoices(
      batchResult.generatedInvoices,
      batchResult.previousReadingByInvoiceId
    );
  };

  const fmtCur = (val: number) =>
    roundMoney(val).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <div className="space-y-5" data-testid="batch-invoice-generator">
      {/* Generation Mode Switcher: Batch vs Single */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#E8E1D4] bg-white p-4 shadow-2xs">
        <div>
          <h2 className="text-sm font-bold text-[#29352D]">
            {tx(language, 'Invoice Generation Mode', 'ইনভয়েস তৈরির মোড')}
          </h2>
          <p className="text-[11px] text-gray-500">
            {generationMode === 'single'
              ? tx(
                  language,
                  'Generate a single flat invoice with optional FIFO advance balance adjustment.',
                  'ঐচ্ছিক FIFO অগ্রিম সমন্বয়সহ একটি ফ্ল্যাটের জন্য একক ইনভয়েস তৈরি করুন।'
                )
              : tx(
                  language,
                  'Generate invoices for multiple eligible flats together with optional FIFO advance adjustment.',
                  'ঐচ্ছিক FIFO অগ্রিম সমন্বয়সহ একসাথে একাধিক যোগ্য ফ্ল্যাটের ইনভয়েস তৈরি করুন।'
                )}
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-1 gap-1 self-start sm:self-auto">
          <button
            type="button"
            data-testid="mode-batch-invoice"
            onClick={() => {
              setGenerationMode('batch');
              setSubmitError('');
              setSingleResult(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              generationMode === 'batch'
                ? 'bg-[#536B4D] text-white shadow-2xs'
                : 'text-[#29352D] hover:bg-white/70'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{tx(language, 'Batch Invoice Generation', 'ব্যাচ ইনভয়েস তৈরি')}</span>
          </button>
          <button
            type="button"
            data-testid="mode-single-invoice"
            onClick={() => {
              setGenerationMode('single');
              setSubmitError('');
              setBatchResult(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
              generationMode === 'single'
                ? 'bg-[#536B4D] text-white shadow-2xs'
                : 'text-[#29352D] hover:bg-white/70'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{tx(language, 'Single Invoice Generation', 'একক ইনভয়েস তৈরি')}</span>
          </button>
        </div>
      </div>

      <form
        onSubmit={generationMode === 'single' ? handleGenerateSingle : handleGenerateBatch}
        className="space-y-5 text-xs"
      >
        {/* STEP 1: Common Invoice Info */}
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#29352D] flex items-center gap-2">
                <Calculator className="h-4 w-4 text-[#536B4D]" />
                <span>{tx(language, 'Step 1: Purpose & Common Invoice Schedule', 'ধাপ ১: উদ্দেশ্য ও সাধারণ ইনভয়েস সূচি')}</span>
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                {tx(
                  language,
                  'Formula: Net Amount = (Basis × Rate) + Late Fee − Discount ± Adjustment (auto-rounded to nearest ₹1; round-off adjusted in Discount)',
                  'সূত্র: নিট পরিমাণ = (ভিত্তি × রেট) + বিলম্ব ফি − ছাড় ± সমন্বয় (নিকটতম ₹১-এ স্বয়ংক্রিয় রাউন্ড-অফ; পার্থক্য ছাড় কলামে সমন্বিত)'
                )}
              </p>
            </div>
            {isElectric && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                <Zap className="h-3.5 w-3.5" />
                <span>{tx(language, 'Electricity Meter Billing Mode', 'বিদ্যুৎ মিটার বিলিং মোড')}</span>
              </span>
            )}
          </div>

          {activePurposes.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
              {tx(
                language,
                'No Active schedules found in Rate Master. Activate at least one Rate schedule first.',
                'রেট মাস্টারে কোনো সক্রিয় রেট তালিকা পাওয়া যায়নি। অনুগ্রহ করে প্রথমে অন্তত একটি রেট সক্রিয় করুন।'
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label htmlFor="batch-purpose-select" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Invoice Purpose (Active Rate Master) *', 'ইনভয়েসের উদ্দেশ্য (সক্রিয় রেট মাস্টার) *')}
                </label>
                <select
                  id="batch-purpose-select"
                  value={purpose}
                  onChange={(e) => {
                    setPurpose(e.target.value);
                    setSelectedRateScheduleId('AUTO');
                    setBatchResult(null);
                    setSingleResult(null);
                    setSubmitError('');
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                  required
                >
                  {activePurposes.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="batch-rate-select" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Rate Schedule', 'রেট শিডিউল')}
                </label>
                <select
                  id="batch-rate-select"
                  value={selectedRateScheduleId}
                  onChange={(e) => {
                    setSelectedRateScheduleId(e.target.value);
                    setBatchResult(null);
                    setSingleResult(null);
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                >
                  <option value="AUTO">{tx(language, 'Auto-resolve per Flat / Mapping', 'ফ্ল্যাট / ম্যাপিং অনুযায়ী স্বয়ংক্রিয় নির্ধারণ')}</option>
                  {purposeRates.map((r) => (
                    <option key={r.RateID} value={r.RateID}>
                      {r.RateID}: {normalizeCalculationMethod(r.Calculation_Method, r.Area_Basis)} @ ₹{resolveRateUnitAmount(r as unknown as Record<string, unknown>).toFixed(2)} ({r.Applicable_To || 'All'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="batch-billing-date" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Billing Date *', 'বিলের তারিখ *')}
                </label>
                <input
                  id="batch-billing-date"
                  type="date"
                  value={billingDate}
                  onChange={(e) => setBillingDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                />
              </div>

              <div>
                <label htmlFor="batch-due-date" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Due Date *', 'পরিশোধের শেষ তারিখ *')}
                </label>
                <input
                  id="batch-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                />
              </div>

              <div>
                <label htmlFor="batch-period-from" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Period From *', 'সময়কাল শুরু *')}
                </label>
                <input
                  id="batch-period-from"
                  type="date"
                  value={billPeriodFrom}
                  onChange={(e) => setBillPeriodFrom(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                />
              </div>

              <div>
                <label htmlFor="batch-period-to" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Period To *', 'সময়কাল শেষ *')}
                </label>
                <input
                  id="batch-period-to"
                  type="date"
                  value={billPeriodTo}
                  onChange={(e) => setBillPeriodTo(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                />
              </div>

              <div>
                <label htmlFor="batch-description" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Common Description (Optional)', 'সাধারণ বিবরণ (ঐচ্ছিক)')}
                </label>
                <input
                  id="batch-description"
                  type="text"
                  placeholder={tx(language, `e.g. ${purpose || 'Maintenance'} Billing`, `যেমন: ${purpose || 'Maintenance'} বিল`)}
                  value={commonDescription}
                  onChange={(e) => setCommonDescription(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>

              <div>
                <label htmlFor="batch-remarks" className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Common Remarks (Optional)', 'সাধারণ মন্তব্য (ঐচ্ছিক)')}
                </label>
                <input
                  id="batch-remarks"
                  type="text"
                  placeholder={tx(language, 'Optional resolution / billing notes...', 'ঐচ্ছিক রেজোলিউশন বা বিল সংক্রান্ত নোট...')}
                  value={commonRemarks}
                  onChange={(e) => setCommonRemarks(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
              {nextInvoicePreview && (
                <div className="sm:col-span-2 lg:col-span-4 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-[11px] text-[#29352D] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {t.invoiceSeriesPreviewLabel}:{' '}
                    <strong className="font-mono text-[#536B4D]" data-testid="batch-invoice-series-preview">
                      {nextInvoicePreview}
                    </strong>
                  </span>
                  <span className="text-[10px] text-gray-500">
                    {t.invoiceSeriesFormatHint}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        {generationMode === 'single' ? (
          <>
            {/* SINGLE MODE STEP 2: Flat Selection */}
            <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[#29352D]">
                    {tx(language, `Step 2: Select Flat for ${purpose || 'Single Invoice'}`, `ধাপ ২: ${purpose || 'একক ইনভয়েস'}-এর জন্য ফ্ল্যাট নির্বাচন করুন`)}
                  </h2>
                  <p className="text-[11px] text-gray-500">
                    {tx(
                      language,
                      'Available advance is strictly matched to the selected Flat (PropertyID) and its current Ownership_ID.',
                      'উপলব্ধ অগ্রিম শুধুমাত্র নির্বাচিত ফ্ল্যাট (PropertyID) ও তার বর্তমান Ownership_ID অনুযায়ী যাচাই করা হয়।'
                    )}
                  </p>
                </div>
                {singleEligibility && (
                  <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-900">
                    <Wallet className="h-3.5 w-3.5 text-emerald-700" />
                    <span>{tx(language, 'Available Advance:', 'উপলব্ধ অগ্রিম:')}</span>
                    <strong data-testid="single-available-advance">₹{fmtCur(singleAdvancePreview.availableAdvance)}</strong>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div>
                  <label htmlFor="single-property-select" className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Flat / Property *', 'ফ্ল্যাট / প্রপার্টি *')}
                  </label>
                  <select
                    id="single-property-select"
                    data-testid="single-property-select"
                    value={singlePropertyId}
                    onChange={(e) => {
                      setSinglePropertyId(e.target.value);
                      setSingleResult(null);
                      setSubmitError('');
                    }}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                  >
                    {eligibilityList.map((item) => (
                      <option key={item.property.PropertyID} value={item.property.PropertyID}>
                        Flat {item.property.Flat_No}
                        {item.property.Block_Tower ? ` (Block ${item.property.Block_Tower})` : ''} — {item.owner?.Owner_Name || 'No Owner'}
                        {item.ownership?.Ownership_ID ? ` [${item.ownership.Ownership_ID}]` : ''}
                        {item.eligible ? '' : ` — (${item.reason})`}
                      </option>
                    ))}
                  </select>
                </div>

                {singleEligibility && (
                  <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-3 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#29352D]">
                        {tx(language, 'Flat', 'ফ্ল্যাট')} {singleEligibility.property.Flat_No} • {singleEligibility.owner?.Owner_Name || '—'}
                      </span>
                      {singleEligibility.eligible ? (
                        <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          {tx(language, 'Eligible', 'যোগ্য')}
                        </span>
                      ) : (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          {singleEligibility.reason}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-600">
                      {tx(language, 'Property:', 'প্রপার্টি:')}{' '}
                      <span className="font-mono">{singleEligibility.property.PropertyID}</span> •{' '}
                      {tx(language, 'Ownership:', 'মালিকানা:')}{' '}
                      <span className="font-mono">{singleEligibility.ownership?.Ownership_ID || '—'}</span>
                    </p>
                    {singleEligibility.rate && (
                      <p className="text-[11px] text-[#536B4D] font-semibold">
                        {tx(language, 'Rate:', 'রেট:')} {singleEligibility.rate.RateID} (
                        {normalizeCalculationMethod(singleEligibility.rate.Calculation_Method, singleEligibility.rate.Area_Basis)} @ ₹
                        {resolveRateUnitAmount(singleEligibility.rate as unknown as Record<string, unknown>).toFixed(2)})
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* SINGLE MODE STEP 3: Calculation, Advance Payment Option & Submit */}
            {singleEligibility && singlePreviewRow && (
              <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
                <div className="border-b border-[#E8E1D4] pb-3">
                  <h2 className="text-base font-bold text-[#29352D]">
                    {tx(language, 'Step 3: Invoice Calculation & Advance Payment Adjustment', 'ধাপ ৩: ইনভয়েস হিসাব ও অগ্রিম পেমেন্ট সমন্বয়')}
                  </h2>
                </div>

                {(() => {
                  const pid = singlePreviewRow.property.PropertyID;
                  const draft = getDraftForProperty(pid);
                  const canEditPrev =
                    singlePreviewRow.isElectricity &&
                    (!singlePreviewRow.hasPreviousReadingHistory || (actualRole === 'Admin' && draft.meterResetApproved));
                  return (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                        {singlePreviewRow.isElectricity ? (
                          <>
                            <div>
                              <label className="block font-semibold text-[#29352D] mb-1">
                                {tx(language, 'Previous Reading', 'পূর্ববর্তী রিডিং')}
                              </label>
                              {canEditPrev ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={draft.previousReadingInput}
                                  onChange={(e) => updateRowDraft(pid, { previousReadingInput: e.target.value })}
                                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-semibold text-[#29352D]"
                                />
                              ) : (
                                <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-bold text-[#29352D]">
                                  {singlePreviewRow.previousReading ?? '—'}
                                </div>
                              )}
                            </div>
                            <div>
                              <label className="block font-semibold text-[#29352D] mb-1">
                                {tx(language, 'Current Reading *', 'বর্তমান রিডিং *')}
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={draft.currentReadingInput}
                                onChange={(e) => updateRowDraft(pid, { currentReadingInput: e.target.value })}
                                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#29352D]"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold text-[#29352D] mb-1">
                                {tx(language, 'Reading Date *', 'রিডিং তারিখ *')}
                              </label>
                              <input
                                type="date"
                                value={draft.readingDate}
                                onChange={(e) => updateRowDraft(pid, { readingDate: e.target.value })}
                                className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs text-[#29352D]"
                              />
                            </div>
                          </>
                        ) : (
                          <div>
                            <label className="block font-semibold text-[#29352D] mb-1">
                              {tx(language, 'Basis / Basic Charge', 'ভিত্তি / মূল চার্জ')}
                            </label>
                            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-semibold text-[#29352D]">
                              {singlePreviewRow.areaSqFt} {singlePreviewRow.unitOfMeasure} • ₹{singlePreviewRow.chargeAmount.toFixed(2)}
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="block font-semibold text-[#29352D] mb-1">{tx(language, 'Late Fee', 'বিলম্ব ফি')}</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={draft.lateFee}
                            onChange={(e) => updateRowDraft(pid, { lateFee: Number(e.target.value) })}
                            className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs text-[#29352D]"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-[#29352D] mb-1">{tx(language, 'Discount', 'ছাড়')}</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={draft.discount}
                            onChange={(e) => updateRowDraft(pid, { discount: Number(e.target.value) })}
                            className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs text-[#29352D]"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-[#29352D] mb-1">{tx(language, 'Adjustment (+/-)', 'সমন্বয় (+/-)')}</label>
                          <input
                            type="number"
                            step="0.01"
                            value={draft.adjustment}
                            onChange={(e) => updateRowDraft(pid, { adjustment: Number(e.target.value) })}
                            className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs text-[#29352D]"
                          />
                        </div>

                        <div>
                          <label className="block font-semibold text-[#29352D] mb-1">{tx(language, 'Net Invoice Amount', 'নিট ইনভয়েস পরিমাণ')}</label>
                          <div className="rounded-xl border border-[#536B4D]/30 bg-[#F7F4EC] px-3 py-2 font-bold text-[#536B4D]">
                            ₹{singlePreviewRow.netChargeAmount.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      {!singlePreviewRow.valid && singlePreviewRow.error && (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                          {singlePreviewRow.error}
                        </div>
                      )}

                      {/* Adjust Available Advance Payment Checkbox & Preview */}
                      <div
                        data-testid="single-advance-panel"
                        className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label
                            className={`inline-flex items-start gap-2.5 ${
                              canAdjustAdvance ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                            }`}
                          >
                            <input
                              type="checkbox"
                              data-testid="adjust-advance-checkbox"
                              disabled={!canAdjustAdvance}
                              checked={effectiveAdjustAdvance}
                              onChange={(e) => setAdjustAdvance(e.target.checked)}
                              className="mt-0.5 h-4 w-4 accent-[#536B4D]"
                            />
                            <span>
                              <span className="block text-xs font-bold text-[#29352D]">
                                {tx(language, 'Adjust Available Advance Payment', 'উপলব্ধ অগ্রিম পেমেন্ট সমন্বয় করুন')}
                              </span>
                              <span className="block text-[11px] text-gray-600">
                                {canAdjustAdvance
                                  ? tx(
                                      language,
                                      'Automatically adjusts Confirmed advance receipts strictly for this Flat & Ownership ID in FIFO (oldest first) order.',
                                      'শুধুমাত্র এই ফ্ল্যাট ও Ownership ID-এর নিশ্চিতকৃত অগ্রিম রসিদ FIFO (পুরানো আগে) ক্রমে স্বয়ংক্রিয়ভাবে সমন্বয় করবে।'
                                    )
                                  : tx(
                                      language,
                                      'Requires "Bill Wise Details" Edit permission in Role_Permission to adjust advance.',
                                      'অগ্রিম সমন্বয় করতে Role_Permission-এ "Bill Wise Details" সম্পাদনার অনুমতি প্রয়োজন।'
                                    )}
                              </span>
                            </span>
                          </label>
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#E8E1D4] px-3 py-1 text-xs font-semibold text-[#29352D]">
                            <span>{tx(language, 'Available Advance:', 'উপলব্ধ অগ্রিম:')}</span>
                            <strong className="text-emerald-700">₹{fmtCur(singleAdvancePreview.availableAdvance)}</strong>
                          </span>
                        </div>

                        {effectiveAdjustAdvance && (
                          <div data-testid="single-advance-preview" className="space-y-3 border-t border-[#E8E1D4] pt-3">
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                              <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                                <span className="block text-[10px] text-gray-500">{tx(language, 'Invoice Amount', 'ইনভয়েস পরিমাণ')}</span>
                                <strong className="text-sm text-[#29352D]">₹{fmtCur(singleAdvancePreview.invoiceAmount)}</strong>
                              </div>
                              <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                                <span className="block text-[10px] text-gray-500">{tx(language, 'Available Advance', 'উপলব্ধ অগ্রিম')}</span>
                                <strong className="text-sm text-emerald-700">₹{fmtCur(singleAdvancePreview.availableAdvance)}</strong>
                              </div>
                              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                                <span className="block text-[10px] text-emerald-700">{tx(language, 'Advance Amount to be Adjusted', 'সমন্বয়যোগ্য অগ্রিম')}</span>
                                <strong className="text-sm text-emerald-800" data-testid="single-preview-adjusted">
                                  ₹{fmtCur(singleAdvancePreview.adjustedAmount)}
                                </strong>
                              </div>
                              <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                                <span className="block text-[10px] text-gray-500">{tx(language, 'Remaining Advance', 'অবশিষ্ট অগ্রিম')}</span>
                                <strong className="text-sm text-[#536B4D]" data-testid="single-preview-remaining-advance">
                                  ₹{fmtCur(singleAdvancePreview.remainingAdvance)}
                                </strong>
                              </div>
                              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                                <span className="block text-[10px] text-amber-800">{tx(language, 'Outstanding Invoice Amount', 'বকেয়া ইনভয়েস পরিমাণ')}</span>
                                <strong className="text-sm text-amber-900" data-testid="single-preview-outstanding">
                                  ₹{fmtCur(singleAdvancePreview.outstandingInvoiceAmount)}
                                </strong>
                              </div>
                            </div>

                            {singleAdvancePreview.receiptUsages.length > 0 ? (
                              <div className="rounded-lg border border-[#E8E1D4] bg-white overflow-x-auto">
                                <table className="w-full text-left text-[11px]">
                                  <thead className="bg-[#536B4D]/10 text-[#29352D]">
                                    <tr>
                                      <th className="px-2.5 py-1.5 font-semibold">{tx(language, 'FIFO Receipt No', 'FIFO রসিদ নং')}</th>
                                      <th className="px-2.5 py-1.5 font-semibold">{tx(language, 'Transaction ID', 'ট্রানজেকশন আইডি')}</th>
                                      <th className="px-2.5 py-1.5 font-semibold">{tx(language, 'Date Received', 'প্রাপ্তির তারিখ')}</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">{tx(language, 'Available Before', 'পূর্ববর্তী অগ্রিম')}</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">{tx(language, 'Adjusted Now', 'সমন্বিত')}</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">{tx(language, 'Remaining After', 'পরবর্তী অবশিষ্ট')}</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-[#E8E1D4]">
                                    {singleAdvancePreview.receiptUsages.map((u) => (
                                      <tr key={u.transactionId}>
                                        <td className="px-2.5 py-1.5 font-semibold text-[#29352D]">{u.receiptNumber}</td>
                                        <td className="px-2.5 py-1.5 font-mono text-gray-600">{u.transactionId}</td>
                                        <td className="px-2.5 py-1.5 text-gray-600">{formatDateDisplay(u.dateOfReceived, '—')}</td>
                                        <td className="px-2.5 py-1.5 text-right">₹{fmtCur(u.availableBefore)}</td>
                                        <td className="px-2.5 py-1.5 text-right font-bold text-emerald-700">₹{fmtCur(u.usedAmount)}</td>
                                        <td className="px-2.5 py-1.5 text-right font-semibold text-[#536B4D]">₹{fmtCur(u.remainingAfter)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <p className="text-[11px] text-gray-600 italic">
                                {tx(
                                  language,
                                  'No confirmed advance balance is available for this Flat & Ownership ID. The invoice will be generated as Unpaid without advance deduction.',
                                  'এই ফ্ল্যাট ও Ownership ID-এর জন্য কোনো নিশ্চিতকৃত অগ্রিম ব্যালেন্স নেই। অগ্রিম সমন্বয় ছাড়াই ইনভয়েসটি Unpaid হিসেবে তৈরি হবে।'
                                )}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  {onCancel && (
                    <button
                      type="button"
                      onClick={onCancel}
                      className="rounded-xl border border-[#E8E1D4] bg-white px-4 py-2.5 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                    >
                      {tx(language, 'Back to Register', 'রেজিস্টারে ফিরুন')}
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="generate-single-invoice-btn"
                    disabled={submitting || !singleEligibility.eligible || !singlePreviewRow.valid}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#536B4D] px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>{tx(language, 'Generating Invoice...', 'ইনভয়েস তৈরি হচ্ছে...')}</span>
                      </>
                    ) : (
                      <span>{tx(language, 'GENERATE INVOICE', 'ইনভয়েস তৈরি করুন')}</span>
                    )}
                  </button>
                </div>

                {submitError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 flex items-center gap-2"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{submitError}</span>
                  </div>
                )}
              </section>
            )}
          </>
        ) : (
          <>
        {/* STEP 2: Multi-Flat Selection */}
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#29352D]">
                {tx(language, `Step 2: Select Flats for ${purpose || 'Billing'}`, `ধাপ ২: ${purpose || 'বিলিং'}-এর জন্য ফ্ল্যাট নির্বাচন করুন`)}
              </h2>
              <p className="text-[11px] text-gray-500">
                {tx(language, 'Selected', 'নির্বাচিত')} <strong>{selectedPropertyIds.length}</strong> {tx(language, 'of', '/')}{' '}
                <strong>{eligibilityList.filter((e) => e.eligible).length}</strong> {tx(language, 'eligible flats', 'টি যোগ্য ফ্ল্যাট')}
                {isElectric && readingsLoading ? tx(language, ' • Syncing previous meter readings…', ' • পূর্ববর্তী মিটার রিডিং সিঙ্ক হচ্ছে…') : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  aria-label={tx(language, 'Filter properties', 'ফ্ল্যাট অনুসন্ধান')}
                  placeholder={tx(language, 'Search flat, owner, block...', 'ফ্ল্যাট, মালিক, ব্লক খুঁজুন...')}
                  value={propertySearch}
                  onChange={(e) => setPropertySearch(e.target.value)}
                  className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-1.5 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
              {blockOptions.length > 0 && (
                <select
                  aria-label={tx(language, 'Filter by Block or Tower', 'ব্লক বা টাওয়ার অনুযায়ী ফিল্টার')}
                  value={blockFilter}
                  onChange={(e) => setBlockFilter(e.target.value)}
                  className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1.5 text-xs font-medium text-[#29352D] cursor-pointer"
                >
                  <option value="ALL">{tx(language, 'All Blocks', 'সকল ব্লক')}</option>
                  {blockOptions.map((blk) => (
                    <option key={blk} value={blk}>
                      {tx(language, 'Block', 'ব্লক')} {blk}
                    </option>
                  ))}
                </select>
              )}
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showEligibleOnly}
                  onChange={(e) => setShowEligibleOnly(e.target.checked)}
                  className="accent-[#536B4D]"
                />
                <span className="font-medium text-[#29352D]">{tx(language, 'Eligible Only', 'শুধুমাত্র যোগ্য')}</span>
              </label>
              <button
                type="button"
                onClick={handleSelectAllEligible}
                className="rounded-xl bg-[#536B4D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3F523A] cursor-pointer"
              >
                {tx(language, 'Select All Eligible', 'সকল যোগ্য নির্বাচন করুন')}
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
              >
                {tx(language, 'Clear', 'পরিষ্কার করুন')}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E8E1D4] overflow-hidden">
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white sticky top-0 z-10">
                  <tr>
                    <th className="px-3 py-2 font-semibold w-10">{tx(language, 'Sel', 'নির্বাচন')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Flat No', 'ফ্ল্যাট')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Block', 'ব্লক')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Owner & Ownership', 'মালিক ও মালিকানা')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Applicable Rate', 'প্রযোজ্য রেট')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Eligibility', 'যোগ্যতা')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {filteredEligibilityList.map((item) => {
                    const checked = selectedPropertyIds.includes(item.property.PropertyID);
                    return (
                      <tr
                        key={item.property.PropertyID}
                        className={`${
                          !item.eligible
                            ? 'bg-neutral-50 text-gray-400'
                            : checked
                            ? 'bg-[#F7F4EC]/70'
                            : 'bg-white hover:bg-neutral-50'
                        }`}
                      >
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Select Flat ${item.property.Flat_No}`}
                            disabled={!item.eligible}
                            checked={checked}
                            onChange={(e) =>
                              toggleSelectProperty(item.property.PropertyID, e.target.checked)
                            }
                            className="h-4 w-4 accent-[#536B4D] cursor-pointer disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="px-3 py-2 font-bold text-[#29352D]">
                          {item.property.Flat_No}
                        </td>
                        <td className="px-3 py-2">{item.property.Block_Tower || '—'}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium text-[#29352D]">
                            {item.owner?.Owner_Name || '—'}
                          </span>
                          {item.ownership?.Ownership_ID && (
                            <span className="ml-1.5 font-mono text-[10px] text-gray-500">
                              ({item.ownership.Ownership_ID})
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {item.rate ? (
                            <span className="text-[#29352D]">
                              <strong>₹{resolveRateUnitAmount(item.rate as unknown as Record<string, unknown>).toFixed(2)}</strong>{' '}
                              <span className="text-[10px] text-gray-500">
                                ({normalizeCalculationMethod(item.rate.Calculation_Method, item.rate.Area_Basis)})
                              </span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {item.eligible ? (
                            <span className="inline-block rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              {tx(language, 'Eligible', 'যোগ্য')}
                            </span>
                          ) : (
                            <span className="inline-block rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                              {item.reason}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredEligibilityList.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-gray-500 italic">
                        {tx(language, 'No properties match your search or block filter.', 'আপনার অনুসন্ধান বা ব্লক ফিল্টার অনুযায়ী কোনো ফ্ল্যাট পাওয়া যায়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* STEP 3: Editable Invoice Details Preview Table */}
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#29352D]">
                {tx(language, 'Step 3: Review & Edit Flat-Wise Calculation Preview', 'ধাপ ৩: ফ্ল্যাটভিত্তিক হিসাব পর্যালোচনা ও সম্পাদনা')}
              </h2>
              <p className="text-[11px] text-gray-500">
                {isElectric
                  ? tx(
                      language,
                      'Previous meter readings auto-load strictly for each current Ownership ID. Enter Current Reading & Date to compute units.',
                      'প্রতিটি বর্তমান Ownership ID অনুযায়ী পূর্ববর্তী মিটার রিডিং স্বয়ংক্রিয়ভাবে লোড হয়। ইউনিট হিসাব করতে বর্তমান রিডিং ও তারিখ দিন।'
                    )
                  : tx(
                      language,
                      'Adjust Late Fee, Discount, or (+/-) Adjustment per flat before generating.',
                      'ইনভয়েস তৈরির আগে ফ্ল্যাট অনুযায়ী বিলম্ব ফি, ছাড় বা (+/-) সমন্বয় পরিবর্তন করুন।'
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2 bg-[#F7F4EC] p-2.5 rounded-xl border border-[#E8E1D4]">
              <div>
                <label className="block text-[10px] font-semibold text-[#536B4D]">{tx(language, 'Default Late Fee', 'ডিফল্ট বিলম্ব ফি')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={defaultLateFee}
                  onChange={(e) => setDefaultLateFee(e.target.value)}
                  className="w-20 rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-xs text-[#29352D]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-[#536B4D]">{tx(language, 'Default Discount', 'ডিফল্ট ছাড়')}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={defaultDiscount}
                  onChange={(e) => setDefaultDiscount(e.target.value)}
                  className="w-20 rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-xs text-[#29352D]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-[#536B4D]">{tx(language, 'Default Adj (+/-)', 'ডিফল্ট সমন্বয় (+/-)')}</label>
                <input
                  type="number"
                  step="0.01"
                  value={defaultAdjustment}
                  onChange={(e) => setDefaultAdjustment(e.target.value)}
                  className="w-20 rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-xs text-[#29352D]"
                />
              </div>
              {isElectric && (
                <div>
                  <label className="block text-[10px] font-semibold text-[#536B4D]">{tx(language, 'Reading Date', 'রিডিং তারিখ')}</label>
                  <input
                    type="date"
                    value={defaultReadingDate}
                    onChange={(e) => setDefaultReadingDate(e.target.value)}
                    className="w-[126px] rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-xs text-[#29352D]"
                  />
                </div>
              )}
              <button
                type="button"
                disabled={selectedPropertyIds.length === 0}
                onClick={handleApplyDefaultsToSelected}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#536B4D] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#3F523A] disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                <span>{tx(language, 'Apply Defaults to Selected', 'নির্বাচিত ফ্ল্যাটে প্রয়োগ করুন')}</span>
              </button>
            </div>
          </div>

          {previewRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E8E1D4] bg-[#F7F4EC]/50 p-8 text-center text-gray-500">
              {tx(
                language,
                'Select one or more eligible flats in Step 2 to inspect and edit their invoice lines.',
                'হিসাব পর্যালোচনা ও সম্পাদনার জন্য ধাপ ২ থেকে এক বা একাধিক যোগ্য ফ্ল্যাট নির্বাচন করুন।'
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-2 py-2 font-semibold">{tx(language, 'Flat & Owner', 'ফ্ল্যাট ও মালিক')}</th>
                    {isElectric ? (
                      <>
                        <th className="px-2 py-2 font-semibold">{tx(language, 'Prev Reading', 'পূর্ববর্তী রিডিং')}</th>
                        <th className="px-2 py-2 font-semibold">{tx(language, 'Current *', 'বর্তমান *')}</th>
                        <th className="px-2 py-2 font-semibold">{tx(language, 'Reading Date *', 'রিডিং তারিখ *')}</th>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Units / Rate', 'ইউনিট / রেট')}</th>
                      </>
                    ) : (
                      <>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Basis / Area', 'ভিত্তি / ক্ষেত্রফল')}</th>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Rate', 'রেট')}</th>
                      </>
                    )}
                    <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Basic', 'মূল চার্জ')}</th>
                    <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Late Fee', 'বিলম্ব ফি')}</th>
                    <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Discount', 'ছাড়')}</th>
                    <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Adj (+/-)', 'সমন্বয় (+/-)')}</th>
                    <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Net Amount', 'নিট পরিমাণ')}</th>
                    {effectiveAdjustAdvance && (
                      <>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Avail. Adv.', 'উপলব্ধ অগ্রিম')}</th>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Adv. Adjusted', 'সমন্বিত অগ্রিম')}</th>
                        <th className="px-2 py-2 font-semibold text-right">{tx(language, 'Est. Due', 'সম্ভাব্য বকেয়া')}</th>
                      </>
                    )}
                    <th className="px-2 py-2 font-semibold">{tx(language, 'Status / Checks', 'অবস্থা / যাচাই')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {previewRows.map((row) => {
                    const pid = row.property.PropertyID;
                    const draft = getDraftForProperty(pid);
                    const elig = eligibilityByPropId.get(pid);
                    const canEditPrev =
                      row.isElectricity &&
                      (!row.hasPreviousReadingHistory || (actualRole === 'Admin' && draft.meterResetApproved));
                    const advRow = batchAdvancePreview.byPropertyId[pid];

                    return (
                      <tr
                        key={pid}
                        className={row.valid ? 'bg-white' : 'bg-red-50/40'}
                        data-testid={`batch-preview-row-${row.property.Flat_No}`}
                      >
                        <td className="px-2 py-2 align-top whitespace-nowrap">
                          <div className="font-bold text-[#29352D]">Flat {row.property.Flat_No}</div>
                          <div className="text-[11px] text-gray-600">{row.owner?.Owner_Name || '—'}</div>
                          <div className="text-[10px] font-mono text-gray-400">
                            {row.ownership?.Ownership_ID || ''}
                          </div>
                        </td>

                        {row.isElectricity ? (
                          <>
                            <td className="px-2 py-2 align-top">
                              {canEditPrev ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  aria-label={`Previous reading for Flat ${row.property.Flat_No}`}
                                  placeholder="Opening"
                                  value={draft.previousReadingInput}
                                  onChange={(e) =>
                                    updateRowDraft(pid, { previousReadingInput: e.target.value })
                                  }
                                  className="w-20 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2 py-1 text-xs font-semibold text-[#29352D]"
                                />
                              ) : (
                                <div>
                                  <span className="inline-block rounded-lg bg-[#F7F4EC] border border-[#E8E1D4] px-2 py-1 font-bold text-[#29352D]">
                                    {row.previousReading ?? '—'}
                                  </span>
                                  {elig?.previousElectricity?.found && (
                                    <span className="mt-0.5 block text-[10px] text-gray-500">
                                      {elig.previousElectricity.invoiceNumber}
                                      {elig.previousElectricity.readingDate
                                        ? ` (${formatDateDisplay(elig.previousElectricity.readingDate)})`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                              {row.priorOwnerHint && !row.hasPreviousReadingHistory && (
                                <p className="mt-1 max-w-[145px] text-[10px] leading-tight text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-1">
                                  New owner: prior closing {row.priorOwnerHint.reading} not inherited. Enter opening reading.
                                </p>
                              )}
                            </td>

                            <td className="px-2 py-2 align-top">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                aria-label={`Current reading for Flat ${row.property.Flat_No}`}
                                placeholder="Current"
                                value={draft.currentReadingInput}
                                onChange={(e) =>
                                  updateRowDraft(pid, { currentReadingInput: e.target.value })
                                }
                                className="w-20 rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                              />
                            </td>

                            <td className="px-2 py-2 align-top">
                              <input
                                type="date"
                                aria-label={`Meter reading date for Flat ${row.property.Flat_No}`}
                                value={draft.readingDate}
                                onChange={(e) =>
                                  updateRowDraft(pid, { readingDate: e.target.value })
                                }
                                className="w-[118px] rounded-lg border border-[#E8E1D4] bg-white px-1.5 py-1 text-[11px] text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                              />
                            </td>

                            <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                              <div className="font-bold text-[#536B4D]">
                                {row.unitsConsumed !== null ? `${row.unitsConsumed} Unit` : '—'}
                              </div>
                              <div className="text-[10px] text-gray-500">@ ₹{row.ratePerUnit.toFixed(2)}</div>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                              <div className="font-medium text-[#29352D]">
                                {row.areaSqFt} {row.unitOfMeasure}
                              </div>
                              {row.calculationMethod === 'Area × Rate' && row.areaBasis && row.areaBasis !== 'None' && (
                                <div className="text-[10px] text-gray-500">
                                  {row.areaBasis.replace(/_/g, ' ')}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                              ₹{row.ratePerUnit.toFixed(2)}
                            </td>
                          </>
                        )}

                        <td className="px-2 py-2 align-top text-right font-medium whitespace-nowrap">
                          ₹{row.chargeAmount.toFixed(2)}
                        </td>

                        <td className="px-2 py-2 align-top text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label={`Late fee for Flat ${row.property.Flat_No}`}
                            value={draft.lateFee}
                            onChange={(e) =>
                              updateRowDraft(pid, { lateFee: Number(e.target.value) })
                            }
                            className="w-16 rounded-lg border border-[#E8E1D4] bg-white px-1.5 py-1 text-right text-xs text-[#29352D]"
                          />
                        </td>

                        <td className="px-2 py-2 align-top text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label={`Discount for Flat ${row.property.Flat_No}`}
                            value={draft.discount}
                            onChange={(e) =>
                              updateRowDraft(pid, { discount: Number(e.target.value) })
                            }
                            className="w-16 rounded-lg border border-[#E8E1D4] bg-white px-1.5 py-1 text-right text-xs text-[#29352D]"
                          />
                          {row.valid && row.roundOffAdjustment !== 0 && (
                            <div
                              data-testid={`batch-discount-roundoff-${row.property.Flat_No}`}
                              className="mt-1 space-y-0.5 text-[10px] leading-tight whitespace-nowrap"
                            >
                              <div className="text-gray-500">
                                {tx(language, 'Round-off:', 'রাউন্ড-অফ:')}{' '}
                                <span
                                  className={
                                    row.roundOffAdjustment > 0
                                      ? 'font-semibold text-emerald-700'
                                      : 'font-semibold text-amber-700'
                                  }
                                >
                                  {row.roundOffAdjustment > 0
                                    ? `+₹${row.roundOffAdjustment.toFixed(2)}`
                                    : `-₹${Math.abs(row.roundOffAdjustment).toFixed(2)}`}
                                </span>
                              </div>
                              <div className="font-semibold text-[#29352D]">
                                {tx(language, 'Final:', 'চূড়ান্ত:')}{' '}
                                {row.discount < 0
                                  ? `-₹${Math.abs(row.discount).toFixed(2)}`
                                  : `₹${row.discount.toFixed(2)}`}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="px-2 py-2 align-top text-right">
                          <input
                            type="number"
                            step="0.01"
                            aria-label={`Adjustment for Flat ${row.property.Flat_No}`}
                            value={draft.adjustment}
                            onChange={(e) =>
                              updateRowDraft(pid, { adjustment: Number(e.target.value) })
                            }
                            className="w-16 rounded-lg border border-[#E8E1D4] bg-white px-1.5 py-1 text-right text-xs text-[#29352D]"
                          />
                        </td>

                        <td className="px-2 py-2 align-top text-right font-bold text-[#29352D] whitespace-nowrap">
                          ₹{row.netChargeAmount.toFixed(2)}
                        </td>

                        {effectiveAdjustAdvance && (
                          <>
                            <td className="px-2 py-2 align-top text-right whitespace-nowrap text-gray-700">
                              ₹{fmtCur(advRow?.availableAdvance || 0)}
                            </td>
                            <td className="px-2 py-2 align-top text-right whitespace-nowrap">
                              <div className="font-bold text-emerald-700">
                                ₹{fmtCur(advRow?.adjustedAmount || 0)}
                              </div>
                              {advRow && advRow.receiptUsages.length > 0 && (
                                <div className="mt-0.5 space-y-0.5 text-[10px] text-gray-500">
                                  {advRow.receiptUsages.map((u) => (
                                    <div key={u.transactionId}>
                                      {u.receiptNumber}: ₹{u.usedAmount.toFixed(2)}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2 align-top text-right font-bold text-amber-800 whitespace-nowrap">
                              ₹{fmtCur(advRow ? advRow.outstandingInvoiceAmount : row.netChargeAmount)}
                            </td>
                          </>
                        )}

                        <td className="px-2 py-2 align-top min-w-[140px]">
                          {row.valid ? (
                            <span className="inline-block rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              {tx(language, 'Ready', 'প্রস্তুত')}
                            </span>
                          ) : (
                            <span className="block text-[10px] font-semibold text-red-700 leading-snug">
                              {row.error}
                            </span>
                          )}

                          {row.isElectricity && actualRole === 'Admin' && (
                            <div className="mt-1.5 space-y-1">
                              <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#536B4D] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={draft.meterResetApproved}
                                  onChange={(e) =>
                                    updateRowDraft(pid, {
                                      meterResetApproved: e.target.checked,
                                    })
                                  }
                                  className="accent-[#536B4D]"
                                />
                                <span>{tx(language, 'Meter Reset / Correction', 'মিটার রিসেট / সংশোধন')}</span>
                              </label>
                              {draft.meterResetApproved && (
                                <input
                                  type="text"
                                  placeholder={tx(language, 'Reset / replacement reason *', 'রিসেট বা পরিবর্তনের কারণ *')}
                                  aria-label={`Meter reset reason for Flat ${row.property.Flat_No}`}
                                  value={draft.meterResetReason}
                                  onChange={(e) =>
                                    updateRowDraft(pid, { meterResetReason: e.target.value })
                                  }
                                  className="w-full rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-[10px] text-[#29352D]"
                                />
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Batch Advance Adjustment Option & Preview */}
          <div
            data-testid="batch-advance-panel"
            className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label
                className={`inline-flex items-start gap-2.5 ${
                  canAdjustAdvance ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="adjust-advance-checkbox"
                  disabled={!canAdjustAdvance}
                  checked={effectiveAdjustAdvance}
                  onChange={(e) => setAdjustAdvance(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#536B4D]"
                />
                <span>
                  <span className="block text-xs font-bold text-[#29352D]">
                    {tx(language, 'Adjust Available Advance Payment', 'উপলব্ধ অগ্রিম পেমেন্ট সমন্বয় করুন')}
                  </span>
                  <span className="block text-[11px] text-gray-600">
                    {canAdjustAdvance
                      ? tx(
                          language,
                          'Adjusts Confirmed advance receipts strictly matching each flat’s PropertyID + Ownership_ID in FIFO order.',
                          'প্রতিটি ফ্ল্যাটের PropertyID ও Ownership_ID অনুযায়ী নিশ্চিতকৃত অগ্রিম রসিদ FIFO ক্রমে স্বয়ংক্রিয়ভাবে সমন্বয় করে।'
                        )
                      : tx(
                          language,
                          'Requires "Bill Wise Details" Edit permission in Role_Permission to adjust advance.',
                          'অগ্রিম সমন্বয় করতে Role_Permission-এ "Bill Wise Details" সম্পাদনার অনুমতি প্রয়োজন।'
                        )}
                  </span>
                </span>
              </label>

              {previewRows.length > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#E8E1D4] px-3 py-1 text-xs font-semibold text-[#29352D]">
                  <span>{tx(language, 'Available Advance (Selected):', 'উপলব্ধ অগ্রিম (নির্বাচিত):')}</span>
                  <strong className="text-emerald-700">₹{fmtCur(batchAdvancePreview.totalAvailableAdvance)}</strong>
                </span>
              )}
            </div>

            {effectiveAdjustAdvance && previewRows.length > 0 && (
              <div
                data-testid="batch-advance-preview"
                className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 border-t border-[#E8E1D4] pt-3 text-xs"
              >
                <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                  <span className="block text-[10px] text-gray-500">{tx(language, 'Invoice Amount', 'ইনভয়েস পরিমাণ')}</span>
                  <strong className="text-sm text-[#29352D]">₹{fmtCur(batchAdvancePreview.totalInvoiceAmount)}</strong>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                  <span className="block text-[10px] text-gray-500">{tx(language, 'Available Advance', 'উপলব্ধ অগ্রিম')}</span>
                  <strong className="text-sm text-emerald-700">₹{fmtCur(batchAdvancePreview.totalAvailableAdvance)}</strong>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                  <span className="block text-[10px] text-emerald-700">{tx(language, 'Advance Amount to be Adjusted', 'সমন্বয়যোগ্য অগ্রিম')}</span>
                  <strong className="text-sm text-emerald-800">₹{fmtCur(batchAdvancePreview.totalAdjustedAmount)}</strong>
                </div>
                <div className="rounded-lg border border-[#E8E1D4] bg-white p-2.5">
                  <span className="block text-[10px] text-gray-500">{tx(language, 'Remaining Advance', 'অবশিষ্ট অগ্রিম')}</span>
                  <strong className="text-sm text-[#536B4D]">₹{fmtCur(batchAdvancePreview.totalRemainingAdvance)}</strong>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                  <span className="block text-[10px] text-amber-800">{tx(language, 'Outstanding Invoice Amount', 'বকেয়া ইনভয়েস পরিমাণ')}</span>
                  <strong className="text-sm text-amber-900">₹{fmtCur(batchAdvancePreview.totalOutstandingInvoiceAmount)}</strong>
                </div>
              </div>
            )}
          </div>

          {/* Step 4 Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#29352D]">
                <span>
                  {tx(language, 'Selected Flats:', 'নির্বাচিত ফ্ল্যাট:')} <strong>{previewRows.length}</strong>
                </span>
                <span>•</span>
                <span className="text-emerald-800">
                  {tx(language, 'Valid:', 'সঠিক:')} <strong>{previewRows.length - invalidPreviewCount}</strong>
                </span>
                {invalidPreviewCount > 0 && (
                  <>
                    <span>•</span>
                    <span className="text-red-700 font-semibold">
                      {tx(language, 'Issues:', 'সমস্যা:')} <strong>{invalidPreviewCount}</strong>
                    </span>
                  </>
                )}
              </div>
              <p className="text-sm font-bold text-[#536B4D]">
                {tx(language, 'Estimated Total Invoice Amount:', 'সম্ভাব্য মোট ইনভয়েস পরিমাণ:')} ₹
                {totalEstimatedAmount.toLocaleString('en-IN', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="rounded-xl border border-[#E8E1D4] bg-white px-4 py-2.5 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                >
                  {tx(language, 'Back to Register', 'রেজিস্টারে ফিরুন')}
                </button>
              )}
              <button
                type="submit"
                disabled={submitting || previewRows.length === 0 || invalidPreviewCount > 0}
                className="inline-flex items-center gap-2 rounded-xl bg-[#536B4D] px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{tx(language, `Generating ${previewRows.length} Invoice(s)...`, `${previewRows.length}টি ইনভয়েস তৈরি হচ্ছে...`)}</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4 hidden" />
                    <span>{tx(language, `GENERATE ALL INVOICES (${previewRows.length})`, `সব ইনভয়েস তৈরি করুন (${previewRows.length})`)}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 flex items-center gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
        </section>
          </>
        )}
      </form>

      {/* SINGLE INVOICE GENERATION RESULT */}
      {singleResult && (
        <section
          data-testid="single-generation-summary"
          className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-2xs space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-700" />
              <div>
                <h3 className="text-sm font-bold text-[#29352D]">
                  {tx(language, 'Invoice Generated Successfully', 'ইনভয়েস সফলভাবে তৈরি হয়েছে')}
                </h3>
                <p className="text-[11px] text-gray-500">
                  {singleResult.invoice.Invoice_Number} • Flat {singleResult.invoice.Flat_Number} •{' '}
                  {singleResult.invoice.Owner_Name || '—'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewInvoice(singleResult.invoice)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-xs font-bold text-[#29352D] hover:bg-[#EFE9DC] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 text-[#536B4D]" />
                <span>{tx(language, 'View / Print Invoice', 'ইনভয়েস দেখুন / প্রিন্ট')}</span>
              </button>
              {canUseWhatsAppMessaging(activeRole) && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenWhatsAppForGeneratedInvoices([singleResult.invoice], {
                      [singleResult.invoice.InvoiceID]: singleResult.previousReading,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>{tx(language, 'SEND VIA WHATSAPP', 'WhatsApp-এ পাঠান')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">{tx(language, 'Invoice Amount', 'ইনভয়েস পরিমাণ')}</span>
              <strong className="text-lg text-[#29352D]">₹{fmtCur(toInvoiceAmount(singleResult.invoice.Net_Charge_Amount))}</strong>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <span className="text-[11px] text-emerald-700 block">{tx(language, 'Advance Adjusted', 'অগ্রিম সমন্বিত')}</span>
              <strong className="text-lg text-emerald-800">₹{fmtCur(singleResult.advanceAdjusted)}</strong>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <span className="text-[11px] text-amber-800 block">{tx(language, 'Outstanding Balance', 'বকেয়া পরিমাণ')}</span>
              <strong className="text-lg text-amber-900">
                ₹{fmtCur(
                  singleResult.invoice.Outstanding_Amount !== undefined && singleResult.invoice.Outstanding_Amount !== null
                    ? toInvoiceAmount(singleResult.invoice.Outstanding_Amount)
                    : Math.max(0, toInvoiceAmount(singleResult.invoice.Net_Charge_Amount) - singleResult.advanceAdjusted)
                )}
              </strong>
            </div>
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">{tx(language, 'Invoice Status', 'ইনভয়েস অবস্থা')}</span>
              <strong className="text-lg text-[#536B4D]">{singleResult.invoice.Invoice_Status}</strong>
            </div>
          </div>

          {singleResult.advanceUsage.length > 0 && (
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-3 text-xs space-y-1">
              <p className="font-bold text-[#29352D]">{tx(language, 'Advance Receipts Applied (FIFO):', 'প্রয়োগকৃত অগ্রিম রসিদ (FIFO):')}</p>
              <div className="flex flex-wrap gap-2">
                {singleResult.advanceUsage.map((u) => (
                  <span
                    key={u.transactionId}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900"
                  >
                    <span>{u.receiptNumber || u.transactionId}</span>
                    <span>•</span>
                    <span>₹{fmtCur(Number((u as any).usedAmount ?? (u as any).adjustedAmount ?? 0))}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* STEP 4 RESULTS: Batch Summary & Bulk WhatsApp */}
      {batchResult && (
        <section
          data-testid="batch-generation-summary"
          className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-2xs space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-700" />
              <div>
                <h3 className="text-sm font-bold text-[#29352D]">
                  {tx(language, 'Batch Invoice Generation Summary', 'ব্যাচ ইনভয়েস তৈরির সারাংশ')}
                </h3>
                <p className="text-[11px] text-gray-500">
                  {tx(
                    language,
                    `Processed ${batchResult.summary.totalSelected} flat(s) via server transaction`,
                    `সার্ভার লেনদেনের মাধ্যমে ${batchResult.summary.totalSelected}টি ফ্ল্যাট প্রক্রিয়াকরণ সম্পন্ন হয়েছে`
                  )}
                </p>
              </div>
            </div>

            {canUseWhatsAppMessaging(activeRole) && batchResult.generatedInvoices.length > 0 && (
              <button
                type="button"
                onClick={handleOpenBatchWhatsApp}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs cursor-pointer"
              >
                <MessageCircle className="h-4 w-4" />
                <span>
                  {tx(
                    language,
                    `SEND INVOICE VIA WHATSAPP (${batchResult.generatedInvoices.length})`,
                    `WhatsApp-এ ইনভয়েস পাঠান (${batchResult.generatedInvoices.length})`
                  )}
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">{tx(language, 'Total Selected', 'মোট নির্বাচিত')}</span>
              <strong className="text-lg text-[#29352D]">{batchResult.summary.totalSelected}</strong>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <span className="text-[11px] text-emerald-700 block">{tx(language, 'Successfully Generated', 'সফলভাবে তৈরি')}</span>
              <strong className="text-lg text-emerald-800">{batchResult.summary.successCount}</strong>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-3">
              <span className="text-[11px] text-red-700 block">{tx(language, 'Failed', 'ব্যর্থ')}</span>
              <strong className="text-lg text-red-800">{batchResult.summary.failedCount}</strong>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <span className="text-[11px] text-amber-800 block">{tx(language, 'Duplicate / Skipped', 'ডুপ্লিকেট / বাদ পড়া')}</span>
              <strong className="text-lg text-amber-900">{batchResult.summary.duplicateCount}</strong>
            </div>
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">{tx(language, 'Total Invoice Amount', 'মোট ইনভয়েস পরিমাণ')}</span>
              <strong className="text-lg text-[#536B4D]">
                ₹{fmtCur(batchResult.summary.totalAmount)}
              </strong>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <span className="text-[11px] text-emerald-700 block">{tx(language, 'Advance Adjusted', 'অগ্রিম সমন্বিত')}</span>
              <strong className="text-lg text-emerald-800">
                ₹{fmtCur(batchResult.summary.totalAdvanceAdjusted || 0)}
              </strong>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <span className="text-[11px] text-amber-800 block">{tx(language, 'Total Outstanding', 'মোট বকেয়া')}</span>
              <strong className="text-lg text-amber-900">
                ₹{fmtCur(
                  batchResult.summary.totalOutstandingAmount !== undefined
                    ? batchResult.summary.totalOutstandingAmount
                    : Math.max(0, roundMoney(batchResult.summary.totalAmount - (batchResult.summary.totalAdvanceAdjusted || 0)))
                )}
              </strong>
            </div>
          </div>

          {(batchResult.failures.length > 0 || batchResult.duplicates.length > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-amber-900">{tx(language, 'Skipped / Failed Flats:', 'বাদ পড়া / ব্যর্থ ফ্ল্যাটসমূহ:')}</p>
              {batchResult.duplicates.map((d, idx) => (
                <p key={`dup-${idx}`} className="text-amber-900">
                  • <strong>{tx(language, 'Flat', 'ফ্ল্যাট')} {d.flatNo || d.propertyId}</strong> ({tx(language, 'Duplicate', 'ডুপ্লিকেট')}): {d.reason}
                </p>
              ))}
              {batchResult.failures.map((f, idx) => (
                <p key={`fail-${idx}`} className="text-red-800">
                  • <strong>{tx(language, 'Flat', 'ফ্ল্যাট')} {f.flatNo || f.propertyId}</strong> ({tx(language, 'Failed', 'ব্যর্থ')}): {f.reason}
                </p>
              ))}
            </div>
          )}

          {batchResult.generatedInvoices.length > 0 && (
            <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Invoice No', 'ইনভয়েস নম্বর')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Flat No', 'ফ্ল্যাট')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Owner', 'মালিক')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Purpose', 'উদ্দেশ্য')}</th>
                    <th className="px-3 py-2 font-semibold text-right">{tx(language, 'Net Amount', 'নিট পরিমাণ')}</th>
                    <th className="px-3 py-2 font-semibold text-right">{tx(language, 'Adv. Adjusted', 'অগ্রিম সমন্বিত')}</th>
                    <th className="px-3 py-2 font-semibold text-right">{tx(language, 'Outstanding', 'বকেয়া')}</th>
                    <th className="px-3 py-2 font-semibold">{tx(language, 'Status / Receipts', 'অবস্থা / রসিদ')}</th>
                    <th className="px-3 py-2 font-semibold text-right">{tx(language, 'Print / View', 'প্রিন্ট / দেখুন')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {batchResult.generatedInvoices.map((inv) => {
                    const paid = toInvoiceAmount(inv.Paid_Amount);
                    const outstanding =
                      inv.Outstanding_Amount !== undefined && inv.Outstanding_Amount !== null && String(inv.Outstanding_Amount).trim() !== ''
                        ? toInvoiceAmount(inv.Outstanding_Amount)
                        : Math.max(0, roundMoney(toInvoiceAmount(inv.Net_Charge_Amount) - paid));
                    const usages = batchResult.advanceUsageByInvoiceId?.[inv.InvoiceID] || [];
                    return (
                      <tr key={inv.InvoiceID} className="hover:bg-neutral-50">
                        <td className="px-3 py-2 font-bold text-[#29352D]">{inv.Invoice_Number}</td>
                        <td className="px-3 py-2 font-semibold text-[#536B4D]">{inv.Flat_Number}</td>
                        <td className="px-3 py-2">{inv.Owner_Name || '—'}</td>
                        <td className="px-3 py-2">{inv.Purpose}</td>
                        <td className="px-3 py-2 text-right font-bold">
                          ₹{toInvoiceAmount(inv.Net_Charge_Amount).toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">
                          ₹{paid.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-amber-800">
                          ₹{outstanding.toFixed(2)}
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-block rounded-md bg-[#F7F4EC] border border-[#E8E1D4] px-2 py-0.5 text-[10px] font-bold text-[#29352D]">
                            {inv.Invoice_Status}
                          </span>
                          {usages.length > 0 && (
                            <div className="mt-0.5 text-[10px] text-emerald-800">
                              {usages.map((u) => `${u.receiptNumber}: ₹${Number((u as any).usedAmount ?? (u as any).adjustedAmount ?? 0).toFixed(2)}`).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>{tx(language, 'View / Print', 'দেখুন / প্রিন্ট')}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
