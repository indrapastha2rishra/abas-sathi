/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import { translateStatus, tx } from '../../utils/i18n';
import {
  buildResidentStatementLedger,
  summarizeResidentPortalData,
  toResidentStatementCsv,
} from '../../utils/residentPortalHelpers';
import { resolveActiveFinancialYearOption } from '../../utils/registerPeriodFilter';
import {
  linkBillAllocationsWithReceipts,
  linkPaymentHistoryWithAllocations,
} from '../../utils/paymentHistoryLinker';
import { BarChart3, Download, Printer, RefreshCw, FileText, CreditCard, Home, Wrench, Bell } from 'lucide-react';

const money = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

type ReportSection = 'statement' | 'bills' | 'payments' | 'flat' | 'requests';

export const ResidentReportsView: React.FC = () => {
  const {
    language,
    currentUser,
    residentProperty,
    residentOwnershipId,
    invoices,
    receipts,
    billAllocations,
    activityRequests,
    ownerships,
    owners,
    tenants,
    propertyUtilities,
    notices,
    gallery,
    galleryPhotos,
    financialYears,
    activeFinancialYear,
    residentFinancialSummary,
    setPreviewInvoice,
    setPreviewReceipt,
    refreshActiveData,
    isRefreshingData,
  } = useApp();

  const [section, setSection] = useState<ReportSection>('statement');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const effectiveOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;
  const residentActiveFy = useMemo(
    () => resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear),
    [financialYears, activeFinancialYear]
  );

  const summary = useMemo(
    () =>
      summarizeResidentPortalData({
        property: residentProperty,
        ownershipId: effectiveOwnershipId,
        userId: currentUser.UserID,
        invoices,
        receipts,
        billAllocations,
        activityRequests,
        ownerships,
        owners,
        tenants,
        propertyUtilities,
        notices,
        gallery,
        galleryPhotos,
        activeFy: residentActiveFy,
        residentFinancialSummary,
        unpaidPreviousFyInvoices: residentFinancialSummary?.unpaidPreviousFyInvoices,
      }),
    [
      residentProperty,
      effectiveOwnershipId,
      currentUser.UserID,
      invoices,
      receipts,
      billAllocations,
      activityRequests,
      ownerships,
      owners,
      tenants,
      propertyUtilities,
      notices,
      gallery,
      galleryPhotos,
      residentActiveFy,
      residentFinancialSummary,
    ]
  );

  const ledger = useMemo(
    () =>
      buildResidentStatementLedger(summary.billMetrics, summary.sortedReceipts, {
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        previousBalanceOpening: summary.previousFyOpeningUnpaid,
      }),
    [summary.billMetrics, summary.sortedReceipts, summary.previousFyOpeningUnpaid, fromDate, toDate]
  );

  const mergedInvoicesForLinking = useMemo(
    () => [...summary.billMetrics, ...(summary.unpaidPreviousFyInvoices || [])],
    [summary.billMetrics, summary.unpaidPreviousFyInvoices]
  );

  const linkedHistory = useMemo(
    () =>
      linkPaymentHistoryWithAllocations({
        receipts: summary.sortedReceipts,
        billAllocations: summary.myAllocations,
        invoices: mergedInvoicesForLinking,
        properties: residentProperty ? [residentProperty] : [],
        owners,
        ownerships,
      }),
    [summary.sortedReceipts, summary.myAllocations, mergedInvoicesForLinking, residentProperty, owners, ownerships]
  );

  const linkedBillAllocations = useMemo(
    () =>
      linkBillAllocationsWithReceipts({
        receipts: summary.sortedReceipts,
        billAllocations: summary.myAllocations,
        invoices: mergedInvoicesForLinking,
        properties: residentProperty ? [residentProperty] : [],
        owners,
        ownerships,
      }),
    [summary.sortedReceipts, summary.myAllocations, mergedInvoicesForLinking, residentProperty, owners, ownerships]
  );

  const handleExportCsv = () => {
    const csv = toResidentStatementCsv(ledger.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `statement-${residentProperty?.Flat_No || residentProperty?.PropertyID || 'flat'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-[#E8E1D4] pb-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#536B4D]" />
            {tx(language, 'My Reports & Statement', 'আমার রিপোর্ট ও হিসাব বিবরণী')}
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            {tx(
              language,
              `Scoped statement of account, confirmed payment adjustments, property & utility records for Flat ${residentProperty?.Flat_No || '—'}`,
              `ফ্ল্যাট ${residentProperty?.Flat_No || '—'}-এর হিসাব বিবরণী, নিশ্চিতকৃত পেমেন্ট সমন্বয়, সম্পত্তি ও ইউটিলিটি রেকর্ড`
            )}
            {summary.currentOwnership?.Ownership_ID ? ` (${summary.currentOwnership.Ownership_ID})` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => void refreshActiveData()}
            disabled={isRefreshingData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
            <span>{isRefreshingData ? tx(language, 'Syncing…', 'সিঙ্ক হচ্ছে…') : tx(language, 'Sync', 'সিঙ্ক')}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#F7F4EC] cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-[#536B4D]" />
            <span>{tx(language, 'Export CSV', 'CSV ডাউনলোড')}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3F523A] cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{tx(language, 'Print', 'প্রিন্ট')}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
          <div className="text-xs text-gray-500">{tx(language, 'Total Billed', 'মোট বিল')}</div>
          <div className="mt-1 text-lg font-bold text-[#29352D]">{money(summary.totalBilled)}</div>
          <div className="mt-0.5 text-[11px] text-gray-500">{summary.billMetrics.length} {tx(language, 'invoice(s)', 'টি ইনভয়েস')}</div>
        </div>
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
          <div className="text-xs text-gray-500">{tx(language, 'Confirmed Received', 'নিশ্চিতকৃত প্রাপ্তি')}</div>
          <div className="mt-1 text-lg font-bold text-emerald-700">{money(summary.confirmedReceivedTotal)}</div>
          <div className="mt-0.5 text-[11px] text-gray-500">{summary.confirmedReceiptsCount} {tx(language, 'receipt(s)', 'টি রসিদ')}</div>
        </div>
        <div className="rounded-2xl border border-red-100 bg-white p-4">
          <div className="text-xs text-gray-500">{tx(language, 'Total Outstanding Dues', 'সর্বমোট বকেয়া পাওনা')}</div>
          <div className="mt-1 text-lg font-bold text-red-700">{money(summary.totalOutstanding)}</div>
          <div className="mt-0.5 text-[11px] text-gray-500">{summary.unpaidOrPartialCount} {tx(language, 'open bill(s)', 'টি বকেয়া বিল')}</div>
          {summary.previousFyOutstanding > 0 && (
            <div className="mt-0.5 text-[10px] text-gray-500">
              {tx(language, 'Prev FY', 'পূর্ববর্তী')}: {money(summary.previousFyOutstanding)} + {tx(language, 'Current FY', 'চলতি')}: {money(summary.currentFyOutstanding)}
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
          <div className="text-xs text-gray-500">{tx(language, 'Advance Credit', 'অগ্রিম স্থিতি')}</div>
          <div className="mt-1 text-lg font-bold text-[#536B4D]">{money(summary.advanceCreditTotal)}</div>
          <div className="mt-0.5 text-[11px] text-gray-500">{tx(language, 'Unallocated balance', 'অসমন্বিত স্থিতি')}</div>
        </div>
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
          <div className="text-xs text-gray-500">{tx(language, 'Service Requests', 'সার্ভিস রিকোয়েস্ট')}</div>
          <div className="mt-1 text-lg font-bold text-[#29352D]">{summary.sortedRequests.length}</div>
          <div className="mt-0.5 text-[11px] text-gray-500">{summary.openReqCount} {tx(language, 'open', 'টি চলমান')}</div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-[#F7F4EC] p-1.5 rounded-xl border border-[#E8E1D4] no-print">
        {[
          { id: 'statement', label: tx(language, 'Statement of Account', 'হিসাব বিবরণী (Statement)'), icon: FileText },
          { id: 'bills', label: `${tx(language, 'Bills & Allocations', 'বিল ও সমন্বয়')} (${summary.billMetrics.length})`, icon: FileText },
          { id: 'payments', label: `${tx(language, 'Payment History', 'পেমেন্টের ইতিহাস')} (${summary.sortedReceipts.length})`, icon: CreditCard },
          { id: 'flat', label: tx(language, 'Flat, Ownership & Utilities', 'ফ্ল্যাট, মালিকানা ও ইউটিলিটি'), icon: Home },
          { id: 'requests', label: `${tx(language, 'Requests & Notices', 'রিকোয়েস্ট ও নোটিশ')} (${summary.sortedRequests.length}/${summary.activeNotices.length})`, icon: Bell },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as ReportSection)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                section === tab.id ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Section 1: Statement of Account */}
      {section === 'statement' && (
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div>
              <h2 className="font-bold text-sm text-[#29352D]">{tx(language, 'Statement of Account Ledger', 'হিসাব বিবরণী খতিয়ান (Ledger)')}</h2>
              <p className="text-xs text-gray-500">
                {tx(language, 'Chronological billing and confirmed payment entries with running balance', 'ধারাবাহিক বিল ও নিশ্চিতকৃত পেমেন্টের হিসাব এবং চলমান জের')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs no-print">
              <label className="flex items-center gap-1 text-gray-600">
                {tx(language, 'From:', 'শুরু:')}
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2 py-1 text-xs"
                />
              </label>
              <label className="flex items-center gap-1 text-gray-600">
                {tx(language, 'To:', 'শেষ:')}
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2 py-1 text-xs"
                />
              </label>
              {(fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => { setFromDate(''); setToDate(''); }}
                  className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                >
                  {tx(language, 'Reset', 'রিসেট')}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-[#F7F4EC] p-3 rounded-xl border border-[#E8E1D4]">
            <div><span className="text-gray-500 block">{tx(language, 'Opening Balance', 'প্রারম্ভিক জের')}</span><strong className="text-[#29352D]">{money(ledger.openingBalance)}</strong></div>
            <div><span className="text-gray-500 block">{tx(language, 'Period Billed (Debit)', 'নির্বাচিত সময়ের বিল (ডেবিট)')}</span><strong className="text-[#29352D]">{money(ledger.periodDebit)}</strong></div>
            <div><span className="text-gray-500 block">{tx(language, 'Confirmed Paid (Credit)', 'নিশ্চিতকৃত পরিশোধ (ক্রেডিট)')}</span><strong className="text-emerald-700">{money(ledger.periodCredit)}</strong></div>
            <div><span className="text-gray-500 block">{tx(language, 'Net Closing Balance', 'নিট সমাপনী জের')}</span><strong className={ledger.closingBalance > 0 ? 'text-red-700' : 'text-emerald-700'}>{money(ledger.closingBalance)}</strong></div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">{tx(language, 'Date', 'তারিখ')}</th>
                  <th className="px-3 py-2.5 font-semibold">{tx(language, 'Reference No', 'রেফারেন্স নং')}</th>
                  <th className="px-3 py-2.5 font-semibold">{tx(language, 'Type', 'ধরন')}</th>
                  <th className="px-3 py-2.5 font-semibold">{tx(language, 'Particulars', 'বিবরণ')}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{tx(language, 'Billed (₹)', 'বিল (₹)')}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{tx(language, 'Paid (₹)', 'পরিশোধিত (₹)')}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{tx(language, 'Balance (₹)', 'জের (₹)')}</th>
                  <th className="px-3 py-2.5 font-semibold text-center">{tx(language, 'Status', 'স্ট্যাটাস')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {ledger.rows.map((row, idx) => (
                  <tr key={`${row.id || 'row'}-${idx}`} className="hover:bg-neutral-50">
                    <td className="px-3 py-2.5 text-gray-600">{formatDateDisplay(row.date, '—')}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#29352D]">{row.refNo}</td>
                    <td className="px-3 py-2.5">{row.entryType}</td>
                    <td className="px-3 py-2.5 text-gray-700">{row.description}</td>
                    <td className="px-3 py-2.5 text-right">{row.debit > 0 ? money(row.debit) : '—'}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">{row.credit > 0 ? money(row.credit) : '—'}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-[#29352D]">{money(row.runningBalance)}</td>
                    <td className="px-3 py-2.5 text-center">{translateStatus(row.status, language)}</td>
                  </tr>
                ))}
                {ledger.rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-gray-500 italic">
                      {tx(language, 'No statement entries found in the selected period.', 'নির্বাচিত সময়কালে কোনো বিবরণী এন্ট্রি পাওয়া যায়নি।')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Section 2: Bills & Allocations */}
      {section === 'bills' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-3">
            <h2 className="font-bold text-sm text-[#29352D]">{tx(language, 'My Invoice Summary (Confirmed Allocations Only)', 'আমার ইনভয়েস সারাংশ (শুধুমাত্র নিশ্চিতকৃত সমন্বয়)')}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-3 py-2.5">{tx(language, 'Invoice', 'ইনভয়েস')}</th>
                    <th className="px-3 py-2.5">{tx(language, 'Purpose', 'উদ্দেশ্য')}</th>
                    <th className="px-3 py-2.5">{tx(language, 'Period', 'সময়কাল')}</th>
                    <th className="px-3 py-2.5">{tx(language, 'Due Date', 'শেষ তারিখ')}</th>
                    <th className="px-3 py-2.5 text-right">{tx(language, 'Net Amount', 'নিট পরিমাণ')}</th>
                    <th className="px-3 py-2.5 text-right">{tx(language, 'Paid', 'পরিশোধিত')}</th>
                    <th className="px-3 py-2.5 text-right">{tx(language, 'Due', 'বকেয়া')}</th>
                    <th className="px-3 py-2.5 text-center">{tx(language, 'Status', 'স্ট্যাটাস')}</th>
                    <th className="px-3 py-2.5 text-right">{tx(language, 'Action', 'কার্যক্রম')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {summary.billMetrics.map((i, idx) => (
                    <tr key={`${i.InvoiceID || i.Invoice_Number || 'inv'}-${idx}`}>
                      <td className="px-3 py-2.5 font-bold text-[#29352D]">{i.Invoice_Number || i.InvoiceID}</td>
                      <td className="px-3 py-2.5">{i.Purpose}</td>
                      <td className="px-3 py-2.5 text-gray-500">{formatDateDisplay(i.Bill_Period_From, '—')} – {formatDateDisplay(i.Bill_Period_To, '—')}</td>
                      <td className="px-3 py-2.5 text-gray-500">{formatDateDisplay(i.Due_Date, '—')}</td>
                      <td className="px-3 py-2.5 text-right font-semibold">{money(Number(i.Net_Charge_Amount || 0))}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700">{money(Number(i.Paid_Amount || 0))}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-red-700">{money(Number(i.Outstanding_Amount || 0))}</td>
                      <td className="px-3 py-2.5 text-center">{translateStatus(i.Invoice_Status, language)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setPreviewInvoice(i as any)}
                          className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                        >
                          {tx(language, 'View Bill', 'বিল দেখুন')}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {summary.billMetrics.length === 0 && (
                    <tr><td colSpan={9} className="px-3 py-6 text-center text-gray-500 italic">{tx(language, 'No invoice records found.', 'কোনো ইনভয়েস রেকর্ড পাওয়া যায়নি।')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="font-bold text-sm text-[#29352D]">{tx(language, 'Bill-wise Allocation Details', 'বিল অনুযায়ী সমন্বয়ের বিবরণ')}</h2>
              <span className="text-[11px] text-gray-500">
                {tx(language, 'Linked from Bill Wise Details & Fund Inflow Register', 'বিল অনুযায়ী বিবরণ ও ফান্ড ইনফ্লো রেজিস্টারের সাথে যুক্ত')} ({linkedBillAllocations.length})
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F4EC] text-[#29352D]">
                  <tr>
                    <th className="px-3 py-2">{tx(language, 'Allocation ID', 'সমন্বয় আইডি')}</th>
                    <th className="px-3 py-2">{tx(language, 'Receipt / Txn', 'রসিদ / লেনদেন')}</th>
                    <th className="px-3 py-2">{tx(language, 'Invoice No', 'ইনভয়েস নং')}</th>
                    <th className="px-3 py-2">{tx(language, 'Date', 'তারিখ')}</th>
                    <th className="px-3 py-2 text-right">{tx(language, 'Invoice Amt', 'ইনভয়েস মূল্য')}</th>
                    <th className="px-3 py-2 text-right">{tx(language, 'Allocated', 'সমন্বিত')}</th>
                    <th className="px-3 py-2 text-right">{tx(language, 'Balance After', 'পরবর্তী জের')}</th>
                    <th className="px-3 py-2 text-right no-print">{tx(language, 'Action', 'কার্যক্রম')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {linkedBillAllocations.map((a) => (
                    <tr key={a.allocationId || `${a.transactionId}-${a.invoiceId}`}>
                      <td className="px-3 py-2 font-mono text-gray-500">{a.allocationId}</td>
                      <td className="px-3 py-2 font-mono text-[#536B4D]">
                        {a.receiptNumber || a.transactionId || '—'}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        <div>{a.invoiceNumber}</div>
                        {a.invoicePurpose && <div className="text-[10px] font-normal text-gray-500">{a.invoicePurpose}</div>}
                      </td>
                      <td className="px-3 py-2 text-gray-500">{formatDateDisplay(a.allocationDate, '—')}</td>
                      <td className="px-3 py-2 text-right">{money(a.invoiceAmount)}</td>
                      <td className="px-3 py-2 text-right text-emerald-700 font-bold">{money(a.allocatedAmount)}</td>
                      <td className="px-3 py-2 text-right">{money(a.outstandingAfter)}</td>
                      <td className="px-3 py-2 text-right no-print">
                        {a.receipt && a.receiptNumber ? (
                          <button
                            type="button"
                            onClick={() => setPreviewReceipt(a.receipt!)}
                            className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            {tx(language, 'View Receipt', 'রসিদ দেখুন')}
                          </button>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {linkedBillAllocations.length === 0 && (
                    <tr><td colSpan={8} className="px-3 py-4 text-center text-gray-500 italic">{tx(language, 'No bill-wise allocations on record.', 'কোনো বিল সমন্বয়ের রেকর্ড নেই।')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Section 3: Payment History */}
      {section === 'payments' && (
        <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm text-[#29352D]">{tx(language, 'My Payment History', 'আমার পেমেন্টের ইতিহাস')}</h2>
              <p className="text-xs text-gray-500">
                {tx(language, 'Reconciled across Fund Inflow Register & Bill Wise Details', 'ফান্ড ইনফ্লো রেজিস্টার ও বিল অনুযায়ী বিবরণের সাথে সমন্বিত')} ({linkedHistory.summary.totalReceiptsCount} {tx(language, 'receipt(s)', 'টি রসিদ')}, {linkedHistory.summary.linkedAllocationsCount} {tx(language, 'bill adjustment(s)', 'টি বিল সমন্বয়')})
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-3 py-2.5">{tx(language, 'Receipt / Txn', 'রসিদ / লেনদেন')}</th>
                  <th className="px-3 py-2.5">{tx(language, 'Date', 'তারিখ')}</th>
                  <th className="px-3 py-2.5">{tx(language, 'Mode & Reference', 'মাধ্যম ও রেফারেন্স')}</th>
                  <th className="px-3 py-2.5 text-right">{tx(language, 'Received', 'প্রাপ্তি')}</th>
                  <th className="px-3 py-2.5 text-right">{tx(language, 'Allocated', 'সমন্বিত')}</th>
                  <th className="px-3 py-2.5 text-right">{tx(language, 'Unallocated', 'অসমন্বিত')}</th>
                  <th className="px-3 py-2.5">{tx(language, 'Adjusted Bills (Bill Wise Details)', 'সমন্বিত বিল (বিল অনুযায়ী বিবরণ)')}</th>
                  <th className="px-3 py-2.5 text-center">{tx(language, 'Status', 'স্ট্যাটাস')}</th>
                  <th className="px-3 py-2.5 text-right no-print">{tx(language, 'Action', 'কার্যক্রম')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {linkedHistory.entries.map((entry) => {
                  const r = entry.receipt;
                  return (
                    <tr key={entry.transactionId || entry.receiptNumber} className="align-top hover:bg-neutral-50/70">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-[#29352D]">{entry.receiptNumber || entry.transactionId}</div>
                        {entry.receiptNumber && entry.transactionId && (
                          <div className="text-[10px] font-mono text-gray-500">{entry.transactionId}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-gray-500 whitespace-nowrap">{formatDateDisplay(entry.dateOfReceived, '—')}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {entry.receivedMode || '—'} · {entry.receivedReference || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold">{money(entry.receivedAmount)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-700">{money(entry.allocatedAmount)}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-amber-700">{money(entry.unallocatedAmount)}</td>
                      <td className="px-3 py-2.5">
                        {entry.linkedAllocations.length > 0 ? (
                          <div className="space-y-1">
                            {entry.linkedAllocations.map((alloc) => (
                              <div
                                key={alloc.allocationId || `${alloc.transactionId}-${alloc.invoiceId}`}
                                className="rounded-md border border-[#E8E1D4] bg-[#F7F4EC]/70 px-2 py-1 text-[11px]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[#29352D]">{alloc.invoiceNumber}</span>
                                  <span className="font-bold text-emerald-700">{money(alloc.allocatedAmount)}</span>
                                </div>
                                <div className="text-[10px] text-gray-500 flex flex-wrap gap-x-2">
                                  <span>{alloc.allocationId}</span>
                                  {alloc.invoicePurpose && <span>· {alloc.invoicePurpose}</span>}
                                  <span>· {formatDateDisplay(alloc.allocationDate, '—')}</span>
                                  <span>· {tx(language, 'Bal After:', 'পরবর্তী জের:')} {money(alloc.outstandingAfter)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : entry.isConfirmed && entry.unallocatedAmount > 0 ? (
                          <span className="text-[11px] text-amber-700 font-medium">{tx(language, 'Unallocated Advance', 'অসমন্বিত অগ্রিম')}</span>
                        ) : (
                          <span className="text-[11px] text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">{translateStatus(entry.status, language)}</td>
                      <td className="px-3 py-2.5 text-right no-print">
                        {entry.isConfirmed && entry.receiptNumber ? (
                          <button
                            type="button"
                            onClick={() => setPreviewReceipt(r)}
                            className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            {tx(language, 'View Receipt', 'রসিদ দেখুন')}
                          </button>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {linkedHistory.entries.length === 0 && (
                  <tr><td colSpan={9} className="px-3 py-6 text-center text-gray-500 italic">{tx(language, 'No payment records found.', 'কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।')}</td></tr>
                )}
              </tbody>
              {linkedHistory.entries.length > 0 && (
                <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] font-bold text-[#29352D]">
                  <tr>
                    <td colSpan={3} className="px-3 py-2.5">{tx(language, 'Confirmed Totals', 'নিশ্চিতকৃত মোট')}</td>
                    <td className="px-3 py-2.5 text-right">{money(linkedHistory.summary.confirmedReceivedTotal)}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700">{money(linkedHistory.summary.allocatedTotal)}</td>
                    <td className="px-3 py-2.5 text-right text-amber-700">{money(linkedHistory.summary.unallocatedTotal)}</td>
                    <td colSpan={3} className="px-3 py-2.5 text-[11px] font-normal text-gray-600">
                      {linkedHistory.summary.confirmedCount} {tx(language, 'confirmed', 'টি নিশ্চিতকৃত')} · {linkedHistory.summary.pendingCount} {tx(language, 'pending', 'টি অপেক্ষমাণ')}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      )}

      {/* Section 4: Flat, Ownership & Utilities */}
      {section === 'flat' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-2 text-xs">
            <h2 className="font-bold text-sm text-[#29352D] border-b border-[#E8E1D4] pb-2">{tx(language, 'Property & Ownership Record', 'ফ্ল্যাট ও মালিকানার রেকর্ড')}</h2>
            <p><strong>{tx(language, 'Flat:', 'ফ্ল্যাট:')}</strong> {residentProperty?.Flat_No || '—'} ({residentProperty?.Block_Tower || '—'}, {tx(language, 'Floor', 'তলা')} {residentProperty?.Floor_No ?? '—'})</p>
            <p><strong>{tx(language, 'Configuration:', 'ধরন:')}</strong> {residentProperty?.Property_Type || '—'} · <strong>{tx(language, 'Occupancy:', 'বসবাস:')}</strong> {translateStatus(residentProperty?.Occupancy_Status || '—', language)}</p>
            <p><strong>{tx(language, 'Areas (Sq.Ft):', 'আয়তন (Sq.Ft):')}</strong> {tx(language, 'Carpet', 'কার্পেট')} {residentProperty?.Carpet_Area ?? '—'} · {tx(language, 'Structural', 'স্ট্রাকচারাল')} {residentProperty?.Structural_Area ?? '—'} · {tx(language, 'Super Built-up', 'সুপার বিল্ট-আপ')} {residentProperty?.Super_Built_up_Area ?? '—'}</p>
            <p><strong>{tx(language, 'Owner:', 'মালিক:')}</strong> {summary.currentOwner?.Owner_Name || currentUser.Full_Name || '—'} ({summary.currentOwner?.Mobile_No || currentUser.Mobile_No || '—'})</p>
            <p><strong>{tx(language, 'Current Ownership:', 'বর্তমান মালিকানা:')}</strong> {summary.currentOwnership?.Ownership_ID || effectiveOwnershipId || '—'} ({tx(language, 'Deed:', 'দলিল:')} {summary.currentOwnership?.Deed_No || '—'})</p>
            {summary.activeTenants.length > 0 && (
              <div className="pt-2 border-t border-[#E8E1D4]">
                <strong className="block mb-1">{tx(language, 'Active Tenant(s):', 'সক্রিয় ভাড়াটিয়া:')}</strong>
                {summary.activeTenants.map((t) => (
                  <p key={t.Tenant_ID}>{t.Tenant_Name} · {t.Mobile_No || '—'} ({translateStatus(t.Status, language)})</p>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-2 text-xs">
            <h2 className="font-bold text-sm text-[#29352D] border-b border-[#E8E1D4] pb-2">{tx(language, 'Registered Utilities', 'নিবন্ধিত ইউটিলিটি সংযোগ')}</h2>
            {summary.activeUtilities.map((u) => (
              <div key={u.Utility_ID} className="border-b border-[#E8E1D4]/70 py-2">
                <strong>{u.Utility_Type}</strong> · <span className="text-gray-600">{translateStatus(u.Status || 'Active', language)}</span>
                <div className="text-gray-500">{tx(language, 'Consumer ID:', 'কনজিউমার আইডি:')} {u.Consumer_ID || '—'} · {tx(language, 'Meter:', 'মিটার:')} {u.Meter_No || '—'}</div>
              </div>
            ))}
            {summary.activeUtilities.length === 0 && (
              <p className="text-gray-500 italic">{tx(language, 'No utility records linked to this property.', 'এই ফ্ল্যাটের সাথে কোনো ইউটিলিটি রেকর্ড যুক্ত নেই।')}</p>
            )}
          </section>
        </div>
      )}

      {/* Section 5: Requests & Notices */}
      {section === 'requests' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-2">
            <h2 className="font-bold text-sm text-[#29352D] flex items-center gap-1.5">
              <Wrench className="h-4 w-4 text-[#536B4D]" />
              {tx(language, 'My Activity Requests', 'আমার সার্ভিস রিকোয়েস্ট')} ({summary.sortedRequests.length})
            </h2>
            {summary.sortedRequests.map((r) => (
              <div key={r.Request_ID} className="border-b border-[#E8E1D4]/70 py-2 text-xs">
                <div className="flex justify-between">
                  <strong>{r.Request_Number || r.Request_ID} · {r.Subject || r.Request_Category}</strong>
                  <span className="font-semibold text-[#536B4D]">{translateStatus(r.Request_Status, language)}</span>
                </div>
                <div className="text-gray-500">{formatDateDisplay(r.Request_Date, '—')} · {tx(language, 'Priority:', 'অগ্রাধিকার:')} {translateStatus(r.Priority, language)}</div>
              </div>
            ))}
            {summary.sortedRequests.length === 0 && <p className="text-xs text-gray-500 italic">{tx(language, 'No requests found.', 'কোনো রিকোয়েস্ট পাওয়া যায়নি।')}</p>}
          </section>

          <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-2">
            <h2 className="font-bold text-sm text-[#29352D] flex items-center gap-1.5">
              <Bell className="h-4 w-4 text-[#536B4D]" />
              {tx(language, 'Active Notices', 'সক্রিয় নোটিশ')} ({summary.activeNotices.length}) & {tx(language, 'Gallery', 'গ্যালারি')} ({summary.activeGalleryEvents.length})
            </h2>
            {summary.activeNotices.slice(0, 10).map((n) => (
              <div key={n.Notice_ID} className="border-b border-[#E8E1D4]/70 py-2 text-xs">
                <strong>{n.Notice_Title}</strong>
                <div className="text-gray-500">{formatDateDisplay(n.Publish_Date, '—')} · {n.Notice_Category}</div>
              </div>
            ))}
            {summary.activeNotices.length === 0 && <p className="text-xs text-gray-500 italic">{tx(language, 'No active notices right now.', 'বর্তমানে কোনো সক্রিয় নোটিশ নেই।')}</p>}
          </section>
        </div>
      )}
    </div>
  );
};
