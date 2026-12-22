/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Image as ImageIcon, Loader2, Printer, X } from 'lucide-react';
import { formatDateDisplay, formatMonthYearQuoteDisplay } from '../../utils/dateFormat';
import { exportReportPagesAsPng } from '../../utils/ownerStatementImageExport';
import {
  computeFloorSummaryFromPurposeGroups,
  extractBillPeriodMonthKey,
  formatDueMonthsLabel,
  OwnershipFloorGroup,
  toReportAmount,
} from '../../utils/reportHelpers';

export interface OwnershipPurposePrintGroup {
  purposeKey: string;
  purposeLabel: string;
  ownershipCount: number;
  pendingInvoiceCount: number;
  totalOutstanding: number;
  lastInvoicePeriod?: string;
  lastInvoicePeriodFrom?: string;
  lastInvoicePeriodTo?: string;
  floorGroups: OwnershipFloorGroup<any>[];
}

interface OwnershipOutstandingPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  floorGroups?: OwnershipFloorGroup<any>[];
  purposeGroups?: OwnershipPurposePrintGroup[];
  selectedPurposeLabel?: string;
  totalOutstanding: number;
  ownershipCount: number;
  unlinkedInvoiceCount?: number;
  printedDate: string;
  societyName: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
  defaultOrientation?: 'landscape' | 'portrait';
}

// A4 landscape (210mm height - 16mm margins = 194mm ~ 733px at 96dpi) & portrait (297mm height - 16mm margins = 281mm ~ 1062px)
const PRINT_LANDSCAPE_TARGET_HEIGHT_PX = 685;
const PRINT_PORTRAIT_TARGET_HEIGHT_PX = 980;
const ZOOM_STEPS: Array<{ factor: number; className: string }> = [
  { factor: 0.95, className: 'ownership-print-zoom-95' },
  { factor: 0.9, className: 'ownership-print-zoom-90' },
  { factor: 0.85, className: 'ownership-print-zoom-85' },
  { factor: 0.8, className: 'ownership-print-zoom-80' },
  { factor: 0.75, className: 'ownership-print-zoom-75' },
  { factor: 0.7, className: 'ownership-print-zoom-70' },
  { factor: 0.65, className: 'ownership-print-zoom-65' },
  { factor: 0.6, className: 'ownership-print-zoom-60' },
  { factor: 0.55, className: 'ownership-print-zoom-55' },
  { factor: 0.5, className: 'ownership-print-zoom-50' },
  { factor: 0.45, className: 'ownership-print-zoom-45' },
  { factor: 0.4, className: 'ownership-print-zoom-40' },
  { factor: 0.35, className: 'ownership-print-zoom-35' },
];

const formatINR = (val: unknown) =>
  `₹${toReportAmount(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const OwnershipOutstandingPrintModal: React.FC<OwnershipOutstandingPrintModalProps> = ({
  isOpen,
  onClose,
  floorGroups = [],
  purposeGroups,
  selectedPurposeLabel,
  totalOutstanding,
  ownershipCount,
  unlinkedInvoiceCount = 0,
  printedDate,
  societyName,
  societyAddress,
  defaultOrientation = 'portrait',
}) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [printZoomClass, setPrintZoomClass] = useState<string>('');
  const [printOrientation, setPrintOrientation] = useState<'landscape' | 'portrait'>(defaultOrientation);
  const [exportingImage, setExportingImage] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setPrintOrientation(defaultOrientation);
  }, [defaultOrientation]);

  useEffect(() => {
    if (!isOpen) return;
    setExportFeedback(null);
  }, [isOpen]);

  const effectivePurposeGroups: OwnershipPurposePrintGroup[] =
    purposeGroups && purposeGroups.length > 0
      ? purposeGroups
      : floorGroups.length > 0
        ? [
            {
              purposeKey: 'all',
              purposeLabel: selectedPurposeLabel || 'All Purposes',
              ownershipCount,
              pendingInvoiceCount: floorGroups.reduce(
                (sum, grp) =>
                  sum +
                  grp.rows.reduce(
                    (rowSum, row) => rowSum + Number(row.Pending_Invoice_Count ?? row.Invoice_Count ?? 0),
                    0
                  ),
                0
              ),
              totalOutstanding,
              floorGroups,
            },
          ]
        : [];

  const isPortrait = printOrientation === 'portrait';
  const targetHeightPx = isPortrait
    ? PRINT_PORTRAIT_TARGET_HEIGHT_PX
    : PRINT_LANDSCAPE_TARGET_HEIGHT_PX;

  const recomputePrintZoom = useCallback(() => {
    const el = sheetRef.current;
    if (!el) return;
    const height = el.scrollHeight;
    if (!height || height <= targetHeightPx) {
      setPrintZoomClass('');
      return;
    }
    const ratio = targetHeightPx / height;
    const matched = ZOOM_STEPS.find((step) => step.factor <= ratio);
    setPrintZoomClass(matched ? matched.className : 'ownership-print-zoom-35');
  }, [targetHeightPx]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('beforeprint', recomputePrintZoom);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('beforeprint', recomputePrintZoom);
    };
  }, [isOpen, onClose, recomputePrintZoom]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    recomputePrintZoom();
  }, [isOpen, floorGroups, purposeGroups, totalOutstanding, ownershipCount, printOrientation, recomputePrintZoom]);

  if (!isOpen) return null;

  const floorSummaryRows = computeFloorSummaryFromPurposeGroups(effectivePurposeGroups);

  const uniqueFloorKeys = new Set<string>();
  let totalFloorBlocks = 0;
  let totalUnits = 0;
  effectivePurposeGroups.forEach((pGrp) => {
    totalFloorBlocks += pGrp.floorGroups.length;
    pGrp.floorGroups.forEach((fGrp) => {
      uniqueFloorKeys.add(fGrp.floorKey);
      totalUnits += fGrp.rows.length;
    });
  });

  const totalVisualRows =
    totalUnits +
    totalFloorBlocks +
    effectivePurposeGroups.length * 2;
  const isUltraCompact = totalVisualRows > 38;
  const isCompact = !isUltraCompact && totalVisualRows > 18;

  const cellPad = isUltraCompact
    ? 'px-2 py-1'
    : isCompact
      ? 'px-2 py-1'
      : 'px-2.5 py-1.5';
  const dataRowCellPad = isUltraCompact
    ? 'px-2 py-[2px]'
    : isCompact
      ? 'px-2 py-[3px]'
      : 'px-2.5 py-1';
  const tableText = isUltraCompact
    ? 'text-[9px] leading-tight'
    : isCompact
      ? 'text-[9.5px] leading-tight'
      : 'text-[10px] leading-snug';

  const handlePrintClick = () => {
    flushSync(() => {
      recomputePrintZoom();
    });
    window.print();
  };

  const handleDownloadImage = async () => {
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;
    setExportingImage(true);
    setExportFeedback(null);
    try {
      const dateSlug = String(printedDate || '').replace(/[^0-9-]/g, '') || 'report';
      await exportReportPagesAsPng({
        pageElements: [sheetEl],
        fileBaseName: `ABAS_SATHI_Ownership_Wise_Outstanding_${printOrientation}_${dateSlug}`,
        mode: 'combined',
        pixelRatio: 2,
        minWidth: isPortrait ? 740 : 1060,
        outerPaddingPx: 16,
      });
      setExportFeedback({
        type: 'success',
        message: 'Downloaded high-resolution PNG image successfully.',
      });
    } catch (err: any) {
      setExportFeedback({
        type: 'error',
        message: err?.message || 'Unable to download image. Please try again.',
      });
    } finally {
      setExportingImage(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ownership-print-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="invoice-print-overlay ownership-pdf-modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-7xl max-h-[92vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] animate-in fade-in zoom-in-95 duration-200 print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Modal Controls Header (Screen-only) */}
        <div className="invoice-print-controls shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-3.5">
          <div className="flex flex-1 items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-[#162D4C] shrink-0"></span>
            <span id="ownership-print-modal-title" className="font-semibold text-[#162D4C] text-sm md:text-base truncate">
              Ownership-wise Outstanding Report (A4 {isPortrait ? 'Portrait' : 'Landscape'} · One-Page Print View)
            </span>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 shrink-0 max-w-full">
            <div
              role="group"
              aria-label="Print Orientation"
              className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-white p-0.5 shadow-2xs"
            >
              <button
                type="button"
                aria-pressed={isPortrait}
                onClick={() => setPrintOrientation('portrait')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  isPortrait
                    ? 'bg-[#162D4C] text-white'
                    : 'text-[#334155] hover:bg-[#EFF3F7]'
                }`}
              >
                Portrait
              </button>
              <button
                type="button"
                aria-pressed={!isPortrait}
                onClick={() => setPrintOrientation('landscape')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  !isPortrait
                    ? 'bg-[#162D4C] text-white'
                    : 'text-[#334155] hover:bg-[#EFF3F7]'
                }`}
              >
                Landscape
              </button>
            </div>
            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={exportingImage}
              className="flex items-center gap-2 rounded-lg bg-[#536B4D] px-3.5 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {exportingImage ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ImageIcon className="h-4 w-4" />
              )}
              <span>{exportingImage ? 'Downloading Image…' : 'Download in Image'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrintClick}
              className="flex items-center gap-2 rounded-lg bg-[#162D4C] px-4 py-2 text-xs md:text-sm font-medium text-white shadow-xs hover:bg-[#0F1F36] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print / Download PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-2 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {exportFeedback && (
          <div
            className={`invoice-print-controls shrink-0 px-6 py-2 text-xs font-semibold border-b ${
              exportFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {exportFeedback.message}
          </div>
        )}

        {/* Printable A4 Sheet Body (Adapts between Portrait & Landscape) */}
        <div className="ownership-pdf-modal-scroll p-4 md:p-6 overflow-auto flex-1 print:block print:p-0 print:overflow-visible">
          <div
            className={`mx-auto ${
              isPortrait ? 'w-[740px]' : 'w-[1060px]'
            } print:w-full print:mx-0`}
          >
            <div
              ref={sheetRef}
              data-orientation={printOrientation}
              className={`${
                isPortrait
                  ? 'ownership-outstanding-portrait-sheet max-w-[740px]'
                  : 'ownership-outstanding-landscape-sheet max-w-[1060px]'
              } font-accounting-print ${printZoomClass} w-full bg-white text-[#1E293B] border border-[#CBD5E1] p-5 shadow-xs space-y-2.5 print:max-w-none print:border-0 print:p-0 print:shadow-none print:space-y-1.5`}
            >
            {/* 2-Column Accounting Header */}
            <div className="flex items-end justify-between border-b-[1.5px] border-[#162D4C] pb-1.5 gap-4">
              <div className="min-w-0">
                <h1 className="text-[17px] font-bold uppercase tracking-tight text-[#162D4C] leading-tight">
                  {societyName || '[Society Name]'}
                </h1>
                {societyAddress && (
                  <p className="mt-0.5 text-[9px] text-[#475569] leading-snug">
                    {societyAddress}
                  </p>
                )}
              </div>
              <div className="text-right shrink-0">
                <div className="text-[15px] font-bold uppercase leading-[1.12] tracking-tight text-[#162D4C]">
                  OWNERSHIP-WISE
                  <br />
                  OUTSTANDING REPORT
                </div>
                <p className="mt-0.5 text-[9px] text-[#475569]">
                  Report Date: {formatDateDisplay(printedDate)}
                </p>
              </div>
            </div>

            {/* 4 Summary Cards Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-2">
              <div className="rounded-[2px] bg-[#EFF3F7] border border-[#CBD5E1] px-2.5 py-1.5">
                <span className="block text-[7.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  PURPOSES
                </span>
                <strong className="block text-[13px] font-bold text-[#0F172A] tabular-nums leading-tight mt-0.5">
                  {effectivePurposeGroups.length}
                </strong>
              </div>
              <div className="rounded-[2px] bg-[#EFF3F7] border border-[#CBD5E1] px-2.5 py-1.5">
                <span className="block text-[7.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  FLOORS
                </span>
                <strong className="block text-[13px] font-bold text-[#0F172A] tabular-nums leading-tight mt-0.5">
                  {uniqueFloorKeys.size}
                </strong>
              </div>
              <div className="rounded-[2px] bg-[#EFF3F7] border border-[#CBD5E1] px-2.5 py-1.5">
                <span className="block text-[7.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  OWNERSHIPS
                </span>
                <strong className="block text-[13px] font-bold text-[#0F172A] tabular-nums leading-tight mt-0.5">
                  {ownershipCount}
                </strong>
              </div>
              <div className="rounded-[2px] bg-[#EFF3F7] border border-[#CBD5E1] px-2.5 py-1.5">
                <span className="block text-[7.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                  TOTAL DUE
                </span>
                <strong className="block text-[13.5px] font-bold text-[#B91C1C] tabular-nums leading-tight mt-0.5">
                  {formatINR(totalOutstanding)}
                </strong>
              </div>
            </div>

            {unlinkedInvoiceCount > 0 && (
              <div className="rounded-[2px] border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-[8.5px] text-[#334155]">
                Note: {unlinkedInvoiceCount} unlinked legacy invoice(s) have no Ownership_ID assigned.
              </div>
            )}

            {/* Purpose Summary & Floor-wise Summary Strip */}
            {(effectivePurposeGroups.length > 0 || floorSummaryRows.length > 0) && (
              <div
                className={`rounded-[2px] border border-[#CBD5E1] bg-[#F8FAFC] grid text-[8.5px] break-inside-avoid ${
                  isPortrait
                    ? 'grid-cols-1 divide-y divide-[#CBD5E1]'
                    : 'grid-cols-1 sm:grid-cols-[1.05fr_1fr] print:grid-cols-[1.05fr_1fr]'
                }`}
              >
                {/* Left / Top Section: PURPOSE SUMMARY */}
                <div
                  className={`px-2.5 py-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 ${
                    isPortrait ? '' : 'sm:border-r print:border-r border-[#CBD5E1]'
                  }`}
                >
                  <span className="font-bold uppercase tracking-wide text-[#475569] mr-1">
                    PURPOSE SUMMARY
                  </span>
                  {effectivePurposeGroups.map((pGrp, idx) => (
                    <React.Fragment key={pGrp.purposeKey}>
                      {idx > 0 && <span className="text-[#94A3B8] px-0.5">|</span>}
                      <span className="text-[#334155]">
                        {pGrp.purposeLabel}:{' '}
                        <strong className="font-bold text-[#B91C1C] tabular-nums">
                          {formatINR(pGrp.totalOutstanding)}
                        </strong>{' '}
                        <span className="text-[#475569]">({pGrp.ownershipCount})</span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>

                {/* Right / Bottom Section: FLOOR-WISE SUMMARY */}
                <div
                  data-testid="ownership-print-floor-summary"
                  className="px-2.5 py-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5"
                >
                  <span className="font-bold uppercase tracking-wide text-[#475569] mr-0.5">
                    FLOOR-WISE SUMMARY
                  </span>
                  {floorSummaryRows.map((fs) => (
                    <span key={fs.floorKey} className="text-[#334155] whitespace-nowrap">
                      {fs.floorLabel}:{' '}
                      <strong className="font-bold text-[#B91C1C] tabular-nums">
                        {formatINR(fs.totalOutstanding)}
                      </strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Ownership Details Table (6-column Traditional Accounting Format) */}
            {effectivePurposeGroups.length === 0 ? (
              <div className="rounded-[2px] border border-[#CBD5E1] p-6 text-center text-xs text-[#64748B]">
                No outstanding ownership dues found.
              </div>
            ) : (
              <div className="ownership-table-wrap overflow-hidden print:overflow-visible">
                <table className={`ownership-outstanding-print-table w-full table-fixed text-left border-collapse ${tableText}`}>
                  <thead className="bg-[#E9EFF5] text-[#162D4C] border-t border-b border-[#CBD5E1]">
                    <tr>
                      <th className={`${cellPad} ${isPortrait ? 'w-[10%]' : 'w-[9%]'} text-left font-bold whitespace-nowrap`}>
                        Ownership ID
                      </th>
                      <th className={`${cellPad} ${isPortrait ? 'w-[8%]' : 'w-[7%]'} text-center font-bold whitespace-nowrap`}>
                        Flat No.
                      </th>
                      <th className={`${cellPad} ${isPortrait ? 'w-[26%]' : 'w-[28%]'} text-left font-bold`}>
                        Owner
                      </th>
                      <th className={`${cellPad} ${isPortrait ? 'w-[21%]' : 'w-[22%]'} text-left font-bold whitespace-nowrap`}>
                        Ownership Period
                      </th>
                      <th className={`${cellPad} w-[13%] text-center font-bold leading-tight`}>
                        Last Payment Date
                      </th>
                      <th className={`${cellPad} ${isPortrait ? 'w-[12%]' : 'w-[11%]'} text-right font-bold whitespace-nowrap`}>
                        Outstanding
                      </th>
                      <th className={`${cellPad} w-[10%] text-right font-bold whitespace-nowrap`}>
                        Due Month
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {effectivePurposeGroups.map((pGrp, pIdx) => {
                      const isElectricitySection =
                        pGrp.purposeKey.includes('electric') || (!pGrp.purposeKey.includes('maintenance') && pIdx % 2 === 1);
                      const purposeHeaderBg = isElectricitySection ? 'bg-[#162D4C]' : 'bg-[#2D5F5D]';
                      const rawToKey = extractBillPeriodMonthKey(pGrp.lastInvoicePeriodTo || pGrp.lastInvoicePeriod);
                      const rawFromKey = extractBillPeriodMonthKey(pGrp.lastInvoicePeriodFrom) || rawToKey;
                      const formattedFrom = rawFromKey ? formatMonthYearQuoteDisplay(rawFromKey, '') : '';
                      const formattedTo = (rawToKey || rawFromKey) ? formatMonthYearQuoteDisplay(rawToKey || rawFromKey, '') : '';
                      const formattedLastInvoicePeriod =
                        formattedFrom && formattedTo
                          ? `${formattedFrom} to ${formattedTo}`
                          : formattedTo || formattedFrom;
                      return (
                        <React.Fragment key={pGrp.purposeKey}>
                          {pIdx > 0 && (
                            <tr aria-hidden="true" className="border-0 bg-white">
                              <td colSpan={7} className="h-2 border-0 bg-white p-0" />
                            </tr>
                          )}
                          {/* Full-width Purpose Section Header */}
                          <tr
                            data-testid={`ownership-purpose-header-${pGrp.purposeKey}`}
                            className={`ownership-purpose-header-row ${purposeHeaderBg} text-white`}
                          >
                            <td colSpan={7} className={`${cellPad} py-1.5 font-bold`}>
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  PURPOSE {pGrp.purposeLabel.toUpperCase()} — Below details are for {pGrp.purposeLabel} dues only (
                                  {pGrp.ownershipCount} ownership{pGrp.ownershipCount === 1 ? '' : 's'})
                                </span>
                                {formattedLastInvoicePeriod && (
                                  <span className="whitespace-nowrap font-semibold">
                                    Last Invoice Period: {formattedLastInvoicePeriod}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>

                          {pGrp.floorGroups.map((grp) => (
                            <React.Fragment key={`${pGrp.purposeKey}-${grp.floorKey}`}>
                              {/* Floor Group Header Row */}
                              <tr className="ownership-group-header-row bg-[#F4EFE4] border-t border-b border-[#E2DCD0]">
                                <td colSpan={7} className={`${cellPad} py-1 font-bold text-[#1E293B]`}>
                                  {grp.floorLabel} ({grp.ownershipCount} ownership{grp.ownershipCount === 1 ? '' : 's'})
                                </td>
                              </tr>

                              {/* Floor Rows */}
                              {grp.rows.map((r: any, idx: number) => (
                                <tr
                                  key={`${pGrp.purposeKey}-${r.Ownership_ID}-${r.PropertyID}-${idx}`}
                                  className="bg-white border-b border-[#E2E8F0] break-inside-avoid"
                                >
                                  <td className={`${dataRowCellPad} text-left text-[#475569] whitespace-nowrap`}>
                                    {r.Ownership_ID}
                                  </td>
                                  <td className={`${dataRowCellPad} text-center font-bold text-[#0F172A] whitespace-nowrap`}>
                                    {r.Flat_No || '—'}
                                  </td>
                                  <td className={`${dataRowCellPad} text-left font-bold text-[#0F172A] break-words`}>
                                    {r.Owner_Name || r.OwnerID || '—'}
                                  </td>
                                  <td className={`${dataRowCellPad} text-left text-[#475569] whitespace-nowrap`}>
                                    {formatMonthYearQuoteDisplay(r.Ownership_Start_Date, '—')} to{' '}
                                    {formatMonthYearQuoteDisplay(r.Ownership_End_Date, 'Current')}
                                  </td>
                                  <td className={`${dataRowCellPad} text-center text-[#475569] whitespace-nowrap tabular-nums`}>
                                    {formatDateDisplay(r.Last_Payment_Date ?? r.lastPaymentDate ?? r.last_payment_date, '—')}
                                  </td>
                                  <td className={`${dataRowCellPad} text-right font-bold text-[#B91C1C] whitespace-nowrap tabular-nums`}>
                                    {formatINR(r.Outstanding)}
                                  </td>
                                  <td className={`${dataRowCellPad} text-right text-[#334155] whitespace-nowrap tabular-nums`}>
                                    {formatDueMonthsLabel(r.Due_Months, 'en')}
                                  </td>
                                </tr>
                              ))}
                            </React.Fragment>
                          ))}

                          {/* Purpose Subtotal Row */}
                          <tr className="bg-[#DFECEB] border-t border-b border-[#CBD5E1] font-bold text-[#0F172A] break-inside-avoid">
                            <td colSpan={5} className={`${cellPad} py-1.5 text-right`}>
                              {pGrp.purposeLabel} Subtotal ({pGrp.ownershipCount} ownership
                              {pGrp.ownershipCount === 1 ? '' : 's'})
                            </td>
                            <td className={`${cellPad} py-1.5 text-right font-bold text-[#B91C1C] whitespace-nowrap tabular-nums`}>
                              {formatINR(pGrp.totalOutstanding)}
                            </td>
                            <td className={cellPad}></td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Full-Width Grand Total Row */}
            <div className="bg-[#E9EFF5] border-t-2 border-[#162D4C] border-b border-[#CBD5E1] px-2.5 py-1.5 flex items-center justify-between text-[9.5px] font-bold text-[#162D4C] break-inside-avoid">
              <span className="uppercase tracking-wide">
                GRAND TOTAL ({effectivePurposeGroups.length} PURPOSE{effectivePurposeGroups.length === 1 ? '' : 'S'} ·{' '}
                {ownershipCount} OWNERSHIP{ownershipCount === 1 ? '' : 'S'})
              </span>
              <span className="text-right font-bold text-[#B91C1C] tabular-nums">
                {formatINR(totalOutstanding)}
              </span>
            </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
