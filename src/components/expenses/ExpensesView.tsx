/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import { summarizePaidExpenses } from '../../utils/calculations';
import { toInvoiceAmount } from '../../utils/invoiceOutstanding';
import {
  MONTH_OPTIONS,
  buildFinancialYearOptions,
  getMonthLabel,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from '../../utils/registerPeriodFilter';
import {
  TrendingDown,
  PlusCircle,
  Search,
  CheckCircle2,
  Calendar,
  AlertCircle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { ExpenseRegister, PaymentMode } from '../../types/database';

interface Props {
  initialTab?: 'register' | 'add' | 'categories' | 'pending';
}

export const ExpensesView: React.FC<Props> = ({ initialTab = 'register' }) => {
  const {
    expenseCategories,
    bankAccounts,
    financialYears,
    periodDataRevision,
    fetchModulePeriodPage,
    addExpense,
    approveExpense,
    markExpensePaid,
    uploadPrivateFile,
    setPreviewVoucher,
    activeRole,
    setActiveTab,
    canAccessTab,
    hasPermission,
    t,
  } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<'register' | 'add' | 'categories' | 'pending'>(initialTab);

  useEffect(() => {
    setActiveSubTab(initialTab);
  }, [initialTab]);

  const handleSelectSubTab = (nextTab: 'register' | 'add' | 'categories' | 'pending') => {
    setActiveSubTab(nextTab);
    const navTabMap: Partial<Record<'register' | 'add' | 'categories' | 'pending', string>> = {
      add: 'expenses_add',
      register: 'expenses_register',
      categories: 'expenses_categories',
    };
    const targetNavTab = navTabMap[nextTab];
    if (targetNavTab && canAccessTab(targetNavTab)) {
      setActiveTab(targetNavTab);
    }
  };
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  // Financial Year & Month filtering state for Expense Register
  const fyOptions = useMemo(() => buildFinancialYearOptions(financialYears), [financialYears]);
  const defaultFyId = useMemo(() => resolveDefaultFinancialYearId(fyOptions), [fyOptions]);
  const defaultMonth = useMemo(() => resolveDefaultMonth(), []);
  const [selectedFyId, setSelectedFyId] = useState<string>(() => resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears)));
  const [selectedMonth, setSelectedMonth] = useState<number>(() => resolveDefaultMonth());
  const [registerPage, setRegisterPage] = useState<number>(1);
  const registerLimit = 50;
  const [registerExpenses, setRegisterExpenses] = useState<ExpenseRegister[]>([]);
  const [registerTotal, setRegisterTotal] = useState<number>(0);
  const [registerTotalPages, setRegisterTotalPages] = useState<number>(0);
  const [registerLoading, setRegisterLoading] = useState<boolean>(false);
  const [registerError, setRegisterError] = useState<string>('');
  const [pendingExpenses, setPendingExpenses] = useState<ExpenseRegister[]>([]);
  const [pendingLoading, setPendingLoading] = useState<boolean>(false);
  const [manualReloadTick, setManualReloadTick] = useState<number>(0);
  const forceNextFetchRef = useRef<boolean>(false);

  useEffect(() => {
    if (!fyOptions.some((opt) => opt.fyId === selectedFyId)) {
      setSelectedFyId(defaultFyId);
    }
  }, [fyOptions, selectedFyId, defaultFyId]);

  const activeFyOption = useMemo(
    () => fyOptions.find((opt) => opt.fyId === selectedFyId) || fyOptions[0],
    [fyOptions, selectedFyId]
  );

  const effectivePeriodRange = useMemo(
    () => resolveEffectiveMonthRangeInFY(activeFyOption?.startDate || '', activeFyOption?.endDate || '', selectedMonth),
    [activeFyOption?.startDate, activeFyOption?.endDate, selectedMonth]
  );

  const activeFyIdRef = useRef(activeFyOption?.fyId || '');
  activeFyIdRef.current = activeFyOption?.fyId || '';

  useEffect(() => {
    if (activeSubTab !== 'register' || !activeFyOption) return;
    let cancelled = false;
    const forceRefresh = forceNextFetchRef.current;
    forceNextFetchRef.current = false;
    setRegisterLoading(true);
    setRegisterError('');

    fetchModulePeriodPage<ExpenseRegister>({
      module: 'expenses',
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
        setRegisterExpenses(Array.isArray(res.data) ? res.data : []);
        setRegisterTotal(Number(res.pagination?.total || 0));
        setRegisterTotalPages(Number(res.pagination?.totalPages || 0));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setRegisterExpenses([]);
        setRegisterTotal(0);
        setRegisterTotalPages(0);
        setRegisterError(err?.message || 'Unable to load expenses for the selected period.');
      })
      .finally(() => {
        if (!cancelled) setRegisterLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeSubTab,
    effectivePeriodRange.fromDate,
    effectivePeriodRange.toDate,
    selectedMonth,
    registerPage,
    periodDataRevision,
    manualReloadTick,
  ]);

  const canApproveExpenses = hasPermission('Expenses', 'Can_Approve');

  useEffect(() => {
    if (!canApproveExpenses && activeSubTab !== 'pending') return;
    let cancelled = false;
    setPendingLoading(true);
    fetchModulePeriodPage<ExpenseRegister>({
      module: 'expenses',
      status: 'Pending Approval',
      page: 1,
      limit: 200,
    })
      .then((res) => {
        if (!cancelled) setPendingExpenses(Array.isArray(res.data) ? res.data : []);
      })
      .catch(() => {
        if (!cancelled) setPendingExpenses([]);
      })
      .finally(() => {
        if (!cancelled) setPendingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canApproveExpenses, activeSubTab, periodDataRevision, manualReloadTick]);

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
    setCategoryFilter('All');
    setRegisterPage(1);
  };

  // Form State
  const [category, setCategory] = useState(expenseCategories[0]?.Category_Name || 'Security');
  const [subcategory, setSubcategory] = useState(expenseCategories[0]?.Subcategory_Name || '');
  const [payee, setPayee] = useState('');
  const [particulars, setParticulars] = useState('');
  const [amount, setAmount] = useState<number | ''>('');
  const [mode, setMode] = useState<PaymentMode>('NEFT');
  const [reference, setReference] = useState('');
  const [bankAccount, setBankAccount] = useState(bankAccounts[0]?.BankAccount_ID || 'BANK-SBI-01');
  const [remarks, setRemarks] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [voucherFile, setVoucherFile] = useState<File|null>(null);
  const [savingExpense, setSavingExpense] = useState(false);

  useEffect(() => {
    if (bankAccounts.length && !bankAccounts.some(b => b.BankAccount_ID === bankAccount)) setBankAccount(bankAccounts[0].BankAccount_ID);
  }, [bankAccounts, bankAccount]);
  useEffect(() => {
    if (expenseCategories.length && !expenseCategories.some(c => c.Category_Name === category)) {
      setCategory(expenseCategories[0].Category_Name);
      setSubcategory(expenseCategories[0].Subcategory_Name || '');
    }
  }, [expenseCategories, category]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || Number(amount) <= 0 || savingExpense) return;
    setSavingExpense(true);
    try {
    const newExp = await addExpense({
      Payment_Date: '',
      Expense_Category: category,
      Expense_Subcategory: subcategory,
      Payee_Name: payee,
      Particulars: particulars,
      Payment_Amount: Number(amount),
      Payment_Mode: mode,
      Payment_Reference: reference || 'N/A',
      Bank_Account: bankAccount,
      PropertyID: 'Common',
      Remarks: remarks,
      File_Reference: '',
      Expense_Status: 'Pending Approval',
    });
    if (voucherFile) {
      try { await uploadPrivateFile(voucherFile, 'Expense Voucher', undefined, undefined, 'expenses', newExp.Expense_ID); }
      catch (uploadError:any) { window.alert(`Expense ${newExp.Voucher_No} was saved, but voucher upload failed: ${uploadError?.message||'Unknown error'}. Retry from Settings → Documents.`); }
    }

    setFormSuccess(`Voucher ${newExp.Voucher_No} created successfully!`);
    setTimeout(() => {
      setFormSuccess('');
      setPreviewVoucher(newExp);
      handleSelectSubTab('register');
    }, 1200);
    } catch (error:any) { window.alert(error?.message || 'Expense could not be saved.'); }
    finally { setSavingExpense(false); }
  };

  const activeSourceExpenses = activeSubTab === 'pending' ? pendingExpenses : registerExpenses;

  const filteredExpenses = activeSourceExpenses.filter((exp) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      String(exp.Voucher_No || '').toLowerCase().includes(q) ||
      String(exp.Payee_Name || '').toLowerCase().includes(q) ||
      String(exp.Particulars || '').toLowerCase().includes(q);

    const matchesCat = categoryFilter === 'All' || exp.Expense_Category === categoryFilter;

    if (activeSubTab === 'pending') {
      return matchesSearch && matchesCat && exp.Expense_Status === 'Pending Approval';
    }

    return matchesSearch && matchesCat;
  });

  const { total: totalPaidExpenses } = summarizePaidExpenses(registerExpenses);
  const activeTableLoading = activeSubTab === 'pending' ? pendingLoading : registerLoading;

  return (
    <div className="space-y-6">
      {/* Title & Sub navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <TrendingDown className="h-5 w-5 text-[#C97958]" />
            {t.navExpenses} / সোসাইটির খরচ ও ভাউচার
          </h1>
          <p className="text-xs text-gray-500">
            Realized society expenditures with category breakdown, bank reconciliation, and vouchers
          </p>
        </div>

        <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1 rounded-xl border border-[#E8E1D4]">
          <button
            onClick={() => handleSelectSubTab('register')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'register' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {activeSubTab === 'register' ? `Expense Register (${registerTotal})` : 'Expense Register'}
          </button>
          {hasPermission('Expenses','Can_Create') && <button
            onClick={() => handleSelectSubTab('add')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1 ${
              activeSubTab === 'add' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5" />
            Add Expense
          </button>}
          {(activeRole === 'Admin' || hasPermission('Expenses', 'Can_View')) && <button
            onClick={() => handleSelectSubTab('categories')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'categories' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            Categories Master ({expenseCategories.length})
          </button>}
          {canApproveExpenses && <button
            onClick={() => handleSelectSubTab('pending')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'pending' ? 'bg-white text-amber-700 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            Pending Approvals ({pendingExpenses.length})
          </button>}
        </div>
      </div>

      {/* SUBTAB 1 & 4: EXPENSE REGISTER */}
      {(activeSubTab === 'register' || activeSubTab === 'pending') && (
        <div className="space-y-4">
          {/* Financial Year & Month Period Filter Bar */}
          {activeSubTab === 'register' && (
            <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 flex-1">
                  <div className="min-w-[170px]">
                    <label htmlFor="expense-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Financial Year
                    </label>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                      <select
                        id="expense-fy-filter"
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
                    <label htmlFor="expense-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Month
                    </label>
                    <select
                      id="expense-month-filter"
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
          )}

          {/* Filter & Summary Card */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search voucher no, payee, particulars..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-9 pr-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <select
                aria-label="Category Filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
              >
                <option value="All">All Categories</option>
                {expenseCategories.map((c) => (
                  <option key={c.Category_ID} value={c.Category_Name}>
                    {c.Category_Name}
                  </option>
                ))}
              </select>

              <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 shrink-0">
                {activeSubTab === 'pending'
                  ? `Pending Approvals: ${pendingExpenses.length}`
                  : `Total Realized: ₹${totalPaidExpenses.toLocaleString('en-IN')}`}
              </div>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Voucher No</th>
                    <th className="px-4 py-3 font-semibold">Payment Date</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold">Payee Name</th>
                    <th className="px-4 py-3 font-semibold">Particulars</th>
                    <th className="px-4 py-3 font-semibold text-right">Amount (₹)</th>
                    <th className="px-4 py-3 font-semibold">Mode & Ref</th>
                    <th className="px-4 py-3 font-semibold text-center">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {filteredExpenses.map((exp) => (
                    <tr key={exp.Expense_ID} className="hover:bg-neutral-50 transition-colors">
                      <td className="px-4 py-3 font-bold text-[#29352D]">{exp.Voucher_No}</td>
                      <td className="px-4 py-3 text-gray-500">{formatDateDisplay(exp.Payment_Date, '—')}</td>
                      <td className="px-4 py-3 font-semibold text-[#536B4D]">{exp.Expense_Category}</td>
                      <td className="px-4 py-3 font-medium text-[#29352D]">{exp.Payee_Name}</td>
                      <td className="px-4 py-3 text-gray-600 truncate max-w-xs">{exp.Particulars}</td>
                      <td className="px-4 py-3 text-right font-bold text-[#29352D]">
                        ₹{toInvoiceAmount(exp.Payment_Amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-gray-500">
                        {exp.Payment_Mode} ({exp.Payment_Reference})
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            exp.Expense_Status === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {exp.Expense_Status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {exp.Expense_Status === 'Pending Approval' && hasPermission('Expenses','Can_Approve') ? (
                          <button
                            onClick={async () => { try { await approveExpense(exp.Expense_ID); } catch (error:any) { window.alert(error?.message || 'Expense approval failed.'); } }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[11px] hover:bg-emerald-800 cursor-pointer shadow-2xs"
                          >
                            Approve
                          </button>
                        ) : exp.Expense_Status === 'Approved' && hasPermission('Expenses','Can_Edit') ? (
                          <button
                            onClick={async () => { try { await markExpensePaid(exp.Expense_ID, exp); } catch (error:any) { window.alert(error?.message || 'Expense payment failed.'); } }}
                            className="px-2.5 py-1 rounded-lg bg-[#536B4D] text-white font-bold text-[11px] hover:bg-[#3F523A] cursor-pointer shadow-2xs"
                          >
                            Mark Paid
                          </button>
                        ) : (
                          <button
                            onClick={() => setPreviewVoucher(exp)}
                            className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            Voucher
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {activeTableLoading && filteredExpenses.length === 0 && (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-[#536B4D]">
                        <div className="inline-flex items-center gap-2 font-medium">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>
                            {activeSubTab === 'pending'
                              ? 'Loading pending expense approvals...'
                              : `Loading expenses for ${getMonthLabel(selectedMonth)} (FY ${activeFyOption?.label || '—'})...`}
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!activeTableLoading && filteredExpenses.length === 0 && (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-gray-500 italic">
                        {activeSubTab === 'pending'
                          ? (pendingExpenses.length === 0
                              ? 'No pending expense approvals.'
                              : 'No pending approvals matching your search or category filter.')
                          : (registerExpenses.length === 0
                              ? 'No records found for the selected period'
                              : 'No records found for the selected period matching your search or category filter.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {activeSubTab === 'register' && registerTotal > 0 && (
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

      {/* SUBTAB 2: ADD EXPENSE FORM */}
      {activeSubTab === 'add' && (
        <div className="max-w-2xl mx-auto rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
          <div className="border-b border-[#E8E1D4] pb-3 mb-6">
            <h2 className="text-lg font-bold text-[#29352D]">
              Record Society Expenditure / নতুন খরচ অন্তর্ভুক্ত করুন
            </h2>
            <p className="text-xs text-gray-500">
              Per rules: Only "Paid" expenses are counted in actual cash outflow statements.
            </p>
          </div>

          {formSuccess && (
            <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              {formSuccess}
            </div>
          )}

          <form onSubmit={handleCreateExpense} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold mb-1">Expense Category / খরচের বিভাগ:</label>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    const catObj = expenseCategories.find((c) => c.Category_Name === e.target.value);
                    if (catObj) setSubcategory(catObj.Subcategory_Name);
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 text-[#29352D]"
                >
                  {expenseCategories.map((c) => (
                    <option key={c.Category_ID} value={c.Category_Name}>
                      {c.Category_Name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">Subcategory / উপ-বিভাগ:</label>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Payee / Vendor Name (প্রাপক):</label>
              <input
                type="text"
                required
                placeholder="e.g. Otis Elevator Company, CESC Limited, Electrician..."
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">Particulars / বিবরণ:</label>
              <textarea
                required
                rows={2}
                placeholder="Describe expenditure purpose, invoice reference, or duty hours..."
                value={particulars}
                onChange={(e) => setParticulars(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
              ></textarea>
            </div>

            <div>
              <label className="block font-semibold mb-1">Supporting Voucher / Invoice (Optional):</label>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e)=>setVoucherFile(e.target.files?.[0]||null)} className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"/>
              <p className="text-[10px] text-gray-500 mt-1">Private Drive upload, PDF/JPG/PNG up to 5 MB.</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold mb-1">Amount (₹) / টাকার অঙ্ক:</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder="e.g. 5000"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-bold text-base text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Payment Mode:</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as PaymentMode)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  <option value="NEFT">NEFT / Net Banking</option>
                  <option value="UPI">UPI</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Petty Cash</option>
                  <option value="Card">Debit/Credit Card</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">UTR / Cheque Ref:</label>
                <input
                  type="text"
                  placeholder="e.g. NEFT/10294"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-mono text-[#29352D]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold mb-1">Bank Account Disbursed From:</label>
                <select
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.BankAccount_ID} value={b.BankAccount_ID}>
                      {b.Bank_Name} ({b.Account_Type}) - Balance: ₹{b.Current_Balance.toLocaleString('en-IN')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                New expenses are always saved as <strong>Pending Approval</strong>. An authorized Admin/Accountant must approve and pay them after checking the supporting documents and available bank balance.
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => handleSelectSubTab('register')}
                className="px-4 py-2.5 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingExpense}
                className="px-6 py-2.5 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] shadow-xs cursor-pointer disabled:opacity-50"
              >
                {savingExpense ? 'Saving expense & voucher…' : 'Create Voucher & Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 3: EXPENSE CATEGORIES MASTER */}
      {activeSubTab === 'categories' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">Expense Category Master (Sheet I)</h3>
            <p className="text-xs text-gray-500">Row-based structure as mandated by database specification</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">Category ID</th>
                  <th className="px-4 py-3 font-semibold">Category Name</th>
                  <th className="px-4 py-3 font-semibold">Default Subcategory</th>
                  <th className="px-4 py-3 font-semibold">Description</th>
                  <th className="px-4 py-3 font-semibold text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {expenseCategories.map((c) => (
                  <tr key={c.Category_ID} className="hover:bg-neutral-50 transition-colors">
                    <td className="px-4 py-3 font-mono text-gray-500">{c.Category_ID}</td>
                    <td className="px-4 py-3 font-bold text-[#29352D] text-sm">{c.Category_Name}</td>
                    <td className="px-4 py-3 font-medium text-[#536B4D]">{c.Subcategory_Name}</td>
                    <td className="px-4 py-3 text-gray-600">{c.Description}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                        {c.Status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
