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
  Loader2,
  MessageCircle,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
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
import { isElectricityPurpose, normalizeCalculationMethod } from '../../utils/calculations';
import { formatDateDisplay } from '../../utils/dateFormat';
import { roundMoney, toInvoiceAmount } from '../../utils/invoiceOutstanding';
import type { InvoiceRegister } from '../../types/database';
import {
  BulkWhatsAppRecipientInput,
  buildInvoiceWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';

interface BatchInvoiceGeneratorProps {
  onCancel?: () => void;
  onOpenBulkWhatsApp: (
    items: BulkWhatsAppRecipientInput[],
    title: string,
    previousReadingByInvoiceId?: Record<string, number | null>
  ) => void;
  onInvoicesGenerated?: () => void;
}

interface BatchGenerationResult {
  summary: {
    totalSelected: number;
    successCount: number;
    failedCount: number;
    duplicateCount: number;
    totalAmount: number;
  };
  generatedInvoices: InvoiceRegister[];
  failures: Array<{ propertyId: string; flatNo: string; reason: string }>;
  duplicates: Array<{ propertyId: string; flatNo: string; reason: string }>;
  previousReadingByInvoiceId: Record<string, number | null>;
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
    societySettings,
    activeRole,
    actualRole,
    generateInvoicesBatch,
    fetchElectricityPreviousReadings,
    setPreviewInvoice,
    t,
  } = useApp();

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

  // Step 4: Submission & Batch Result
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string>('');
  const [batchResult, setBatchResult] = useState<BatchGenerationResult | null>(null);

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

  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setBatchResult(null);

    if (!purpose) {
      setSubmitError('Please select an active billing Purpose.');
      return;
    }
    if (!billPeriodFrom || !billPeriodTo || !dueDate || !billingDate) {
      setSubmitError('Billing Date, Period From, Period To, and Due Date are required.');
      return;
    }
    if (toIsoDateOnly(billPeriodFrom) > toIsoDateOnly(billPeriodTo)) {
      setSubmitError('Period From date cannot be later than Period To date.');
      return;
    }
    if (!previewRows.length) {
      setSubmitError('Select at least one eligible flat in Step 2 before generating invoices.');
      return;
    }
    if (invalidPreviewCount > 0) {
      setSubmitError(
        `Please fix ${invalidPreviewCount} validation issue(s) highlighted in Step 3 before generating invoices.`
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
      };
    });

    setSubmitting(true);
    try {
      const result = await generateInvoicesBatch(payloadItems);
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
      setSubmitError(err?.message || 'Batch invoice generation failed. Please review and retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenBatchWhatsApp = () => {
    if (!batchResult || !batchResult.generatedInvoices.length) return;
    const socName = societySettings.societyName || t.apartmentName;
    const bulkItems: BulkWhatsAppRecipientInput[] = batchResult.generatedInvoices.map((inv, idx) => {
      const contact = resolveOwnerContactForRecord(inv, owners, ownerships);
      const prevReading =
        batchResult.previousReadingByInvoiceId[inv.InvoiceID] ??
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
          outstandingAmount: toInvoiceAmount(inv.Outstanding_Amount || inv.Net_Charge_Amount),
          previousMeterReading: prevReading,
          unitsConsumed: units,
        }),
        previousMeterReading: prevReading,
      };
    });

    onOpenBulkWhatsApp(
      bulkItems,
      `Send Generated Invoices via WhatsApp (${bulkItems.length})`,
      batchResult.previousReadingByInvoiceId
    );
  };

  return (
    <div className="space-y-5" data-testid="batch-invoice-generator">
      <form onSubmit={handleGenerateBatch} className="space-y-5 text-xs">
        {/* STEP 1: Common Invoice Info */}
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#29352D] flex items-center gap-2">
                <Calculator className="h-4 w-4 text-[#536B4D]" />
                <span>Step 1: Purpose &amp; Common Invoice Schedule</span>
              </h2>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Formula: Net Amount = (Basis × Rate) + Late Fee − Discount ± Adjustment (auto-rounded to nearest ₹1; round-off adjusted in Discount)
              </p>
            </div>
            {isElectric && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                <Zap className="h-3.5 w-3.5" />
                <span>Electricity Meter Billing Mode</span>
              </span>
            )}
          </div>

          {activePurposes.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
              No Active schedules found in Rate Master. Activate at least one Rate schedule first.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label htmlFor="batch-purpose-select" className="block font-semibold text-[#29352D] mb-1">
                  Invoice Purpose (Active Rate Master) *
                </label>
                <select
                  id="batch-purpose-select"
                  value={purpose}
                  onChange={(e) => {
                    setPurpose(e.target.value);
                    setSelectedRateScheduleId('AUTO');
                    setBatchResult(null);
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
                  Rate Schedule
                </label>
                <select
                  id="batch-rate-select"
                  value={selectedRateScheduleId}
                  onChange={(e) => {
                    setSelectedRateScheduleId(e.target.value);
                    setBatchResult(null);
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                >
                  <option value="AUTO">Auto-resolve per Flat / Mapping</option>
                  {purposeRates.map((r) => (
                    <option key={r.RateID} value={r.RateID}>
                      {r.RateID}: {normalizeCalculationMethod(r.Calculation_Method, r.Area_Basis)} @ ₹{resolveRateUnitAmount(r as unknown as Record<string, unknown>).toFixed(2)} ({r.Applicable_To || 'All'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="batch-billing-date" className="block font-semibold text-[#29352D] mb-1">
                  Billing Date *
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
                  Due Date *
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
                  Period From *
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
                  Period To *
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
                  Common Description (Optional)
                </label>
                <input
                  id="batch-description"
                  type="text"
                  placeholder={`e.g. ${purpose || 'Maintenance'} Billing`}
                  value={commonDescription}
                  onChange={(e) => setCommonDescription(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>

              <div>
                <label htmlFor="batch-remarks" className="block font-semibold text-[#29352D] mb-1">
                  Common Remarks (Optional)
                </label>
                <input
                  id="batch-remarks"
                  type="text"
                  placeholder="Optional resolution / billing notes..."
                  value={commonRemarks}
                  onChange={(e) => setCommonRemarks(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
            </div>
          )}
        </section>

        {/* STEP 2: Multi-Flat Selection */}
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="text-base font-bold text-[#29352D]">
                Step 2: Select Flats for {purpose || 'Billing'}
              </h2>
              <p className="text-[11px] text-gray-500">
                Selected <strong>{selectedPropertyIds.length}</strong> of{' '}
                <strong>{eligibilityList.filter((e) => e.eligible).length}</strong> eligible flats
                {isElectric && readingsLoading ? ' • Syncing previous meter readings…' : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  aria-label="Filter properties"
                  placeholder="Search flat, owner, block..."
                  value={propertySearch}
                  onChange={(e) => setPropertySearch(e.target.value)}
                  className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-1.5 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
              {blockOptions.length > 0 && (
                <select
                  aria-label="Filter by Block or Tower"
                  value={blockFilter}
                  onChange={(e) => setBlockFilter(e.target.value)}
                  className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-2.5 py-1.5 text-xs font-medium text-[#29352D] cursor-pointer"
                >
                  <option value="ALL">All Blocks</option>
                  {blockOptions.map((blk) => (
                    <option key={blk} value={blk}>
                      Block {blk}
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
                <span className="font-medium text-[#29352D]">Eligible Only</span>
              </label>
              <button
                type="button"
                onClick={handleSelectAllEligible}
                className="rounded-xl bg-[#536B4D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3F523A] cursor-pointer"
              >
                Select All Eligible
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E8E1D4] overflow-hidden">
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white sticky top-0 z-10">
                  <tr>
                    <th className="px-3 py-2 font-semibold w-10">Sel</th>
                    <th className="px-3 py-2 font-semibold">Flat No</th>
                    <th className="px-3 py-2 font-semibold">Block</th>
                    <th className="px-3 py-2 font-semibold">Owner &amp; Ownership</th>
                    <th className="px-3 py-2 font-semibold">Applicable Rate</th>
                    <th className="px-3 py-2 font-semibold">Eligibility</th>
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
                              Eligible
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
                        No properties match your search or block filter.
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
                Step 3: Review &amp; Edit Flat-Wise Calculation Preview
              </h2>
              <p className="text-[11px] text-gray-500">
                {isElectric
                  ? 'Previous meter readings auto-load strictly for each current Ownership ID. Enter Current Reading & Date to compute units.'
                  : 'Adjust Late Fee, Discount, or (+/-) Adjustment per flat before generating.'}
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2 bg-[#F7F4EC] p-2.5 rounded-xl border border-[#E8E1D4]">
              <div>
                <label className="block text-[10px] font-semibold text-[#536B4D]">Default Late Fee</label>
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
                <label className="block text-[10px] font-semibold text-[#536B4D]">Default Discount</label>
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
                <label className="block text-[10px] font-semibold text-[#536B4D]">Default Adj (+/-)</label>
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
                  <label className="block text-[10px] font-semibold text-[#536B4D]">Reading Date</label>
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
                <span>Apply Defaults to Selected</span>
              </button>
            </div>
          </div>

          {previewRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E8E1D4] bg-[#F7F4EC]/50 p-8 text-center text-gray-500">
              Select one or more eligible flats in Step 2 to inspect and edit their invoice lines.
            </div>
          ) : (
            <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-2 py-2 font-semibold">Flat &amp; Owner</th>
                    {isElectric ? (
                      <>
                        <th className="px-2 py-2 font-semibold">Prev Reading</th>
                        <th className="px-2 py-2 font-semibold">Current *</th>
                        <th className="px-2 py-2 font-semibold">Reading Date *</th>
                        <th className="px-2 py-2 font-semibold text-right">Units / Rate</th>
                      </>
                    ) : (
                      <>
                        <th className="px-2 py-2 font-semibold text-right">Basis / Area</th>
                        <th className="px-2 py-2 font-semibold text-right">Rate</th>
                      </>
                    )}
                    <th className="px-2 py-2 font-semibold text-right">Basic</th>
                    <th className="px-2 py-2 font-semibold text-right">Late Fee</th>
                    <th className="px-2 py-2 font-semibold text-right">Discount</th>
                    <th className="px-2 py-2 font-semibold text-right">Adj (+/-)</th>
                    <th className="px-2 py-2 font-semibold text-right">Net Amount</th>
                    <th className="px-2 py-2 font-semibold">Status / Checks</th>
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
                                Round-off:{' '}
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
                                Final:{' '}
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

                        <td className="px-2 py-2 align-top min-w-[140px]">
                          {row.valid ? (
                            <span className="inline-block rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              Ready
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
                                <span>Meter Reset / Correction</span>
                              </label>
                              {draft.meterResetApproved && (
                                <input
                                  type="text"
                                  placeholder="Reset / replacement reason *"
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

          {/* Step 4 Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#29352D]">
                <span>
                  Selected Flats: <strong>{previewRows.length}</strong>
                </span>
                <span>•</span>
                <span className="text-emerald-800">
                  Valid: <strong>{previewRows.length - invalidPreviewCount}</strong>
                </span>
                {invalidPreviewCount > 0 && (
                  <>
                    <span>•</span>
                    <span className="text-red-700 font-semibold">
                      Issues: <strong>{invalidPreviewCount}</strong>
                    </span>
                  </>
                )}
              </div>
              <p className="text-sm font-bold text-[#536B4D]">
                Estimated Total Invoice Amount: ₹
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
                  Back to Register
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
                    <span>Generating {previewRows.length} Invoice(s)...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-4 w-4 hidden" />
                    <span>GENERATE ALL INVOICES ({previewRows.length})</span>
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
      </form>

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
                  Batch Invoice Generation Summary
                </h3>
                <p className="text-[11px] text-gray-500">
                  Processed {batchResult.summary.totalSelected} flat(s) via server transaction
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
                <span>SEND INVOICE VIA WHATSAPP ({batchResult.generatedInvoices.length})</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">Total Selected</span>
              <strong className="text-lg text-[#29352D]">{batchResult.summary.totalSelected}</strong>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <span className="text-[11px] text-emerald-700 block">Successfully Generated</span>
              <strong className="text-lg text-emerald-800">{batchResult.summary.successCount}</strong>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-3">
              <span className="text-[11px] text-red-700 block">Failed</span>
              <strong className="text-lg text-red-800">{batchResult.summary.failedCount}</strong>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <span className="text-[11px] text-amber-800 block">Duplicate / Skipped</span>
              <strong className="text-lg text-amber-900">{batchResult.summary.duplicateCount}</strong>
            </div>
            <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
              <span className="text-[11px] text-gray-500 block">Total Invoice Amount</span>
              <strong className="text-lg text-[#536B4D]">
                ₹{roundMoney(batchResult.summary.totalAmount).toLocaleString('en-IN', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>
            </div>
          </div>

          {(batchResult.failures.length > 0 || batchResult.duplicates.length > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-amber-900">Skipped / Failed Flats:</p>
              {batchResult.duplicates.map((d, idx) => (
                <p key={`dup-${idx}`} className="text-amber-900">
                  • <strong>Flat {d.flatNo || d.propertyId}</strong> (Duplicate): {d.reason}
                </p>
              ))}
              {batchResult.failures.map((f, idx) => (
                <p key={`fail-${idx}`} className="text-red-800">
                  • <strong>Flat {f.flatNo || f.propertyId}</strong> (Failed): {f.reason}
                </p>
              ))}
            </div>
          )}

          {batchResult.generatedInvoices.length > 0 && (
            <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Invoice No</th>
                    <th className="px-3 py-2 font-semibold">Flat No</th>
                    <th className="px-3 py-2 font-semibold">Owner</th>
                    <th className="px-3 py-2 font-semibold">Purpose</th>
                    <th className="px-3 py-2 font-semibold text-right">Net Amount</th>
                    <th className="px-3 py-2 font-semibold text-right">Print / View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {batchResult.generatedInvoices.map((inv) => (
                    <tr key={inv.InvoiceID} className="hover:bg-neutral-50">
                      <td className="px-3 py-2 font-bold text-[#29352D]">{inv.Invoice_Number}</td>
                      <td className="px-3 py-2 font-semibold text-[#536B4D]">{inv.Flat_Number}</td>
                      <td className="px-3 py-2">{inv.Owner_Name || '—'}</td>
                      <td className="px-3 py-2">{inv.Purpose}</td>
                      <td className="px-3 py-2 text-right font-bold">
                        ₹{toInvoiceAmount(inv.Net_Charge_Amount).toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(inv)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>View / Print</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
