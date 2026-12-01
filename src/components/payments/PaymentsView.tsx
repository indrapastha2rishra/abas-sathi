/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import {
  CreditCard,
  Receipt,
  QrCode,
  CheckCircle2,
  AlertCircle,
  Clock,
  Printer,
  ShieldCheck,
  Search,
  ArrowRight,
  FileCheck,
  PlusCircle,
  RefreshCw,
  Download,
  MessageCircle,
  Calendar,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Loader2,
} from 'lucide-react';
import { WhatsAppShareModal } from '../modals/WhatsAppShareModal';
import {
  buildReceiptWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { generateReceiptPdfFile } from '../../utils/pdfDocumentGenerator';
import { BillWiseDetails, PaymentMode, FundInflowRegister } from '../../types/database';
import { formatDateDisplay } from '../../utils/dateFormat';
import {
  computeInvoiceOutstandingBills,
  isConfirmedReceipt,
  isExcludedAllocationStatus,
  isExcludedInvoiceStatus,
  roundMoney,
  toInvoiceAmount,
} from '../../utils/invoiceOutstanding';
import {
  filterResidentScopedRecords,
  filterScopedAllocationsForInvoices,
  sortResidentInvoicesNewestFirst,
  sortResidentReceiptsNewestFirst,
  summarizeReceipts,
} from '../../utils/residentPortalHelpers';
import {
  filterLinkedBillAllocations,
  filterLinkedPaymentHistory,
  linkBillAllocationsWithReceipts,
  linkPaymentHistoryWithAllocations,
} from '../../utils/paymentHistoryLinker';
import {
  MONTH_OPTIONS,
  buildFinancialYearOptions,
  getMonthLabel,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from '../../utils/registerPeriodFilter';

interface Props {
  initialSubTab?: 'pay_now' | 'receipts' | 'allocation' | 'advances' | 'record';
}

const toAmt = toInvoiceAmount;

const fmtAmt = (v: unknown): string => toAmt(v).toFixed(2);

export const PaymentsView: React.FC<Props> = ({ initialSubTab = 'receipts' }) => {
  const {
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
    residentProperty,
    properties,
    owners,
    ownerships,
    invoices,
    receipts,
    billAllocations,
    bankAccounts,
    financialYears,
    submitResidentPayment,
    uploadPrivateFile,
    getPrivateFile,
    confirmAndAllocatePayment,
    setPreviewReceipt,
    societySettings,
    t,
  } = useApp();
  const [whatsappReceipt, setWhatsappReceipt] = useState<{ rec: FundInflowRegister; allocs: any[] } | null>(null);

  const [subTab, setSubTab] = useState<'pay_now' | 'receipts' | 'allocation' | 'advances' | 'record'>(
    initialSubTab
  );

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab, activeRole]);

  const handleSelectSubTab = (nextTab: 'pay_now' | 'receipts' | 'allocation' | 'advances' | 'record') => {
    setSubTab(nextTab);
    if (activeRole === 'Resident') return;
    const navTabMap: Partial<Record<'receipts' | 'allocation' | 'advances' | 'record', string>> = {
      record: 'payments_record',
      receipts: 'payments_receipts',
      allocation: 'payments_allocation',
      advances: 'payments_advances',
    };
    const targetNavTab = navTabMap[nextTab as 'receipts' | 'allocation' | 'advances' | 'record'];
    if (targetNavTab && canAccessTab(targetNavTab)) {
      setActiveTab(targetNavTab);
    }
  };

  // Financial Year & Month filtering state for Staff Receipt Register
  const isStaffReceiptRegister = activeRole !== 'Resident' && subTab === 'receipts';
  const fyOptions = useMemo(() => buildFinancialYearOptions(financialYears), [financialYears]);
  const defaultFyId = useMemo(() => resolveDefaultFinancialYearId(fyOptions), [fyOptions]);
  const defaultMonth = useMemo(() => resolveDefaultMonth(), []);
  const [selectedFyId, setSelectedFyId] = useState<string>(() => resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears)));
  const [selectedMonth, setSelectedMonth] = useState<number>(() => resolveDefaultMonth());
  const [registerPage, setRegisterPage] = useState<number>(1);
  const registerLimit = 50;
  const [registerReceipts, setRegisterReceipts] = useState<FundInflowRegister[]>([]);
  const [registerTotal, setRegisterTotal] = useState<number>(0);
  const [registerTotalPages, setRegisterTotalPages] = useState<number>(0);
  const [registerLoading, setRegisterLoading] = useState<boolean>(false);
  const [registerError, setRegisterError] = useState<string>('');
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
    if (!isStaffReceiptRegister || !activeFyOption) return;
    let cancelled = false;
    const forceRefresh = forceNextFetchRef.current;
    forceNextFetchRef.current = false;
    setRegisterLoading(true);
    setRegisterError('');

    fetchModulePeriodPage<FundInflowRegister>({
      module: 'receipts',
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
        setRegisterReceipts(Array.isArray(res.data) ? res.data : []);
        setRegisterTotal(Number(res.pagination?.total || 0));
        setRegisterTotalPages(Number(res.pagination?.totalPages || 0));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setRegisterReceipts([]);
        setRegisterTotal(0);
        setRegisterTotalPages(0);
        setRegisterError(err?.message || 'Unable to load receipts for the selected period.');
      })
      .finally(() => {
        if (!cancelled) setRegisterLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isStaffReceiptRegister,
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
    setReceiptSearch('');
    setReceiptStatusFilter('All');
    setRegisterPage(1);
  };

  // Financial Year & Month filtering state for Staff Bill-wise Details Register
  const isStaffAllocationRegister = activeRole !== 'Resident' && subTab === 'allocation';
  const [allocFyId, setAllocFyId] = useState<string>(() => resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears)));
  const [allocMonth, setAllocMonth] = useState<number>(() => resolveDefaultMonth());
  const [allocPage, setAllocPage] = useState<number>(1);
  const allocLimit = 50;
  const [allocRows, setAllocRows] = useState<BillWiseDetails[]>([]);
  const [allocTotal, setAllocTotal] = useState<number>(0);
  const [allocTotalPages, setAllocTotalPages] = useState<number>(0);
  const [allocLoading, setAllocLoading] = useState<boolean>(false);
  const [allocError, setAllocError] = useState<string>('');
  const [allocSearch, setAllocSearch] = useState<string>('');
  const [allocReloadTick, setAllocReloadTick] = useState<number>(0);
  const forceNextAllocFetchRef = useRef<boolean>(false);

  useEffect(() => {
    if (!fyOptions.some((opt) => opt.fyId === allocFyId)) {
      setAllocFyId(defaultFyId);
    }
  }, [fyOptions, allocFyId, defaultFyId]);

  const activeAllocFyOption = useMemo(
    () => fyOptions.find((opt) => opt.fyId === allocFyId) || fyOptions[0],
    [fyOptions, allocFyId]
  );

  const effectiveAllocPeriodRange = useMemo(
    () => resolveEffectiveMonthRangeInFY(activeAllocFyOption?.startDate || '', activeAllocFyOption?.endDate || '', allocMonth),
    [activeAllocFyOption?.startDate, activeAllocFyOption?.endDate, allocMonth]
  );

  const activeAllocFyIdRef = useRef(activeAllocFyOption?.fyId || '');
  activeAllocFyIdRef.current = activeAllocFyOption?.fyId || '';

  useEffect(() => {
    if (!isStaffAllocationRegister || !activeAllocFyOption) return;
    let cancelled = false;
    const forceRefresh = forceNextAllocFetchRef.current;
    forceNextAllocFetchRef.current = false;
    setAllocLoading(true);
    setAllocError('');

    fetchModulePeriodPage<BillWiseDetails>({
      module: 'billWiseDetails',
      fyId: activeAllocFyIdRef.current,
      fromDate: effectiveAllocPeriodRange.fromDate,
      toDate: effectiveAllocPeriodRange.toDate,
      month: allocMonth,
      page: allocPage,
      limit: allocLimit,
      forceRefresh,
    })
      .then((res) => {
        if (cancelled) return;
        setAllocRows(Array.isArray(res.data) ? res.data : []);
        setAllocTotal(Number(res.pagination?.total || 0));
        setAllocTotalPages(Number(res.pagination?.totalPages || 0));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setAllocRows([]);
        setAllocTotal(0);
        setAllocTotalPages(0);
        setAllocError(err?.message || 'Unable to load bill-wise allocations for the selected period.');
      })
      .finally(() => {
        if (!cancelled) setAllocLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    isStaffAllocationRegister,
    effectiveAllocPeriodRange.fromDate,
    effectiveAllocPeriodRange.toDate,
    allocMonth,
    allocPage,
    periodDataRevision,
    allocReloadTick,
  ]);

  const handleAllocFyChange = (nextFyId: string) => {
    setAllocFyId(nextFyId);
    setAllocPage(1);
  };

  const handleAllocMonthChange = (nextMonth: number) => {
    setAllocMonth(nextMonth);
    setAllocPage(1);
  };

  const handleResetAllocPeriodFilter = () => {
    setAllocFyId(defaultFyId);
    setAllocMonth(defaultMonth);
    setAllocSearch('');
    setAllocPage(1);
  };

  // Resident data is scoped to the authenticated flat/ownership in the UI; backend authorization enforces the same scope.
  const residentScopedReceipts = useMemo(
    () =>
      activeRole === 'Resident'
        ? sortResidentReceiptsNewestFirst(
            filterResidentScopedRecords(receipts, residentProperty?.PropertyID, currentUser.Ownership_ID)
          )
        : receipts,
    [activeRole, receipts, residentProperty?.PropertyID, currentUser.Ownership_ID]
  );
  const residentScopedInvoicesRaw = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(invoices, residentProperty?.PropertyID, currentUser.Ownership_ID)
        : invoices,
    [activeRole, invoices, residentProperty?.PropertyID, currentUser.Ownership_ID]
  );
  const residentScopedAllocations = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            residentProperty?.PropertyID,
            currentUser.Ownership_ID,
            residentScopedInvoicesRaw,
            residentScopedReceipts
          )
        : billAllocations.filter((row) => !isExcludedAllocationStatus(row as any)),
    [activeRole, billAllocations, residentProperty?.PropertyID, currentUser.Ownership_ID, residentScopedInvoicesRaw, residentScopedReceipts]
  );

  const computedInvoices = useMemo(
    () => computeInvoiceOutstandingBills(invoices, billAllocations, receipts),
    [invoices, billAllocations, receipts]
  );

  // Resident "Pay Now" flow state
  const myInvoices = useMemo(
    () =>
      sortResidentInvoicesNewestFirst(
        filterResidentScopedRecords(computedInvoices, residentProperty?.PropertyID, currentUser.Ownership_ID).filter(
          (i) =>
            !isExcludedInvoiceStatus(i.Invoice_Status) &&
            toAmt(i.Calculated_Outstanding) > 0
        )
      ),
    [computedInvoices, residentProperty?.PropertyID, currentUser.Ownership_ID]
  );

  const residentReceiptSummary = useMemo(
    () => summarizeReceipts(residentScopedReceipts),
    [residentScopedReceipts]
  );
  const pendingResidentReceipts = residentReceiptSummary.pendingReceipts;
  const pendingResidentAmount = residentReceiptSummary.pendingVerificationAmount;

  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>(
    () => myInvoices.map((i) => i.InvoiceID)
  );
  const [payMode, setPayMode] = useState<PaymentMode>('UPI');
  const [payRef, setPayRef] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [residentRemarks, setResidentRemarks] = useState('');
  const [residentSubmitSuccess, setResidentSubmitSuccess] = useState('');
  const [residentSubmitError, setResidentSubmitError] = useState('');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [receiptStatusFilter, setReceiptStatusFilter] = useState('All');
  const [residentFyId, setResidentFyId] = useState<string>('ALL');
  const [residentMonth, setResidentMonth] = useState<number>(0);
  const [expandedTxnIds, setExpandedTxnIds] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState('');
  const [proofDownloadError, setProofDownloadError] = useState('');
  const invoiceSelectionInitialized = useRef(false);
  useEffect(() => {
    const validIds = new Set(myInvoices.map((i) => i.InvoiceID));
    if (!invoiceSelectionInitialized.current && myInvoices.length > 0) {
      setSelectedInvoiceIds(myInvoices.map((i) => i.InvoiceID));
      invoiceSelectionInitialized.current = true;
      return;
    }
    setSelectedInvoiceIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [myInvoices]);

  // Admin / Accountant "Record Payment" flow state
  const [recordPropertyId, setRecordPropertyId] = useState<string>(() => properties[0]?.PropertyID || '');
  const [recordInvoiceIds, setRecordInvoiceIds] = useState<string[]>([]);
  const [recordAmount, setRecordAmount] = useState<string>('');
  const [recordMode, setRecordMode] = useState<PaymentMode>('UPI');
  const [recordRef, setRecordRef] = useState('');
  const [recordBankAccount, setRecordBankAccount] = useState<string>(() => bankAccounts[0]?.BankAccount_ID || '');
  const [recordRemarks, setRecordRemarks] = useState('');
  const [recordSuccess, setRecordSuccess] = useState('');
  const [recordingPayment, setRecordingPayment] = useState(false);

  useEffect(() => {
    if (!recordPropertyId && properties.length > 0) {
      setRecordPropertyId(properties[0].PropertyID);
    }
  }, [properties, recordPropertyId]);

  useEffect(() => {
    if (!recordBankAccount && bankAccounts.length > 0) {
      setRecordBankAccount(bankAccounts[0].BankAccount_ID);
    }
  }, [bankAccounts, recordBankAccount]);

  const recordPropertyInvoices = useMemo(
    () =>
      computedInvoices.filter(
        (inv) =>
          String(inv.PropertyID || '').trim().toUpperCase() === String(recordPropertyId || '').trim().toUpperCase() &&
          !isExcludedInvoiceStatus(inv.Invoice_Status) &&
          toAmt(inv.Calculated_Outstanding) > 0
      ),
    [computedInvoices, recordPropertyId]
  );

  const selectedRecordOwnership = useMemo(
    () =>
      ownerships.find(
        (o) =>
          String(o.PropertyID || '') === String(recordPropertyId || '') &&
          String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
      ) || ownerships.find((o) => String(o.PropertyID || '') === String(recordPropertyId || '')),
    [ownerships, recordPropertyId]
  );

  const selectedRecordOwner = useMemo(
    () => owners.find((o) => String(o.OwnerID || '') === String(selectedRecordOwnership?.OwnerID || '')),
    [owners, selectedRecordOwnership?.OwnerID]
  );

  const handleToggleRecordInvoice = (invoiceId: string) => {
    setRecordInvoiceIds((prev) => {
      const next = prev.includes(invoiceId) ? prev.filter((id) => id !== invoiceId) : [...prev, invoiceId];
      const selectedTotal = recordPropertyInvoices
        .filter((inv) => next.includes(inv.InvoiceID))
        .reduce((sum, inv) => sum + toAmt(inv.Outstanding_Amount), 0);
      setRecordAmount(selectedTotal > 0 ? selectedTotal.toFixed(2) : '');
      return next;
    });
  };

  const handleAdminRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = toAmt(recordAmount);
    if (!recordPropertyId || numericAmount <= 0 || recordingPayment) return;
    setRecordingPayment(true);
    setActionError('');
    try {
      const created = await submitResidentPayment({
        propertyId: recordPropertyId,
        invoiceIds: recordInvoiceIds,
        amount: numericAmount,
        mode: recordMode,
        reference: recordRef,
        bankAccount: recordBankAccount,
        remarks: recordRemarks,
      });
      setRecordSuccess(`Payment recorded (Transaction ID: ${created.Transaction_ID}) with status "Pending Verification". Verify & allocate it from Receipt Register.`);
      setRecordRef('');
      setRecordRemarks('');
      setRecordInvoiceIds([]);
      setRecordAmount('');
    } catch (error: any) {
      setActionError(error?.message || 'Payment could not be recorded.');
    } finally {
      setRecordingPayment(false);
    }
  };

  const advanceReceipts = useMemo(
    () =>
      receipts.filter(
        (r) => isConfirmedReceipt(r as any) && toAmt(r.Unallocated_Amount) > 0
      ),
    [receipts]
  );

  // Selected invoices total sum
  const payableTotal = myInvoices
    .filter((inv) => selectedInvoiceIds.includes(inv.InvoiceID))
    .reduce((sum, inv) => sum + toAmt(inv.Outstanding_Amount), 0);

  const handleToggleInvoice = (id: string) => {
    setSelectedInvoiceIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const [submittingPayment, setSubmittingPayment] = useState(false);
  const handleResidentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (payableTotal <= 0 || submittingPayment) return;
    setSubmittingPayment(true);
    setResidentSubmitError('');
    try {
      const receipt = await submitResidentPayment({
        invoiceIds: selectedInvoiceIds, amount: payableTotal, mode: payMode, reference: payRef,
        bankAccount: bankAccounts[0]?.BankAccount_ID || '', remarks: residentRemarks,
      });
      let attachmentMessage = '';
      if (proofFile) {
        try {
          await uploadPrivateFile(proofFile, 'Payment Proof', residentProperty?.PropertyID, undefined, 'receipts', receipt.Transaction_ID);
          attachmentMessage = ' Payment proof uploaded.';
        } catch (uploadError:any) {
          attachmentMessage = ` Payment was saved, but proof upload failed: ${uploadError?.message || 'Please contact the Society Admin.'}`;
        }
      }
      setResidentSubmitSuccess(`Payment submitted for verification. Transaction ID: ${receipt.Transaction_ID}.${attachmentMessage} An official receipt will be issued after confirmation.`);
      setProofFile(null);
      setPayRef('');
      setResidentRemarks('');
      window.setTimeout(() => setResidentSubmitSuccess(''), 7000);
    } catch (error:any) {
      setResidentSubmitError(error?.message || 'Payment could not be submitted. Please check the payment register before retrying.');
    } finally { setSubmittingPayment(false); }
  };

  const handleDownloadProof = async (rec: FundInflowRegister) => {
    const fileRef = String(rec.File_Reference || '').trim();
    if (!fileRef) return;
    setProofDownloadError('');
    if (/^https?:\/\//i.test(fileRef)) {
      const a = document.createElement('a');
      a.href = fileRef;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
      return;
    }
    try {
      const res: any = await getPrivateFile(fileRef, rec.PropertyID);
      const bytes = Uint8Array.from(atob(res.data.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: res.data.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.fileName || `payment-proof-${rec.Transaction_ID}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setProofDownloadError(err?.message || 'Unable to download payment proof.');
    }
  };

  // Admin/Accountant confirmation modal state
  const [confirmingReceipt, setConfirmingReceipt] = useState<FundInflowRegister | null>(null);

  const handleConfirmReceipt = async (receipt: FundInflowRegister) => {
    setActionError('');
    try {
      const confirmed = await confirmAndAllocatePayment(receipt.Transaction_ID, undefined, receipt);
      setConfirmingReceipt(null);
      setRegisterReceipts((prev) => prev.map((r) => (r.Transaction_ID === confirmed.Transaction_ID ? confirmed : r)));
      if (isStaffReceiptRegister) {
        forceNextFetchRef.current = true;
        setManualReloadTick((n) => n + 1);
      }
      setPreviewReceipt(confirmed);
    } catch (error: any) {
      setActionError(error?.message || 'Payment confirmation failed.');
    }
  };

  const handleSyncAllPaymentSheets = async () => {
    setActionError('');
    await refreshActiveData();
    if (isStaffReceiptRegister) {
      forceNextFetchRef.current = true;
      setManualReloadTick((n) => n + 1);
    }
    if (isStaffAllocationRegister) {
      forceNextAllocFetchRef.current = true;
      setAllocReloadTick((n) => n + 1);
    }
  };

  const toggleExpandedReceipt = (txnId: string) => {
    setExpandedTxnIds((prev) => ({ ...prev, [txnId]: !prev[txnId] }));
  };

  return (
    <div className="space-y-6">
      {actionError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="font-bold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Title & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-[#536B4D]" />
            {activeRole === 'Resident' && initialSubTab === 'receipts' ? 'Payment History & Receipts / আমার রসিদ' : `${t.navPayments} / পেমেন্ট ও মানি রসিদ`}
          </h1>
          <p className="text-xs text-gray-500">
            Linked live with Fund Inflow Register &amp; Bill Wise Details sheets
          </p>
        </div>

        <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1 rounded-xl border border-[#E8E1D4]">
          {activeRole === 'Resident' ? (
            <>
              {initialSubTab === 'pay_now' && <button
                onClick={() => setSubTab('pay_now')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  subTab === 'pay_now'
                    ? 'bg-[#C97958] text-white shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                Pay Bills Online
              </button>}
              {initialSubTab === 'receipts' && (
                <>
                  <button
                    onClick={() => setSubTab('receipts')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      subTab === 'receipts'
                        ? 'bg-white text-[#536B4D] shadow-xs'
                        : 'text-[#29352D]/70 hover:text-[#29352D]'
                    }`}
                  >
                    My Receipts ({residentScopedReceipts.length})
                  </button>
                  <button
                    onClick={() => setSubTab('allocation')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      subTab === 'allocation'
                        ? 'bg-white text-[#536B4D] shadow-xs'
                        : 'text-[#29352D]/70 hover:text-[#29352D]'
                    }`}
                  >
                    Payment Allocations ({residentScopedAllocations.length})
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {hasPermission('Payments', 'Can_Create') && (
                <button
                  onClick={() => handleSelectSubTab('record')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                    subTab === 'record'
                      ? 'bg-white text-[#536B4D] shadow-xs'
                      : 'text-[#29352D]/70 hover:text-[#29352D]'
                  }`}
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  Record Payment
                </button>
              )}
              <button
                onClick={() => handleSelectSubTab('receipts')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subTab === 'receipts'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                {isStaffReceiptRegister ? `Receipt Register (${registerTotal})` : 'Receipt Register'}
              </button>
              {(hasPermission('Bill Wise Details','Can_Edit') || subTab === 'allocation') && <button
                onClick={() => handleSelectSubTab('allocation')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subTab === 'allocation'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                {isStaffAllocationRegister ? `Bill Allocations (${allocTotal})` : 'Bill Allocations'}
              </button>}
              <button
                onClick={() => handleSelectSubTab('advances')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subTab === 'advances'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                Advance Balances ({advanceReceipts.length})
              </button>
            </>
          )}
        </div>
      </div>

      {/* SUBTAB 0: ADMIN / ACCOUNTANT RECORD PAYMENT */}
      {subTab === 'record' && activeRole !== 'Resident' && (
        <div className="max-w-3xl mx-auto rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-5">
          <div className="border-b border-[#E8E1D4] pb-3">
            <h2 className="text-lg font-bold text-[#29352D] flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-[#536B4D]" />
              Record Society Payment / পেমেন্ট এন্ট্রি
            </h2>
            <p className="text-xs text-gray-500 mt-1">
              Record a flat owner payment into Fund Inflow Register for bank verification and bill-wise allocation.
            </p>
          </div>

          {recordSuccess && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {recordSuccess}
              </span>
              <button
                type="button"
                onClick={() => handleSelectSubTab('receipts')}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer shrink-0"
              >
                Open Receipt Register
              </button>
            </div>
          )}

          <form onSubmit={handleAdminRecordPayment} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Select Flat / Property:</label>
                <select
                  value={recordPropertyId}
                  onChange={(e) => {
                    setRecordPropertyId(e.target.value);
                    setRecordInvoiceIds([]);
                    setRecordAmount('');
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D]"
                  required
                >
                  {properties.map((p) => (
                    <option key={p.PropertyID} value={p.PropertyID}>
                      Flat {p.Flat_No} ({p.Block_Tower || p.PropertyID})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-gray-500 mt-1">
                  Owner: {selectedRecordOwner?.Owner_Name || '—'} | Ownership: {selectedRecordOwnership?.Ownership_ID || '—'}
                </p>
              </div>

              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Bank Account:</label>
                <select
                  value={recordBankAccount}
                  onChange={(e) => setRecordBankAccount(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 text-[#29352D]"
                >
                  <option value="">Select Bank Account (Optional)</option>
                  {bankAccounts
                    .filter((b) => String(b.Status || 'Active') === 'Active')
                    .map((b) => (
                      <option key={b.BankAccount_ID} value={b.BankAccount_ID}>
                        {b.Bank_Name} ({b.Account_Type})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {recordPropertyInvoices.length > 0 && (
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/60 p-3.5 space-y-2">
                <span className="block font-semibold text-[#29352D]">Pending Invoices (Optional selection to auto-fill amount):</span>
                <div className="space-y-1.5 max-h-44 overflow-y-auto">
                  {recordPropertyInvoices.map((inv, idx) => {
                    const checked = recordInvoiceIds.includes(inv.InvoiceID);
                    return (
                      <label
                        key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`}
                        className={`flex items-center justify-between p-2 rounded-lg border cursor-pointer ${
                          checked ? 'border-[#536B4D] bg-white' : 'border-[#E8E1D4] bg-white/70'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleRecordInvoice(inv.InvoiceID)}
                            className="h-3.5 w-3.5"
                          />
                          <span className="font-semibold text-[#29352D]">{inv.Invoice_Number}</span>
                          <span className="text-gray-500">({inv.Purpose} • Due {formatDateDisplay(inv.Due_Date, '—')})</span>
                        </span>
                        <span className="font-bold text-red-700">₹{fmtAmt(inv.Outstanding_Amount)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Amount Received (₹):</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder="e.g. 3700"
                  value={recordAmount}
                  onChange={(e) => setRecordAmount(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-bold text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">Payment Mode:</label>
                <select
                  value={recordMode}
                  onChange={(e) => setRecordMode(e.target.value as PaymentMode)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  <option value="UPI">UPI</option>
                  <option value="NEFT">NEFT</option>
                  <option value="IMPS">IMPS</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Cash</option>
                  <option value="Card">Card</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  UTR / Cheque Ref {recordMode === 'Cash' ? '(Optional)' : '(Required)'}:
                </label>
                <input
                  type="text"
                  required={recordMode !== 'Cash'}
                  placeholder="e.g. UTR123456"
                  value={recordRef}
                  onChange={(e) => setRecordRef(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-mono text-[#29352D]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#29352D] mb-1">Remarks:</label>
              <input
                type="text"
                placeholder="Optional receipt remarks..."
                value={recordRemarks}
                onChange={(e) => setRecordRemarks(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => handleSelectSubTab('receipts')}
                className="px-4 py-2.5 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={recordingPayment || !recordPropertyId || toAmt(recordAmount) <= 0}
                className="px-6 py-2.5 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] shadow-xs cursor-pointer disabled:opacity-50"
              >
                {recordingPayment ? 'Recording Payment…' : 'Record Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 1: RESIDENT "PAY NOW" FLOW (SECTION 12) */}
      {subTab === 'pay_now' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Bank / UPI Instructions & Invoice Selection */}
          <div className="lg:col-span-7 space-y-6">
            {/* Society payment instructions — private bank details are not embedded in frontend source. */}
            <div className="rounded-2xl border-2 border-[#536B4D] bg-white p-6 shadow-xs">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D] uppercase">
                Official Society Payment Channel
              </span>
              <h3 className="text-lg font-bold text-[#29352D] mt-1.5">Society Payment Instructions</h3>
              <p className="text-xs text-gray-600 mt-1">
                Please use only the verified bank or UPI details issued by your Society Admin/Committee. Private bank account information is not embedded in this public website.
              </p>
              <div className="mt-4 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 text-xs text-[#29352D]">
                Contact your Society Admin to obtain the current verified payment details before transferring funds. Do not send money to account details received from unofficial sources.
              </div>

              <div className="mt-3 flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>Important: Please mention Flat {residentProperty?.Flat_No} in your payment remark.</span>
              </div>
            </div>

            {/* Invoices Selection List */}
            <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-bold text-sm text-[#29352D]">
                  Select Bills to Pay / বকেয়া বিল নির্বাচন করুন
                </h3>
                {myInvoices.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedInvoiceIds(myInvoices.map((i) => i.InvoiceID))}
                      className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                    <span className="text-gray-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedInvoiceIds([])}
                      className="font-semibold text-gray-500 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {pendingResidentReceipts.length > 0 && (
                <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 flex items-start gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <span>
                    You already have <strong>{pendingResidentReceipts.length}</strong> payment(s) totalling{' '}
                    <strong>₹{pendingResidentAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong> awaiting admin verification. Avoid duplicate transfers.
                  </span>
                </div>
              )}

              {myInvoices.length > 0 ? (
                <div className="space-y-2">
                  {myInvoices.map((inv, idx) => {
                    const isSelected = selectedInvoiceIds.includes(inv.InvoiceID);
                    return (
                      <div
                        key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`}
                        onClick={() => handleToggleInvoice(inv.InvoiceID)}
                        className={`flex items-center justify-between p-3.5 rounded-xl border-2 transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#536B4D] bg-[#536B4D]/5'
                            : 'border-[#E8E1D4] hover:bg-neutral-50'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}} // handled by parent div
                            className="h-4 w-4 text-[#536B4D] rounded-sm focus:ring-[#536B4D]"
                          />
                          <div>
                            <span className="font-bold text-xs text-[#29352D] block">
                              {inv.Invoice_Number} ({inv.Purpose})
                            </span>
                            <span className="text-[11px] text-gray-500">
                              Period: {formatDateDisplay(inv.Bill_Period_From, '—')} to {formatDateDisplay(inv.Bill_Period_To, '—')} | Due: {formatDateDisplay(inv.Due_Date, '—')}
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-sm text-[#29352D]">
                            ₹{fmtAmt(inv.Outstanding_Amount)}
                          </span>
                          <span className="block text-[10px] text-red-600 font-semibold">
                            {inv.Invoice_Status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-emerald-800 bg-emerald-50 rounded-xl border border-emerald-200 font-semibold">
                  ✓ Great news! Flat {residentProperty?.Flat_No} has zero pending maintenance bills.
                </div>
              )}
            </div>
          </div>

          {/* Right: Payment Submission Form */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs sticky top-24">
              <h3 className="text-sm font-bold text-[#29352D] pb-3 border-b border-[#E8E1D4]">
                Confirm & Submit Payment / পেমেন্ট প্রমাণ জমা দিন
              </h3>

              {residentSubmitSuccess && (
                <div className="my-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {residentSubmitSuccess}
                </div>
              )}
              {residentSubmitError && (
                <div className="my-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {residentSubmitError}
                </div>
              )}

              <form onSubmit={handleResidentSubmit} className="mt-4 space-y-4 text-xs">
                {/* Total Payable Summary */}
                <div className="p-4 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] flex justify-between items-center">
                  <span className="font-semibold text-[#29352D]">Total Payable:</span>
                  <span className="text-2xl font-bold text-[#C97958]">₹{payableTotal.toFixed(2)}</span>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">Payment Mode:</label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  >
                    <option value="UPI">UPI (Google Pay, PhonePe, Paytm)</option>
                    <option value="NEFT">NEFT / RTGS Net Banking</option>
                    <option value="IMPS">IMPS Instant Transfer</option>
                    <option value="Cheque">Account Payee Cheque</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    Transaction Reference / UTR Number:
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. UPI/61029481928 or UTR..."
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-mono text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    Enter the 12-digit transaction ID or reference from your bank receipt.
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    Payment Proof Attachment:
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                      className="flex-1 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                    />
                  </div>
                  <p className="text-[10px] text-gray-500 mt-1">
                    {proofFile ? `${proofFile.name} · ${(proofFile.size / 1024).toFixed(0)} KB` : 'Optional · PDF, JPG or PNG · Maximum 5 MB. The file is uploaded privately to your society Drive folder.'}
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">Notes (Optional):</label>
                  <input
                    type="text"
                    placeholder="e.g. Paid for May maintenance"
                    value={residentRemarks}
                    onChange={(e) => setResidentRemarks(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  />
                </div>

                {/* Section 12 Requirement Banner */}
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] leading-relaxed">
                  <strong>Verification Policy:</strong> Submitted payments remain in <em>"Pending Verification"</em> status until verified by society accountant/admin against bank statements. Once verified, official Money Receipt with digital serial is issued.
                </div>

                <button
                  type="submit"
                  disabled={payableTotal <= 0 || !payRef || submittingPayment}
                  className="w-full rounded-xl bg-[#C97958] py-3 text-xs font-bold text-white shadow-xs hover:bg-[#A95D3E] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  {submittingPayment ? 'Saving payment & uploading proof…' : 'Submit Payment For Verification'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: RECEIPT REGISTER / PAYMENT HISTORY */}
      {subTab === 'receipts' && (() => {
        const sourceReceipts = isStaffReceiptRegister ? registerReceipts : residentScopedReceipts;
        const sourceAllocations = residentScopedAllocations;
        const { entries: linkedEntries, summary: linkedSummary } = linkPaymentHistoryWithAllocations({
          receipts: sourceReceipts,
          billAllocations: sourceAllocations,
          invoices: activeRole === 'Resident' ? residentScopedInvoicesRaw : invoices,
          properties,
          owners,
          ownerships,
        });
        const residentFyOpt =
          activeRole === 'Resident' && residentFyId !== 'ALL'
            ? fyOptions.find((f) => f.fyId === residentFyId)
            : undefined;
        const filteredEntries = filterLinkedPaymentHistory(linkedEntries, {
          search: receiptSearch,
          status: receiptStatusFilter,
          fyFromDate: residentFyOpt?.startDate || '',
          fyToDate: residentFyOpt?.endDate || '',
          month: activeRole === 'Resident' ? residentMonth : 0,
        });
        const confirmedSum = linkedSummary.confirmedReceivedTotal;
        const allocatedSum = linkedSummary.allocatedTotal;
        const advanceSum = linkedSummary.unallocatedTotal;
        const colSpanCount = 11;
        return (
          <div className="space-y-4">
            {activeRole === 'Resident' && dataLoadError && (
              <div
                role="alert"
                className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3"
              >
                <span className="font-semibold">{dataLoadError}</span>
                <button
                  type="button"
                  onClick={() => void handleSyncAllPaymentSheets()}
                  disabled={isRefreshingData}
                  className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800 cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
            {activeRole === 'Resident' && isDashboardLoading && residentScopedReceipts.length === 0 && !dataLoadError && (
              <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white px-4 py-3 text-xs font-semibold text-[#536B4D] flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading payment records for your flat…</span>
              </div>
            )}
            {activeRole === 'Resident' && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">Confirmed Payments</p>
                  <p className="mt-1 text-lg font-bold text-emerald-700">₹{confirmedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">Fund Inflow Register ({linkedSummary.confirmedCount})</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">Bill-wise Allocated</p>
                  <p className="mt-1 text-lg font-bold text-[#536B4D]">₹{allocatedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">Bill Wise Details ({linkedSummary.linkedAllocationsCount} bills)</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">Advance / Pending</p>
                  <p className="mt-1 text-lg font-bold text-amber-700">₹{advanceSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    Pending: {pendingResidentReceipts.length} (₹{pendingResidentAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })})
                  </p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-gray-500">Total Receipts</p>
                    <p className="mt-1 text-lg font-bold text-[#29352D]">{residentScopedReceipts.length}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSyncAllPaymentSheets()}
                    disabled={isRefreshingData}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E8E1D4] px-2.5 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                </div>
              </div>
            )}

            {activeRole === 'Resident' && (
              <div className="bg-white p-3.5 rounded-2xl border border-[#E8E1D4] shadow-2xs flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[160px]">
                    <label htmlFor="resident-history-fy" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Financial Year
                    </label>
                    <select
                      id="resident-history-fy"
                      aria-label="Financial Year"
                      value={residentFyId}
                      onChange={(e) => setResidentFyId(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      <option value="ALL">All Financial Years</option>
                      {fyOptions.map((fy) => (
                        <option key={fy.fyId} value={fy.fyId}>
                          {fy.label}{fy.isCurrent ? ' (Current)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-[150px]">
                    <label htmlFor="resident-history-month" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Month
                    </label>
                    <select
                      id="resident-history-month"
                      aria-label="Month"
                      value={residentMonth}
                      onChange={(e) => setResidentMonth(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      <option value={0}>All Months</option>
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {(residentFyId !== 'ALL' || residentMonth !== 0 || receiptSearch || receiptStatusFilter !== 'All') && (
                    <button
                      type="button"
                      onClick={() => {
                        setResidentFyId('ALL');
                        setResidentMonth(0);
                        setReceiptSearch('');
                        setReceiptStatusFilter('All');
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D] hover:bg-[#EFE9DC] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#536B4D]" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-gray-500">
                  Showing <strong>{filteredEntries.length}</strong> of <strong>{linkedEntries.length}</strong> payment(s)
                </span>
              </div>
            )}

            {proofDownloadError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{proofDownloadError}</span>
              </div>
            )}

            {isStaffReceiptRegister && (
              <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 flex-1">
                    <div className="min-w-[170px]">
                      <label htmlFor="receipt-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        Financial Year
                      </label>
                      <div className="relative">
                        <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                        <select
                          id="receipt-fy-filter"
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
                      <label htmlFor="receipt-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        Month
                      </label>
                      <select
                        id="receipt-month-filter"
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

                    <button
                      type="button"
                      onClick={() => void handleSyncAllPaymentSheets()}
                      disabled={isRefreshingData || registerLoading}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData || registerLoading ? 'animate-spin' : ''}`} />
                      <span>Sync Sheets</span>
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

            <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
              <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-[#29352D] text-sm">{activeRole === 'Resident' ? 'My Payment History & Receipts / আমার রসিদ' : 'Fund Inflow Register / প্রাপ্তি রেজিস্টার'}</h3>
                  <p className="text-xs text-gray-500">
                    {activeRole === 'Resident'
                      ? 'Linked with Fund Inflow Register and Bill Wise Details sheets'
                      : 'Official Society Receipts linked with Bill Wise Details adjustments'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                    <input
                      type="text"
                      placeholder={activeRole === 'Resident' ? 'Search receipt, UTR, or invoice...' : 'Search receipt, flat, owner, invoice...'}
                      value={receiptSearch}
                      onChange={(e) => setReceiptSearch(e.target.value)}
                      className="rounded-xl border border-[#E8E1D4] bg-white pl-8 pr-3 py-1.5 text-xs text-[#29352D]"
                    />
                  </div>
                  <select
                    aria-label="Receipt Status Filter"
                    value={receiptStatusFilter}
                    onChange={(e) => setReceiptStatusFilter(e.target.value)}
                    className="rounded-xl border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-xs text-[#29352D]"
                  >
                    <option value="All">All Statuses</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Pending Verification">Pending Verification</option>
                    <option value="Unallocated Advance">Unallocated Advance</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                  {activeRole !== 'Resident' && (
                    <span className="text-xs text-gray-500 font-medium">{registerTotal} Total Receipts</span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#536B4D] text-white">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Receipt No</th>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Flat No</th>
                      <th className="px-4 py-3 font-semibold">Payer Name</th>
                      <th className="px-4 py-3 font-semibold">Mode &amp; Ref</th>
                      <th className="px-4 py-3 font-semibold text-right">Received (₹)</th>
                      <th className="px-4 py-3 font-semibold text-right">Allocated (₹)</th>
                      <th className="px-4 py-3 font-semibold text-right">Unallocated (₹)</th>
                      <th className="px-4 py-3 font-semibold">Adjusted Bills (Bill Wise Details)</th>
                      <th className="px-4 py-3 font-semibold text-center">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {filteredEntries.map((entry) => {
                      const rec = entry.receipt;
                      const allocs = entry.linkedAllocations;
                      const rawAllocs = allocs.map((item) => item.allocation);
                      const isExpanded =
                        expandedTxnIds[entry.transactionId] !== undefined
                          ? expandedTxnIds[entry.transactionId]
                          : activeRole === 'Resident' && allocs.length > 0;
                      return (
                        <React.Fragment key={entry.transactionId || entry.receiptNumber}>
                          <tr className="hover:bg-neutral-50 transition-colors">
                            <td className="px-4 py-3 font-bold text-[#29352D]">
                              <div>{entry.receiptNumber || entry.transactionId}</div>
                              {entry.receiptNumber && entry.transactionId && (
                                <div className="font-mono text-[10px] font-normal text-gray-400">{entry.transactionId}</div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-gray-500">{formatDateDisplay(entry.dateOfReceived, '—')}</td>
                            <td className="px-4 py-3 font-bold text-[#536B4D]">{entry.flatNo || '—'}</td>
                            <td className="px-4 py-3 font-medium">{entry.ownerName || '—'}</td>
                            <td className="px-4 py-3 font-mono text-[11px] text-gray-600">
                              {entry.receivedMode || '—'} • {entry.receivedReference || '—'}
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-[#29352D]">
                              ₹{fmtAmt(entry.receivedAmount)}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-emerald-700">
                              ₹{fmtAmt(entry.allocatedAmount)}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-amber-700">
                              ₹{fmtAmt(entry.unallocatedAmount)}
                            </td>
                            <td className="px-4 py-3">
                              {allocs.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {allocs.slice(0, 2).map((a) => (
                                    <span
                                      key={a.allocationId || `${a.transactionId}-${a.invoiceNumber}`}
                                      className="inline-flex items-center rounded-md border border-[#E8E1D4] bg-[#F7F4EC] px-1.5 py-0.5 text-[10px] font-semibold text-[#29352D]"
                                    >
                                      {a.invoiceNumber}
                                    </span>
                                  ))}
                                  {allocs.length > 2 && (
                                    <span className="text-[10px] font-semibold text-gray-500">+{allocs.length - 2} more</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandedReceipt(entry.transactionId)}
                                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#536B4D] hover:underline cursor-pointer ml-1"
                                  >
                                    {isExpanded ? (
                                      <>
                                        <ChevronUp className="h-3 w-3" />
                                        <span>Hide</span>
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown className="h-3 w-3" />
                                        <span>Details ({allocs.length})</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              ) : entry.isConfirmed ? (
                                <span className="text-[11px] text-amber-700 font-medium">Advance Credit</span>
                              ) : (
                                <span className="text-[11px] text-gray-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span
                                className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                  entry.isConfirmed
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : entry.isRejected
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {entry.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right space-x-2">
                              {entry.isPending && activeRole !== 'Resident' && hasPermission('Payments','Can_Approve') ? (
                                <button
                                  onClick={() => setConfirmingReceipt(rec)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[11px] hover:bg-emerald-800 shadow-2xs cursor-pointer"
                                >
                                  Verify & Allocate
                                </button>
                              ) : entry.isConfirmed ? (
                                <>
                                  <button onClick={() => setPreviewReceipt(rec)} className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer">View Receipt</button>
                                  {canUseWhatsAppMessaging(activeRole) && (
                                    <button
                                      type="button"
                                      onClick={() => setWhatsappReceipt({ rec, allocs: rawAllocs })}
                                      title="Send Money Receipt via WhatsApp"
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      <MessageCircle className="h-3.5 w-3.5" />
                                      <span>WhatsApp</span>
                                    </button>
                                  )}
                                </>
                              ) : entry.isRejected ? (
                                <span className="text-[10px] text-red-700 font-semibold">{entry.status}</span>
                              ) : (
                                <span className="text-[10px] text-amber-700">Awaiting verification</span>
                              )}
                              {rec.File_Reference && (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadProof(rec)}
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#536B4D] hover:underline cursor-pointer"
                                >
                                  <Download className="h-3 w-3" />
                                  <span>Proof</span>
                                </button>
                              )}
                            </td>
                          </tr>
                          {isExpanded && allocs.length > 0 && (
                            <tr className="bg-[#F7F4EC]/70">
                              <td colSpan={colSpanCount} className="px-4 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                  <div className="font-semibold text-[#536B4D]">
                                    Bill-wise Allocation (Bill Wise Details) / বিল অনুযায়ী সমন্বয়
                                  </div>
                                  <div className="text-[11px] text-gray-600">
                                    Total Allocated: <strong className="text-emerald-700">₹{fmtAmt(entry.allocatedAmount)}</strong>
                                    {' · '}
                                    Remaining Advance: <strong className="text-amber-700">₹{fmtAmt(entry.unallocatedAmount)}</strong>
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {allocs.map((a) => (
                                    <div key={a.allocationId || `${a.transactionId}-${a.invoiceNumber}`} className="rounded-lg border border-[#E8E1D4] bg-white px-3 py-2 text-[11px] min-w-[200px]">
                                      <div className="flex items-center justify-between gap-2">
                                        <strong className="text-[#29352D]">{a.invoiceNumber}</strong>
                                        <span className="font-mono text-[10px] text-gray-400">{a.allocationId}</span>
                                      </div>
                                      {a.invoicePurpose && (
                                        <span className="block text-gray-600">{a.invoicePurpose}</span>
                                      )}
                                      <span className="block text-gray-500">
                                        Date: {formatDateDisplay(a.allocationDate, '—')} · Invoice: ₹{a.invoiceAmount.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
                                      </span>
                                      <span className="block text-emerald-700 font-semibold">
                                        Allocated: ₹{a.allocatedAmount.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
                                      </span>
                                      <span className="block text-amber-700">
                                        Balance After: ₹{a.outstandingAfter.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {isStaffReceiptRegister && registerLoading && filteredEntries.length === 0 && (
                      <tr>
                        <td colSpan={colSpanCount} className="px-4 py-8 text-center text-[#536B4D]">
                          <div className="inline-flex items-center gap-2 font-medium">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Loading receipts for {getMonthLabel(selectedMonth)} (FY {activeFyOption?.label || '—'})...</span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {!(isStaffReceiptRegister && registerLoading) && filteredEntries.length === 0 && (
                      <tr>
                        <td colSpan={colSpanCount} className="px-4 py-8 text-center text-gray-500 italic">
                          {isStaffReceiptRegister
                            ? (registerReceipts.length === 0
                                ? 'No records found for the selected period'
                                : 'No records found for the selected period matching your search or status filter.')
                            : activeRole === 'Resident'
                            ? (residentScopedReceipts.length === 0
                                ? 'No payment records found.'
                                : 'No payment records found matching your search or status filter.')
                            : 'No receipts recorded yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {isStaffReceiptRegister && registerTotal > 0 && (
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
        );
      })()}

      {/* SUBTAB 3: BILL-WISE ALLOCATION REGISTER */}
      {subTab === 'allocation' && (() => {
        const baseAllocations = activeRole === 'Resident' ? residentScopedAllocations : allocRows;
        const linkedReceiptsPool = activeRole === 'Resident'
          ? residentScopedReceipts
          : [...receipts, ...registerReceipts];
        const linkedAllocations = linkBillAllocationsWithReceipts({
          receipts: linkedReceiptsPool,
          billAllocations: baseAllocations,
          invoices: activeRole === 'Resident' ? residentScopedInvoicesRaw : invoices,
          properties,
          owners,
          ownerships,
        });
        const allocationsForView = filterLinkedBillAllocations(linkedAllocations, {
          search: allocSearch,
        });
        const totalAllocatedView = roundMoney(
          allocationsForView.reduce((sum, item) => sum + item.allocatedAmount, 0)
        );
        return (
        <div className="space-y-4">
          {isStaffAllocationRegister && (
            <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-end gap-3 flex-1">
                  <div className="min-w-[170px]">
                    <label htmlFor="alloc-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Financial Year
                    </label>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                      <select
                        id="alloc-fy-filter"
                        aria-label="Financial Year"
                        value={activeAllocFyOption?.fyId || ''}
                        onChange={(e) => handleAllocFyChange(e.target.value)}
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
                    <label htmlFor="alloc-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      Month
                    </label>
                    <select
                      id="alloc-month-filter"
                      aria-label="Month"
                      value={allocMonth}
                      onChange={(e) => handleAllocMonthChange(Number(e.target.value))}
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
                    onClick={handleResetAllocPeriodFilter}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#EFE9DC] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#536B4D]" />
                    <span>Reset Filter</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSyncAllPaymentSheets()}
                    disabled={isRefreshingData || allocLoading}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData || allocLoading ? 'animate-spin' : ''}`} />
                    <span>Sync Sheets</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] px-3 py-1.5 text-[#29352D] font-medium">
                    <span className="text-gray-500">Period:</span>
                    <strong className="text-[#536B4D]">{getMonthLabel(allocMonth)}</strong>
                    <span className="text-gray-400">•</span>
                    <strong>FY {activeAllocFyOption?.label || '—'}</strong>
                  </span>
                  {allocLoading && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#536B4D]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Loading...</span>
                    </span>
                  )}
                </div>
              </div>
              {allocError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{allocError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => { forceNextAllocFetchRef.current = true; setAllocReloadTick((n) => n + 1); }}
                    className="font-semibold underline cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-[#29352D] text-sm">
                  {activeRole === 'Resident' ? 'My Payment Allocations (Bill-wise)' : 'Bill-wise Details Register (Sheet G)'}
                </h3>
                <p className="text-xs text-gray-500">
                  {activeRole === 'Resident'
                    ? 'Bill Wise Details linked directly to your Fund Inflow Register receipts and invoices'
                    : 'Bill Wise Details linked to Fund Inflow Register receipts and individual invoices'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Search allocation, receipt, invoice, flat..."
                    value={allocSearch}
                    onChange={(e) => setAllocSearch(e.target.value)}
                    className="rounded-xl border border-[#E8E1D4] bg-white pl-8 pr-3 py-1.5 text-xs text-[#29352D]"
                  />
                </div>
                {activeRole === 'Resident' && (
                  <button
                    type="button"
                    onClick={() => void handleSyncAllPaymentSheets()}
                    disabled={isRefreshingData}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                )}
                <span className="text-xs text-gray-500 font-medium">
                  {isStaffAllocationRegister ? `${allocTotal} Total Allocations` : `${allocationsForView.length} Allocations`}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Allocation ID</th>
                    <th className="px-4 py-3 font-semibold">Receipt / Txn (Fund Inflow)</th>
                    <th className="px-4 py-3 font-semibold">Invoice No</th>
                    <th className="px-4 py-3 font-semibold">Flat / Owner</th>
                    <th className="px-4 py-3 font-semibold">Allocation Date</th>
                    <th className="px-4 py-3 font-semibold text-right">Invoice Amt</th>
                    <th className="px-4 py-3 font-semibold text-right">O/S Before</th>
                    <th className="px-4 py-3 font-semibold text-right text-emerald-200">Allocated Amount</th>
                    <th className="px-4 py-3 font-semibold text-right">O/S After</th>
                    <th className="px-4 py-3 font-semibold text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {allocationsForView.map((item) => {
                    const canPreview = Boolean(item.receipt && isConfirmedReceipt(item.receipt as any) && item.receipt.Receipt_Number);
                    return (
                      <tr key={item.allocationId || `${item.transactionId}-${item.invoiceId}`} className="hover:bg-neutral-50 transition-colors">
                        <td className="px-4 py-3 font-mono text-gray-500">{item.allocationId || '—'}</td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#29352D]">{item.receiptNumber || item.transactionId || '—'}</div>
                          <div className="text-[10px] text-gray-500">
                            {item.receiptDate ? formatDateDisplay(item.receiptDate, '—') : '—'}
                            {item.receiptMode ? ` · ${item.receiptMode}` : ''}
                            {item.receiptStatus ? ` · ${item.receiptStatus}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#29352D]">{item.invoiceNumber || '—'}</div>
                          {item.invoicePurpose && (
                            <div className="text-[10px] text-gray-500">{item.invoicePurpose}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#536B4D]">
                            {item.flatNo ? `Flat ${item.flatNo}` : item.propertyId || '—'}
                          </div>
                          {item.ownerName && (
                            <div className="text-[10px] text-gray-500">{item.ownerName}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600">{formatDateDisplay(item.allocationDate, '—')}</td>
                        <td className="px-4 py-3 text-right">₹{fmtAmt(item.invoiceAmount)}</td>
                        <td className="px-4 py-3 text-right text-gray-500">₹{fmtAmt(item.outstandingBefore)}</td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-700">
                          +₹{fmtAmt(item.allocatedAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-[#29352D]">
                          ₹{fmtAmt(item.outstandingAfter)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canPreview && item.receipt ? (
                            <button
                              type="button"
                              onClick={() => setPreviewReceipt(item.receipt)}
                              className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                            >
                              View Receipt
                            </button>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {isStaffAllocationRegister && allocLoading && allocationsForView.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-[#536B4D]">
                        <div className="inline-flex items-center gap-2 font-medium">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Loading bill-wise allocations for {getMonthLabel(allocMonth)} (FY {activeAllocFyOption?.label || '—'})...</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!(isStaffAllocationRegister && allocLoading) && allocationsForView.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-gray-500 italic">
                        {isStaffAllocationRegister
                          ? (allocRows.length === 0
                              ? 'No records found for the selected period'
                              : 'No records found for the selected period matching your search.')
                          : 'No payment allocation records found.'}
                      </td>
                    </tr>
                  )}
                </tbody>
                {allocationsForView.length > 0 && (
                  <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] text-xs font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={7} className="px-4 py-2.5 text-right">Total Allocated (Displayed):</td>
                      <td className="px-4 py-2.5 text-right text-emerald-700">₹{fmtAmt(totalAllocatedView)}</td>
                      <td colSpan={2} className="px-4 py-2.5"></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {isStaffAllocationRegister && allocTotal > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-[#E8E1D4] bg-[#F7F4EC] text-xs text-[#29352D]">
                <span>
                  Showing {(allocPage - 1) * allocLimit + 1}–{Math.min(allocPage * allocLimit, allocTotal)} of{' '}
                  <strong>{allocTotal}</strong> records for {getMonthLabel(allocMonth)} (FY {activeAllocFyOption?.label || '—'})
                </span>
                {allocTotalPages > 1 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={allocPage <= 1 || allocLoading}
                      onClick={() => setAllocPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1 font-semibold text-[#29352D] hover:bg-neutral-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Prev</span>
                    </button>
                    <span className="font-semibold">
                      Page {allocPage} of {allocTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={allocPage >= allocTotalPages || allocLoading}
                      onClick={() => setAllocPage((p) => Math.min(allocTotalPages, p + 1))}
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
        );
      })()}

      {/* SUBTAB 4: ADVANCE BALANCES */}
      {subTab === 'advances' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">Advance Payments Register</h3>
            <p className="text-xs text-gray-500">Unallocated payments held for future monthly billing</p>
          </div>

          <div className="p-6 space-y-4">
            {advanceReceipts.map((rec) => (
              <div
                key={rec.Transaction_ID}
                className="flex items-center justify-between p-4 rounded-xl bg-amber-50/60 border border-amber-200 text-xs"
              >
                <div>
                  <span className="font-bold text-amber-900 text-sm">Flat {rec.Flat_No} • {rec.Owner_Name}</span>
                  <p className="text-gray-600 mt-0.5">
                    Receipt: {rec.Receipt_Number || rec.Transaction_ID} | Received: ₹{fmtAmt(rec.Received_Amount)} via {rec.Received_Mode}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-gray-500 block">Available Advance Credit</span>
                  <span className="text-lg font-bold text-amber-900">₹{fmtAmt(rec.Unallocated_Amount)}</span>
                </div>
              </div>
            ))}
            {advanceReceipts.length === 0 && (
              <p className="text-xs text-gray-500 italic text-center p-6">No advance balances remaining.</p>
            )}
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL (Accountant / Admin) */}
      {confirmingReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-[#E8E1D4] space-y-4 text-xs">
            <h3 className="text-base font-bold text-[#29352D] border-b border-[#E8E1D4] pb-2">
              Confirm Receipt & Allocate / পেমেন্ট যাচাই ও সমন্বয়
            </h3>
            <p className="text-[#29352D]/80">
              Confirm bank realization of <strong>₹{fmtAmt(confirmingReceipt.Received_Amount)}</strong> from{' '}
              <strong>{confirmingReceipt.Owner_Name}</strong> (Flat {confirmingReceipt.Flat_No}).
            </p>
            <div className="p-3 rounded-xl bg-[#F7F4EC] space-y-1 font-mono text-[11px]">
              <p>Reference: {confirmingReceipt.Received_Reference}</p>
              <p>Mode: {confirmingReceipt.Received_Mode}</p>
              <p>Target Account: {confirmingReceipt.Bank_Account}</p>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
              <button
                onClick={() => setConfirmingReceipt(null)}
                className="px-4 py-2 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100"
              >
                Cancel
              </button>
              <button
                onClick={() => handleConfirmReceipt(confirmingReceipt)}
                className="px-5 py-2 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 shadow-xs"
              >
                Verify & Apply Allocation
              </button>
            </div>
          </div>
        </div>
      )}
      {whatsappReceipt && (() => {
        const contact = resolveOwnerContactForRecord(whatsappReceipt.rec, owners, ownerships);
        return (
          <WhatsAppShareModal
            isOpen={Boolean(whatsappReceipt)}
            onClose={() => setWhatsappReceipt(null)}
            activeRole={activeRole}
            title={`Send Money Receipt via WhatsApp — ${whatsappReceipt.rec.Receipt_Number || whatsappReceipt.rec.Transaction_ID}`}
            recipientName={contact.ownerName}
            flatNo={String(whatsappReceipt.rec.Flat_No || whatsappReceipt.rec.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildReceiptWhatsAppMessage({
              receipt: whatsappReceipt.rec,
              allocations: whatsappReceipt.allocs,
              societyName: societySettings.societyName || t.apartmentName,
              ownerName: contact.ownerName,
            })}
            createPdf={() =>
              generateReceiptPdfFile({
                receipt: whatsappReceipt.rec,
                allocations: whatsappReceipt.allocs,
                invoices,
                owners,
                ownerships,
                creatorName: whatsappReceipt.rec.Created_By_Name || (whatsappReceipt.rec.Created_By === currentUser.UserID ? currentUser.Full_Name : undefined),
                societyName: societySettings.societyName || t.apartmentName,
                societyAddress: societySettings.societyAddress,
                societyRegistrationNo: societySettings.societyRegistrationNo,
              })
            }
          />
        );
      })()}
    </div>
  );
};
