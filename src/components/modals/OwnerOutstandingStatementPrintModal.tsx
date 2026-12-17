/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, Image as ImageIcon, Loader2, Printer, X } from 'lucide-react';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  OwnerOutstandingStatementPrintData,
  toReportAmount,
} from '../../utils/reportHelpers';
import {
  exportReportPagesAsPng,
  formatStatementBillingPeriod,
  paginateOwnerStatementBlocks,
} from '../../utils/ownerStatementImageExport';

interface OwnerOutstandingStatementPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  statementData: OwnerOutstandingStatementPrintData;
  fyLabel: string;
  printedDate: string;
  societyName: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
}

const formatINR = (val: unknown) =>
  `₹${toReportAmount(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const OwnerOutstandingStatementPrintModal: React.FC<
  OwnerOutstandingStatementPrintModalProps
> = ({
  isOpen,
  onClose,
  statementData,
  fyLabel,
  printedDate,
  societyName,
  societyAddress,
  societyRegistrationNo,
}) => {
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [exportingPng, setExportingPng] = useState(false);
  const [pngMode, setPngMode] = useState<'combined' | 'separate'>('combined');
  const [fitPreview, setFitPreview] = useState(false);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [exportFeedback, setExportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const pages = useMemo(
    () => paginateOwnerStatementBlocks(statementData.blocks || []),
    [statementData.blocks]
  );

  useEffect(() => {
    if (!isOpen) return;
    setExportFeedback(null);
    const onResize = () => setViewportWidth(window.innerWidth);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const previewScale = fitPreview && viewportWidth < 860 ? Math.max(0.4, (viewportWidth - 48) / 794) : 1;

  const handlePreviewReport = () => {
    setFitPreview((prev) => !prev);
    previewContainerRef.current?.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  const handleSaveAsImage = async () => {
    const validPages = pageRefs.current
      .slice(0, pages.length)
      .filter((el): el is HTMLDivElement => Boolean(el));
    if (validPages.length === 0) return;

    setExportingPng(true);
    setExportFeedback(null);
    try {
      const ownerSlug = statementData.selectedOwnerName
        ? `_${statementData.selectedOwnerName.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}`
        : '';
      const dateSlug = String(printedDate || '').replace(/[^0-9-]/g, '') || 'statement';
      const result = await exportReportPagesAsPng({
        pageElements: validPages,
        fileBaseName: `ABAS_SATHI_Ownership_Outstanding_Statement${ownerSlug}_${dateSlug}`,
        mode: pngMode,
        pixelRatio: 2,
      });
      setExportFeedback({
        type: 'success',
        message:
          result.downloadedCount > 1
            ? `Saved ${result.downloadedCount} high-resolution PNG pages.`
            : 'Saved high-resolution PNG image successfully.',
      });
    } catch (err: any) {
      setExportFeedback({
        type: 'error',
        message: err?.message || 'Unable to generate PNG image. Please try again.',
      });
    } finally {
      setExportingPng(false);
    }
  };

  const handlePrintReport = () => {
    window.print();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-outstanding-statement-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="invoice-print-overlay owner-outstanding-statement-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-4 overflow-y-auto backdrop-blur-xs print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="relative w-full max-w-6xl max-h-[94vh] flex flex-col rounded-2xl bg-[#F7F4EC] shadow-2xl overflow-hidden border border-[#E8E1D4] print:block print:h-auto print:max-h-none print:bg-white print:shadow-none print:border-none print:overflow-visible">
        {/* Controls Bar (Screen Only) */}
        <div className="invoice-print-controls shrink-0 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E8E1D4] bg-[#F7F4EC] px-4 sm:px-6 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-3 w-3 rounded-full bg-[#162D4C] shrink-0" />
            <div className="min-w-0">
              <h2
                id="owner-outstanding-statement-modal-title"
                className="font-bold text-[#162D4C] text-sm sm:text-base truncate"
              >
                Print View / Save as Image
              </h2>
              <p className="text-[11px] text-[#475569] truncate">
                OWNERSHIP-WISE OUTSTANDING STATEMENT · {pages.length} Page{pages.length === 1 ? '' : 's'}
                {statementData.selectedOwnerName ? ` · ${statementData.selectedOwnerName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pages.length > 1 && (
              <div
                role="group"
                aria-label="PNG Export Format"
                className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-white p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setPngMode('combined')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                    pngMode === 'combined'
                      ? 'bg-[#162D4C] text-white'
                      : 'text-[#334155] hover:bg-[#EFF3F7]'
                  }`}
                >
                  Combined PNG
                </button>
                <button
                  type="button"
                  onClick={() => setPngMode('separate')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                    pngMode === 'separate'
                      ? 'bg-[#162D4C] text-white'
                      : 'text-[#334155] hover:bg-[#EFF3F7]'
                  }`}
                >
                  Per Page PNG
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handlePreviewReport}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                fitPreview
                  ? 'border-[#536B4D] bg-[#536B4D]/10 text-[#3F523A]'
                  : 'border-[#CBD5E1] bg-white text-[#1E293B] hover:bg-[#EFF3F7]'
              }`}
            >
              <Eye className="h-4 w-4" />
              <span>Preview Report</span>
            </button>

            <button
              type="button"
              onClick={handleSaveAsImage}
              disabled={exportingPng}
              className="flex items-center gap-1.5 rounded-lg bg-[#536B4D] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white shadow-xs hover:bg-[#3F523A] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {exportingPng ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ImageIcon className="h-4 w-4" />
              )}
              <span>{exportingPng ? 'Saving PNG…' : 'Save as Image (PNG)'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintReport}
              className="flex items-center gap-1.5 rounded-lg bg-[#162D4C] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white shadow-xs hover:bg-[#0F1F36] transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print Report</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#334155] hover:bg-[#E8E1D4]/60 transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
              <span>Close</span>
            </button>
          </div>
        </div>

        {exportFeedback && (
          <div
            className={`invoice-print-controls shrink-0 px-4 sm:px-6 py-2 text-xs font-semibold border-b ${
              exportFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-red-50 text-red-700 border-red-200'
            }`}
          >
            {exportFeedback.message}
          </div>
        )}

        {/* Dedicated Report-Print Container (Scrollable A4 Preview on Desktop, Tablet & Mobile) */}
        <div
          ref={previewContainerRef}
          className="owner-outstanding-statement-scroll flex-1 overflow-auto p-3 sm:p-6 bg-[#E5E9EF] print:p-0 print:bg-white print:overflow-visible"
        >
          <div
            data-testid="owner-statement-report-print-container"
            className="mx-auto flex flex-col items-center gap-5 print:block print:gap-0"
            style={
              previewScale < 1
                ? {
                    transform: `scale(${previewScale})`,
                    transformOrigin: 'top left',
                    width: `${794}px`,
                  }
                : undefined
            }
          >
            {pages.map((page, pageIdx) => (
              <div
                key={`page-${page.pageNumber}`}
                ref={(el) => {
                  pageRefs.current[pageIdx] = el;
                }}
                data-testid={`owner-statement-page-${page.pageNumber}`}
                className={`owner-outstanding-statement-page font-accounting-print w-[794px] min-h-[1080px] bg-white text-[#1E293B] border border-[#CBD5E1] shadow-sm px-8 py-7 flex flex-col justify-between print:w-full print:min-h-0 print:border-0 print:shadow-none print:px-0 print:py-0 ${
                  pageIdx < pages.length - 1 ? 'print:break-after-page' : ''
                }`}
              >
                <div className="space-y-4">
                  {/* Report Header */}
                  {page.pageNumber === 1 ? (
                    <header className="border-b-2 border-[#162D4C] pb-3">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold tracking-wider text-[#536B4D] uppercase">
                            ABAS SATHI (আবাসসাথী)
                          </p>
                          <h1 className="mt-0.5 text-[19px] font-bold uppercase tracking-tight text-[#162D4C] leading-tight">
                            {societyName || '[Society Name]'}
                          </h1>
                          {(societyAddress || societyRegistrationNo) && (
                            <p className="mt-0.5 text-[10px] text-[#475569] leading-snug">
                              {societyAddress && <span>{societyAddress}</span>}
                              {societyAddress && societyRegistrationNo && <span> · </span>}
                              {societyRegistrationNo && (
                                <span>
                                  <strong>Reg. No.:</strong> {societyRegistrationNo}
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-[14px] font-bold uppercase tracking-tight text-[#162D4C] leading-tight">
                            OWNERSHIP-WISE OUTSTANDING STATEMENT
                          </p>
                          <div className="mt-1.5 space-y-0.5 text-[10.5px] text-[#334155]">
                            <p>
                              <span className="font-semibold text-[#475569]">Financial Year:</span>{' '}
                              <span className="font-bold text-[#0F172A]">{fyLabel}</span>
                            </p>
                            <p>
                              <span className="font-semibold text-[#475569]">Report Generation Date:</span>{' '}
                              <span className="font-bold text-[#0F172A]">
                                {formatDateDisplay(printedDate)}
                              </span>
                            </p>
                            {statementData.selectedOwnerName && (
                              <p>
                                <span className="font-semibold text-[#475569]">Selected Owner Name:</span>{' '}
                                <span className="font-bold text-[#162D4C]">
                                  {statementData.selectedOwnerName}
                                </span>
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </header>
                  ) : (
                    <header className="border-b border-[#162D4C] pb-2 flex items-center justify-between gap-4 text-[10.5px]">
                      <div>
                        <span className="font-bold text-[#536B4D]">ABAS SATHI (আবাসসাথী)</span>
                        <span className="mx-1.5 text-[#94A3B8]">·</span>
                        <span className="font-bold text-[#162D4C] uppercase">{societyName}</span>
                      </div>
                      <div className="text-right text-[#334155]">
                        <span className="font-bold text-[#162D4C]">
                          OWNERSHIP-WISE OUTSTANDING STATEMENT
                        </span>
                        <span className="mx-1.5 text-[#94A3B8]">·</span>
                        <span>{fyLabel}</span>
                        {statementData.selectedOwnerName && (
                          <>
                            <span className="mx-1.5 text-[#94A3B8]">·</span>
                            <span className="font-semibold">{statementData.selectedOwnerName}</span>
                          </>
                        )}
                      </div>
                    </header>
                  )}

                  {/* Summary Cards on Page 1 */}
                  {page.pageNumber === 1 && (
                    <div className="grid grid-cols-5 gap-2">
                      <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-2">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-[#64748B]">
                          Ownerships
                        </span>
                        <strong className="block text-[14px] font-bold text-[#0F172A] tabular-nums mt-0.5">
                          {statementData.totals.ownershipCount}
                        </strong>
                      </div>
                      <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-2">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-[#64748B]">
                          Pending Invoices
                        </span>
                        <strong className="block text-[14px] font-bold text-[#0F172A] tabular-nums mt-0.5">
                          {statementData.totals.invoiceCount}
                        </strong>
                      </div>
                      <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-2 text-right">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-[#64748B]">
                          Total Invoice
                        </span>
                        <strong className="block text-[13px] font-bold text-[#0F172A] tabular-nums mt-0.5">
                          {formatINR(statementData.totals.totalInvoiceAmount)}
                        </strong>
                      </div>
                      <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-2 text-right">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-[#64748B]">
                          Total Paid
                        </span>
                        <strong className="block text-[13px] font-bold text-[#047857] tabular-nums mt-0.5">
                          {formatINR(statementData.totals.totalPaidAmount)}
                        </strong>
                      </div>
                      <div className="rounded border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-2 text-right">
                        <span className="block text-[9px] font-bold uppercase tracking-wider text-[#991B1B]">
                          Total Outstanding
                        </span>
                        <strong className="block text-[13.5px] font-bold text-[#B91C1C] tabular-nums mt-0.5">
                          {formatINR(statementData.totals.totalOutstandingAmount)}
                        </strong>
                      </div>
                    </div>
                  )}

                  {/* Ownership Blocks & Invoice-wise Details */}
                  {page.chunks.length === 0 ? (
                    <div className="rounded border border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center text-xs text-[#64748B]">
                      No outstanding ownership dues found for the selected criteria.
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      {page.chunks.map((chunk, chunkIdx) => {
                        const { block } = chunk;
                        return (
                          <section
                            key={`${block.Ownership_ID}-${block.PropertyID}-${chunkIdx}`}
                            className="rounded border border-[#CBD5E1] overflow-hidden bg-white"
                          >
                            {/* Ownership Metadata Header */}
                            <div className="bg-[#EFF3F7] border-b border-[#CBD5E1] px-3 py-2 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                                  <span>
                                    <span className="text-[#475569] font-semibold">Owner Name:</span>{' '}
                                    <strong className="text-[#0F172A]">{block.Owner_Name}</strong>
                                  </span>
                                  <span>
                                    <span className="text-[#475569] font-semibold">Flat Number:</span>{' '}
                                    <strong className="text-[#162D4C]">{block.Flat_No || '—'}</strong>
                                  </span>
                                  <span>
                                    <span className="text-[#475569] font-semibold">Ownership ID:</span>{' '}
                                    <strong className="text-[#0F172A]">
                                      {block.Ownership_ID}
                                      {chunk.isContinuation ? ' (Cont.)' : ''}
                                    </strong>
                                  </span>
                                </div>
                                <span className="inline-block rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[9.5px] font-bold text-[#334155]">
                                  {block.Ownership_Status || 'Current'}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#334155]">
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                                  <span>
                                    <span className="font-semibold text-[#475569]">
                                      Ownership Start Date:
                                    </span>{' '}
                                    {formatDateDisplay(block.Ownership_Start_Date, '—')}
                                  </span>
                                  <span>
                                    <span className="font-semibold text-[#475569]">
                                      Ownership End Date:
                                    </span>{' '}
                                    {block.Ownership_End_Date
                                      ? formatDateDisplay(block.Ownership_End_Date)
                                      : 'Current / Active'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                                  <span>
                                    <span className="text-[#475569] font-semibold">Total Invoice:</span>{' '}
                                    <strong className="text-[#0F172A]">
                                      {formatINR(block.Total_Invoice_Amount)}
                                    </strong>
                                  </span>
                                  <span>
                                    <span className="text-[#475569] font-semibold">Total Paid:</span>{' '}
                                    <strong className="text-[#047857]">
                                      {formatINR(block.Total_Paid_Amount)}
                                    </strong>
                                  </span>
                                  <span>
                                    <span className="text-[#991B1B] font-semibold">Total Outstanding:</span>{' '}
                                    <strong className="text-[#B91C1C]">
                                      {formatINR(block.Total_Outstanding_Amount)}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Invoice-wise Outstanding Details Table */}
                            {chunk.invoices.length > 0 && (
                              <table className="w-full table-fixed border-collapse text-[10px]">
                                <thead>
                                  <tr className="bg-[#162D4C] text-white">
                                    <th className="px-2 py-1.5 text-left font-semibold w-[17%] border-r border-[#2B466D]">
                                      Invoice Number
                                    </th>
                                    <th className="px-2 py-1.5 text-left font-semibold w-[12%] border-r border-[#2B466D]">
                                      Billing Date
                                    </th>
                                    <th className="px-2 py-1.5 text-left font-semibold w-[22%] border-r border-[#2B466D]">
                                      Billing Period
                                    </th>
                                    <th className="px-2 py-1.5 text-left font-semibold w-[16%] border-r border-[#2B466D]">
                                      Purpose
                                    </th>
                                    <th className="px-2 py-1.5 text-right font-semibold w-[11%] border-r border-[#2B466D]">
                                      Invoice Amt
                                    </th>
                                    <th className="px-2 py-1.5 text-right font-semibold w-[11%] border-r border-[#2B466D]">
                                      Paid Amt
                                    </th>
                                    <th className="px-2 py-1.5 text-right font-semibold w-[11%]">
                                      Outstanding
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {chunk.invoices.map((inv, rowIdx) => (
                                    <tr
                                      key={`${inv.InvoiceID || inv.Invoice_Number}-${rowIdx}`}
                                      className={`border-t border-[#E2E8F0] ${
                                        rowIdx % 2 === 1 ? 'bg-[#F8FAFC]' : 'bg-white'
                                      }`}
                                    >
                                      <td className="px-2 py-1.5 text-left font-medium text-[#0F172A] break-words border-r border-[#E2E8F0]">
                                        {inv.Invoice_Number}
                                      </td>
                                      <td className="px-2 py-1.5 text-left text-[#334155] whitespace-nowrap border-r border-[#E2E8F0]">
                                        {formatDateDisplay(inv.Billing_Date, '—')}
                                      </td>
                                      <td className="px-2 py-1.5 text-left text-[#334155] break-words border-r border-[#E2E8F0]">
                                        {formatStatementBillingPeriod(
                                          inv.Bill_Period_From,
                                          inv.Bill_Period_To
                                        )}
                                      </td>
                                      <td className="px-2 py-1.5 text-left text-[#334155] break-words border-r border-[#E2E8F0]">
                                        {inv.Purpose}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-[#0F172A] tabular-nums whitespace-nowrap border-r border-[#E2E8F0]">
                                        {formatINR(inv.Invoice_Amount)}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-[#047857] tabular-nums whitespace-nowrap border-r border-[#E2E8F0]">
                                        {formatINR(inv.Paid_Amount)}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-bold text-[#B91C1C] tabular-nums whitespace-nowrap">
                                        {formatINR(inv.Outstanding_Amount)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                                {chunk.isFinalChunkOfBlock && (
                                  <tfoot>
                                    <tr className="bg-[#EFF3F7] border-t border-[#94A3B8] font-bold text-[#0F172A]">
                                      <td colSpan={4} className="px-2 py-1.5 text-right">
                                        Ownership Total ({block.Ownership_ID} · {block.Invoice_Count} Invoice
                                        {block.Invoice_Count === 1 ? '' : 's'})
                                      </td>
                                      <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap border-l border-[#CBD5E1]">
                                        {formatINR(block.Total_Invoice_Amount)}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-[#047857] tabular-nums whitespace-nowrap border-l border-[#CBD5E1]">
                                        {formatINR(block.Total_Paid_Amount)}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-[#B91C1C] tabular-nums whitespace-nowrap border-l border-[#CBD5E1]">
                                        {formatINR(block.Total_Outstanding_Amount)}
                                      </td>
                                    </tr>
                                  </tfoot>
                                )}
                              </table>
                            )}
                          </section>
                        );
                      })}
                    </div>
                  )}

                  {/* Grand Total Section (Final Page) */}
                  {page.showGrandTotal && statementData.blocks.length > 0 && (
                    <div className="rounded border-2 border-[#162D4C] bg-[#EFF3F7] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-bold text-[#162D4C]">
                      <span className="uppercase tracking-wide">
                        GRAND TOTAL ({statementData.totals.ownerCount} OWNER
                        {statementData.totals.ownerCount === 1 ? '' : 'S'} ·{' '}
                        {statementData.totals.ownershipCount} OWNERSHIP
                        {statementData.totals.ownershipCount === 1 ? '' : 'S'} ·{' '}
                        {statementData.totals.invoiceCount} INVOICE
                        {statementData.totals.invoiceCount === 1 ? '' : 'S'})
                      </span>
                      <div className="flex flex-wrap items-center gap-4 tabular-nums">
                        <span>
                          Total Invoice:{' '}
                          <strong className="text-[#0F172A]">
                            {formatINR(statementData.totals.totalInvoiceAmount)}
                          </strong>
                        </span>
                        <span>
                          Total Paid:{' '}
                          <strong className="text-[#047857]">
                            {formatINR(statementData.totals.totalPaidAmount)}
                          </strong>
                        </span>
                        <span>
                          Total Outstanding:{' '}
                          <strong className="text-[12.5px] text-[#B91C1C]">
                            {formatINR(statementData.totals.totalOutstandingAmount)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Page Footer with Page Numbering */}
                <footer className="mt-5 pt-2 border-t border-[#CBD5E1] flex items-center justify-between text-[9.5px] text-[#64748B]">
                  <span>
                    ABAS SATHI (আবাসসাথী) · Calculation Basis: Confirmed Bill Wise Allocations deducted from Valid Issued Invoices
                  </span>
                  <span className="font-bold text-[#334155] whitespace-nowrap">
                    Page {page.pageNumber} of {page.totalPages}
                  </span>
                </footer>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
