/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Filter,
  Loader2,
  MessageCircle,
  PlusCircle,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { WhatsAppShareModal } from '../modals/WhatsAppShareModal';
import { BatchInvoiceGenerator } from './BatchInvoiceGenerator';
import {
  BulkWhatsAppRecipientInput,
  buildInvoiceWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { generateInvoicePdfFile } from '../../utils/pdfDocumentGenerator';
import { isElectricityPurpose } from '../../utils/calculations';
import { lookupLatestElectricityReading } from '../../utils/invoiceGenerationHelpers';
import type { InvoiceRegister } from '../../types/database';
import { calculateResidentInvoiceMetrics } from '../../utils/residentBilling';
import {
  computeInvoiceOutstandingBills,
  isExcludedInvoiceStatus,
  roundMoney,
  toInvoiceAmount,
} from '../../utils/invoiceOutstanding';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  filterResidentScopedRecords,
  filterScopedAllocationsForInvoices,
  sortResidentInvoicesNewestFirst,
} from '../../utils/residentPortalHelpers';
import {
  MONTH_OPTIONS,
  buildFinancialYearOptions,
  getMonthLabel,
  matchesFinancialYearAndMonth,
  resolveActiveFinancialYearOption,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from '../../utils/registerPeriodFilter';

import { tx, translateStatus, translations } from '../../utils/i18n';

interface Props {
  initialTab?: 'register' | 'generate' | 'rates' | 'outstanding';
}

const getInvoiceOutstanding = (
  invoice: Partial<InvoiceRegister> & { Calculated_Outstanding?: number }
): number => {
  if (typeof invoice.Calculated_Outstanding === 'number' && Number.isFinite(invoice.Calculated_Outstanding)) {
    return Math.max(0, roundMoney(invoice.Calculated_Outstanding));
  }
  const rawDue = invoice.Outstanding_Amount as unknown;
  if (rawDue === '' || rawDue === null || rawDue === undefined) {
    return Math.max(0, roundMoney(toInvoiceAmount(invoice.Net_Charge_Amount) - toInvoiceAmount(invoice.Paid_Amount)));
  }
  return Math.max(0, roundMoney(toInvoiceAmount(rawDue)));
};

export const InvoicesView: React.FC<Props> = ({ initialTab = 'register' }) => {
  const {
    invoices,
    receipts,
    billAllocations,
    residentProperty,
    properties,
    owners,
    ownerships,
    rates,
    financialYears,
    activeFinancialYear,
    residentFinancialSummary,
    societySettings,
    cancelInvoice,
    setPreviewInvoice,
    activeRole,
    currentUser,
    residentOwnershipId,
    refreshActiveData,
    isRefreshingData,
    isDashboardLoading,
    dataLoadError,
    periodDataRevision,
    fetchModulePeriodPage,
    setActiveTab,
    canAccessTab,
    hasPermission,
    language,
    t,
  } = useApp();
  const effectiveResidentOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;
  const [whatsappInvoice, setWhatsappInvoice] = useState<any | null>(null);
  const [bulkWhatsappState, setBulkWhatsappState] = useState<{
    title: string;
    items: BulkWhatsAppRecipientInput[];
    previousReadingByInvoiceId?: Record<string, number | null>;
  } | null>(null);
  const [selectedRegisterInvoiceIds, setSelectedRegisterInvoiceIds] = useState<string[]>([]);
  const [cancelModalState, setCancelModalState] = useState<{
    invoice: InvoiceRegister;
    reason: string;
    error: string;
    submitting: boolean;
  } | null>(null);

  const residentSafeTab = activeRole === 'Resident' ? 'register' : initialTab;
  const [activeSubTab, setActiveSubTab] = useState<'register' | 'generate' | 'rates' | 'outstanding'>(residentSafeTab);

  useEffect(() => {
    setActiveSubTab(activeRole === 'Resident' ? 'register' : initialTab);
  }, [initialTab, activeRole]);

  const handleSelectSubTab = (nextTab: 'register' | 'generate' | 'rates' | 'outstanding') => {
    const safeTab = activeRole === 'Resident' ? 'register' : nextTab;
    setActiveSubTab(safeTab);
    if (activeRole === 'Resident') return;
    const navTabMap: Record<'register' | 'generate' | 'rates' | 'outstanding', string> = {
      generate: 'invoices_generate',
      register: 'invoices_register',
      rates: 'invoices_rates',
      outstanding: 'invoices_outstanding',
    };
    const targetNavTab = navTabMap[safeTab];
    if (canAccessTab(targetNavTab)) {
      setActiveTab(targetNavTab);
    }
  };
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Financial Year & Month filtering state for Staff Invoice Register & Resident My Bills
  const isPeriodFilteredRegister = activeSubTab === 'register';
  const isStaffInvoiceRegister = activeRole !== 'Resident' && activeSubTab === 'register';
  const fyOptions = React.useMemo(() => buildFinancialYearOptions(financialYears), [financialYears]);
  const residentActiveFyOption = React.useMemo(
    () => resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear),
    [financialYears, activeFinancialYear]
  );
  const defaultFyId = React.useMemo(() => resolveDefaultFinancialYearId(fyOptions), [fyOptions]);
  const defaultMonth = React.useMemo(
    () => (activeRole === 'Resident' ? 0 : resolveDefaultMonth()),
    [activeRole]
  );
  const [selectedFyId, setSelectedFyId] = useState<string>(() =>
    activeRole === 'Resident'
      ? resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear).fyId
      : resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears))
  );
  const [selectedMonth, setSelectedMonth] = useState<number>(() =>
    activeRole === 'Resident' ? 0 : resolveDefaultMonth()
  );
  const [registerPage, setRegisterPage] = useState<number>(1);
  const registerLimit = 50;
  const [registerInvoices, setRegisterInvoices] = useState<InvoiceRegister[]>([]);
  const [registerTotal, setRegisterTotal] = useState<number>(0);
  const [registerTotalPages, setRegisterTotalPages] = useState<number>(0);
  const [registerLoading, setRegisterLoading] = useState<boolean>(false);
  const [registerError, setRegisterError] = useState<string>('');
  const [manualReloadTick, setManualReloadTick] = useState<number>(0);
  const forceNextFetchRef = React.useRef<boolean>(false);

  useEffect(() => {
    if (activeRole === 'Resident') {
      if (selectedFyId !== residentActiveFyOption.fyId) {
        setSelectedFyId(residentActiveFyOption.fyId);
      }
      return;
    }
    if (!fyOptions.some((opt) => opt.fyId === selectedFyId)) {
      setSelectedFyId(defaultFyId);
    }
  }, [activeRole, residentActiveFyOption.fyId, fyOptions, selectedFyId, defaultFyId]);

  useEffect(() => {
    if (activeRole === 'Resident') {
      setSelectedMonth(0);
      setRegisterPage(1);
    }
  }, [activeRole]);

  const activeFyOption = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? residentActiveFyOption
        : fyOptions.find((opt) => opt.fyId === selectedFyId) || fyOptions[0],
    [activeRole, residentActiveFyOption, fyOptions, selectedFyId]
  );

  const effectivePeriodRange = React.useMemo(
    () => resolveEffectiveMonthRangeInFY(activeFyOption?.startDate || '', activeFyOption?.endDate || '', selectedMonth),
    [activeFyOption?.startDate, activeFyOption?.endDate, selectedMonth]
  );

  const activeFyIdRef = React.useRef(activeFyOption?.fyId || '');
  activeFyIdRef.current = activeFyOption?.fyId || '';

  useEffect(() => {
    if (!isPeriodFilteredRegister || !activeFyOption) return;
    let cancelled = false;
    const forceRefresh = forceNextFetchRef.current;
    forceNextFetchRef.current = false;
    setRegisterLoading(true);
    setRegisterError('');

    fetchModulePeriodPage<InvoiceRegister>({
      module: 'invoices',
      fyId: activeFyIdRef.current,
      fromDate: effectivePeriodRange.fromDate,
      toDate: effectivePeriodRange.toDate,
      month: selectedMonth,
      page: registerPage,
      limit: registerLimit,
      forceRefresh,
    })
      .then((res) => {
        if (cancelled) return;
        setRegisterInvoices(Array.isArray(res.data) ? res.data : []);
        setRegisterTotal(Number(res.pagination?.total || 0));
        setRegisterTotalPages(Number(res.pagination?.totalPages || 0));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setRegisterInvoices([]);
        setRegisterTotal(0);
        setRegisterTotalPages(0);
        setRegisterError(
          err?.message || tx(language, 'Unable to load bills for the selected period.', 'নির্বাচিত সময়কালের বিল লোড করা যায়নি।')
        );
      })
      .finally(() => {
        if (!cancelled) setRegisterLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isPeriodFilteredRegister,
    activeRole,
    residentProperty?.PropertyID,
    effectiveResidentOwnershipId,
    activeFyOption?.fyId,
    effectivePeriodRange.fromDate,
    effectivePeriodRange.toDate,
    selectedMonth,
    registerPage,
    periodDataRevision,
    manualReloadTick,
  ]);

  const handleFyChange = (nextFyId: string) => {
    setSelectedFyId(nextFyId);
    setRegisterPage(1);
  };

  const handleMonthChange = (nextMonth: number) => {
    setSelectedMonth(nextMonth);
    setRegisterPage(1);
  };

  const handleResetPeriodFilter = () => {
    setSelectedFyId(activeRole === 'Resident' ? residentActiveFyOption.fyId : defaultFyId);
    setSelectedMonth(activeRole === 'Resident' ? 0 : defaultMonth);
    setSearchTerm('');
    setStatusFilter('All');
    setRegisterPage(1);
  };

  const resolvePreviousReadingForInvoice = (inv: Partial<InvoiceRegister>): number | null => {
    if (!isElectricityPurpose(inv.Purpose)) return null;
    const rawReading = inv.Electricity_Meter_Reading;
    const currentReading =
      rawReading !== undefined && rawReading !== null && String(rawReading).trim() !== '' && Number.isFinite(Number(rawReading))
        ? roundMoney(Number(rawReading))
        : null;
    const units = Number.isFinite(Number(inv.Quantity)) ? roundMoney(Number(inv.Quantity)) : null;
    const prior = lookupLatestElectricityReading({
      propertyId: String(inv.PropertyID || ''),
      ownershipId: String(inv.Ownership_ID || ''),
      invoices: [...invoices, ...registerInvoices].filter(
        (x) =>
          String(x.InvoiceID || '') !== String(inv.InvoiceID || '') &&
          String(x.Invoice_Number || '') !== String(inv.Invoice_Number || '')
      ),
    });
    if (prior.found && prior.reading !== null) return prior.reading;
    if (currentReading !== null && units !== null && currentReading >= units) {
      return roundMoney(currentReading - units);
    }
    return null;
  };

  // Resident scope: only the authenticated flat & ownership for the Active Financial Year.
  // Payment/outstanding adjustments come strictly from confirmed Fund Inflow + Bill Wise Details.
  const residentScopedInvoices = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(
            registerInvoices,
            residentProperty?.PropertyID || currentUser.PropertyID,
            effectiveResidentOwnershipId
          ).filter((inv) =>
            matchesFinancialYearAndMonth(
              inv.Billing_Date || inv.Bill_Period_From || inv.Created_At,
              residentActiveFyOption.startDate,
              residentActiveFyOption.endDate,
              0
            )
          )
        : invoices,
    [
      activeRole,
      registerInvoices,
      residentProperty?.PropertyID,
      currentUser.PropertyID,
      effectiveResidentOwnershipId,
      residentActiveFyOption.startDate,
      residentActiveFyOption.endDate,
      invoices,
    ]
  );
  const residentScopedReceipts = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(
            receipts,
            residentProperty?.PropertyID || currentUser.PropertyID,
            effectiveResidentOwnershipId
          )
        : receipts,
    [activeRole, receipts, residentProperty?.PropertyID, currentUser.PropertyID, effectiveResidentOwnershipId]
  );
  const residentScopedAllocs = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            residentProperty?.PropertyID || currentUser.PropertyID,
            effectiveResidentOwnershipId,
            residentScopedInvoices,
            residentScopedReceipts
          )
        : billAllocations,
    [
      activeRole,
      billAllocations,
      residentProperty?.PropertyID,
      currentUser.PropertyID,
      effectiveResidentOwnershipId,
      residentScopedInvoices,
      residentScopedReceipts,
    ]
  );
  const residentMetrics = React.useMemo(
    () => sortResidentInvoicesNewestFirst(calculateResidentInvoiceMetrics(residentScopedInvoices, residentScopedReceipts, residentScopedAllocs)),
    [residentScopedInvoices, residentScopedReceipts, residentScopedAllocs]
  );
  // Staff Outstanding Bills formula: Net_Charge_Amount (Invoice_Register) - SUM(Allocated_Amount from Bill Wise Details by InvoiceID)
  const sourceStaffInvoices = isStaffInvoiceRegister ? registerInvoices : invoices;
  const staffInvoiceMetrics = React.useMemo(
    () => computeInvoiceOutstandingBills(sourceStaffInvoices, billAllocations, receipts),
    [sourceStaffInvoices, billAllocations, receipts]
  );
  const invoicesForView = activeRole === 'Resident'
    ? residentMetrics
    : staffInvoiceMetrics;
  // Filtered invoices
  const filteredInvoices = invoicesForView.filter((inv) => {
    const matchesSearch =
      String(inv.Invoice_Number || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(inv.Flat_Number || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(inv.Owner_Name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(inv.Purpose || '').toLowerCase().includes(searchTerm.toLowerCase());

    const outstandingAmount = getInvoiceOutstanding(inv as any);
    const isOutstanding = !isExcludedInvoiceStatus(inv.Invoice_Status) && outstandingAmount > 0;
    const matchesStatus = activeSubTab === 'outstanding'
      ? isOutstanding && (statusFilter === 'All' || inv.Invoice_Status === statusFilter)
      : (statusFilter === 'All' || inv.Invoice_Status === statusFilter);

    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      {/* Title & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <Receipt className="h-5 w-5 text-[#536B4D]" />
            {activeRole === 'Resident' ? t.navMyBills : t.navMaintenanceInvoices}
          </h1>
          <p className="text-xs text-gray-500">
            {activeRole === 'Resident'
              ? tx(
                  language,
                  `Live maintenance bills and confirmed payment adjustments for Flat ${residentProperty?.Flat_No || '—'}`,
                  `ফ্ল্যাট ${residentProperty?.Flat_No || '—'}-এর লাইভ রক্ষণাবেক্ষণ বিল ও নিশ্চিতকৃত পেমেন্ট সমন্বয়`
                )
              : tx(
                  language,
                  'Automated rate-based invoicing, snapshot retention, and outstanding ledger',
                  'স্বয়ংক্রিয় রেটভিত্তিক ইনভয়েস তৈরি, তথ্য সংরক্ষণ ও বকেয়া খতিয়ান'
                )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeRole === 'Resident' && (
            <button
              type="button"
              onClick={() => void refreshActiveData()}
              disabled={isRefreshingData}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
              <span>{isRefreshingData ? tx(language, 'Syncing…', 'সিঙ্ক হচ্ছে…') : tx(language, 'Sync', 'সিঙ্ক')}</span>
            </button>
          )}
          <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1 rounded-xl border border-[#E8E1D4]">
            <button
              onClick={() => handleSelectSubTab('register')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeSubTab === 'register'
                  ? 'bg-white text-[#536B4D] shadow-xs'
                  : 'text-[#29352D]/70 hover:text-[#29352D]'
              }`}
            >
              {activeRole === 'Resident'
                ? `${t.navMyBills} (${registerTotal})`
                : isStaffInvoiceRegister
                ? `${t.navInvoiceRegister} (${registerTotal})`
                : t.navInvoiceRegister}
            </button>
            {activeRole !== 'Resident' && hasPermission('Maintenance & Invoices','Can_Create') && (
              <button
                onClick={() => handleSelectSubTab('generate')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeSubTab === 'generate'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {t.navGenerateInvoice}
              </button>
            )}
            {activeRole !== 'Resident' && hasPermission('Maintenance & Invoices','Can_View') && <button
              onClick={() => handleSelectSubTab('rates')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeSubTab === 'rates'
                  ? 'bg-white text-[#536B4D] shadow-xs'
                  : 'text-[#29352D]/70 hover:text-[#29352D]'
              }`}
            >
              {t.navRateMaster}
            </button>}
            {activeRole !== 'Resident' && hasPermission('Maintenance & Invoices','Can_View') && <button
              onClick={() => handleSelectSubTab('outstanding')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeSubTab === 'outstanding'
                  ? 'bg-white text-red-700 shadow-xs'
                  : 'text-[#29352D]/70 hover:text-[#29352D]'
              }`}
            >
              {tx(language, 'Outstanding Dues', 'বকেয়া বিলসমূহ')}
            </button>}
          </div>
        </div>
      </div>

      {activeRole === 'Resident' && dataLoadError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3"
        >
          <span className="font-semibold">{dataLoadError}</span>
          <button
            type="button"
            onClick={() => void refreshActiveData()}
            disabled={isRefreshingData}
            className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800 cursor-pointer shrink-0"
          >
            {tx(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
          </button>
        </div>
      )}

      {activeRole === 'Resident' && (isDashboardLoading || registerLoading) && residentScopedInvoices.length === 0 && !dataLoadError && (
        <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white px-4 py-3 text-xs font-semibold text-[#536B4D] flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>
            {tx(
              language,
              `Loading bills for ${getMonthLabel(selectedMonth, 'en')} (FY ${activeFyOption?.label || '—'})…`,
              `${getMonthLabel(selectedMonth, 'bn')} (অর্থবছর ${activeFyOption?.label || '—'})-এর বিল লোড হচ্ছে…`
            )}
          </span>
        </div>
      )}

      {(() => {
        const periodFilterBar = isPeriodFilteredRegister ? (
          <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 flex-1">
                <div className="min-w-[170px]">
                  <label htmlFor="invoice-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                    {tx(language, 'Financial Year', 'অর্থবছর')}
                  </label>
                  <div className="relative">
                    <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                    {activeRole === 'Resident' ? (
                      <div
                        id="invoice-fy-filter"
                        data-testid="resident-active-fy-badge"
                        className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-2 text-xs font-semibold text-[#29352D]"
                      >
                        {residentActiveFyOption.label} {tx(language, '(Active FY)', '(সক্রিয় অর্থবছর)')}
                      </div>
                    ) : (
                      <select
                        id="invoice-fy-filter"
                        aria-label={tx(language, 'Financial Year', 'অর্থবছর')}
                        value={activeFyOption?.fyId || ''}
                        onChange={(e) => handleFyChange(e.target.value)}
                        className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                      >
                        {fyOptions.map((fy) => (
                          <option key={fy.fyId} value={fy.fyId}>
                            {fy.label}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="min-w-[170px]">
                  <label htmlFor="invoice-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                    {tx(language, 'Month', 'মাস')}
                  </label>
                  <select
                    id="invoice-month-filter"
                    aria-label={tx(language, 'Month', 'মাস')}
                    value={selectedMonth}
                    onChange={(e) => handleMonthChange(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                  >
                    {activeRole === 'Resident' && (
                      <option value={0}>{tx(language, 'All Months', 'সকল মাস')}</option>
                    )}
                    {MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {language === 'bn' ? m.bnLabel : m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleResetPeriodFilter}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#EFE9DC] transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#536B4D]" />
                  <span>{tx(language, 'Reset Filter', 'ফিল্টার রিসেট')}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] px-3 py-1.5 text-[#29352D] font-medium">
                  <span className="text-gray-500">{tx(language, 'Period:', 'সময়কাল:')}</span>
                  <strong className="text-[#536B4D]">{getMonthLabel(selectedMonth, language)}</strong>
                  <span className="text-gray-400">•</span>
                  <strong>{tx(language, 'FY', 'অর্থবছর')} {activeFyOption?.label || '—'}</strong>
                </span>
                {registerLoading && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#536B4D]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{tx(language, 'Loading...', 'লোড হচ্ছে...')}</span>
                  </span>
                )}
              </div>
            </div>
            {registerError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{registerError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => { forceNextFetchRef.current = true; setManualReloadTick((n) => n + 1); }}
                  className="font-semibold underline cursor-pointer shrink-0"
                >
                  {tx(language, 'Retry', 'পুনরায় চেষ্টা')}
                </button>
              </div>
            )}
          </div>
        ) : null;

        return (
          <>
            {activeRole === 'Resident' && periodFilterBar}

            {activeRole === 'Resident' && (() => {
              const totalBilled = roundMoney(residentMetrics.reduce((s, inv) => s + toInvoiceAmount(inv.Net_Charge_Amount), 0));
              const totalPaid = roundMoney(residentMetrics.reduce((s, inv) => s + toInvoiceAmount(inv.Paid_Amount), 0));
              const periodDue = roundMoney(residentMetrics.reduce((s, inv) => s + toInvoiceAmount(inv.Outstanding_Amount), 0));
              const previousFyDue = roundMoney(Math.max(0, Number(residentFinancialSummary?.previousFyOutstanding || 0)));
              const currentFyDue =
                residentFinancialSummary && selectedMonth !== 0
                  ? roundMoney(Math.max(0, Number(residentFinancialSummary.currentFyOutstanding || 0)))
                  : periodDue;
              const totalDue = roundMoney(previousFyDue + currentFyDue);
              const previousUnpaidCount = Math.max(0, Number(residentFinancialSummary?.previousFyUnpaidCount || 0));
              const unpaidCount = residentMetrics.filter((inv) => toInvoiceAmount(inv.Outstanding_Amount) > 0).length + previousUnpaidCount;
              const totalBillCount = residentMetrics.length + previousUnpaidCount;
              const canPay = (hasPermission('Pay Now', 'Can_View') && hasPermission('Pay Now', 'Can_Create')) || (hasPermission('Payments', 'Can_View') && hasPermission('Payments', 'Can_Create'));
              return (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">
                      {tx(language, `Total Billed (FY ${residentActiveFyOption.label})`, `মোট বিল (অর্থবছর ${residentActiveFyOption.label})`)}
                    </p>
                    <p className="mt-1 text-lg font-bold text-[#29352D]">₹{totalBilled.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  </div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">{tx(language, 'Paid (Confirmed)', 'পরিশোধিত (নিশ্চিতকৃত)')}</p>
                    <p className="mt-1 text-lg font-bold text-emerald-700">₹{totalPaid.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  </div>
                  <div className="rounded-2xl border border-red-100 bg-white p-4 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-gray-500">{tx(language, 'Total Outstanding Dues', 'সর্বমোট বকেয়া')}</p>
                      <p className="mt-1 text-lg font-bold text-red-700">₹{totalDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                      {previousFyDue > 0 && (
                        <p className="mt-0.5 text-[10px] text-gray-500">
                          {tx(language, 'Prev FY', 'পূর্ববর্তী অর্থবছর')}: ₹{previousFyDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })} + {tx(language, 'Current FY', 'চলতি অর্থবছর')}: ₹{currentFyDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </p>
                      )}
                    </div>
                    {canPay && totalDue > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('resident_pay')}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#C97958] px-3 py-2 text-xs font-bold text-white hover:bg-[#A95D3E] cursor-pointer shrink-0"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>{tx(language, 'Pay', 'জমা দিন')}</span>
                      </button>
                    )}
                  </div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">{tx(language, 'Unpaid / Overdue Bills', 'অপরিশোধিত / মেয়াদোত্তীর্ণ বিল')}</p>
                    <p className="mt-1 text-lg font-bold text-amber-700">
                      {unpaidCount} {tx(language, 'of', '/')} {totalBillCount}
                    </p>
                  </div>
                </div>
              );
            })()}

            {activeSubTab === 'outstanding' && (() => {
              const activeOutstanding = invoicesForView.filter((inv) => {
                const due = getInvoiceOutstanding(inv as any);
                return !isExcludedInvoiceStatus(inv.Invoice_Status) && due > 0;
              });
              const totalDue = roundMoney(activeOutstanding.reduce((sum, inv) => sum + getInvoiceOutstanding(inv as any), 0));
              const overdueCount = activeOutstanding.filter((inv) => inv.Invoice_Status === 'Overdue').length;
              return (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-red-100 bg-white p-4"><p className="text-xs text-gray-500">{t.statTotalOutstanding}</p><p className="mt-1 text-xl font-bold text-red-700">₹{totalDue.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</p></div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4"><p className="text-xs text-gray-500">{tx(language, 'Outstanding Invoices', 'বকেয়া ইনভয়েস সংখ্যা')}</p><p className="mt-1 text-xl font-bold text-[#29352D]">{activeOutstanding.length}</p></div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4"><p className="text-xs text-gray-500">{tx(language, 'Overdue Invoices', 'মেয়াদোত্তীর্ণ ইনভয়েস')}</p><p className="mt-1 text-xl font-bold text-amber-700">{overdueCount}</p></div>
                </div>
              );
            })()}

            {/* SUBTAB 1: INVOICE REGISTER & OUTSTANDING */}
            {(activeSubTab === 'register' || activeSubTab === 'outstanding') && (
              <div className="space-y-4">
                {activeRole !== 'Resident' && periodFilterBar}

          {/* Search & Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder={activeRole === 'Resident'
                  ? tx(language, 'Search invoice no or purpose...', 'ইনভয়েস নম্বর বা বিবরণ অনুসন্ধান...')
                  : tx(language, 'Search invoice no, flat no, owner...', 'ইনভয়েস নম্বর, ফ্ল্যাট বা মালিক অনুসন্ধান...')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-9 pr-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {canUseWhatsAppMessaging(activeRole) && selectedRegisterInvoiceIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const chosen = filteredInvoices.filter(
                      (inv) =>
                        inv.InvoiceID &&
                        selectedRegisterInvoiceIds.includes(inv.InvoiceID) &&
                        inv.Invoice_Status !== 'Cancelled'
                    );
                    if (!chosen.length) return;
                    const socName = societySettings.societyName || t.apartmentName;
                    const prevMap: Record<string, number | null> = {};
                    const items: BulkWhatsAppRecipientInput[] = chosen.map((inv, idx) => {
                      const contact = resolveOwnerContactForRecord(inv, owners, ownerships);
                      const prevReading = resolvePreviousReadingForInvoice(inv);
                      const id = String(inv.InvoiceID || inv.Invoice_Number || `sel-${idx}`);
                      prevMap[id] = prevReading;
                      const units =
                        isElectricityPurpose(inv.Purpose) && Number.isFinite(Number(inv.Quantity))
                          ? roundMoney(Number(inv.Quantity))
                          : null;
                      return {
                        id,
                        invoice: inv,
                        recipientName: contact.ownerName,
                        flatNo: String(inv.Flat_Number || inv.PropertyID || ''),
                        initialPhone: contact.mobileNo,
                        initialMessage: buildInvoiceWhatsAppMessage({
                          invoice: inv,
                          societyName: socName,
                          ownerName: contact.ownerName,
                          paidAmount: toInvoiceAmount(inv.Paid_Amount),
                          outstandingAmount: getInvoiceOutstanding(inv as any),
                          previousMeterReading: prevReading,
                          unitsConsumed: units,
                        }),
                        previousMeterReading: prevReading,
                      };
                    });
                    setBulkWhatsappState({
                      title: `Send Selected Invoices via WhatsApp (${items.length})`,
                      items,
                      previousReadingByInvoiceId: prevMap,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs cursor-pointer"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>{tx(language, `Send Selected via WhatsApp (${selectedRegisterInvoiceIds.length})`, `নির্বাচিতগুলো WhatsApp-এ পাঠান (${selectedRegisterInvoiceIds.length})`)}</span>
                </button>
              )}
              <Filter className="h-4 w-4 text-gray-400" />
              <select
                aria-label={tx(language, 'Status Filter', 'স্ট্যাটাস ফিল্টার')}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
              >
                <option value="All">{tx(language, 'All Statuses', 'সকল স্ট্যাটাস')}</option>
                <option value="Paid">{t.statusPaid}</option>
                <option value="Unpaid">{t.statusUnpaid}</option>
                <option value="Partially Paid">{t.statusPartiallyPaid}</option>
                <option value="Overdue">{t.statusOverdue}</option>
                <option value="Pending Verification">{t.statusPendingVerification}</option>
              </select>
            </div>
          </div>

          {/* Invoices Table */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    {canUseWhatsAppMessaging(activeRole) && (
                      <th className="px-3 py-3 font-semibold w-8">
                        <input
                          type="checkbox"
                          aria-label={tx(language, 'Select all active invoices on page', 'পৃষ্ঠার সকল সক্রিয় ইনভয়েস নির্বাচন করুন')}
                          checked={
                            filteredInvoices.some((inv) => inv.InvoiceID && inv.Invoice_Status !== 'Cancelled') &&
                            filteredInvoices
                              .filter((inv) => inv.InvoiceID && inv.Invoice_Status !== 'Cancelled')
                              .every((inv) => selectedRegisterInvoiceIds.includes(inv.InvoiceID!))
                          }
                          onChange={(e) => {
                            const activeIds = filteredInvoices
                              .filter((inv) => inv.InvoiceID && inv.Invoice_Status !== 'Cancelled')
                              .map((inv) => inv.InvoiceID!);
                            if (e.target.checked) {
                              setSelectedRegisterInvoiceIds((prev) =>
                                Array.from(new Set([...prev, ...activeIds]))
                              );
                            } else {
                              setSelectedRegisterInvoiceIds((prev) =>
                                prev.filter((id) => !activeIds.includes(id))
                              );
                            }
                          }}
                          className="h-3.5 w-3.5 accent-white cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Invoice No', 'ইনভয়েস নম্বর')}</th>
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">{tx(language, 'Flat No', 'ফ্ল্যাট')}</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">{tx(language, 'Owner Name', 'মালিকের নাম')}</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">{tx(language, 'Ownership ID', 'মালিকানা আইডি')}</th>}
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Purpose', 'উদ্দেশ্য')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Billing Date', 'বিলের তারিখ')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Billing Period', 'বিলের সময়কাল')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Due Date', 'শেষ তারিখ')}</th>
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Basic Charge', 'মূল চার্জ')}</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Late Fee', 'বিলম্ব ফি')}</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Discount', 'ছাড় / রাউন্ড-অফ')}</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Adjustment', 'সমন্বয়')}</th>}
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Net Charge', 'মোট বিল')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Paid', 'পরিশোধিত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Due', 'বকেয়া')}</th>
                    <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Actions', 'কার্যক্রম')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {filteredInvoices.map((inv, idx) => (
                    <tr key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`} className="hover:bg-neutral-50 transition-colors">
                      {canUseWhatsAppMessaging(activeRole) && (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select invoice ${inv.Invoice_Number}`}
                            disabled={!inv.InvoiceID || inv.Invoice_Status === 'Cancelled'}
                            checked={Boolean(inv.InvoiceID && selectedRegisterInvoiceIds.includes(inv.InvoiceID))}
                            onChange={(e) => {
                              if (!inv.InvoiceID) return;
                              setSelectedRegisterInvoiceIds((prev) =>
                                e.target.checked
                                  ? prev.includes(inv.InvoiceID!)
                                    ? prev
                                    : [...prev, inv.InvoiceID!]
                                  : prev.filter((id) => id !== inv.InvoiceID)
                              );
                            }}
                            className="h-3.5 w-3.5 accent-[#536B4D] cursor-pointer disabled:opacity-40"
                          />
                        </td>
                      )}
                      <td className="px-4 py-3 font-bold text-[#29352D]">{inv.Invoice_Number}</td>
                      {activeRole !== 'Resident' && <td className="px-4 py-3 font-bold text-[#536B4D]">{inv.Flat_Number}</td>}
                      {activeRole !== 'Resident' && <td className="px-4 py-3 font-medium">{inv.Owner_Name || '—'}</td>}
                      {activeRole !== 'Resident' && <td className="px-4 py-3 font-mono text-gray-500">{inv.Ownership_ID || '—'}</td>}
                      <td className="px-4 py-3 text-gray-600">{inv.Purpose}</td>
                      <td className="px-4 py-3 text-gray-500">{formatDateDisplay(inv.Billing_Date, '—')}</td>
                      <td className="px-4 py-3 text-gray-500">{formatDateDisplay(inv.Bill_Period_From, '—')} to {formatDateDisplay(inv.Bill_Period_To, '—')}</td>
                      <td className="px-4 py-3 text-gray-500">{formatDateDisplay(inv.Due_Date, '—')}</td>
                      {activeRole !== 'Resident' && <td className="px-4 py-3 text-right">₹{toInvoiceAmount(inv.Charge_Amount).toFixed(2)}</td>}
                      {activeRole !== 'Resident' && <td className="px-4 py-3 text-right">₹{toInvoiceAmount(inv.Late_Fee).toFixed(2)}</td>}
                      {activeRole !== 'Resident' && (
                        <td className="px-4 py-3 text-right">
                          {(() => {
                            const discAmt = toInvoiceAmount(inv.Discount_Amount);
                            return discAmt < 0 ? `-₹${Math.abs(discAmt).toFixed(2)}` : `₹${discAmt.toFixed(2)}`;
                          })()}
                        </td>
                      )}
                      {activeRole !== 'Resident' && <td className="px-4 py-3 text-right">₹{toInvoiceAmount(inv.Adjustment_Amount).toFixed(2)}</td>}
                      <td className="px-4 py-3 text-right font-bold text-[#29352D]">₹{toInvoiceAmount(inv.Net_Charge_Amount).toFixed(2)}</td>
                      <td className="px-4 py-3 text-right text-emerald-700 font-medium">₹{toInvoiceAmount(inv.Paid_Amount).toFixed(2)}</td>
                      <td className="px-4 py-3 text-right font-bold text-red-700">₹{getInvoiceOutstanding(inv as any).toFixed(2)}</td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            inv.Invoice_Status === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : inv.Invoice_Status === 'Overdue'
                              ? 'bg-red-100 text-red-800'
                              : inv.Invoice_Status === 'Pending Verification'
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {translateStatus(inv.Invoice_Status, language)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-3">
                          <button onClick={() => setPreviewInvoice(inv as any)} className="flex items-center gap-1 text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer">
                            <Printer className="h-3.5 w-3.5" /><span>{tx(language, 'View', 'দেখুন')}</span>
                          </button>
                          {canUseWhatsAppMessaging(activeRole) && inv.Invoice_Status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => setWhatsappInvoice(inv)}
                              title={tx(language, 'Send Invoice via WhatsApp', 'WhatsApp-এ ইনভয়েস পাঠান')}
                              className="flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              <span>WhatsApp</span>
                            </button>
                          )}
                          {activeRole==='Admin'&&hasPermission('Maintenance & Invoices','Can_Delete')&&inv.Invoice_Status!=='Cancelled'&&Number(inv.Paid_Amount||0)===0&&inv.InvoiceID&&<button type="button" onClick={()=>setCancelModalState({invoice:inv as any,reason:'',error:'',submitting:false})} className="text-xs font-semibold text-red-700 hover:underline cursor-pointer">{t.actionCancel}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {isPeriodFilteredRegister && registerLoading && filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={activeRole === 'Resident' ? 10 : 18} className="p-8 text-center text-[#536B4D]">
                        <div className="inline-flex items-center gap-2 font-medium">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>
                            {tx(
                              language,
                              `Loading ${activeRole === 'Resident' ? 'bills' : 'invoices'} for ${getMonthLabel(selectedMonth, 'en')} (FY ${activeFyOption?.label || '—'})...`,
                              `${getMonthLabel(selectedMonth, 'bn')} (অর্থবছর ${activeFyOption?.label || '—'})-এর ${activeRole === 'Resident' ? 'বিল' : 'ইনভয়েস'} লোড হচ্ছে...`
                            )}
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!(isPeriodFilteredRegister && registerLoading) && filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={activeRole === 'Resident' ? 10 : 18} className="p-8 text-center text-gray-500 italic">
                        {isPeriodFilteredRegister
                          ? (activeRole === 'Resident'
                              ? (residentMetrics.length === 0
                                  ? tx(
                                      language,
                                      `No bills found for ${getMonthLabel(selectedMonth, 'en')} (FY ${activeFyOption?.label || '—'}).`,
                                      `${getMonthLabel(selectedMonth, 'bn')} (অর্থবছর ${activeFyOption?.label || '—'})-এর কোনো বিল পাওয়া যায়নি।`
                                    )
                                  : tx(
                                      language,
                                      'No bills found for the selected period matching your search or status filter.',
                                      'নির্বাচিত সময়কালে আপনার অনুসন্ধান বা স্ট্যাটাস অনুযায়ী কোনো বিল পাওয়া যায়নি।'
                                    ))
                              : (registerInvoices.length === 0
                                  ? tx(language, 'No records found for the selected period', 'নির্বাচিত সময়কালের কোনো তথ্য পাওয়া যায়নি')
                                  : tx(
                                      language,
                                      'No records found for the selected period matching your search or status filter.',
                                      'নির্বাচিত সময়কালে আপনার অনুসন্ধান বা স্ট্যাটাস অনুযায়ী কোনো তথ্য পাওয়া যায়নি।'
                                    )))
                          : tx(language, 'No invoices found matching criteria.', 'শর্ত অনুযায়ী কোনো ইনভয়েস পাওয়া যায়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {isPeriodFilteredRegister && registerTotal > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-[#E8E1D4] bg-[#F7F4EC] text-xs text-[#29352D]">
                <span>
                  {tx(
                    language,
                    `Showing ${(registerPage - 1) * registerLimit + 1}–${Math.min(registerPage * registerLimit, registerTotal)} of ${registerTotal} records for ${getMonthLabel(selectedMonth, 'en')} (FY ${activeFyOption?.label || '—'})`,
                    `${getMonthLabel(selectedMonth, 'bn')} (অর্থবছর ${activeFyOption?.label || '—'})-এর মোট ${registerTotal}টি তথ্যের মধ্যে ${(registerPage - 1) * registerLimit + 1}–${Math.min(registerPage * registerLimit, registerTotal)} দেখানো হচ্ছে`
                  )}
                </span>
                {registerTotalPages > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={registerPage <= 1 || registerLoading}
                      onClick={() => setRegisterPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1 font-semibold text-[#29352D] hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>{tx(language, 'Prev', 'পূর্ববর্তী')}</span>
                    </button>
                    <span className="font-semibold">
                      {tx(language, `Page ${registerPage} of ${registerTotalPages}`, `পৃষ্ঠা ${registerPage} / ${registerTotalPages}`)}
                    </span>
                    <button
                      type="button"
                      disabled={registerPage >= registerTotalPages || registerLoading}
                      onClick={() => setRegisterPage((p) => Math.min(registerTotalPages, p + 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1 font-semibold text-[#29352D] hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <span>{tx(language, 'Next', 'পরবর্তী')}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
          </>
        );
      })()}

      {/* SUBTAB 2: GENERATE INVOICE (4-STEP BATCH & ELECTRICITY WORKFLOW) */}
      {activeSubTab === 'generate' && (
        <BatchInvoiceGenerator
          onCancel={() => handleSelectSubTab('register')}
          onInvoicesGenerated={() => {
            forceNextFetchRef.current = true;
            setManualReloadTick((n) => n + 1);
          }}
          onOpenBulkWhatsApp={(items, title, previousReadingByInvoiceId) =>
            setBulkWhatsappState({
              title,
              items,
              previousReadingByInvoiceId,
            })
          }
        />
      )}

      {/* SUBTAB 3: MAINTENANCE RATE MASTER */}
      {activeSubTab === 'rates' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] flex justify-between items-center bg-[#F7F4EC]">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {tx(language, 'Maintenance Rate Master', 'রক্ষণাবেক্ষণ রেট মাস্টার')}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(language, 'Approved rate schedules passed by AGM Committee', 'এজিএম কমিটি দ্বারা অনুমোদিত রেট তালিকা')}
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#536B4D]/10 text-[#536B4D]">
              {tx(language, 'All Rates Active', 'সকল রেট সক্রিয়')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Rate ID', 'রেট আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Purpose', 'উদ্দেশ্য')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Calculation Method', 'হিসাবের পদ্ধতি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Area Basis', 'ক্ষেত্রফলের ভিত্তি')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Rate / Unit', 'রেট / একক')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Effective From', 'কার্যকর তারিখ')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Approved By', 'অনুমোদনকারী')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {rates.map((rate) => (
                  <tr key={rate.RateID} className="hover:bg-neutral-50 transition-colors">
                    <td className="px-4 py-3 font-mono font-bold text-[#29352D]">{rate.RateID}</td>
                    <td className="px-4 py-3 font-bold text-[#536B4D] text-sm">{rate.Purpose}</td>
                    <td className="px-4 py-3 font-medium">{rate.Calculation_Method}</td>
                    <td className="px-4 py-3 text-gray-600">{rate.Area_Basis}</td>
                    <td className="px-4 py-3 text-right font-bold text-[#29352D]">
                      ₹{Number(rate.Rate_Per_SqFt_Unit || 0).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-gray-500">{formatDateDisplay(rate.Effective_From, '—')}</td>
                    <td className="px-4 py-3 text-gray-600">{rate.Approved_By}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                        {translateStatus(rate.Status, language)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {whatsappInvoice && (() => {
        const contact = resolveOwnerContactForRecord(whatsappInvoice, owners, ownerships);
        const outstandingAmt = getInvoiceOutstanding(whatsappInvoice);
        const paidAmt = toInvoiceAmount(whatsappInvoice.Paid_Amount);
        const prevReading = resolvePreviousReadingForInvoice(whatsappInvoice);
        const units =
          isElectricityPurpose(whatsappInvoice.Purpose) && Number.isFinite(Number(whatsappInvoice.Quantity))
            ? roundMoney(Number(whatsappInvoice.Quantity))
            : null;
        const matchedProperty =
          properties.find((p) => String(p.PropertyID || '').trim().toUpperCase() === String(whatsappInvoice.PropertyID || '').trim().toUpperCase()) ||
          properties.find((p) => String(p.Flat_No || '').trim().toUpperCase() === String(whatsappInvoice.Flat_Number || '').trim().toUpperCase()) ||
          null;
        const matchedRate =
          rates.find((r) => String(r.RateID || '').trim().toUpperCase() === String(whatsappInvoice.RateID || '').trim().toUpperCase()) ||
          null;
        return (
          <WhatsAppShareModal
            isOpen={Boolean(whatsappInvoice)}
            onClose={() => setWhatsappInvoice(null)}
            activeRole={activeRole}
            title={`${tx(language, 'Send Invoice via WhatsApp', 'WhatsApp-এ ইনভয়েস পাঠান')} — ${whatsappInvoice.Invoice_Number || whatsappInvoice.InvoiceID}`}
            recipientName={contact.ownerName}
            flatNo={String(whatsappInvoice.Flat_Number || whatsappInvoice.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildInvoiceWhatsAppMessage({
              invoice: whatsappInvoice,
              societyName: societySettings.societyName || translations.en.appName,
              ownerName: contact.ownerName,
              paidAmount: paidAmt,
              outstandingAmount: outstandingAmt,
              previousMeterReading: prevReading,
              unitsConsumed: units,
            })}
            createPdf={() =>
              generateInvoicePdfFile({
                invoice: whatsappInvoice,
                societyName: societySettings.societyName || translations.en.appName,
                societyAddress: societySettings.societyAddress,
                societyRegistrationNo: societySettings.societyRegistrationNo,
                matchedProperty,
                matchedRate,
                owners,
                ownerships,
                previousMeterReading: prevReading,
              })
            }
          />
        );
      })()}
      {bulkWhatsappState && (
        <WhatsAppShareModal
          isOpen={Boolean(bulkWhatsappState)}
          onClose={() => setBulkWhatsappState(null)}
          activeRole={activeRole}
          title={bulkWhatsappState.title}
          bulkItems={bulkWhatsappState.items}
          createPdfForItem={(item) => {
            const matchedProperty =
              properties.find((p) => String(p.PropertyID || '').trim().toUpperCase() === String(item.invoice.PropertyID || '').trim().toUpperCase()) ||
              properties.find((p) => String(p.Flat_No || '').trim().toUpperCase() === String(item.invoice.Flat_Number || '').trim().toUpperCase()) ||
              null;
            const matchedRate =
              rates.find((r) => String(r.RateID || '').trim().toUpperCase() === String(item.invoice.RateID || '').trim().toUpperCase()) ||
              null;
            return generateInvoicePdfFile({
              invoice: item.invoice,
              societyName: societySettings.societyName || translations.en.appName,
              societyAddress: societySettings.societyAddress,
              societyRegistrationNo: societySettings.societyRegistrationNo,
              matchedProperty,
              matchedRate,
              owners,
              ownerships,
              previousMeterReading:
                item.previousMeterReading ??
                bulkWhatsappState.previousReadingByInvoiceId?.[item.id] ??
                null,
            });
          }}
        />
      )}
      {cancelModalState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-invoice-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#E8E1D4] pb-3">
              <h3 id="cancel-invoice-modal-title" className="text-sm font-bold text-[#29352D]">
                {tx(language, 'Cancel Invoice', 'ইনভয়েস বাতিল করুন')} — {cancelModalState.invoice.Invoice_Number}
              </h3>
              <button
                type="button"
                aria-label={tx(language, 'Close cancel modal', 'বাতিল উইন্ডো বন্ধ করুন')}
                onClick={() => setCancelModalState(null)}
                className="rounded-lg p-1 text-gray-500 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-gray-600">
              {tx(language, 'Flat', 'ফ্ল্যাট')} <strong>{cancelModalState.invoice.Flat_Number}</strong> • {tx(language, 'Amount', 'টাকার পরিমাণ')}{' '}
              <strong>₹{toInvoiceAmount(cancelModalState.invoice.Net_Charge_Amount).toFixed(2)}</strong>
            </p>
            <div>
              <label htmlFor="cancel-invoice-reason" className="block font-semibold text-[#29352D] mb-1">
                {tx(language, 'Cancellation Reason *', 'বাতিলের কারণ *')}
              </label>
              <textarea
                id="cancel-invoice-reason"
                rows={3}
                value={cancelModalState.reason}
                onChange={(e) =>
                  setCancelModalState((prev) => (prev ? { ...prev, reason: e.target.value, error: '' } : null))
                }
                placeholder={tx(language, 'Enter reason for cancelling this unpaid invoice...', 'অপরিশোধিত ইনভয়েস বাতিলের কারণ লিখুন...')}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-2.5 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>
            {cancelModalState.error && (
              <p role="alert" className="text-red-700 font-semibold">
                {cancelModalState.error}
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => setCancelModalState(null)}
                className="rounded-xl border border-[#E8E1D4] px-3.5 py-2 font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
              >
                {tx(language, 'Keep Invoice', 'ইনভয়েস রাখুন')}
              </button>
              <button
                type="button"
                disabled={cancelModalState.submitting}
                onClick={async () => {
                  const reason = cancelModalState.reason.trim();
                  if (!reason) {
                    setCancelModalState((prev) =>
                      prev ? { ...prev, error: tx(language, 'Cancellation reason is required.', 'বাতিলের কারণ উল্লেখ করা আবশ্যক।') } : null
                    );
                    return;
                  }
                  if (!cancelModalState.invoice.InvoiceID) return;
                  setCancelModalState((prev) => (prev ? { ...prev, submitting: true, error: '' } : null));
                  try {
                    await cancelInvoice(cancelModalState.invoice.InvoiceID, reason);
                    setCancelModalState(null);
                  } catch (err: any) {
                    setCancelModalState((prev) =>
                      prev
                        ? {
                            ...prev,
                            submitting: false,
                            error: err?.message || tx(language, 'Invoice cancellation failed.', 'ইনভয়েস বাতিল করা যায়নি।'),
                          }
                        : null
                    );
                  }
                }}
                className="rounded-xl bg-red-700 px-4 py-2 font-bold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
              >
                {cancelModalState.submitting ? tx(language, 'Cancelling...', 'বাতিল হচ্ছে...') : tx(language, 'Confirm Cancel', 'বাতিল নিশ্চিত করুন')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
