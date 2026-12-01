/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Receipt,
  PlusCircle,
  Search,
  Filter,
  Printer,
  Calendar,
  AlertCircle,
  CheckCircle,
  FileText,
  Calculator,
  CreditCard,
  RefreshCw,
  MessageCircle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { WhatsAppShareModal } from '../modals/WhatsAppShareModal';
import {
  buildInvoiceWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { generateInvoicePdfFile } from '../../utils/pdfDocumentGenerator';
import { calculateChargeAmount, calculateNetChargeAmount } from '../../utils/calculations';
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
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from '../../utils/registerPeriodFilter';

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
    societySettings,
    generateInvoice,
    cancelInvoice,
    setPreviewInvoice,
    activeRole,
    currentUser,
    refreshActiveData,
    isRefreshingData,
    isDashboardLoading,
    dataLoadError,
    periodDataRevision,
    fetchModulePeriodPage,
    setActiveTab,
    canAccessTab,
    hasPermission,
    t,
  } = useApp();
  const [whatsappInvoice, setWhatsappInvoice] = useState<any | null>(null);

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
  const defaultFyId = React.useMemo(() => resolveDefaultFinancialYearId(fyOptions), [fyOptions]);
  const defaultMonth = React.useMemo(() => resolveDefaultMonth(), []);
  const [selectedFyId, setSelectedFyId] = useState<string>(() => resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears)));
  const [selectedMonth, setSelectedMonth] = useState<number>(() => resolveDefaultMonth());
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
    if (!fyOptions.some((opt) => opt.fyId === selectedFyId)) {
      setSelectedFyId(defaultFyId);
    }
  }, [fyOptions, selectedFyId, defaultFyId]);

  const activeFyOption = React.useMemo(
    () => fyOptions.find((opt) => opt.fyId === selectedFyId) || fyOptions[0],
    [fyOptions, selectedFyId]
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
        setRegisterError(err?.message || 'Unable to load bills for the selected period.');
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
    currentUser.Ownership_ID,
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
    setSelectedFyId(defaultFyId);
    setSelectedMonth(defaultMonth);
    setSearchTerm('');
    setStatusFilter('All');
    setRegisterPage(1);
  };

  // Generator form state
  const [selectedPropertyId, setSelectedPropertyId] = useState(properties[0]?.PropertyID || '');
  const [selectedRateId, setSelectedRateId] = useState(rates[0]?.RateID || '');
  const [billPeriodFrom, setBillPeriodFrom] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`; });
  const [billPeriodTo, setBillPeriodTo] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(new Date(d.getFullYear(),d.getMonth()+1,0).getDate()).padStart(2,'0')}`; });
  const [dueDate, setDueDate] = useState(() => { const d = new Date(); d.setDate(d.getDate()+30); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; });
  const [lateFee, setLateFee] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [adjustment, setAdjustment] = useState(0);
  const [remarks, setRemarks] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    if (!selectedPropertyId && properties.length) setSelectedPropertyId(properties[0].PropertyID);
    if (!selectedRateId && rates.length) setSelectedRateId(rates[0].RateID);
  }, [properties, rates, selectedPropertyId, selectedRateId]);

  // Selected property & rate for calculation preview
  const currentProperty = properties.find((p) => p.PropertyID === selectedPropertyId) || properties[0];
  const currentRate = rates.find((r) => r.RateID === selectedRateId) || rates[0];

  const previewArea = currentRate?.Area_Basis === 'Structural_Area' ? currentProperty?.Structural_Area || 0
    : currentRate?.Area_Basis === 'Carpet_Area' ? currentProperty?.Carpet_Area || 0
    : currentRate?.Area_Basis === 'Allocated_Common_Area' ? currentProperty?.Allocated_Common_Area || 0
    : currentRate?.Area_Basis === 'Super_Built-up_Area' ? currentProperty?.Super_Built_up_Area || 0 : 1;

  const baseCharge = currentRate
    ? calculateChargeAmount(currentRate.Calculation_Method, currentRate.Rate_Per_SqFt_Unit, previewArea, 1)
    : 0;

  const netCharge = calculateNetChargeAmount(baseCharge, lateFee, discount, adjustment);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
    const newInv = await generateInvoice({
      propertyId: selectedPropertyId, rateId: selectedRateId, billPeriodFrom, billPeriodTo, dueDate,
      lateFee: Number(lateFee), discount: Number(discount), adjustment: Number(adjustment), remarks,
    });

    setSuccessMessage(`Invoice ${newInv.Invoice_Number} generated successfully for Flat ${newInv.Flat_Number}!`);
    setTimeout(() => {
      setSuccessMessage('');
      setPreviewInvoice(newInv);
      handleSelectSubTab('register');
    }, 1200);
    } catch (error:any) { window.alert(error?.message || 'Invoice could not be saved. Please retry.'); }
  };

  // Resident scope: only the authenticated flat & ownership for the selected FY & Month.
  // Payment/outstanding values come strictly from confirmed Fund Inflow + Bill Wise Details.
  const residentScopedInvoices = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(
            registerInvoices,
            residentProperty?.PropertyID || currentUser.PropertyID,
            currentUser.Ownership_ID
          )
        : invoices,
    [activeRole, registerInvoices, residentProperty?.PropertyID, currentUser.PropertyID, currentUser.Ownership_ID, invoices]
  );
  const residentScopedReceipts = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(
            receipts,
            residentProperty?.PropertyID || currentUser.PropertyID,
            currentUser.Ownership_ID
          )
        : receipts,
    [activeRole, receipts, residentProperty?.PropertyID, currentUser.PropertyID, currentUser.Ownership_ID]
  );
  const residentScopedAllocs = React.useMemo(
    () =>
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            residentProperty?.PropertyID || currentUser.PropertyID,
            currentUser.Ownership_ID,
            residentScopedInvoices,
            residentScopedReceipts
          )
        : billAllocations,
    [
      activeRole,
      billAllocations,
      residentProperty?.PropertyID,
      currentUser.PropertyID,
      currentUser.Ownership_ID,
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
            {activeRole === 'Resident' ? `${t.navMyBills} / আমার বিলসমূহ` : `${t.navMaintenanceInvoices} / রক্ষণাবেক্ষণ ও ইনভয়েস`}
          </h1>
          <p className="text-xs text-gray-500">
            {activeRole === 'Resident'
              ? `Live maintenance bills and confirmed payment adjustments for Flat ${residentProperty?.Flat_No || '—'}`
              : 'Automated rate-based invoicing, snapshot retention, and outstanding ledger'}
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
              <span>{isRefreshingData ? 'Syncing…' : 'Sync'}</span>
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
                ? `My Bills (${registerTotal})`
                : isStaffInvoiceRegister
                ? `Invoice Register (${registerTotal})`
                : 'Invoice Register'}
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
                Generate Invoice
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
              Rate Master
            </button>}
            {activeRole !== 'Resident' && hasPermission('Maintenance & Invoices','Can_View') && <button
              onClick={() => handleSelectSubTab('outstanding')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                activeSubTab === 'outstanding'
                  ? 'bg-white text-red-700 shadow-xs'
                  : 'text-[#29352D]/70 hover:text-[#29352D]'
              }`}
            >
              Outstanding Dues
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
            Retry
          </button>
        </div>
      )}

      {activeRole === 'Resident' && (isDashboardLoading || registerLoading) && residentScopedInvoices.length === 0 && !dataLoadError && (
        <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white px-4 py-3 text-xs font-semibold text-[#536B4D] flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading bills for {getMonthLabel(selectedMonth)} (FY {activeFyOption?.label || '—'})…</span>
        </div>
      )}

      {(() => {
        const periodFilterBar = isPeriodFilteredRegister ? (
          <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 flex-1">
                <div className="min-w-[170px]">
                  <label htmlFor="invoice-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                    Financial Year
                  </label>
                  <div className="relative">
                    <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                    <select
                      id="invoice-fy-filter"
                      aria-label="Financial Year"
                      value={activeFyOption?.fyId || ''}
                      onChange={(e) => handleFyChange(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                    >
                      {fyOptions.map((fy) => (
                        <option key={fy.fyId} value={fy.fyId}>
                          {fy.label}{fy.isCurrent ? ' (Current)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="min-w-[170px]">
                  <label htmlFor="invoice-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                    Month
                  </label>
                  <select
                    id="invoice-month-filter"
                    aria-label="Month"
                    value={selectedMonth}
                    onChange={(e) => handleMonthChange(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                  >
                    {MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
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
                  <span>Reset Filter</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] px-3 py-1.5 text-[#29352D] font-medium">
                  <span className="text-gray-500">Period:</span>
                  <strong className="text-[#536B4D]">{getMonthLabel(selectedMonth)}</strong>
                  <span className="text-gray-400">•</span>
                  <strong>FY {activeFyOption?.label || '—'}</strong>
                </span>
                {registerLoading && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#536B4D]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading...</span>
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
                  Retry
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
              const totalDue = roundMoney(residentMetrics.reduce((s, inv) => s + toInvoiceAmount(inv.Outstanding_Amount), 0));
              const unpaidCount = residentMetrics.filter((inv) => toInvoiceAmount(inv.Outstanding_Amount) > 0).length;
              const canPay = (hasPermission('Pay Now', 'Can_View') && hasPermission('Pay Now', 'Can_Create')) || (hasPermission('Payments', 'Can_View') && hasPermission('Payments', 'Can_Create'));
              return (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">Total Billed</p>
                    <p className="mt-1 text-lg font-bold text-[#29352D]">₹{totalBilled.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  </div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">Paid (Confirmed)</p>
                    <p className="mt-1 text-lg font-bold text-emerald-700">₹{totalPaid.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  </div>
                  <div className="rounded-2xl border border-red-100 bg-white p-4 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-gray-500">Outstanding Dues</p>
                      <p className="mt-1 text-lg font-bold text-red-700">₹{totalDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                    </div>
                    {canPay && totalDue > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('resident_pay')}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#C97958] px-3 py-2 text-xs font-bold text-white hover:bg-[#A95D3E] cursor-pointer shrink-0"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>Pay</span>
                      </button>
                    )}
                  </div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                    <p className="text-xs text-gray-500">Unpaid / Overdue Bills</p>
                    <p className="mt-1 text-lg font-bold text-amber-700">{unpaidCount} of {residentMetrics.length}</p>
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
                  <div className="rounded-2xl border border-red-100 bg-white p-4"><p className="text-xs text-gray-500">Total Outstanding</p><p className="mt-1 text-xl font-bold text-red-700">₹{totalDue.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</p></div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4"><p className="text-xs text-gray-500">Outstanding Invoices</p><p className="mt-1 text-xl font-bold text-[#29352D]">{activeOutstanding.length}</p></div>
                  <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4"><p className="text-xs text-gray-500">Overdue Invoices</p><p className="mt-1 text-xl font-bold text-amber-700">{overdueCount}</p></div>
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
                placeholder={activeRole === 'Resident' ? 'Search invoice no or purpose...' : 'Search invoice no, flat no, owner...'}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-9 pr-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Filter className="h-4 w-4 text-gray-400" />
              <select
                aria-label="Status Filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
              >
                <option value="All">All Statuses</option>
                <option value="Paid">Paid</option>
                <option value="Unpaid">Unpaid</option>
                <option value="Partially Paid">Partially Paid</option>
                <option value="Overdue">Overdue</option>
                <option value="Pending Verification">Pending Verification</option>
              </select>
            </div>
          </div>

          {/* Invoices Table */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Invoice No</th>
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">Flat No</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">Owner Name</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold">Ownership ID</th>}
                    <th className="px-4 py-3 font-semibold">Purpose</th>
                    <th className="px-4 py-3 font-semibold">Billing Date</th>
                    <th className="px-4 py-3 font-semibold">Billing Period</th>
                    <th className="px-4 py-3 font-semibold">Due Date</th>
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">Basic Charge</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">Late Fee</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">Discount</th>}
                    {activeRole !== 'Resident' && <th className="px-4 py-3 font-semibold text-right">Adjustment</th>}
                    <th className="px-4 py-3 font-semibold text-right">Net Charge</th>
                    <th className="px-4 py-3 font-semibold text-right">Paid</th>
                    <th className="px-4 py-3 font-semibold text-right">Due</th>
                    <th className="px-4 py-3 font-semibold text-center">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {filteredInvoices.map((inv, idx) => (
                    <tr key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`} className="hover:bg-neutral-50 transition-colors">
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
                      {activeRole !== 'Resident' && <td className="px-4 py-3 text-right">₹{toInvoiceAmount(inv.Discount_Amount).toFixed(2)}</td>}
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
                          {inv.Invoice_Status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-3">
                          <button onClick={() => setPreviewInvoice(inv as any)} className="flex items-center gap-1 text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer">
                            <Printer className="h-3.5 w-3.5" /><span>View</span>
                          </button>
                          {canUseWhatsAppMessaging(activeRole) && inv.Invoice_Status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => setWhatsappInvoice(inv)}
                              title="Send Invoice via WhatsApp"
                              className="flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              <span>WhatsApp</span>
                            </button>
                          )}
                          {activeRole==='Admin'&&hasPermission('Maintenance & Invoices','Can_Delete')&&inv.Invoice_Status!=='Cancelled'&&Number(inv.Paid_Amount||0)===0&&inv.InvoiceID&&<button onClick={async()=>{const reason=window.prompt('Invoice cancellation reason:');if(!reason?.trim()||!inv.InvoiceID)return;try{await cancelInvoice(inv.InvoiceID,reason);}catch(e:any){window.alert(e?.message||'Invoice cancellation failed.');}}} className="text-xs font-semibold text-red-700 hover:underline">Cancel</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {isPeriodFilteredRegister && registerLoading && filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={activeRole === 'Resident' ? 10 : 17} className="p-8 text-center text-[#536B4D]">
                        <div className="inline-flex items-center gap-2 font-medium">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Loading {activeRole === 'Resident' ? 'bills' : 'invoices'} for {getMonthLabel(selectedMonth)} (FY {activeFyOption?.label || '—'})...</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!(isPeriodFilteredRegister && registerLoading) && filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={activeRole === 'Resident' ? 10 : 17} className="p-8 text-center text-gray-500 italic">
                        {isPeriodFilteredRegister
                          ? (activeRole === 'Resident'
                              ? (residentMetrics.length === 0
                                  ? `No bills found for ${getMonthLabel(selectedMonth)} (FY ${activeFyOption?.label || '—'}).`
                                  : 'No bills found for the selected period matching your search or status filter.')
                              : (registerInvoices.length === 0
                                  ? 'No records found for the selected period'
                                  : 'No records found for the selected period matching your search or status filter.'))
                          : 'No invoices found matching criteria.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {isPeriodFilteredRegister && registerTotal > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-[#E8E1D4] bg-[#F7F4EC] text-xs text-[#29352D]">
                <span>
                  Showing {(registerPage - 1) * registerLimit + 1}–{Math.min(registerPage * registerLimit, registerTotal)} of{' '}
                  <strong>{registerTotal}</strong> records for {getMonthLabel(selectedMonth)} (FY {activeFyOption?.label || '—'})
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
                      <span>Prev</span>
                    </button>
                    <span className="font-semibold">
                      Page {registerPage} of {registerTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={registerPage >= registerTotalPages || registerLoading}
                      onClick={() => setRegisterPage((p) => Math.min(registerTotalPages, p + 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1 font-semibold text-[#29352D] hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <span>Next</span>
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

      {/* SUBTAB 2: GENERATE INVOICE FORM */}
      {activeSubTab === 'generate' && (
        <div className="max-w-3xl mx-auto rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
          <div className="border-b border-[#E8E1D4] pb-3 mb-6">
            <h2 className="text-lg font-bold text-[#29352D] flex items-center gap-2">
              <Calculator className="h-5 w-5 text-[#536B4D]" />
              Generate Society Maintenance Invoice / নতুন ইনভয়েস তৈরি
            </h2>
            <p className="text-xs text-gray-500 mt-1">
              Select flat and approved rate to automatically snapshot property area and calculate net charges.
            </p>
          </div>

          {successMessage && (
            <div className="mb-6 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle className="h-4 w-4" />
              {successMessage}
            </div>
          )}

          <form onSubmit={handleCreateInvoice} className="space-y-5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Select Property */}
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  Select Flat / ফ্ল্যাট নির্বাচন:
                </label>
                <select
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                >
                  {properties.map((p) => (
                    <option key={p.PropertyID} value={p.PropertyID}>
                      Flat {p.Flat_No} ({p.Block_Tower}) - {p.Super_Built_up_Area} sq.ft
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-gray-500 mt-1">
                  Super Built-up Area: {currentProperty?.Super_Built_up_Area} | Structural Area: {currentProperty?.Structural_Area} sq.ft | Floor: {currentProperty?.Floor_No}
                </p>
              </div>

              {/* Select Rate Master */}
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  Approved Rate Schedule / রেট নির্বাচন:
                </label>
                <select
                  value={selectedRateId}
                  onChange={(e) => setSelectedRateId(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  required
                >
                  {rates.map((r) => (
                    <option key={r.RateID} value={r.RateID}>
                      {r.Purpose} ({r.Calculation_Method} @ ₹{r.Rate_Per_SqFt_Unit})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-gray-500 mt-1">
                  Method: {currentRate?.Calculation_Method} | Basis: {currentRate?.Area_Basis}
                </p>
              </div>
            </div>

            {/* Billing Period Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Period From:</label>
                <input
                  type="date"
                  value={billPeriodFrom}
                  onChange={(e) => setBillPeriodFrom(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Period To:</label>
                <input
                  type="date"
                  value={billPeriodTo}
                  onChange={(e) => setBillPeriodTo(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  required
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Due Date:</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  required
                />
              </div>
            </div>

            {/* Financial Adjustments */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4]">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Late Fee (₹):</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={lateFee}
                  onChange={(e) => setLateFee(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Discount (₹):</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  Adjustment (₹): <span className="text-[10px] text-gray-500">(+debit, -credit)</span>
                </label>
                <input
                  type="number"
                  step="1"
                  value={adjustment}
                  onChange={(e) => setAdjustment(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-[#29352D]"
                />
              </div>
            </div>

            {/* Live Calculation Preview Card */}
            <div className="p-4 rounded-xl bg-[#536B4D]/5 border border-[#536B4D]/30 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#536B4D] block">
                  Calculation Snapshot Preview
                </span>
                <p className="text-xs text-[#29352D] mt-0.5">
                  Base Charge ({previewArea} sq.ft × ₹{Number(currentRate?.Rate_Per_SqFt_Unit || 0)}): <strong>₹{baseCharge.toFixed(2)}</strong>
                </p>
                <p className="text-[11px] text-gray-500">
                  Late Fee (+₹{lateFee}) - Discount (-₹{discount}) + Adjustment (₹{adjustment})
                </p>
              </div>
              <div className="text-right">
                <span className="text-xs text-gray-500 block">Total Net Charge:</span>
                <span className="text-2xl font-bold text-[#536B4D]">₹{netCharge.toFixed(2)}</span>
              </div>
            </div>

            {/* Remarks */}
            <div>
              <label className="block font-semibold text-[#29352D] mb-1">Remarks / বিবরণ:</label>
              <input
                type="text"
                placeholder="Optional notes or special resolution reference..."
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => handleSelectSubTab('register')}
                className="rounded-xl border border-[#E8E1D4] px-4 py-2.5 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#536B4D] px-6 py-2.5 text-xs font-bold text-white hover:bg-[#3F523A] transition-colors shadow-xs cursor-pointer"
              >
                Issue Invoice & Save Snapshot
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 3: MAINTENANCE RATE MASTER */}
      {activeSubTab === 'rates' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] flex justify-between items-center bg-[#F7F4EC]">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">Maintenance Rate Master / রেট মাস্টার</h3>
              <p className="text-xs text-gray-500">Approved rate schedules passed by AGM Committee</p>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#536B4D]/10 text-[#536B4D]">
              All Rates Active
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">Rate ID</th>
                  <th className="px-4 py-3 font-semibold">Purpose</th>
                  <th className="px-4 py-3 font-semibold">Calculation Method</th>
                  <th className="px-4 py-3 font-semibold">Area Basis</th>
                  <th className="px-4 py-3 font-semibold text-right">Rate / Unit</th>
                  <th className="px-4 py-3 font-semibold">Effective From</th>
                  <th className="px-4 py-3 font-semibold">Approved By</th>
                  <th className="px-4 py-3 font-semibold text-center">Status</th>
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
                        {rate.Status}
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
            title={`Send Invoice via WhatsApp — ${whatsappInvoice.Invoice_Number || whatsappInvoice.InvoiceID}`}
            recipientName={contact.ownerName}
            flatNo={String(whatsappInvoice.Flat_Number || whatsappInvoice.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildInvoiceWhatsAppMessage({
              invoice: whatsappInvoice,
              societyName: societySettings.societyName || t.apartmentName,
              ownerName: contact.ownerName,
              paidAmount: paidAmt,
              outstandingAmount: outstandingAmt,
            })}
            createPdf={() =>
              generateInvoicePdfFile({
                invoice: whatsappInvoice,
                societyName: societySettings.societyName || t.apartmentName,
                societyAddress: societySettings.societyAddress,
                societyRegistrationNo: societySettings.societyRegistrationNo,
                matchedProperty,
                matchedRate,
                owners,
                ownerships,
              })
            }
          />
        );
      })()}
    </div>
  );
};
