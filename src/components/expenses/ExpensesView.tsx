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
import {
  tx,
  translateStatus,
} from '../../utils/i18n';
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
    language,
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
        setRegisterError(
          err?.message ||
            tx(language, 'Unable to load expenses for the selected period.', 'নির্বাচিত সময়কালের খরচের তথ্য লোড করা যায়নি।')
        );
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
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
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
    setFormError('');
    setActionError('');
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
        try {
          await uploadPrivateFile(voucherFile, 'Expense Voucher', undefined, undefined, 'expenses', newExp.Expense_ID);
        } catch (uploadError:any) {
          setActionError(
            tx(
              language,
              `Expense ${newExp.Voucher_No} was saved, but voucher upload failed: ${uploadError?.message || 'Unknown error'}. Retry from Settings → Documents.`,
              `খরচ ${newExp.Voucher_No} সংরক্ষিত হয়েছে, তবে ভাউচার আপলোড ব্যর্থ হয়েছে: ${uploadError?.message || 'অজানা ত্রুটি'}। সেটিংস → ডকুমেন্টস থেকে পুনরায় চেষ্টা করুন।`
            )
          );
        }
      }

      setFormSuccess(
        tx(language, `Voucher ${newExp.Voucher_No} created successfully!`, `ভাউচার ${newExp.Voucher_No} সফলভাবে তৈরি হয়েছে!`)
      );
      setTimeout(() => {
        setFormSuccess('');
        setPreviewVoucher(newExp);
        handleSelectSubTab('register');
      }, 1200);
    } catch (error:any) {
      setFormError(error?.message || tx(language, 'Expense could not be saved.', 'খরচ সংরক্ষণ করা যায়নি।'));
    } finally {
      setSavingExpense(false);
    }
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
            {t.navExpenses}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(
              language,
              'Realized society expenditures with category breakdown, bank reconciliation, and vouchers',
              'বিভাগভিত্তিক বিশ্লেষণ, ব্যাংক সমন্বয় এবং ভাউচারসহ সোসাইটির প্রকৃত খরচের বিবরণ'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1 rounded-xl border border-[#E8E1D4]">
          <button
            onClick={() => handleSelectSubTab('register')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'register' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {activeSubTab === 'register' ? `${t.navExpenseRegister} (${registerTotal})` : t.navExpenseRegister}
          </button>
          {hasPermission('Expenses','Can_Create') && <button
            onClick={() => handleSelectSubTab('add')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1 ${
              activeSubTab === 'add' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5" />
            {t.navAddExpense}
          </button>}
          {(activeRole === 'Admin' || hasPermission('Expenses', 'Can_View')) && <button
            onClick={() => handleSelectSubTab('categories')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'categories' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {tx(language, 'Categories Master', 'বিভাগ মাস্টার')} ({expenseCategories.length})
          </button>}
          {canApproveExpenses && <button
            onClick={() => handleSelectSubTab('pending')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeSubTab === 'pending' ? 'bg-white text-amber-700 shadow-xs' : 'text-[#29352D]/70'
            }`}
          >
            {tx(language, 'Pending Approvals', 'অপেক্ষমাণ অনুমোদন')} ({pendingExpenses.length})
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
                      {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                    </label>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                      <select
                        id="expense-fy-filter"
                        aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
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
                    </div>
                  </div>

                  <div className="min-w-[170px]">
                    <label htmlFor="expense-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Month', 'মাস')}
                    </label>
                    <select
                      id="expense-month-filter"
                      aria-label={tx(language, 'Month', 'মাস')}
                      value={selectedMonth}
                      onChange={(e) => handleMonthChange(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                    >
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
          )}

          {/* Filter & Summary Card */}
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder={tx(language, 'Search voucher no, payee, particulars...', 'ভাউচার নং, প্রাপক বা বিবরণ খুঁজুন...')}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-9 pr-3 py-2 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <select
                aria-label={tx(language, 'Category Filter', 'বিভাগ ফিল্টার')}
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-medium text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
              >
                <option value="All">{tx(language, 'All Categories', 'সকল বিভাগ')}</option>
                {expenseCategories.map((c) => (
                  <option key={c.Category_ID} value={c.Category_Name}>
                    {c.Category_Name}
                  </option>
                ))}
              </select>

              <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 shrink-0">
                {activeSubTab === 'pending'
                  ? `${tx(language, 'Pending Approvals:', 'অপেক্ষমাণ অনুমোদন:')} ${pendingExpenses.length}`
                  : `${tx(language, 'Total Realized:', 'মোট প্রকৃত ব্যয়:')} ₹${totalPaidExpenses.toLocaleString('en-IN')}`}
              </div>
            </div>
          </div>

          {actionError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{actionError}</span>
              </span>
              <button type="button" onClick={() => setActionError('')} className="text-red-700 font-semibold underline cursor-pointer shrink-0">
                {tx(language, 'Dismiss', 'বন্ধ করুন')}
              </button>
            </div>
          )}

          {/* Table */}
          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Voucher No', 'ভাউচার নং')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Payment Date', 'পরিশোধের তারিখ')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Category', 'বিভাগ')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Payee Name', 'প্রাপকের নাম')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Particulars', 'বিবরণ')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Amount (₹)', 'পরিমাণ (₹)')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Mode & Ref', 'মাধ্যম ও রেফারেন্স')}</th>
                    <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Actions', 'কার্যক্রম')}</th>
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
                          {translateStatus(exp.Expense_Status, language)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {exp.Expense_Status === 'Pending Approval' && hasPermission('Expenses','Can_Approve') ? (
                          <button
                            onClick={async () => { setActionError(''); try { await approveExpense(exp.Expense_ID); } catch (error:any) { setActionError(error?.message || tx(language, 'Expense approval failed.', 'খরচ অনুমোদন ব্যর্থ হয়েছে।')); } }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[11px] hover:bg-emerald-800 cursor-pointer shadow-2xs"
                          >
                            {t.actionApprove}
                          </button>
                        ) : exp.Expense_Status === 'Approved' && hasPermission('Expenses','Can_Edit') ? (
                          <button
                            onClick={async () => { setActionError(''); try { await markExpensePaid(exp.Expense_ID, exp); } catch (error:any) { setActionError(error?.message || tx(language, 'Expense payment failed.', 'খরচ পরিশোধ ব্যর্থ হয়েছে।')); } }}
                            className="px-2.5 py-1 rounded-lg bg-[#536B4D] text-white font-bold text-[11px] hover:bg-[#3F523A] cursor-pointer shadow-2xs"
                          >
                            {tx(language, 'Mark Paid', 'পরিশোধিত চিহ্নিত করুন')}
                          </button>
                        ) : (
                          <button
                            onClick={() => setPreviewVoucher(exp)}
                            className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                          >
                            {tx(language, 'Voucher', 'ভাউচার')}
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
                              ? tx(language, 'Loading pending expense approvals...', 'অপেক্ষমাণ খরচের অনুমোদন লোড হচ্ছে...')
                              : tx(
                                  language,
                                  `Loading expenses for ${getMonthLabel(selectedMonth, 'en')} (FY ${activeFyOption?.label || '—'})...`,
                                  `${getMonthLabel(selectedMonth, 'bn')} (অর্থবছর ${activeFyOption?.label || '—'})-এর খরচ লোড হচ্ছে...`
                                )}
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
                              ? tx(language, 'No pending expense approvals.', 'অনুমোদনের অপেক্ষায় কোনো খরচ নেই।')
                              : tx(language, 'No pending approvals matching your search or category filter.', 'আপনার অনুসন্ধান বা বিভাগ ফিল্টারের সাথে কোনো অপেক্ষমাণ অনুমোদন মেলেনি।'))
                          : (registerExpenses.length === 0
                              ? tx(language, 'No records found for the selected period', 'নির্বাচিত সময়কালের জন্য কোনো তথ্য পাওয়া যায়নি')
                              : tx(language, 'No records found for the selected period matching your search or category filter.', 'নির্বাচিত সময়কালে আপনার অনুসন্ধান বা বিভাগ ফিল্টারের সাথে কোনো তথ্য মেলেনি।'))}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {activeSubTab === 'register' && registerTotal > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-[#E8E1D4] bg-[#F7F4EC] text-xs text-[#29352D]">
                <span>
                  {language === 'bn' ? (
                    <>
                      {getMonthLabel(selectedMonth, 'bn')} (অর্থবছর {activeFyOption?.label || '—'})-এর মোট <strong>{registerTotal}</strong>টি রেকর্ডের মধ্যে {(registerPage - 1) * registerLimit + 1}–{Math.min(registerPage * registerLimit, registerTotal)} দেখানো হচ্ছে
                    </>
                  ) : (
                    <>
                      Showing {(registerPage - 1) * registerLimit + 1}–{Math.min(registerPage * registerLimit, registerTotal)} of{' '}
                      <strong>{registerTotal}</strong> records for {getMonthLabel(selectedMonth, 'en')} (FY {activeFyOption?.label || '—'})
                    </>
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

      {/* SUBTAB 2: ADD EXPENSE FORM */}
      {activeSubTab === 'add' && (
        <div className="max-w-2xl mx-auto rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
          <div className="border-b border-[#E8E1D4] pb-3 mb-6">
            <h2 className="text-lg font-bold text-[#29352D]">
              {tx(language, 'Record Society Expenditure', 'নতুন সোসাইটি খরচ অন্তর্ভুক্ত করুন')}
            </h2>
            <p className="text-xs text-gray-500">
              {tx(
                language,
                'Per rules: Only "Paid" expenses are counted in actual cash outflow statements.',
                'নিয়ম অনুযায়ী: শুধুমাত্র "পরিশোধিত" খরচই প্রকৃত নগদ ব্যয়ের বিবরণীতে গণনা করা হয়।'
              )}
            </p>
          </div>

          {formError && (
            <div role="alert" className="mb-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {formSuccess && (
            <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              {formSuccess}
            </div>
          )}

          <form onSubmit={handleCreateExpense} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Expense Category:', 'খরচের বিভাগ:')}</label>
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
                <label className="block font-semibold mb-1">{tx(language, 'Subcategory:', 'উপ-বিভাগ:')}</label>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">{tx(language, 'Payee / Vendor Name:', 'প্রাপক / ভেন্ডরের নাম:')}</label>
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
              <label className="block font-semibold mb-1">{tx(language, 'Particulars:', 'বিবরণ:')}</label>
              <textarea
                required
                rows={2}
                placeholder={tx(language, 'Describe expenditure purpose, invoice reference, or duty hours...', 'খরচের উদ্দেশ্য, বিল রেফারেন্স বা কাজের বিবরণ লিখুন...')}
                value={particulars}
                onChange={(e) => setParticulars(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
              ></textarea>
            </div>

            <div>
              <label className="block font-semibold mb-1">{tx(language, 'Supporting Voucher / Invoice (Optional):', 'সহায়ক ভাউচার / বিল (ঐচ্ছিক):')}</label>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e)=>setVoucherFile(e.target.files?.[0]||null)} className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"/>
              <p className="text-[10px] text-gray-500 mt-1">{tx(language, 'Private Drive upload, PDF/JPG/PNG up to 5 MB.', 'প্রাইভেট ড্রাইভ আপলোড, PDF/JPG/PNG সর্বোচ্চ ৫ এমবি।')}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Amount (₹):', 'টাকার অঙ্ক (₹):')}</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder={tx(language, 'e.g. 5000', 'যেমন ৫০০০')}
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-bold text-base text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tx(language, 'Payment Mode:', 'পরিশোধের মাধ্যম:')}</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as PaymentMode)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  <option value="NEFT">{tx(language, 'NEFT / Net Banking', 'NEFT / নেট ব্যাংকিং')}</option>
                  <option value="UPI">UPI</option>
                  <option value="Cheque">{tx(language, 'Cheque', 'চেক')}</option>
                  <option value="Cash">{tx(language, 'Petty Cash', 'নগদ')}</option>
                  <option value="Card">{tx(language, 'Debit/Credit Card', 'ডেবিট/ক্রেডিট কার্ড')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tx(language, 'UTR / Cheque Ref:', 'UTR / চেক রেফারেন্স:')}</label>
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
                <label className="block font-semibold mb-1">{tx(language, 'Bank Account Disbursed From:', 'ব্যাংক অ্যাকাউন্ট:')}</label>
                <select
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.BankAccount_ID} value={b.BankAccount_ID}>
                      {b.Bank_Name} ({b.Account_Type}) - {tx(language, 'Balance:', 'স্থিতি:')} ₹{b.Current_Balance.toLocaleString('en-IN')}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {language === 'bn' ? (
                  <>নতুন খরচ সর্বদা <strong>অনুমোদনের অপেক্ষায়</strong> হিসেবে সংরক্ষিত হয়। সহায়ক নথি ও ব্যাংক স্থিতি যাচাই করে অনুমোদিত অ্যাডমিন/হিসাবরক্ষক তা অনুমোদন ও পরিশোধ করবেন।</>
                ) : (
                  <>New expenses are always saved as <strong>Pending Approval</strong>. An authorized Admin/Accountant must approve and pay them after checking the supporting documents and available bank balance.</>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => handleSelectSubTab('register')}
                className="px-4 py-2.5 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100 cursor-pointer"
              >
                {t.actionCancel}
              </button>
              <button
                type="submit"
                disabled={savingExpense}
                className="px-6 py-2.5 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] shadow-xs cursor-pointer disabled:opacity-50"
              >
                {savingExpense
                  ? tx(language, 'Saving expense & voucher…', 'খরচ ও ভাউচার সংরক্ষণ হচ্ছে…')
                  : tx(language, 'Create Voucher & Record', 'ভাউচার তৈরি ও সংরক্ষণ করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 3: EXPENSE CATEGORIES MASTER */}
      {activeSubTab === 'categories' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">{tx(language, 'Expense Category Master (Sheet I)', 'খরচের বিভাগ মাস্টার (শিট I)')}</h3>
            <p className="text-xs text-gray-500">{tx(language, 'Row-based structure as mandated by database specification', 'ডেটাবেস কাঠামো অনুযায়ী সারিভিত্তিক বিন্যাস')}</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Category ID', 'বিভাগ আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Category Name', 'বিভাগের নাম')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Default Subcategory', 'ডিফল্ট উপ-বিভাগ')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Description', 'বিবরণ')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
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
                        {translateStatus(c.Status, language)}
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
