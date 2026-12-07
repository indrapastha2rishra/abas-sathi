/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  computeInvoicePaidAsOnDate,
  computeLastPaymentDetailsAsOnBillingDate,
  computeOutstandingBillsAsOnBillingDate,
  resolveInvoiceCalculationMethod,
} from '../../utils/invoicePrintHelpers';
import type { FundInflowRegister, InvoiceRegister } from '../../types/database';
import { Download, MessageCircle, Printer, X } from 'lucide-react';
import { WhatsAppShareModal } from './WhatsAppShareModal';
import {
  buildInvoiceWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { generateInvoicePdfFile } from '../../utils/pdfDocumentGenerator';
import { resolveApprovedByName, resolveStrictOwnerDetails } from '../../utils/receiptPrintHelpers';
import { isElectricityPurpose } from '../../utils/calculations';
import { roundMoney } from '../../utils/invoiceOutstanding';
import { toIsoDateOnly } from '../../utils/invoiceGenerationHelpers';

function mergeByKey<T>(primary: T[], secondary: T[], keyFn: (item: T) => string): T[] {
  const map = new Map<string, T>();
  primary.forEach((item) => {
    const key = keyFn(item);
    if (key) map.set(key, item);
  });
  secondary.forEach((item) => {
    const key = keyFn(item);
    if (key && !map.has(key)) map.set(key, item);
  });
  return Array.from(map.values());
}

export const InvoicePrintModal: React.FC = () => {
  const {
    previewInvoice,
    setPreviewInvoice,
    invoices,
    billAllocations,
    receipts,
    properties,
    rates,
    owners,
    ownerships,
    users,
    currentUser,
    auditLogs,
    activeRole,
    societySettings,
    fetchPropertyBillingHistory,
    t,
  } = useApp();
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [propertyHistory, setPropertyHistory] = useState<{
    propertyId: string;
    invoices: InvoiceRegister[];
    receipts: FundInflowRegister[];
  } | null>(null);

  useEffect(() => {
    if (!previewInvoice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showWhatsAppModal) {
        setPreviewInvoice(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewInvoice, showWhatsAppModal, setPreviewInvoice]);

  useEffect(() => {
    const propertyId = String(previewInvoice?.PropertyID || '').trim();
    if (!propertyId) {
      setPropertyHistory(null);
      return;
    }
    const needsPropertyFetch = invoices.length === 0 || receipts.length === 0;
    if (!needsPropertyFetch) return;
    let cancelled = false;
    fetchPropertyBillingHistory(propertyId)
      .then((res) => {
        if (!cancelled) {
          setPropertyHistory({
            propertyId,
            invoices: res.invoices,
            receipts: res.receipts,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setPropertyHistory(null);
      });
    return () => {
      cancelled = true;
    };
  }, [previewInvoice?.PropertyID, activeRole, invoices.length, receipts.length]);

  const effectiveInvoices = useMemo(() => {
    const scoped =
      propertyHistory && previewInvoice && propertyHistory.propertyId === previewInvoice.PropertyID
        ? propertyHistory.invoices
        : [];
    const base = previewInvoice ? [previewInvoice, ...invoices] : invoices;
    return mergeByKey(base, scoped, (inv) => String(inv.InvoiceID || inv.Invoice_Number || '').trim());
  }, [previewInvoice, invoices, propertyHistory]);

  const effectiveReceipts = useMemo(() => {
    const scoped =
      propertyHistory && previewInvoice && propertyHistory.propertyId === previewInvoice.PropertyID
        ? propertyHistory.receipts
        : [];
    return mergeByKey(receipts, scoped, (rec) => String(rec.Transaction_ID || rec.Receipt_Number || '').trim());
  }, [previewInvoice, receipts, propertyHistory]);

  const historicalAmounts = useMemo(() => {
    if (!previewInvoice) return null;
    return computeInvoicePaidAsOnDate(previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts);
  }, [previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts]);

  const lastPayment = useMemo(() => {
    if (!previewInvoice) return null;
    return computeLastPaymentDetailsAsOnBillingDate(previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts);
  }, [previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts]);

  const outstandingBillsAsOn = useMemo(() => {
    if (!previewInvoice) return { rows: [], totalOutstanding: 0 };
    return computeOutstandingBillsAsOnBillingDate(previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts);
  }, [previewInvoice, effectiveInvoices, billAllocations, effectiveReceipts]);

  const matchedProperty = useMemo(() => {
    if (!previewInvoice) return null;
    const targetPropId = String(previewInvoice.PropertyID || '').trim().toUpperCase();
    const targetFlat = String(previewInvoice.Flat_Number || '').trim().toUpperCase();
    return (
      properties.find((p) => targetPropId && String(p.PropertyID || '').trim().toUpperCase() === targetPropId) ||
      properties.find((p) => targetFlat && String(p.Flat_No || '').trim().toUpperCase() === targetFlat) ||
      null
    );
  }, [previewInvoice, properties]);

  const matchedRate = useMemo(() => {
    if (!previewInvoice?.RateID) return null;
    const targetRateId = String(previewInvoice.RateID || '').trim().toUpperCase();
    return rates.find((r) => String(r.RateID || '').trim().toUpperCase() === targetRateId) || null;
  }, [previewInvoice?.RateID, rates]);

  const ownerDetails = useMemo(
    () => resolveStrictOwnerDetails(previewInvoice, owners, ownerships),
    [previewInvoice, owners, ownerships]
  );

  const approvedByName = useMemo(
    () => resolveApprovedByName(previewInvoice, { users, currentUser, auditLogs }),
    [previewInvoice, users, currentUser, auditLogs]
  );

  const electricitySummary = useMemo(() => {
    if (!previewInvoice) return null;
    const rawReading = previewInvoice.Electricity_Meter_Reading;
    const hasCurrentReading =
      rawReading !== undefined &&
      rawReading !== null &&
      String(rawReading).trim() !== '' &&
      Number.isFinite(Number(rawReading));
    const isElectric = isElectricityPurpose(previewInvoice.Purpose) || hasCurrentReading;
    if (!isElectric) return null;

    const currentReading = hasCurrentReading ? roundMoney(Number(rawReading)) : null;
    const rawQty = Number(previewInvoice.Quantity);
    const rawArea = Number(previewInvoice.Area_SqFt);
    const unitsConsumed =
      Number.isFinite(rawQty) && (rawQty > 0 || (previewInvoice.Quantity !== undefined && previewInvoice.Quantity !== null && String(previewInvoice.Quantity).trim() !== ''))
        ? roundMoney(rawQty)
        : Number.isFinite(rawArea)
        ? roundMoney(rawArea)
        : null;

    const targetProp = String(previewInvoice.PropertyID || '').trim().toUpperCase();
    const targetOwn = String(previewInvoice.Ownership_ID || '').trim().toUpperCase();
    const targetId = String(previewInvoice.InvoiceID || '').trim().toUpperCase();
    const targetNo = String(previewInvoice.Invoice_Number || '').trim().toUpperCase();
    const currKeyDate =
      toIsoDateOnly(previewInvoice.Electricity_Meter_Reading_Date) ||
      toIsoDateOnly(previewInvoice.Bill_Period_To) ||
      toIsoDateOnly(previewInvoice.Billing_Date) ||
      '9999-12-31';

    const priorReadingInvoice = effectiveInvoices
      .filter((inv) => {
        if (String(inv.Invoice_Status || '').trim().toLowerCase() === 'cancelled') return false;
        if (!isElectricityPurpose(inv.Purpose)) return false;
        if (String(inv.PropertyID || '').trim().toUpperCase() !== targetProp) return false;
        if (targetOwn && String(inv.Ownership_ID || '').trim().toUpperCase() !== targetOwn) return false;
        const invId = String(inv.InvoiceID || '').trim().toUpperCase();
        const invNo = String(inv.Invoice_Number || '').trim().toUpperCase();
        if ((targetId && invId === targetId) || (targetNo && invNo === targetNo)) return false;
        const val = inv.Electricity_Meter_Reading;
        if (val === undefined || val === null || String(val).trim() === '' || !Number.isFinite(Number(val))) return false;
        const d =
          toIsoDateOnly(inv.Electricity_Meter_Reading_Date) ||
          toIsoDateOnly(inv.Bill_Period_To) ||
          toIsoDateOnly(inv.Billing_Date) ||
          '';
        return !d || d <= currKeyDate;
      })
      .sort((a, b) => {
        const da =
          toIsoDateOnly(a.Electricity_Meter_Reading_Date) ||
          toIsoDateOnly(a.Bill_Period_To) ||
          toIsoDateOnly(a.Billing_Date) ||
          '';
        const db =
          toIsoDateOnly(b.Electricity_Meter_Reading_Date) ||
          toIsoDateOnly(b.Bill_Period_To) ||
          toIsoDateOnly(b.Billing_Date) ||
          '';
        if (da !== db) return db.localeCompare(da);
        return String(b.Created_At || '').localeCompare(String(a.Created_At || ''));
      })[0];

    const previousReading = priorReadingInvoice
      ? roundMoney(Number(priorReadingInvoice.Electricity_Meter_Reading))
      : currentReading !== null && unitsConsumed !== null && currentReading >= unitsConsumed
      ? roundMoney(currentReading - unitsConsumed)
      : null;

    return {
      isElectric: true,
      currentReading,
      previousReading,
      unitsConsumed,
      readingDateDisplay: previewInvoice.Electricity_Meter_Reading_Date
        ? formatDateDisplay(previewInvoice.Electricity_Meter_Reading_Date, '—')
        : '—',
      unitLabel: String(previewInvoice.Unit_Of_Measure || 'Unit').trim() || 'Unit',
    };
  }, [previewInvoice, effectiveInvoices]);

  if (!previewInvoice || !historicalAmounts) return null;

  const societyName = societySettings.societyName || '[Society Name]';
  const societyAddress = societySettings.societyAddress || '[Society Address]';
  const societyRegistrationNo = societySettings.societyRegistrationNo || '[Society Registration Number]';
  const billingDateFormatted = formatDateDisplay(previewInvoice.Billing_Date, '—');

  const flatNoDisplay = matchedProperty?.Flat_No || previewInvoice.Flat_Number || '—';
  const blockTowerDisplay = String(matchedProperty?.Block_Tower || '').trim() || '—';
  const floorNoRaw = matchedProperty?.Floor_No;
  const floorDisplay =
    floorNoRaw !== undefined && floorNoRaw !== null && String(floorNoRaw).trim() !== ''
      ? Number(floorNoRaw) === 0
        ? 'Ground Floor'
        : `Floor ${floorNoRaw}`
      : '—';
  const propertyTypeDisplay = matchedProperty?.Property_Type || '—';
  const occupancyDisplay = matchedProperty?.Occupancy_Status || '—';
  const areaItems: Array<{ label: string; value: string }> = [];
  if (matchedProperty?.Carpet_Area != null) {
    areaItems.push({ label: 'Carpet Area', value: `${matchedProperty.Carpet_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Allocated_Common_Area != null) {
    areaItems.push({ label: 'Common Area', value: `${matchedProperty.Allocated_Common_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Structural_Area != null) {
    areaItems.push({ label: 'Structural Area', value: `${matchedProperty.Structural_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Super_Built_up_Area != null) {
    areaItems.push({ label: 'Super Built-up Area', value: `${matchedProperty.Super_Built_up_Area} Sq.Ft.` });
  }
  if (areaItems.length === 0 && Number(previewInvoice.Area_SqFt || 0) > 0) {
    const basisLabel = previewInvoice.Area_Basis && previewInvoice.Area_Basis !== 'None'
      ? previewInvoice.Area_Basis.replace(/_/g, ' ')
      : 'Billing Area';
    areaItems.push({ label: basisLabel, value: `${previewInvoice.Area_SqFt} ${previewInvoice.Unit_Of_Measure || 'Sq.Ft.'}` });
  }

  const calculationMethodDisplay =
    resolveInvoiceCalculationMethod(previewInvoice, effectiveInvoices, matchedRate) || '—';
  const invoiceDescriptionDisplay = String(previewInvoice.Invoice_Description || '').trim() || '—';

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    const pdf = generateInvoicePdfFile({
      invoice: previewInvoice,
      societyName,
      societyAddress,
      societyRegistrationNo,
      matchedProperty,
      matchedRate,
      owners,
      ownerships,
      historicalAmounts,
      lastPayment,
      outstandingBillsAsOn,
      previousMeterReading: electricitySummary?.previousReading ?? null,
      approvedByName,
    });
    const url = URL.createObjectURL(pdf.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = pdf.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="invoice-print-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !showWhatsAppModal) setPreviewInvoice(null);
      }}
      className="invoice-print-overlay invoice-doc-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Modal Controls Header */}
        <div className="invoice-print-controls shrink-0 flex items-center justify-between gap-2 border-b border-[#E8E1D4] bg-[#F7F4EC] px-4 sm:px-5 py-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="h-3 w-3 rounded-full bg-[#536B4D] shrink-0"></span>
            <span className="font-semibold text-[#29352D] text-sm md:text-base truncate">
              {t.actionPrint} - {previewInvoice.Invoice_Number}
            </span>
          </div>
          <div className="ml-auto flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
            {canUseWhatsAppMessaging(activeRole) && previewInvoice.Invoice_Status !== 'Cancelled' && (
              <button
                type="button"
                onClick={() => setShowWhatsAppModal(true)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 sm:px-3 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="flex items-center gap-1.5 rounded-lg border border-[#536B4D] bg-white px-2.5 sm:px-3 py-2 text-xs md:text-sm font-medium text-[#536B4D] shadow-xs hover:bg-[#536B4D]/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">Download PDF</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 rounded-lg bg-[#536B4D] px-2.5 sm:px-3.5 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">{t.actionPrint}</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewInvoice(null)}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Document Body */}
        <div className="invoice-doc-print-scroll p-4 md:p-6 overflow-y-auto flex-1 print:p-0 print:overflow-visible">
          <div
            data-testid="invoice-doc-sheet"
            className="invoice-doc-sheet mx-auto w-full max-w-[800px] rounded-xl border border-[#E8E1D4] bg-white p-5 md:p-6 text-[#29352D] shadow-xs print:rounded-none print:border-0 print:p-0 print:shadow-none"
          >
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-start print:flex-row print:items-start justify-between border-b-2 border-[#536B4D] pb-3 gap-3">
              <div>
                <h1 className="text-xl font-bold tracking-tight text-[#29352D] leading-tight">
                  {societyName}
                </h1>
                <p className="mt-1 text-[11px] text-[#29352D]/80 max-w-md leading-snug space-y-0.5">
                  <span className="block">
                    <strong>Society Address:</strong> {societyAddress}
                  </span>
                  <span className="block">
                    <strong>Society Registration No.:</strong> {societyRegistrationNo}
                  </span>
                </p>
              </div>
              <div className="text-left sm:text-right print:text-right shrink-0">
                <span className="inline-block rounded-md bg-[#536B4D]/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#536B4D] uppercase">
                  MAINTENANCE INVOICE
                </span>
                <p className="mt-1 text-sm font-bold text-[#29352D]">{previewInvoice.Invoice_Number}</p>
                <p className="text-[11px] text-gray-500">Billing Date: {formatDateDisplay(previewInvoice.Billing_Date, '—')}</p>
                <p className="text-[11px] font-semibold text-[#C97958]">Due Date: {formatDateDisplay(previewInvoice.Due_Date, '—')}</p>
              </div>
            </div>

            {/* Billed To / Property Details */}
            <div
              data-testid="invoice-property-details-section"
              className="grid grid-cols-1 sm:grid-cols-12 print:grid-cols-12 gap-3 my-3 p-3 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]"
            >
            <div className="sm:col-span-5 print:col-span-5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#536B4D]">Billed To</p>
              <h3 className="text-base font-bold text-[#29352D] mt-1">{ownerDetails.ownerName || '—'}</h3>
              <div data-testid="invoice-owner-contact-details" className="mt-1 space-y-0.5 text-[11px] text-[#29352D]/80 leading-snug">
                <p className="break-words">
                  <span className="text-[#29352D]/65">Address:</span> {ownerDetails.ownerAddress || 'N/A'}
                </p>
                <p className="break-all">
                  <span className="text-[#29352D]/65">Email:</span> {ownerDetails.emailId || 'N/A'}
                </p>
                <p>
                  <span className="text-[#29352D]/65">Mobile:</span> {ownerDetails.mobileNo || 'N/A'}
                </p>
              </div>
              <div className="mt-2 space-y-1 text-xs text-[#29352D]/85">
                <p>
                  Flat No: <strong className="text-[#29352D]">{flatNoDisplay}</strong>
                </p>
                <p>
                  Billing Period:{' '}
                  <strong className="text-[#29352D]">
                    {formatDateDisplay(previewInvoice.Bill_Period_From, '—')}
                  </strong>{' '}
                  to{' '}
                  <strong className="text-[#29352D]">
                    {formatDateDisplay(previewInvoice.Bill_Period_To, '—')}
                  </strong>
                </p>
              </div>
            </div>
            <div className="sm:col-span-7 print:col-span-7 sm:border-l print:border-l sm:border-[#E8E1D4] print:border-[#E8E1D4] sm:pl-5 print:pl-5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#536B4D]">
                Property Details
              </p>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 print:grid-cols-3 gap-x-4 gap-y-1.5 text-xs text-[#29352D]/85">
                <div>
                  <span className="text-[#29352D]/65 block">Block / Tower</span>
                  <strong className="text-[#29352D]">{blockTowerDisplay}</strong>
                </div>
                <div>
                  <span className="text-[#29352D]/65 block">Floor</span>
                  <strong className="text-[#29352D]">{floorDisplay}</strong>
                </div>
                <div>
                  <span className="text-[#29352D]/65 block">Property Type</span>
                  <strong className="text-[#29352D]">{propertyTypeDisplay}</strong>
                </div>
                <div>
                  <span className="text-[#29352D]/65 block">Occupancy</span>
                  <strong className="text-[#29352D]">{occupancyDisplay}</strong>
                </div>
                {areaItems.map((area) => (
                  <div key={area.label}>
                    <span className="text-[#29352D]/65 block">{area.label}</span>
                    <strong className="text-[#29352D]">{area.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="overflow-x-auto my-3 border border-[#E8E1D4] rounded-xl print:overflow-visible">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-3 py-2 font-semibold">Sl.</th>
                  <th className="px-3 py-2 font-semibold">Particulars / Description</th>
                  <th className="px-3 py-2 font-semibold text-right">Calculation Basis</th>
                  <th className="px-3 py-2 font-semibold text-right">Rate</th>
                  <th className="px-3 py-2 font-semibold text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                <tr>
                  <td className="px-3 py-2 font-medium align-top">1</td>
                  <td className="px-3 py-2 align-top">
                    <p className="font-semibold text-[#29352D]">{previewInvoice.Purpose}</p>
                    <p className="mt-0.5 text-[11px] text-[#29352D]/80">
                      <span className="font-medium text-[#536B4D]">Calculation Method:</span>{' '}
                      <span className="font-semibold text-[#29352D]">{calculationMethodDisplay}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-gray-600">
                      <span className="font-medium text-[#536B4D]">Invoice Description:</span>{' '}
                      <span>{invoiceDescriptionDisplay}</span>
                    </p>
                    {electricitySummary && (
                      <div
                        data-testid="invoice-electricity-meter-details"
                        className="mt-1.5 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/70 px-2.5 py-1.5 text-[11px] text-[#29352D] grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-x-4 gap-y-0.5"
                      >
                        <div>
                          <span className="font-medium text-[#536B4D]">Previous Meter Reading:</span>{' '}
                          <strong>{electricitySummary.previousReading ?? '—'}</strong>
                        </div>
                        <div>
                          <span className="font-medium text-[#536B4D]">Current Meter Reading:</span>{' '}
                          <strong>{electricitySummary.currentReading ?? '—'}</strong>
                        </div>
                        <div>
                          <span className="font-medium text-[#536B4D]">Meter Reading Date:</span>{' '}
                          <strong>{electricitySummary.readingDateDisplay}</strong>
                        </div>
                        <div>
                          <span className="font-medium text-[#536B4D]">Units Consumed:</span>{' '}
                          <strong>
                            {electricitySummary.unitsConsumed ?? '—'} {electricitySummary.unitLabel}
                          </strong>
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right align-top whitespace-nowrap">
                    {electricitySummary
                      ? `${electricitySummary.unitsConsumed ?? 0} ${electricitySummary.unitLabel}`
                      : `${previewInvoice.Area_SqFt} ${previewInvoice.Unit_Of_Measure}`}
                  </td>
                  <td className="px-3 py-2 text-right align-top whitespace-nowrap">
                    {electricitySummary
                      ? `₹${Number(previewInvoice.Rate_Per_SqFt_Unit || 0).toFixed(2)} / ${electricitySummary.unitLabel}`
                      : `₹${Number(previewInvoice.Rate_Per_SqFt_Unit || 0).toFixed(2)} / ${previewInvoice.Unit_Of_Measure}`}
                  </td>
                  <td className="px-3 py-2 text-right font-medium align-top whitespace-nowrap">₹{Number(previewInvoice.Charge_Amount || 0).toFixed(2)}</td>
                </tr>
                {Number(previewInvoice.Late_Fee || 0) > 0 && (
                  <tr>
                    <td className="px-3 py-1.5 font-medium">2</td>
                    <td className="px-3 py-1.5 text-amber-700">Late Payment Surcharge</td>
                    <td className="px-3 py-1.5 text-right">-</td>
                    <td className="px-3 py-1.5 text-right">-</td>
                    <td className="px-3 py-1.5 text-right font-medium text-amber-700">+₹{Number(previewInvoice.Late_Fee || 0).toFixed(2)}</td>
                  </tr>
                )}
                {Number(previewInvoice.Discount_Amount || 0) !== 0 && (() => {
                  const disc = Number(previewInvoice.Discount_Amount || 0);
                  return (
                    <tr>
                      <td className="px-3 py-1.5 font-medium">3</td>
                      <td className={`px-3 py-1.5 ${disc > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {disc > 0 ? 'Early Bird Concession' : 'Discount / Round-Off Adjustment'}
                      </td>
                      <td className="px-3 py-1.5 text-right">-</td>
                      <td className="px-3 py-1.5 text-right">-</td>
                      <td className={`px-3 py-1.5 text-right font-medium ${disc > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {disc > 0 ? `-₹${disc.toFixed(2)}` : `+₹${Math.abs(disc).toFixed(2)}`}
                      </td>
                    </tr>
                  );
                })()}
                {Number(previewInvoice.Adjustment_Amount || 0) !== 0 && (
                  <tr>
                    <td className="px-3 py-1.5 font-medium">4</td>
                    <td className="px-3 py-1.5">Prior Adjustment</td>
                    <td className="px-3 py-1.5 text-right">-</td>
                    <td className="px-3 py-1.5 text-right">-</td>
                    <td className="px-3 py-1.5 text-right font-medium">
                      {Number(previewInvoice.Adjustment_Amount || 0) > 0
                        ? `+₹${Number(previewInvoice.Adjustment_Amount || 0).toFixed(2)}`
                        : `-₹${Math.abs(Number(previewInvoice.Adjustment_Amount || 0)).toFixed(2)}`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Totals & Status */}
          <div className="flex flex-col sm:flex-row print:flex-row justify-between items-start sm:items-center print:items-center gap-4 pt-3 border-t border-[#E8E1D4]">
            <div className="text-[11px] text-[#29352D]/80 max-w-md leading-snug">
              <p className="font-semibold text-[#536B4D]">Payment Instructions:</p>
              <p>• Please obtain current verified bank/UPI details from your Society Admin.</p>
              <p>• Please quote Flat No &amp; Invoice No in payment remarks.</p>
            </div>
            <div className="w-full sm:w-64 print:w-64 bg-[#F7F4EC] p-3 rounded-xl border border-[#E8E1D4] text-right">
              <div className="flex justify-between items-baseline text-xs py-0.5">
                <span>Net Payable:</span>
                <span className="font-bold text-base text-[#29352D]">₹{historicalAmounts.netCharge.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-xs py-0.5 border-t border-[#E8E1D4] mt-0.5 pt-1">
                <span>Paid So Far:</span>
                <span className="text-emerald-700 font-semibold">₹{historicalAmounts.paidSoFar.toFixed(2)}</span>
              </div>
              <div className="flex justify-between items-baseline text-xs py-0.5 border-t border-[#E8E1D4] mt-0.5 pt-1">
                <span className="font-bold">Outstanding:</span>
                <span className="font-bold text-sm text-[#C97958]">₹{historicalAmounts.outstanding.toFixed(2)}</span>
              </div>
              <div className="mt-1.5 text-center">
                <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                  historicalAmounts.status === 'Paid'
                    ? 'bg-emerald-100 text-emerald-800'
                    : historicalAmounts.status === 'Overdue'
                    ? 'bg-red-100 text-red-800'
                    : 'bg-amber-100 text-amber-800'
                }`}>
                  Status: {historicalAmounts.status}
                </span>
              </div>
            </div>
          </div>

          {/* Last Payment Details */}
          <div data-testid="invoice-last-payment-section" className="my-3 p-3 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] break-inside-avoid">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[#536B4D] mb-1.5">
              Last Payment Details
            </h4>
            {lastPayment ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <span className="text-[#29352D]/70 block text-[11px]">Last Payment Date</span>
                  <strong className="text-[#29352D]">{formatDateDisplay(lastPayment.lastPaymentDate, '—')}</strong>
                </div>
                <div>
                  <span className="text-[#29352D]/70 block text-[11px]">Last Payment Amount</span>
                  <strong className="text-emerald-800">
                    ₹{lastPayment.lastPaymentAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                </div>
                <div>
                  <span className="text-[#29352D]/70 block text-[11px]">Mode of Payment</span>
                  <strong className="text-[#29352D]">{lastPayment.paymentMode}</strong>
                </div>
                <div>
                  <span className="text-[#29352D]/70 block text-[11px]">Received Reference</span>
                  <strong className="text-[#29352D] break-words">{lastPayment.receivedReference || '—'}</strong>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#29352D]/70 italic">No Payment Recorded</p>
            )}
          </div>

          {/* Outstanding Bills as on [Billing Date] (natural multi-page continuation with repeating thead) */}
          <div data-testid="invoice-outstanding-as-on-section" className="my-2">
            <h4 className="text-[10px] font-bold uppercase tracking-wider text-[#536B4D] mb-1">
              Outstanding Bills as on {billingDateFormatted}
            </h4>
            {outstandingBillsAsOn.rows.length > 0 ? (
              <div className="overflow-x-auto border border-[#E8E1D4] rounded-xl print:overflow-visible">
                <table className="w-full text-left text-[10px] leading-tight">
                  <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                    <tr>
                      <th className="px-1.5 py-1 font-bold">Invoice Number</th>
                      <th className="px-1.5 py-1 font-bold whitespace-nowrap">Billing Date</th>
                      <th className="px-1.5 py-1 font-bold">Billing Period</th>
                      <th className="px-1.5 py-1 font-bold">Purpose</th>
                      <th className="px-1.5 py-1 font-bold text-right whitespace-nowrap">Invoice Amount</th>
                      <th className="px-1.5 py-1 font-bold text-right whitespace-nowrap">Paid Amount</th>
                      <th className="px-1.5 py-1 font-bold text-right whitespace-nowrap text-[#C97958]">Outstanding Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {outstandingBillsAsOn.rows.map((row, idx) => (
                      <tr key={`${row.invoiceId || row.invoiceNumber || 'inv'}-${idx}`}>
                        <td className="px-1.5 py-0.5 font-semibold text-[#29352D] whitespace-nowrap">{row.invoiceNumber}</td>
                        <td className="px-1.5 py-0.5 whitespace-nowrap">{formatDateDisplay(row.billingDate, '—')}</td>
                        <td className="px-1.5 py-0.5 whitespace-nowrap">
                          {formatDateDisplay(row.billingPeriodFrom, '—')} to {formatDateDisplay(row.billingPeriodTo, '—')}
                        </td>
                        <td className="px-1.5 py-0.5">{row.purpose || '—'}</td>
                        <td className="px-1.5 py-0.5 text-right whitespace-nowrap">₹{row.invoiceAmount.toFixed(2)}</td>
                        <td className="px-1.5 py-0.5 text-right whitespace-nowrap text-emerald-700">₹{row.paidAmount.toFixed(2)}</td>
                        <td className="px-1.5 py-0.5 text-right whitespace-nowrap font-bold text-[#C97958]">₹{row.outstandingAmount.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={6} className="px-1.5 py-1 text-right">Total Outstanding</td>
                      <td className="px-1.5 py-1 text-right whitespace-nowrap text-[#C97958]">
                        ₹{outstandingBillsAsOn.totalOutstanding.toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <p className="text-[11px] text-[#29352D]/70 italic px-2.5 py-1.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
                No Outstanding Bills
              </p>
            )}
          </div>

          {/* Footer Signature */}
          <div className="mt-4 flex justify-between items-end border-t border-dashed border-[#E8E1D4] pt-3 text-[11px] text-gray-500 break-inside-avoid">
            <div>
              <p>Computer generated invoice, issued under authorized society seal.</p>
              <p>Verified on: {formatDateDisplay(new Date())}</p>
            </div>
            <div className="text-center">
              {approvedByName && (
                <p
                  data-testid="invoice-approved-by"
                  className="text-[10px] font-semibold text-[#29352D] mb-0.5 leading-tight"
                >
                  {approvedByName}
                </p>
              )}
              <div className="w-full min-w-[140px] border-b border-gray-400 mb-1"></div>
              <p data-testid="invoice-treasurer-title" className="font-semibold text-[#29352D]">
                Honorary Treasurer
              </p>
              <p className="text-[10px]">{societyName}</p>
            </div>
          </div>
          </div>
        </div>
      </div>
      {showWhatsAppModal && (() => {
        const contact = resolveOwnerContactForRecord(previewInvoice, owners, ownerships);
        return (
          <WhatsAppShareModal
            isOpen={showWhatsAppModal}
            onClose={() => setShowWhatsAppModal(false)}
            activeRole={activeRole}
            title={`Send Invoice via WhatsApp — ${previewInvoice.Invoice_Number || previewInvoice.InvoiceID}`}
            recipientName={contact.ownerName}
            flatNo={String(previewInvoice.Flat_Number || previewInvoice.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildInvoiceWhatsAppMessage({
              invoice: previewInvoice,
              societyName,
              ownerName: contact.ownerName,
              paidAmount: historicalAmounts.paidSoFar,
              outstandingAmount: historicalAmounts.outstanding,
              totalOutstandingAsOnBillingDate: outstandingBillsAsOn.totalOutstanding,
              previousMeterReading: electricitySummary?.previousReading ?? null,
              unitsConsumed: electricitySummary?.unitsConsumed ?? null,
            })}
            createPdf={() =>
              generateInvoicePdfFile({
                invoice: previewInvoice,
                societyName,
                societyAddress,
                societyRegistrationNo,
                matchedProperty,
                matchedRate,
                owners,
                ownerships,
                historicalAmounts,
                lastPayment,
                outstandingBillsAsOn,
                previousMeterReading: electricitySummary?.previousReading ?? null,
                approvedByName,
              })
            }
          />
        );
      })()}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
