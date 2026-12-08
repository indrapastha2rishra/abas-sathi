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
  Upload,
  X,
  ArrowLeft,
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
  autoAllocateAmountAcrossInvoices,
  buildRecordPaymentPreviewDraft,
  computePreviouslyPaidByInvoiceId,
  type RecordPaymentPreviewDraft,
} from '../../utils/recordPaymentHelpers';
import {
  MONTH_OPTIONS,
  buildFinancialYearOptions,
  getMonthLabel,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from '../../utils/registerPeriodFilter';

import {
  tx,
  translateStatus,
  translations,
} from '../../utils/i18n';
import {
  compressAttachmentWithinLimit,
  formatFileSizeKb,
  formatFileSizeLabel,
  MAX_PAYMENT_PROOF_BYTES,
  OVERSIZE_PAYMENT_PROOF_ERROR,
  resolveAttachmentTypeLabel,
} from '../../utils/fileCompression';

interface Props {
  initialSubTab?: 'pay_now' | 'receipts' | 'allocation' | 'advances' | 'record';
}

type ProofAttachmentMeta = {
  originalName: string;
  originalSize: number;
  compressedSize: number;
  fileType: string;
  phase: 'ready' | 'uploading' | 'uploaded' | 'error';
  progress: number;
  message: string;
};

const toAmt = toInvoiceAmount;

const fmtAmt = (v: unknown): string => toAmt(v).toFixed(2);

export const PaymentsView: React.FC<Props> = ({ initialSubTab = 'receipts' }) => {
  const {
    activeRole,
    currentUser,
    residentOwnershipId,
    isAdminResidentPreview,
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
    recordConfirmedPayment,
    setPreviewReceipt,
    societySettings,
    language,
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
        setRegisterError(
          err?.message ||
            tx(language, 'Unable to load receipts for the selected period.', 'নির্বাচিত সময়কালের রসিদ লোড করা যায়নি।')
        );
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
        setAllocError(
          err?.message ||
            tx(
              language,
              'Unable to load bill-wise allocations for the selected period.',
              'নির্বাচিত সময়কালের বিল অনুযায়ী সমন্বয় লোড করা যায়নি।'
            )
        );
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
  const effectiveResidentOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;
  const residentScopedReceipts = useMemo(
    () =>
      activeRole === 'Resident'
        ? sortResidentReceiptsNewestFirst(
            filterResidentScopedRecords(receipts, residentProperty?.PropertyID, effectiveResidentOwnershipId)
          )
        : receipts,
    [activeRole, receipts, residentProperty?.PropertyID, effectiveResidentOwnershipId]
  );
  const residentScopedInvoicesRaw = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(invoices, residentProperty?.PropertyID, effectiveResidentOwnershipId)
        : invoices,
    [activeRole, invoices, residentProperty?.PropertyID, effectiveResidentOwnershipId]
  );
  const residentScopedAllocations = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            residentProperty?.PropertyID,
            effectiveResidentOwnershipId,
            residentScopedInvoicesRaw,
            residentScopedReceipts
          )
        : billAllocations.filter((row) => !isExcludedAllocationStatus(row as any)),
    [activeRole, billAllocations, residentProperty?.PropertyID, effectiveResidentOwnershipId, residentScopedInvoicesRaw, residentScopedReceipts]
  );

  const computedInvoices = useMemo(
    () => computeInvoiceOutstandingBills(invoices, billAllocations, receipts),
    [invoices, billAllocations, receipts]
  );

  // Resident "Pay Now" flow state
  const myInvoices = useMemo(
    () =>
      sortResidentInvoicesNewestFirst(
        filterResidentScopedRecords(computedInvoices, residentProperty?.PropertyID, effectiveResidentOwnershipId).filter(
          (i) =>
            !isExcludedInvoiceStatus(i.Invoice_Status) &&
            toAmt(i.Calculated_Outstanding) > 0
        )
      ),
    [computedInvoices, residentProperty?.PropertyID, effectiveResidentOwnershipId]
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
  const [proofMeta, setProofMeta] = useState<ProofAttachmentMeta | null>(null);
  const [compressingProof, setCompressingProof] = useState(false);
  const [proofError, setProofError] = useState('');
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
  const todayLocalIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const [recordPropertyId, setRecordPropertyId] = useState<string>(() => properties[0]?.PropertyID || '');
  const resolveDefaultOwnershipIdForProperty = (propId: string): string => {
    const targetProp = String(propId || '').trim().toUpperCase();
    if (!targetProp) return '';
    const match =
      ownerships.find(
        (o) =>
          String(o.PropertyID || '').trim().toUpperCase() === targetProp &&
          ['current', 'active'].includes(String(o.Ownership_Status || '').trim().toLowerCase())
      ) || ownerships.find((o) => String(o.PropertyID || '').trim().toUpperCase() === targetProp);
    return match ? String(match.Ownership_ID || '').trim() : '';
  };
  const [recordOwnershipId, setRecordOwnershipId] = useState<string>(() =>
    resolveDefaultOwnershipIdForProperty(properties[0]?.PropertyID || '')
  );
  const [recordDateOfReceived, setRecordDateOfReceived] = useState<string>(todayLocalIso);
  const [recordInvoiceIds, setRecordInvoiceIds] = useState<string[]>([]);
  const [recordAllocationMap, setRecordAllocationMap] = useState<Record<string, number>>({});
  const [recordAmount, setRecordAmount] = useState<string>('');
  const [recordMode, setRecordMode] = useState<PaymentMode>('UPI');
  const [recordRef, setRecordRef] = useState('');
  const [recordBankAccount, setRecordBankAccount] = useState<string>('');
  const [recordRemarks, setRecordRemarks] = useState('');
  const [recordProofFile, setRecordProofFile] = useState<File | null>(null);
  const [recordProofMeta, setRecordProofMeta] = useState<ProofAttachmentMeta | null>(null);
  const [compressingRecordProof, setCompressingRecordProof] = useState(false);
  const [recordProofError, setRecordProofError] = useState('');
  const [recordPreviewDraft, setRecordPreviewDraft] = useState<RecordPaymentPreviewDraft | null>(null);
  const [recordConfirmedResult, setRecordConfirmedResult] = useState<{
    receipt: FundInflowRegister;
    transactionId: string;
    receiptNo: string;
    attachmentMsg?: string;
  } | null>(null);
  const [recordingPayment, setRecordingPayment] = useState(false);

  const activeBankAccounts = useMemo(() => {
    const active = (bankAccounts || []).filter((b) => String(b.Status || 'Active').trim().toLowerCase() === 'active');
    return active.slice().sort((a, b) => {
      const aDef = String((a as any).Is_Default || '').toLowerCase() === 'true' || String((a as any).Is_Default || '') === '1' ? 0 : 1;
      const bDef = String((b as any).Is_Default || '').toLowerCase() === 'true' || String((b as any).Is_Default || '') === '1' ? 0 : 1;
      return aDef - bDef;
    });
  }, [bankAccounts]);

  useEffect(() => {
    if (!recordPropertyId && properties.length > 0) {
      const firstPropId = properties[0].PropertyID;
      setRecordPropertyId(firstPropId);
      setRecordOwnershipId(resolveDefaultOwnershipIdForProperty(firstPropId));
    }
  }, [properties, recordPropertyId]);

  useEffect(() => {
    if (recordPropertyId && !recordOwnershipId && ownerships.length > 0) {
      const defOwn = resolveDefaultOwnershipIdForProperty(recordPropertyId);
      if (defOwn) setRecordOwnershipId(defOwn);
    }
  }, [ownerships, recordPropertyId, recordOwnershipId]);

  useEffect(() => {
    if (!recordBankAccount && activeBankAccounts.length > 0) {
      setRecordBankAccount(activeBankAccounts[0].BankAccount_ID);
    }
  }, [activeBankAccounts, recordBankAccount]);

  const previouslyPaidByInvoiceId = useMemo(
    () => computePreviouslyPaidByInvoiceId(billAllocations, receipts),
    [billAllocations, receipts]
  );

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

  const selectedRecordProperty = useMemo(
    () =>
      properties.find(
        (p) => String(p.PropertyID || '').trim().toUpperCase() === String(recordPropertyId || '').trim().toUpperCase()
      ),
    [properties, recordPropertyId]
  );

  const recordPropertyOwnerships = useMemo(() => {
    const targetProp = String(recordPropertyId || '').trim().toUpperCase();
    return ownerships
      .filter((o) => String(o.PropertyID || '').trim().toUpperCase() === targetProp)
      .slice()
      .sort((a, b) => {
        const aCur = ['current', 'active'].includes(String(a.Ownership_Status || '').trim().toLowerCase()) ? 0 : 1;
        const bCur = ['current', 'active'].includes(String(b.Ownership_Status || '').trim().toLowerCase()) ? 0 : 1;
        return aCur - bCur;
      });
  }, [ownerships, recordPropertyId]);

  const selectedRecordOwnership = useMemo(
    () =>
      ownerships.find(
        (o) =>
          String(o.Ownership_ID || '').trim().toUpperCase() === String(recordOwnershipId || '').trim().toUpperCase()
      ),
    [ownerships, recordOwnershipId]
  );

  const selectedRecordOwner = useMemo(
    () =>
      owners.find(
        (o) =>
          String(o.OwnerID || '').trim().toUpperCase() ===
          String(selectedRecordOwnership?.OwnerID || '').trim().toUpperCase()
      ),
    [owners, selectedRecordOwnership?.OwnerID]
  );

  const selectedRecordBankAccount = useMemo(
    () => activeBankAccounts.find((b) => String(b.BankAccount_ID || '') === String(recordBankAccount || '')),
    [activeBankAccounts, recordBankAccount]
  );

  const selectedRecordInvoices = useMemo(
    () => recordPropertyInvoices.filter((inv) => recordInvoiceIds.includes(inv.InvoiceID)),
    [recordPropertyInvoices, recordInvoiceIds]
  );

  const recordTotalAllocated = useMemo(
    () =>
      selectedRecordInvoices.reduce((sum, inv) => {
        const val = Math.max(0, roundMoney(toAmt(recordAllocationMap[inv.InvoiceID] ?? 0)));
        return roundMoney(sum + val);
      }, 0),
    [selectedRecordInvoices, recordAllocationMap]
  );

  const recordNumericAmount = Math.max(0, roundMoney(toAmt(recordAmount)));
  const recordUnallocatedPreview = Math.max(0, roundMoney(recordNumericAmount - recordTotalAllocated));

  const handleToggleRecordInvoice = (invoiceId: string) => {
    const nextIds = recordInvoiceIds.includes(invoiceId)
      ? recordInvoiceIds.filter((id) => id !== invoiceId)
      : [...recordInvoiceIds, invoiceId];
    const nextInvoices = recordPropertyInvoices.filter((inv) => nextIds.includes(inv.InvoiceID));
    const selectedTotal = nextInvoices.reduce(
      (sum, inv) => roundMoney(sum + toAmt(inv.Calculated_Outstanding)),
      0
    );
    const nextAmountStr = selectedTotal > 0 ? selectedTotal.toFixed(2) : '';
    const nextAllocMap = autoAllocateAmountAcrossInvoices(
      selectedTotal,
      nextInvoices,
      previouslyPaidByInvoiceId
    );
    setRecordInvoiceIds(nextIds);
    setRecordAmount(nextAmountStr);
    setRecordAllocationMap(nextAllocMap);
  };

  const handleSelectAllRecordInvoices = () => {
    const allIds = recordPropertyInvoices.map((i) => i.InvoiceID);
    const selectedTotal = recordPropertyInvoices.reduce(
      (sum, inv) => roundMoney(sum + toAmt(inv.Calculated_Outstanding)),
      0
    );
    const nextAllocMap = autoAllocateAmountAcrossInvoices(
      selectedTotal,
      recordPropertyInvoices,
      previouslyPaidByInvoiceId
    );
    setRecordInvoiceIds(allIds);
    setRecordAmount(selectedTotal > 0 ? selectedTotal.toFixed(2) : '');
    setRecordAllocationMap(nextAllocMap);
  };

  const handleClearRecordInvoices = () => {
    setRecordInvoiceIds([]);
    setRecordAllocationMap({});
  };

  const handleRecordAmountChange = (rawVal: string) => {
    setRecordAmount(rawVal);
    if (selectedRecordInvoices.length > 0) {
      const numeric = Math.max(0, roundMoney(toAmt(rawVal)));
      setRecordAllocationMap(
        autoAllocateAmountAcrossInvoices(numeric, selectedRecordInvoices, previouslyPaidByInvoiceId)
      );
    }
  };

  const handleSingleInvoiceAllocationChange = (invoiceId: string, rawVal: string, maxOutstanding: number) => {
    const parsed = rawVal === '' ? 0 : Math.max(0, roundMoney(toAmt(rawVal)));
    const clamped = Math.min(parsed, maxOutstanding);
    setRecordAllocationMap((prev) => ({
      ...prev,
      [invoiceId]: clamped,
    }));
  };

  const handleRecordProofFileSelect = async (file: File | null) => {
    setRecordProofError('');
    setRecordProofMeta(null);
    if (!file) {
      setRecordProofFile(null);
      return;
    }
    const origName = file.name;
    const origType = resolveAttachmentTypeLabel(file);
    setCompressingRecordProof(true);
    try {
      const result = await compressAttachmentWithinLimit(file, MAX_PAYMENT_PROOF_BYTES);
      setRecordProofFile(result.file);
      setRecordProofMeta({
        originalName: origName,
        originalSize: result.originalSize,
        compressedSize: result.compressedSize,
        fileType: origType,
        phase: 'ready',
        progress: 0,
        message: '',
      });
    } catch (err: any) {
      setRecordProofFile(null);
      setRecordProofMeta(null);
      setRecordProofError(err?.message || OVERSIZE_PAYMENT_PROOF_ERROR);
    } finally {
      setCompressingRecordProof(false);
    }
  };

  const handleResidentProofFileSelect = async (file: File | null) => {
    setProofError('');
    setProofMeta(null);
    if (!file) {
      setProofFile(null);
      return;
    }
    const origName = file.name;
    const origType = resolveAttachmentTypeLabel(file);
    setCompressingProof(true);
    try {
      const result = await compressAttachmentWithinLimit(file, MAX_PAYMENT_PROOF_BYTES);
      setProofFile(result.file);
      setProofMeta({
        originalName: origName,
        originalSize: result.originalSize,
        compressedSize: result.compressedSize,
        fileType: origType,
        phase: 'ready',
        progress: 0,
        message: '',
      });
    } catch (err: any) {
      setProofFile(null);
      setProofMeta(null);
      setProofError(err?.message || OVERSIZE_PAYMENT_PROOF_ERROR);
    } finally {
      setCompressingProof(false);
    }
  };

  // Step 1: Validate inputs and open Confirmation Preview Modal (NO database write yet).
  const handleAdminRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (compressingRecordProof) return;
    setActionError('');
    const requestId = `REC-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const validation = buildRecordPaymentPreviewDraft({
      requestId,
      dateOfReceived: recordDateOfReceived,
      property: selectedRecordProperty,
      ownership: selectedRecordOwnership,
      requestedOwnershipId: recordOwnershipId,
      owner: selectedRecordOwner,
      receivedAmount: toAmt(recordAmount),
      mode: recordMode,
      reference: recordRef,
      bankAccount: selectedRecordBankAccount,
      activeBankAccountsCount: activeBankAccounts.length,
      remarks: recordRemarks,
      fileReferenceLabel: recordProofFile ? `${recordProofFile.name} (${formatFileSizeLabel(recordProofFile.size)})` : '',
      selectedInvoices: selectedRecordInvoices,
      allocationAmountsByInvoiceId: recordAllocationMap,
      previouslyPaidByInvoice: previouslyPaidByInvoiceId,
    });
    if (!validation.ok) {
      setActionError(validation.error);
      return;
    }
    setRecordConfirmedResult(null);
    setRecordPreviewDraft(validation.draft);
  };

  // Step 2: Confirm & Save to Fund Inflow Register + Bill Wise Details.
  const handleConfirmAndSaveRecordPayment = async () => {
    if (!recordPreviewDraft || recordingPayment) return;
    setRecordingPayment(true);
    setActionError('');
    try {
      const saved = await recordConfirmedPayment({
        requestId: recordPreviewDraft.requestId,
        propertyId: recordPreviewDraft.propertyId,
        ownershipId: recordPreviewDraft.ownershipId,
        ownerId: recordPreviewDraft.ownerId,
        dateOfReceived: recordPreviewDraft.dateOfReceived,
        amount: recordPreviewDraft.receivedAmount,
        mode: recordPreviewDraft.receivedMode,
        reference: recordPreviewDraft.receivedReference,
        bankAccount: recordPreviewDraft.bankAccountId,
        remarks: recordPreviewDraft.remarks,
        fileReference: '',
        allocations: recordPreviewDraft.allocations.map((a) => ({
          invoiceId: a.invoiceId,
          amount: a.allocatedAmount,
        })),
      });

      let attachmentMsg = '';
      let finalReceipt = saved.receipt;
      if (recordProofFile && saved.transactionId) {
        const sizeKbLabel = formatFileSizeKb(recordProofFile.size);
        setRecordProofMeta((prev) =>
          prev ? { ...prev, phase: 'uploading', progress: 15, message: '' } : prev
        );
        try {
          const uploadRes: any = await uploadPrivateFile(
            recordProofFile,
            'Payment Proof',
            recordPreviewDraft.propertyId,
            recordPreviewDraft.ownerId,
            'receipts',
            saved.transactionId,
            {
              proofFlow: 'record_payment',
              receiptNumber: saved.receiptNo,
              paymentDate: recordPreviewDraft.dateOfReceived,
              onProgress: (pct) => {
                setRecordProofMeta((prev) =>
                  prev ? { ...prev, phase: 'uploading', progress: pct } : prev
                );
              },
            }
          );
          const uploadedFileId = String(uploadRes?.fileId || uploadRes?.data?.fileId || '').trim();
          if (uploadedFileId) {
            finalReceipt = { ...finalReceipt, File_Reference: uploadedFileId };
          }
          const exactSuccess = `Supporting document uploaded successfully. File size: ${sizeKbLabel}.`;
          attachmentMsg = ` ${exactSuccess}`;
          setRecordProofMeta((prev) =>
            prev ? { ...prev, phase: 'uploaded', progress: 100, message: exactSuccess } : prev
          );
        } catch (uploadErr: any) {
          const failMsg = uploadErr?.message || 'retry from register';
          attachmentMsg = tx(
            language,
            ` Payment saved, but proof upload failed: ${failMsg}.`,
            ` পেমেন্ট সংরক্ষিত হয়েছে, তবে প্রমাণপত্র আপলোড ব্যর্থ হয়েছে: ${failMsg}।`
          );
          setRecordProofMeta((prev) =>
            prev ? { ...prev, phase: 'error', progress: 0, message: `Upload failed: ${failMsg}` } : prev
          );
        }
      } else {
        setRecordProofMeta(null);
      }

      forceNextFetchRef.current = true;
      forceNextAllocFetchRef.current = true;
      setManualReloadTick((n) => n + 1);
      setAllocReloadTick((n) => n + 1);

      setRecordPreviewDraft(null);
      setRecordConfirmedResult({
        receipt: finalReceipt,
        transactionId: saved.transactionId,
        receiptNo: saved.receiptNo,
        attachmentMsg,
      });
      setRecordRef('');
      setRecordRemarks('');
      setRecordInvoiceIds([]);
      setRecordAllocationMap({});
      setRecordAmount('');
      setRecordProofFile(null);
      setRecordProofError('');
      setRecordDateOfReceived(todayLocalIso());
    } catch (error: any) {
      setActionError(error?.message || tx(language, 'Payment could not be saved.', 'পেমেন্ট সংরক্ষণ করা যায়নি।'));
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
    if (payableTotal <= 0 || submittingPayment || compressingProof) return;
    setSubmittingPayment(true);
    setResidentSubmitError('');
    try {
      const receipt = await submitResidentPayment({
        invoiceIds: selectedInvoiceIds, amount: payableTotal, mode: payMode, reference: payRef,
        bankAccount: bankAccounts[0]?.BankAccount_ID || '', remarks: residentRemarks,
      });
      let attachmentMessage = '';
      if (proofFile) {
        const sizeKbLabel = formatFileSizeKb(proofFile.size);
        setProofMeta((prev) =>
          prev ? { ...prev, phase: 'uploading', progress: 15, message: '' } : prev
        );
        try {
          await uploadPrivateFile(
            proofFile,
            'Payment Proof',
            residentProperty?.PropertyID,
            undefined,
            'receipts',
            receipt.Transaction_ID,
            {
              proofFlow: 'society_payment',
              paymentDate: String(receipt.Date_Of_Received || todayLocalIso()),
              onProgress: (pct) => {
                setProofMeta((prev) =>
                  prev ? { ...prev, phase: 'uploading', progress: pct } : prev
                );
              },
            }
          );
          const exactSuccess = `Supporting document uploaded successfully. File size: ${sizeKbLabel}.`;
          attachmentMessage = ` ${exactSuccess}`;
          setProofMeta((prev) =>
            prev ? { ...prev, phase: 'uploaded', progress: 100, message: exactSuccess } : prev
          );
        } catch (uploadError: any) {
          const failMsg = uploadError?.message || 'Please contact the Society Admin.';
          attachmentMessage = tx(
            language,
            ` Payment was saved, but proof upload failed: ${failMsg}`,
            ` পেমেন্ট সংরক্ষিত হয়েছে, তবে প্রমাণপত্র আপলোড ব্যর্থ হয়েছে: ${failMsg}`
          );
          setProofMeta((prev) =>
            prev ? { ...prev, phase: 'error', progress: 0, message: `Upload failed: ${failMsg}` } : prev
          );
        }
      } else {
        setProofMeta(null);
      }
      setResidentSubmitSuccess(
        tx(
          language,
          `Payment submitted for verification. Transaction ID: ${receipt.Transaction_ID}.${attachmentMessage} An official receipt will be issued after confirmation.`,
          `পেমেন্ট যাচাইয়ের জন্য জমা দেওয়া হয়েছে। লেনদেন আইডি: ${receipt.Transaction_ID}।${attachmentMessage} নিশ্চিতকরণের পর অফিসিয়াল রসিদ ইস্যু করা হবে।`
        )
      );
      setProofFile(null);
      setProofError('');
      setPayRef('');
      setResidentRemarks('');
    } catch (error:any) {
      setResidentSubmitError(
        error?.message ||
          tx(
            language,
            'Payment could not be submitted. Please check the payment register before retrying.',
            'পেমেন্ট জমা দেওয়া যায়নি। পুনরায় চেষ্টা করার আগে পেমেন্ট রেজিস্টার পরীক্ষা করুন।'
          )
      );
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
      setProofDownloadError(err?.message || tx(language, 'Unable to download payment proof.', 'পেমেন্ট প্রমাণ ডাউনলোড করা যায়নি।'));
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
      setActionError(error?.message || tx(language, 'Payment confirmation failed.', 'পেমেন্ট নিশ্চিতকরণ ব্যর্থ হয়েছে।'));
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
            {tx(language, 'Dismiss', 'বন্ধ করুন')}
          </button>
        </div>
      )}

      {/* Title & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-[#536B4D]" />
            {activeRole === 'Resident' && initialSubTab === 'receipts'
              ? tx(language, 'Payment History & Receipts', 'আমার পেমেন্টের ইতিহাস ও রসিদ')
              : t.navPayments}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(
              language,
              'Linked live with Fund Inflow Register & Bill Wise Details sheets',
              'ফান্ড ইনফ্লো রেজিস্টার এবং বিল অনুযায়ী সমন্বয় শিটের সাথে সরাসরি সংযুক্ত'
            )}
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
                {tx(language, 'Pay Bills Online', 'অনলাইনে বিল পরিশোধ')}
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
                    {tx(language, 'My Receipts', 'আমার রসিদ')} ({residentScopedReceipts.length})
                  </button>
                  <button
                    onClick={() => setSubTab('allocation')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      subTab === 'allocation'
                        ? 'bg-white text-[#536B4D] shadow-xs'
                        : 'text-[#29352D]/70 hover:text-[#29352D]'
                    }`}
                  >
                    {tx(language, 'Payment Allocations', 'পেমেন্ট সমন্বয়')} ({residentScopedAllocations.length})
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
                  {t.navRecordPayment}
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
                {isStaffReceiptRegister ? `${t.navReceiptRegister} (${registerTotal})` : t.navReceiptRegister}
              </button>
              {(hasPermission('Bill Wise Details','Can_Edit') || subTab === 'allocation') && <button
                onClick={() => handleSelectSubTab('allocation')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subTab === 'allocation'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                {isStaffAllocationRegister ? `${t.navBillAllocation} (${allocTotal})` : t.navBillAllocation}
              </button>}
              <button
                onClick={() => handleSelectSubTab('advances')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subTab === 'advances'
                    ? 'bg-white text-[#536B4D] shadow-xs'
                    : 'text-[#29352D]/70 hover:text-[#29352D]'
                }`}
              >
                {t.navAdvancePayments} ({advanceReceipts.length})
              </button>
            </>
          )}
        </div>
      </div>

      {/* SUBTAB 0: ADMIN / ACCOUNTANT RECORD PAYMENT */}
      {subTab === 'record' && activeRole !== 'Resident' && (
        <div className="max-w-4xl mx-auto rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-5">
          <div className="border-b border-[#E8E1D4] pb-3">
            <h2 className="text-lg font-bold text-[#29352D] flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-[#536B4D]" />
              {tx(language, 'Record Society Payment', 'সোসাইটি পেমেন্ট এন্ট্রি')}
            </h2>
            <p className="text-xs text-gray-500 mt-1">
              {tx(
                language,
                'Fill in payment details and click "Record Payment" to review the confirmation preview before saving to Fund Inflow Register & Bill Wise Details.',
                'পেমেন্টের বিবরণ পূরণ করে "পেমেন্ট এন্ট্রি" বোতামে ক্লিক করুন এবং ফান্ড ইনফ্লো রেজিস্টার ও বিল অনুযায়ী সমন্বয়ে সংরক্ষণের আগে প্রিভিউ যাচাই করুন।'
              )}
            </p>
          </div>

          {recordConfirmedResult && (
            <div
              data-testid="record-payment-success"
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-sm text-emerald-900">
                    {tx(
                      language,
                      'Payment Confirmed & Saved to Fund Inflow Register & Bill Wise Details',
                      'পেমেন্ট নিশ্চিত ও ফান্ড ইনফ্লো রেজিস্টার এবং বিল অনুযায়ী সমন্বয়ে সংরক্ষিত হয়েছে'
                    )}
                  </p>
                  <p className="font-mono text-xs text-emerald-800">
                    {tx(language, 'Receipt Number:', 'রসিদ নম্বর:')}{' '}
                    <strong data-testid="saved-receipt-number">{recordConfirmedResult.receiptNo}</strong>
                    {' · '}
                    {tx(language, 'Transaction ID:', 'লেনদেন আইডি:')}{' '}
                    <strong data-testid="saved-transaction-id">{recordConfirmedResult.transactionId}</strong>
                  </p>
                  {recordConfirmedResult.attachmentMsg && (
                    <p className="text-[11px] text-emerald-800">{recordConfirmedResult.attachmentMsg}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewReceipt(recordConfirmedResult.receipt)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-xs font-bold hover:bg-emerald-100 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  {tx(language, 'View Money Receipt', 'মানি রসিদ দেখুন')}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSubTab('receipts')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                >
                  {tx(language, 'Open Receipt Register', 'রসিদ রেজিস্টার খুলুন')}
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleAdminRecordPayment} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Select Flat / Property:', 'ফ্ল্যাট / সম্পত্তি নির্বাচন করুন:')}
                </label>
                <select
                  data-testid="record-property-select"
                  value={recordPropertyId}
                  onChange={(e) => {
                    const nextPropId = e.target.value;
                    setRecordPropertyId(nextPropId);
                    setRecordOwnershipId(resolveDefaultOwnershipIdForProperty(nextPropId));
                    setRecordInvoiceIds([]);
                    setRecordAllocationMap({});
                    setRecordAmount('');
                    setRecordPreviewDraft(null);
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D]"
                  required
                >
                  {properties.map((p) => (
                    <option key={p.PropertyID} value={p.PropertyID}>
                      {tx(language, 'Flat', 'ফ্ল্যাট')} {p.Flat_No} ({p.PropertyID})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-gray-500 mt-1">
                  {tx(language, 'PropertyID', 'PropertyID')}: <strong className="font-mono">{selectedRecordProperty?.PropertyID || '—'}</strong>
                </p>
              </div>

              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Ownership ID:', 'মালিকানা আইডি (Ownership_ID):')}
                </label>
                <select
                  data-testid="record-ownership-select"
                  value={recordOwnershipId}
                  onChange={(e) => {
                    setRecordOwnershipId(e.target.value);
                    setRecordPreviewDraft(null);
                  }}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D]"
                  required
                >
                  {recordPropertyOwnerships.length === 0 && (
                    <option value="">{tx(language, 'No Ownership Found', 'কোনো মালিকানা পাওয়া যায়নি')}</option>
                  )}
                  {recordPropertyOwnerships.map((o) => {
                    const ownerRec = owners.find(
                      (ow) => String(ow.OwnerID || '').trim().toUpperCase() === String(o.OwnerID || '').trim().toUpperCase()
                    );
                    return (
                      <option key={o.Ownership_ID} value={o.Ownership_ID}>
                        {o.Ownership_ID} · {ownerRec?.Owner_Name || o.OwnerID} ({o.Ownership_Status || 'Current'})
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10px] text-gray-500 mt-1">
                  {tx(language, 'Owner', 'মালিক')}: {selectedRecordOwner?.Owner_Name || '—'} | <strong className="font-mono">{selectedRecordOwnership?.Ownership_ID || '—'}</strong>
                </p>
              </div>

              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Date of Received:', 'প্রাপ্তির তারিখ:')}
                </label>
                <input
                  data-testid="record-date-input"
                  type="date"
                  required
                  value={recordDateOfReceived}
                  onChange={(e) => setRecordDateOfReceived(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 font-medium text-[#29352D]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Bank Account:', 'ব্যাংক অ্যাকাউন্ট:')}
                </label>
                <select
                  data-testid="record-bank-select"
                  value={recordBankAccount}
                  onChange={(e) => setRecordBankAccount(e.target.value)}
                  required={activeBankAccounts.length > 0}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2.5 text-[#29352D]"
                >
                  {activeBankAccounts.length === 0 && (
                    <option value="">{tx(language, 'No Active Bank Account', 'কোনো সক্রিয় ব্যাংক অ্যাকাউন্ট নেই')}</option>
                  )}
                  {activeBankAccounts.map((b) => (
                    <option key={b.BankAccount_ID} value={b.BankAccount_ID}>
                      {b.Bank_Name} ({b.Account_Type})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {recordPropertyInvoices.length > 0 && (
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/60 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#29352D]">
                    {tx(
                      language,
                      'Pending Invoices & Bill-Wise Allocation (select & verify allocated amounts):',
                      'বকেয়া ইনভয়েস এবং বিল অনুযায়ী সমন্বয় (নির্বাচন করুন ও সমন্বিত পরিমাণ যাচাই করুন):'
                    )}
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={handleSelectAllRecordInvoices}
                      className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                    >
                      {tx(language, 'Select All', 'সব নির্বাচন করুন')}
                    </button>
                    <span className="text-gray-300">|</span>
                    <button
                      type="button"
                      onClick={handleClearRecordInvoices}
                      className="font-semibold text-gray-500 hover:underline cursor-pointer"
                    >
                      {tx(language, 'Clear', 'মুছুন')}
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {recordPropertyInvoices.map((inv, idx) => {
                    const checked = recordInvoiceIds.includes(inv.InvoiceID);
                    const invAmt = Math.max(0, roundMoney(toAmt(inv.Net_Charge_Amount)));
                    const prevPaid = Math.max(
                      0,
                      roundMoney(
                        previouslyPaidByInvoiceId.get(String(inv.InvoiceID || '').trim().toUpperCase()) ??
                          toAmt(inv.Allocated_Amount_Total)
                      )
                    );
                    const outBefore = Math.max(0, roundMoney(invAmt - prevPaid));
                    const allocVal = checked ? Math.max(0, roundMoney(toAmt(recordAllocationMap[inv.InvoiceID] ?? 0))) : 0;
                    const outAfter = Math.max(0, roundMoney(outBefore - allocVal));

                    return (
                      <div
                        key={`${inv.InvoiceID || inv.Invoice_Number || 'inv'}-${idx}`}
                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg border ${
                          checked ? 'border-[#536B4D] bg-white' : 'border-[#E8E1D4] bg-white/70'
                        }`}
                      >
                        <label className="flex items-start sm:items-center gap-2 cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleRecordInvoice(inv.InvoiceID)}
                            className="h-3.5 w-3.5 mt-0.5 sm:mt-0 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[#29352D]">{inv.Invoice_Number}</span>
                              <span className="text-gray-500">
                                ({inv.Purpose} · {tx(language, 'Due', 'শেষ তারিখ')} {formatDateDisplay(inv.Due_Date, '—')})
                              </span>
                            </div>
                            <p className="text-[10px] text-gray-500 mt-0.5">
                              {tx(language, 'Bill:', 'বিল:')} ₹{fmtAmt(invAmt)} · {tx(language, 'Prev Paid:', 'পূর্বে পরিশোধিত:')} ₹{fmtAmt(prevPaid)} ·{' '}
                              {tx(language, 'Outstanding:', 'বকেয়া:')}{' '}
                              <strong className="text-red-700">₹{fmtAmt(outBefore)}</strong>
                              {checked && (
                                <>
                                  {' · '}
                                  {tx(language, 'After:', 'পরে:')}{' '}
                                  <strong className="text-[#536B4D]">₹{fmtAmt(outAfter)}</strong>
                                </>
                              )}
                            </p>
                          </div>
                        </label>
                        {checked ? (
                          <div className="flex items-center gap-1.5 shrink-0 pl-5 sm:pl-0">
                            <span className="text-[10px] text-gray-500">{tx(language, 'Allocate ₹', 'সমন্বয় ₹')}</span>
                            <input
                              type="number"
                              min="0"
                              max={outBefore}
                              step="0.01"
                              aria-label={`Allocated amount for ${inv.Invoice_Number}`}
                              value={allocVal || ''}
                              onChange={(e) => handleSingleInvoiceAllocationChange(inv.InvoiceID, e.target.value, outBefore)}
                              className="w-28 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC] px-2 py-1 text-right font-mono font-bold text-[#29352D]"
                            />
                          </div>
                        ) : (
                          <span className="font-bold text-red-700 shrink-0 pl-5 sm:pl-0">₹{fmtAmt(outBefore)}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                {recordNumericAmount > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E8E1D4] text-[11px]">
                    <span className="text-[#29352D]">
                      {tx(language, 'Allocated Total:', 'মোট সমন্বয়:')} <strong>₹{fmtAmt(recordTotalAllocated)}</strong>
                    </span>
                    <span className={recordTotalAllocated > recordNumericAmount + 0.005 ? 'text-red-700 font-bold' : 'text-amber-800 font-semibold'}>
                      {tx(language, 'Unallocated / Advance:', 'অসমন্বিত / অগ্রিম:')} ₹{fmtAmt(recordUnallocatedPreview)}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Amount Received (₹):', 'প্রাপ্ত পরিমাণ (₹):')}
                </label>
                <input
                  data-testid="record-amount-input"
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder={tx(language, 'e.g. 3700', 'যেমন ৩৭০০')}
                  value={recordAmount}
                  onChange={(e) => handleRecordAmountChange(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-bold text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Payment Mode:', 'পেমেন্টের মাধ্যম:')}
                </label>
                <select
                  data-testid="record-mode-select"
                  value={recordMode}
                  onChange={(e) => setRecordMode(e.target.value as PaymentMode)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                >
                  <option value="UPI">UPI</option>
                  <option value="NEFT">NEFT</option>
                  <option value="IMPS">IMPS</option>
                  <option value="Cheque">{tx(language, 'Cheque', 'চেক')}</option>
                  <option value="Cash">{tx(language, 'Cash', 'নগদ')}</option>
                  <option value="Card">{tx(language, 'Card', 'কার্ড')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'UTR / Cheque Ref', 'UTR / চেক রেফারেন্স')}{' '}
                  {recordMode === 'Cash' ? tx(language, '(Optional)', '(ঐচ্ছিক)') : tx(language, '(Required)', '(আবশ্যিক)')}:
                </label>
                <input
                  data-testid="record-ref-input"
                  type="text"
                  required={recordMode !== 'Cash'}
                  placeholder="e.g. UTR123456"
                  value={recordRef}
                  onChange={(e) => setRecordRef(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-mono text-[#29352D]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Remarks:', 'মন্তব্য:')}
                </label>
                <input
                  data-testid="record-remarks-input"
                  type="text"
                  placeholder={tx(language, 'Optional receipt & allocation remarks...', 'ঐচ্ছিক রসিদ ও সমন্বয় মন্তব্য...')}
                  value={recordRemarks}
                  onChange={(e) => setRecordRemarks(e.target.value)}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#29352D] mb-1">
                  {tx(language, 'Supporting Proof / File (Optional):', 'পেমেন্ট প্রমাণপত্র / ফাইল (ঐচ্ছিক):')}
                </label>
                <label className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 cursor-pointer hover:border-[#536B4D]">
                  <span className="inline-flex items-center gap-1.5 text-gray-600 truncate">
                    {compressingRecordProof ? (
                      <Loader2 className="h-3.5 w-3.5 text-[#536B4D] shrink-0 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-[#536B4D] shrink-0" />
                    )}
                    <span className="truncate" data-testid="record-proof-label">
                      {compressingRecordProof
                        ? tx(language, 'Optimizing attachment within 0.5 MB (512 KB)...', 'ফাইলটি ০.৫ এমবি (৫১২ কেবি)-র মধ্যে সংকুচিত হচ্ছে...')
                        : recordProofFile
                        ? `${recordProofFile.name} · ${formatFileSizeLabel(recordProofFile.size)}`
                        : tx(language, 'Attach JPG, JPEG, PNG, WEBP or PDF (auto-reduced <= 0.5 MB)...', 'JPG, JPEG, PNG, WEBP বা PDF সংযুক্ত করুন (সর্বোচ্চ ০.৫ এমবি)...')}
                    </span>
                  </span>
                  {recordProofFile && !compressingRecordProof && (
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.preventDefault();
                        setRecordProofFile(null);
                        setRecordProofMeta(null);
                        setRecordProofError('');
                      }}
                      className="text-red-700 font-bold hover:underline shrink-0"
                    >
                      {tx(language, 'Remove', 'সরান')}
                    </button>
                  )}
                  <input
                    data-testid="record-proof-input"
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    disabled={compressingRecordProof}
                    onChange={(e) => {
                      const picked = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handleRecordProofFileSelect(picked);
                    }}
                    className="hidden"
                  />
                </label>
                {recordProofError ? (
                  <p className="text-[10px] text-red-700 font-semibold mt-1" data-testid="record-proof-error">
                    {recordProofError}
                  </p>
                ) : recordProofMeta ? (
                  <div className="mt-1.5 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/70 p-2 space-y-1 text-[10px]" data-testid="record-proof-hint">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[#29352D]">
                      <span className="truncate font-semibold" title={recordProofMeta.originalName}>
                        {recordProofMeta.originalName} ({recordProofMeta.fileType})
                      </span>
                      <span className="font-mono">
                        {formatFileSizeLabel(recordProofMeta.originalSize)} → <strong>{formatFileSizeLabel(recordProofMeta.compressedSize)}</strong>
                      </span>
                    </div>
                    {recordProofMeta.phase === 'uploading' && (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E1D4]">
                          <div className="h-full bg-[#536B4D] transition-all duration-200" style={{ width: `${recordProofMeta.progress}%` }} />
                        </div>
                        <p className="text-[#536B4D] font-semibold">
                          Uploading to 03_Payment_Receipts... {recordProofMeta.progress}%
                        </p>
                      </div>
                    )}
                    {recordProofMeta.phase === 'uploaded' && (
                      <p className="text-emerald-700 font-semibold">{recordProofMeta.message}</p>
                    )}
                    {recordProofMeta.phase === 'error' && (
                      <p className="text-red-700 font-semibold">{recordProofMeta.message}</p>
                    )}
                    {recordProofMeta.phase === 'ready' && (
                      <p className="text-gray-500">
                        {tx(
                          language,
                          'Ready to upload to Society_Documents / 03_Payment_Receipts (max 0.5 MB / 512 KB).',
                          'সোসাইটি ডকুমেন্টস / 03_Payment_Receipts ফোল্ডারে আপলোডের জন্য প্রস্তুত (সর্বোচ্চ ০.৫ এমবি)।'
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-[10px] text-gray-500 mt-1" data-testid="record-proof-hint">
                    {tx(
                      language,
                      'Auto-compressed to max 0.5 MB (512 KB) · Saved privately in Society_Documents / 03_Payment_Receipts.',
                      'সর্বোচ্চ ০.৫ এমবি (৫১২ কেবি)-তে স্বয়ংক্রিয় সংকোচন · Society_Documents / 03_Payment_Receipts-এ সংরক্ষিত হবে।'
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={() => handleSelectSubTab('receipts')}
                className="px-4 py-2.5 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100 cursor-pointer"
              >
                {t.actionCancel}
              </button>
              <button
                data-testid="record-payment-submit-btn"
                type="submit"
                disabled={recordingPayment || compressingRecordProof || !recordPropertyId || toAmt(recordAmount) <= 0}
                className="px-6 py-2.5 rounded-xl bg-[#536B4D] text-white font-bold hover:bg-[#3F523A] shadow-xs cursor-pointer disabled:opacity-50"
              >
                {t.navRecordPayment}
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
                {tx(language, 'Official Society Payment Channel', 'অফিসিয়াল সোসাইটি পেমেন্ট মাধ্যম')}
              </span>
              <h3 className="text-lg font-bold text-[#29352D] mt-1.5">
                {tx(language, 'Society Payment Instructions', 'সোসাইটি পেমেন্ট নির্দেশিকা')}
              </h3>
              <p className="text-xs text-gray-600 mt-1">
                {tx(
                  language,
                  'Please use only the verified bank or UPI details issued by your Society Admin/Committee. Private bank account information is not embedded in this public website.',
                  'অনুগ্রহ করে শুধুমাত্র সোসাইটি অ্যাডমিন বা কমিটি প্রদত্ত যাচাইকৃত ব্যাংক বা UPI বিবরণ ব্যবহার করুন। ব্যক্তিগত বা গোপন ব্যাংক তথ্য এই ওয়েবসাইটে প্রদর্শিত হয় না।'
                )}
              </p>
              <div className="mt-4 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-4 text-xs text-[#29352D]">
                {tx(
                  language,
                  'Contact your Society Admin to obtain the current verified payment details before transferring funds. Do not send money to account details received from unofficial sources.',
                  'টাকা পাঠানোর আগে বর্তমান যাচাইকৃত পেমেন্ট বিবরণের জন্য আপনার সোসাইটি অ্যাডমিনের সাথে যোগাযোগ করুন। অননুমোদিত সূত্র থেকে প্রাপ্ত অ্যাকাউন্টে অর্থ প্রেরণ করবেন না।'
                )}
              </div>

              <div className="mt-3 flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  {tx(
                    language,
                    `Important: Please mention Flat ${residentProperty?.Flat_No} in your payment remark.`,
                    `গুরুত্বপূর্ণ: অনুগ্রহ করে আপনার পেমেন্ট রিমার্কে ফ্ল্যাট ${residentProperty?.Flat_No} উল্লেখ করুন।`
                  )}
                </span>
              </div>
            </div>

            {/* Invoices Selection List */}
            <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-bold text-sm text-[#29352D]">
                  {tx(language, 'Select Bills to Pay', 'পরিশোধের জন্য বকেয়া বিল নির্বাচন করুন')}
                </h3>
                {myInvoices.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedInvoiceIds(myInvoices.map((i) => i.InvoiceID))}
                      className="font-semibold text-[#536B4D] hover:underline cursor-pointer"
                    >
                      {tx(language, 'Select All', 'সব নির্বাচন করুন')}
                    </button>
                    <span className="text-gray-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedInvoiceIds([])}
                      className="font-semibold text-gray-500 hover:underline cursor-pointer"
                    >
                      {tx(language, 'Clear', 'মুছুন')}
                    </button>
                  </div>
                )}
              </div>

              {pendingResidentReceipts.length > 0 && (
                <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 flex items-start gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <span>
                    {language === 'bn' ? (
                      <>
                        আপনার ইতিমধ্যেই <strong>{pendingResidentReceipts.length}</strong>টি পেমেন্ট (মোট{' '}
                        <strong>₹{pendingResidentAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>) অ্যাডমিন যাচাইয়ের অপেক্ষায় রয়েছে। দ্বিগুণ পেমেন্ট এড়িয়ে চলুন।
                      </>
                    ) : (
                      <>
                        You already have <strong>{pendingResidentReceipts.length}</strong> payment(s) totalling{' '}
                        <strong>₹{pendingResidentAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong> awaiting admin verification. Avoid duplicate transfers.
                      </>
                    )}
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
                              {tx(language, 'Period:', 'সময়কাল:')} {formatDateDisplay(inv.Bill_Period_From, '—')} {tx(language, 'to', 'থেকে')} {formatDateDisplay(inv.Bill_Period_To, '—')} | {tx(language, 'Due:', 'শেষ তারিখ:')} {formatDateDisplay(inv.Due_Date, '—')}
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-sm text-[#29352D]">
                            ₹{fmtAmt(inv.Outstanding_Amount)}
                          </span>
                          <span className="block text-[10px] text-red-600 font-semibold">
                            {translateStatus(inv.Invoice_Status, language)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-emerald-800 bg-emerald-50 rounded-xl border border-emerald-200 font-semibold">
                  {tx(
                    language,
                    `✓ Great news! Flat ${residentProperty?.Flat_No} has zero pending maintenance bills.`,
                    `✓ সুখবর! ফ্ল্যাট ${residentProperty?.Flat_No}-এর কোনো বকেয়া রক্ষণাবেক্ষণ বিল নেই।`
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Payment Submission Form */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs sticky top-24">
              <h3 className="text-sm font-bold text-[#29352D] pb-3 border-b border-[#E8E1D4]">
                {tx(language, 'Confirm & Submit Payment', 'পেমেন্ট নিশ্চিত ও প্রমাণ জমা দিন')}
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
                  <span className="font-semibold text-[#29352D]">
                    {tx(language, 'Total Payable:', 'মোট প্রদেয়:')}
                  </span>
                  <span className="text-2xl font-bold text-[#C97958]">₹{payableTotal.toFixed(2)}</span>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Payment Mode:', 'পেমেন্টের মাধ্যম:')}
                  </label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                  >
                    <option value="UPI">{tx(language, 'UPI (Google Pay, PhonePe, Paytm)', 'UPI (Google Pay, PhonePe, Paytm)')}</option>
                    <option value="NEFT">{tx(language, 'NEFT / RTGS Net Banking', 'NEFT / RTGS নেট ব্যাংকিং')}</option>
                    <option value="IMPS">{tx(language, 'IMPS Instant Transfer', 'IMPS তাৎক্ষণিক ট্রান্সফার')}</option>
                    <option value="Cheque">{tx(language, 'Account Payee Cheque', 'অ্যাকাউন্ট পেয়ি চেক')}</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Transaction Reference / UTR Number:', 'লেনদেন রেফারেন্স / UTR নম্বর:')}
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
                    {tx(
                      language,
                      'Enter the 12-digit transaction ID or reference from your bank receipt.',
                      'আপনার ব্যাংক রসিদের ১২-সংখ্যার লেনদেন আইডি বা রেফারেন্স নম্বর লিখুন।'
                    )}
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Payment Proof Attachment:', 'পেমেন্ট প্রমাণপত্র সংযুক্তি:')}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      data-testid="society-proof-input"
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                      disabled={compressingProof}
                      onChange={(e) => {
                        const picked = e.target.files?.[0] || null;
                        e.target.value = '';
                        void handleResidentProofFileSelect(picked);
                      }}
                      className="flex-1 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                    />
                    {proofFile && !compressingProof && (
                      <button
                        type="button"
                        onClick={() => {
                          setProofFile(null);
                          setProofMeta(null);
                          setProofError('');
                        }}
                        className="text-[11px] font-bold text-red-700 hover:underline shrink-0 cursor-pointer"
                      >
                        {tx(language, 'Remove', 'সরান')}
                      </button>
                    )}
                  </div>
                  {proofError ? (
                    <p className="text-[10px] text-red-700 font-semibold mt-1" data-testid="society-proof-error">{proofError}</p>
                  ) : compressingProof ? (
                    <p className="text-[10px] text-[#536B4D] font-semibold mt-1 inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {tx(language, 'Optimizing attachment within 0.5 MB (512 KB)...', 'ফাইলটি ০.৫ এমবি (৫১২ কেবি)-র মধ্যে সংকুচিত হচ্ছে...')}
                    </p>
                  ) : proofMeta ? (
                    <div className="mt-1.5 rounded-lg border border-[#E8E1D4] bg-[#F7F4EC]/70 p-2 space-y-1 text-[10px]" data-testid="society-proof-meta">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[#29352D]">
                        <span className="truncate font-semibold" title={proofMeta.originalName}>
                          {proofMeta.originalName} ({proofMeta.fileType})
                        </span>
                        <span className="font-mono">
                          {formatFileSizeLabel(proofMeta.originalSize)} → <strong>{formatFileSizeLabel(proofMeta.compressedSize)}</strong>
                        </span>
                      </div>
                      {proofMeta.phase === 'uploading' && (
                        <div className="space-y-1">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E1D4]">
                            <div className="h-full bg-[#536B4D] transition-all duration-200" style={{ width: `${proofMeta.progress}%` }} />
                          </div>
                          <p className="text-[#536B4D] font-semibold">
                            Uploading to 03_Payment_Receipts... {proofMeta.progress}%
                          </p>
                        </div>
                      )}
                      {proofMeta.phase === 'uploaded' && (
                        <p className="text-emerald-700 font-semibold">{proofMeta.message}</p>
                      )}
                      {proofMeta.phase === 'error' && (
                        <p className="text-red-700 font-semibold">{proofMeta.message}</p>
                      )}
                      {proofMeta.phase === 'ready' && (
                        <p className="text-gray-500">
                          {tx(
                            language,
                            'Ready to upload to Society_Documents / 03_Payment_Receipts (max 0.5 MB / 512 KB).',
                            'Society_Documents / 03_Payment_Receipts ফোল্ডারে আপলোডের জন্য প্রস্তুত (সর্বোচ্চ ০.৫ এমবি)।'
                          )}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[10px] text-gray-500 mt-1">
                      {tx(
                        language,
                        'Optional · Max 0.5 MB (512 KB, auto-compressed) · Stored privately in Society_Documents / 03_Payment_Receipts.',
                        'ঐচ্ছিক · সর্বোচ্চ ০.৫ এমবি (৫১২ কেবি, স্বয়ংক্রিয় সংকোচন) · Society_Documents / 03_Payment_Receipts-এ সংরক্ষিত হবে।'
                      )}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-[#29352D] mb-1">
                    {tx(language, 'Notes (Optional):', 'মন্তব্য (ঐচ্ছিক):')}
                  </label>
                  <input
                    type="text"
                    placeholder={tx(language, 'e.g. Paid for May maintenance', 'যেমন মে মাসের রক্ষণাবেক্ষণ ফি')}
                    value={residentRemarks}
                    onChange={(e) => setResidentRemarks(e.target.value)}
                    className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-[#29352D]"
                  />
                </div>

                {/* Section 12 Requirement Banner */}
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px] leading-relaxed">
                  <strong>{tx(language, 'Verification Policy:', 'যাচাইকরণ নীতি:')}</strong>{' '}
                  {tx(
                    language,
                    'Submitted payments remain in "Pending Verification" status until verified by society accountant/admin against bank statements. Once verified, official Money Receipt with digital serial is issued.',
                    'জমাকৃত পেমেন্ট ব্যাংক স্টেটমেন্টের সাথে সোসাইটির হিসাবরক্ষক/অ্যাডমিন দ্বারা যাচাই না হওয়া পর্যন্ত "যাচাইয়ের অপেক্ষায়" থাকে। যাচাই সম্পন্ন হলে ডিজিটাল ক্রমিক নম্বরসহ অফিসিয়াল মানি রসিদ ইস্যু করা হয়।'
                  )}
                </div>

                {isAdminResidentPreview && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                    {tx(
                      language,
                      'Read-only Resident preview — switch back to Admin view or use Payments → Record Payment to record a society receipt.',
                      'রিড-অনলি বাসিন্দা প্রিভিউ — পেমেন্ট রেকর্ড করতে অ্যাডমিন ভিউতে ফিরে পেমেন্টস → রেকর্ড পেমেন্ট ব্যবহার করুন।'
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={payableTotal <= 0 || !payRef || submittingPayment || compressingProof || isAdminResidentPreview}
                  className="w-full rounded-xl bg-[#C97958] py-3 text-xs font-bold text-white shadow-xs hover:bg-[#A95D3E] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  {submittingPayment
                    ? tx(language, 'Saving payment & uploading proof…', 'পেমেন্ট সংরক্ষণ ও প্রমাণ আপলোড হচ্ছে…')
                    : tx(language, 'Submit Payment For Verification', 'যাচাইয়ের জন্য পেমেন্ট জমা দিন')}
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
                  {tx(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}
            {activeRole === 'Resident' && isDashboardLoading && residentScopedReceipts.length === 0 && !dataLoadError && (
              <div role="status" className="rounded-2xl border border-[#E8E1D4] bg-white px-4 py-3 text-xs font-semibold text-[#536B4D] flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{tx(language, 'Loading payment records for your flat…', 'আপনার ফ্ল্যাটের পেমেন্ট রেকর্ড লোড হচ্ছে…')}</span>
              </div>
            )}
            {activeRole === 'Resident' && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">{tx(language, 'Confirmed Payments', 'নিশ্চিতকৃত পেমেন্ট')}</p>
                  <p className="mt-1 text-lg font-bold text-emerald-700">₹{confirmedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tx(language, 'Fund Inflow Register', 'ফান্ড ইনফ্লো রেজিস্টার')} ({linkedSummary.confirmedCount})</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">{tx(language, 'Bill-wise Allocated', 'বিল অনুযায়ী সমন্বিত')}</p>
                  <p className="mt-1 text-lg font-bold text-[#536B4D]">₹{allocatedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tx(language, 'Bill Wise Details', 'বিল অনুযায়ী বিবরণ')} ({linkedSummary.linkedAllocationsCount} {tx(language, 'bills', 'টি বিল')})</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">{tx(language, 'Advance / Pending', 'অগ্রিম / অপেক্ষমাণ')}</p>
                  <p className="mt-1 text-lg font-bold text-amber-700">₹{advanceSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    {tx(language, 'Pending', 'অপেক্ষমাণ')}: {pendingResidentReceipts.length} (₹{pendingResidentAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })})
                  </p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-gray-500">{tx(language, 'Total Receipts', 'মোট রসিদ')}</p>
                    <p className="mt-1 text-lg font-bold text-[#29352D]">{residentScopedReceipts.length}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSyncAllPaymentSheets()}
                    disabled={isRefreshingData}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E8E1D4] px-2.5 py-1.5 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData ? 'animate-spin' : ''}`} />
                    <span>{tx(language, 'Sync', 'সিঙ্ক')}</span>
                  </button>
                </div>
              </div>
            )}

            {activeRole === 'Resident' && (
              <div className="bg-white p-3.5 rounded-2xl border border-[#E8E1D4] shadow-2xs flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[160px]">
                    <label htmlFor="resident-history-fy" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                    </label>
                    <select
                      id="resident-history-fy"
                      aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                      value={residentFyId}
                      onChange={(e) => setResidentFyId(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      <option value="ALL">{tx(language, 'All Financial Years', 'সকল অর্থবছর')}</option>
                      {fyOptions.map((fy) => (
                        <option key={fy.fyId} value={fy.fyId}>
                          {fy.label}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-[150px]">
                    <label htmlFor="resident-history-month" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Month', 'মাস')}
                    </label>
                    <select
                      id="resident-history-month"
                      aria-label={tx(language, 'Month', 'মাস')}
                      value={residentMonth}
                      onChange={(e) => setResidentMonth(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      <option value={0}>{tx(language, 'All Months', 'সকল মাস')}</option>
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {language === 'bn' ? m.bnLabel : m.label}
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
                      <span>{tx(language, 'Reset', 'রিসেট')}</span>
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-gray-500">
                  {tx(language, 'Showing', 'দেখানো হচ্ছে')} <strong>{filteredEntries.length}</strong> {tx(language, 'of', 'এর মধ্যে')} <strong>{linkedEntries.length}</strong> {tx(language, 'payment(s)', 'টি পেমেন্ট')}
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
                        {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                      </label>
                      <div className="relative">
                        <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                        <select
                          id="receipt-fy-filter"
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
                      <label htmlFor="receipt-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        {tx(language, 'Month', 'মাস')}
                      </label>
                      <select
                        id="receipt-month-filter"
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

                    <button
                      type="button"
                      onClick={() => void handleSyncAllPaymentSheets()}
                      disabled={isRefreshingData || registerLoading}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData || registerLoading ? 'animate-spin' : ''}`} />
                      <span>{tx(language, 'Sync Sheets', 'শিট সিঙ্ক করুন')}</span>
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
                      {tx(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
              <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-[#29352D] text-sm">
                    {activeRole === 'Resident'
                      ? tx(language, 'My Payment History & Receipts', 'আমার পেমেন্টের ইতিহাস ও রসিদ')
                      : tx(language, 'Fund Inflow Register', 'প্রাপ্তি রেজিস্টার (Fund Inflow Register)')}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {activeRole === 'Resident'
                      ? tx(language, 'Linked with Fund Inflow Register and Bill Wise Details sheets', 'ফান্ড ইনফ্লো রেজিস্টার ও বিল অনুযায়ী বিবরণ শিটের সাথে যুক্ত')
                      : tx(language, 'Official Society Receipts linked with Bill Wise Details adjustments', 'বিল অনুযায়ী সমন্বয়সহ সোসাইটির অফিসিয়াল মানি রসিদ')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                    <input
                      type="text"
                      placeholder={activeRole === 'Resident'
                        ? tx(language, 'Search receipt, UTR, or invoice...', 'রসিদ, UTR বা ইনভয়েস খুঁজুন...')
                        : tx(language, 'Search receipt, flat, owner, invoice...', 'রসিদ, ফ্ল্যাট, মালিক বা ইনভয়েস খুঁজুন...')}
                      value={receiptSearch}
                      onChange={(e) => setReceiptSearch(e.target.value)}
                      className="rounded-xl border border-[#E8E1D4] bg-white pl-8 pr-3 py-1.5 text-xs text-[#29352D]"
                    />
                  </div>
                  <select
                    aria-label={tx(language, 'Receipt Status Filter', 'রসিদ স্ট্যাটাস ফিল্টার')}
                    value={receiptStatusFilter}
                    onChange={(e) => setReceiptStatusFilter(e.target.value)}
                    className="rounded-xl border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-xs text-[#29352D]"
                  >
                    <option value="All">{tx(language, 'All Statuses', 'সকল স্ট্যাটাস')}</option>
                    <option value="Confirmed">{translateStatus('Confirmed', language)}</option>
                    <option value="Pending Verification">{translateStatus('Pending Verification', language)}</option>
                    <option value="Unallocated Advance">{translateStatus('Unallocated Advance', language)}</option>
                    <option value="Rejected">{translateStatus('Rejected', language)}</option>
                  </select>
                  {activeRole !== 'Resident' && (
                    <span className="text-xs text-gray-500 font-medium">{registerTotal} {tx(language, 'Total Receipts', 'টি মোট রসিদ')}</span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#536B4D] text-white">
                    <tr>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Receipt No', 'রসিদ নং')}</th>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Date', 'তারিখ')}</th>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Flat No', 'ফ্ল্যাট নং')}</th>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Payer Name', 'প্রদানকারীর নাম')}</th>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Mode & Ref', 'মাধ্যম ও রেফারেন্স')}</th>
                      <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Received (₹)', 'প্রাপ্তি (₹)')}</th>
                      <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Allocated (₹)', 'সমন্বিত (₹)')}</th>
                      <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Unallocated (₹)', 'অবশিষ্ট (₹)')}</th>
                      <th className="px-4 py-3 font-semibold">{tx(language, 'Adjusted Bills (Bill Wise Details)', 'সমন্বিত বিল (বিল অনুযায়ী বিবরণ)')}</th>
                      <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'স্ট্যাটাস')}</th>
                      <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Action', 'কার্যক্রম')}</th>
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
                                    <span className="text-[10px] font-semibold text-gray-500">+{allocs.length - 2} {tx(language, 'more', 'টি আরও')}</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandedReceipt(entry.transactionId)}
                                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#536B4D] hover:underline cursor-pointer ml-1"
                                  >
                                    {isExpanded ? (
                                      <>
                                        <ChevronUp className="h-3 w-3" />
                                        <span>{tx(language, 'Hide', 'লুকান')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <ChevronDown className="h-3 w-3" />
                                        <span>{tx(language, 'Details', 'বিস্তারিত')} ({allocs.length})</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              ) : entry.isConfirmed ? (
                                <span className="text-[11px] text-amber-700 font-medium">{tx(language, 'Advance Credit', 'অগ্রিম স্থিতি')}</span>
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
                                {translateStatus(entry.status, language)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right space-x-2">
                              {entry.isPending && activeRole !== 'Resident' && hasPermission('Payments','Can_Approve') ? (
                                <button
                                  onClick={() => setConfirmingReceipt(rec)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[11px] hover:bg-emerald-800 shadow-2xs cursor-pointer"
                                >
                                  {tx(language, 'Verify & Allocate', 'যাচাই ও সমন্বয়')}
                                </button>
                              ) : entry.isConfirmed ? (
                                <>
                                  <button onClick={() => setPreviewReceipt(rec)} className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer">{tx(language, 'View Receipt', 'রসিদ দেখুন')}</button>
                                  {canUseWhatsAppMessaging(activeRole) && (
                                    <button
                                      type="button"
                                      onClick={() => setWhatsappReceipt({ rec, allocs: rawAllocs })}
                                      title={tx(language, 'Send Money Receipt via WhatsApp', 'হোয়াটসঅ্যাপে মানি রসিদ পাঠান')}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      <MessageCircle className="h-3.5 w-3.5" />
                                      <span>WhatsApp</span>
                                    </button>
                                  )}
                                </>
                              ) : entry.isRejected ? (
                                <span className="text-[10px] text-red-700 font-semibold">{translateStatus(entry.status, language)}</span>
                              ) : (
                                <span className="text-[10px] text-amber-700">{tx(language, 'Awaiting verification', 'যাচাইয়ের অপেক্ষায়')}</span>
                              )}
                              {rec.File_Reference && (
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadProof(rec)}
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#536B4D] hover:underline cursor-pointer"
                                >
                                  <Download className="h-3 w-3" />
                                  <span>{tx(language, 'Proof', 'প্রমাণপত্র')}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                          {isExpanded && allocs.length > 0 && (
                            <tr className="bg-[#F7F4EC]/70">
                              <td colSpan={colSpanCount} className="px-4 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                  <div className="font-semibold text-[#536B4D]">
                                    {tx(language, 'Bill-wise Allocation (Bill Wise Details)', 'বিল অনুযায়ী সমন্বয় (বিল অনুযায়ী বিবরণ)')}
                                  </div>
                                  <div className="text-[11px] text-gray-600">
                                    {tx(language, 'Total Allocated:', 'মোট সমন্বিত:')} <strong className="text-emerald-700">₹{fmtAmt(entry.allocatedAmount)}</strong>
                                    {' · '}
                                    {tx(language, 'Remaining Advance:', 'অবশিষ্ট অগ্রিম:')} <strong className="text-amber-700">₹{fmtAmt(entry.unallocatedAmount)}</strong>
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
                                        {tx(language, 'Date:', 'তারিখ:')} {formatDateDisplay(a.allocationDate, '—')} · {tx(language, 'Invoice:', 'ইনভয়েস:')} ₹{a.invoiceAmount.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
                                      </span>
                                      <span className="block text-emerald-700 font-semibold">
                                        {tx(language, 'Allocated:', 'সমন্বিত:')} ₹{a.allocatedAmount.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
                                      </span>
                                      <span className="block text-amber-700">
                                        {tx(language, 'Balance After:', 'সমন্বয় পরবর্তী জের:')} ₹{a.outstandingAfter.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}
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
                            <span>
                              {tx(
                                language,
                                `Loading receipts for ${getMonthLabel(selectedMonth, language)} (FY ${activeFyOption?.label || '—'})...`,
                                `${getMonthLabel(selectedMonth, language)} (অর্থবছর ${activeFyOption?.label || '—'})-এর রসিদ লোড হচ্ছে...`
                              )}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {!(isStaffReceiptRegister && registerLoading) && filteredEntries.length === 0 && (
                      <tr>
                        <td colSpan={colSpanCount} className="px-4 py-8 text-center text-gray-500 italic">
                          {isStaffReceiptRegister
                            ? (registerReceipts.length === 0
                                ? tx(language, 'No records found for the selected period', 'নির্বাচিত সময়কালের জন্য কোনো রেকর্ড পাওয়া যায়নি')
                                : tx(language, 'No records found for the selected period matching your search or status filter.', 'নির্বাচিত সময়কালে আপনার অনুসন্ধান বা স্ট্যাটাসের সাথে মিলে এমন কোনো রেকর্ড পাওয়া যায়নি।'))
                            : activeRole === 'Resident'
                            ? (residentScopedReceipts.length === 0
                                ? tx(language, 'No payment records found.', 'কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।')
                                : tx(language, 'No payment records found matching your search or status filter.', 'আপনার অনুসন্ধান বা স্ট্যাটাস ফিল্টারের সাথে মিলে এমন কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।'))
                            : tx(language, 'No receipts recorded yet.', 'এখনো কোনো রসিদ নথিভুক্ত হয়নি।')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {isStaffReceiptRegister && registerTotal > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-[#E8E1D4] bg-[#F7F4EC] text-xs text-[#29352D]">
                  <span>
                    {tx(language, 'Showing', 'দেখানো হচ্ছে')} {(registerPage - 1) * registerLimit + 1}–{Math.min(registerPage * registerLimit, registerTotal)} {tx(language, 'of', 'এর মধ্যে')}{' '}
                    <strong>{registerTotal}</strong> {tx(language, 'records for', 'টি রেকর্ড')} {getMonthLabel(selectedMonth, language)} ({tx(language, 'FY', 'অর্থবছর')} {activeFyOption?.label || '—'})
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
                      {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                    </label>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                      <select
                        id="alloc-fy-filter"
                        aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                        value={activeAllocFyOption?.fyId || ''}
                        onChange={(e) => handleAllocFyChange(e.target.value)}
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
                    <label htmlFor="alloc-month-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Month', 'মাস')}
                    </label>
                    <select
                      id="alloc-month-filter"
                      aria-label={tx(language, 'Month', 'মাস')}
                      value={allocMonth}
                      onChange={(e) => handleAllocMonthChange(Number(e.target.value))}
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
                    onClick={handleResetAllocPeriodFilter}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#EFE9DC] transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#536B4D]" />
                    <span>{tx(language, 'Reset Filter', 'ফিল্টার রিসেট')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSyncAllPaymentSheets()}
                    disabled={isRefreshingData || allocLoading}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 text-xs font-semibold text-[#536B4D] hover:bg-[#F7F4EC] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingData || allocLoading ? 'animate-spin' : ''}`} />
                    <span>{tx(language, 'Sync Sheets', 'শিট সিঙ্ক করুন')}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] px-3 py-1.5 text-[#29352D] font-medium">
                    <span className="text-gray-500">{tx(language, 'Period:', 'সময়কাল:')}</span>
                    <strong className="text-[#536B4D]">{getMonthLabel(allocMonth, language)}</strong>
                    <span className="text-gray-400">•</span>
                    <strong>{tx(language, 'FY', 'অর্থবছর')} {activeAllocFyOption?.label || '—'}</strong>
                  </span>
                  {allocLoading && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#536B4D]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{tx(language, 'Loading...', 'লোড হচ্ছে...')}</span>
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
                    {tx(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
            <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-[#29352D] text-sm">
                  {activeRole === 'Resident'
                    ? tx(language, 'My Payment Allocations (Bill-wise)', 'আমার বিল অনুযায়ী পেমেন্ট সমন্বয়')
                    : tx(language, 'Bill-wise Details Register', 'বিল অনুযায়ী সমন্বয় রেজিস্টার')}
                </h3>
                <p className="text-xs text-gray-500">
                  {activeRole === 'Resident'
                    ? tx(language, 'Bill Wise Details linked directly to your Fund Inflow Register receipts and invoices', 'আপনার ফান্ড ইনফ্লো রসিদ ও ইনভয়েসের সাথে সরাসরি যুক্ত বিল সমন্বয়ের বিবরণ')
                    : tx(language, 'Bill Wise Details linked to Fund Inflow Register receipts and individual invoices', 'ফান্ড ইনফ্লো রসিদ ও প্রতিটি ইনভয়েসের সাথে যুক্ত বিল সমন্বয় বিবরণ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                  <input
                    type="text"
                    placeholder={tx(language, 'Search allocation, receipt, invoice, flat...', 'সমন্বয়, রসিদ, ইনভয়েস, ফ্ল্যাট খুঁজুন...')}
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
                    <span>{tx(language, 'Sync', 'সিঙ্ক')}</span>
                  </button>
                )}
                <span className="text-xs text-gray-500 font-medium">
                  {isStaffAllocationRegister
                    ? `${allocTotal} ${tx(language, 'Total Allocations', 'টি মোট সমন্বয়')}`
                    : `${allocationsForView.length} ${tx(language, 'Allocations', 'টি সমন্বয়')}`}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Allocation ID', 'সমন্বয় আইডি')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Receipt / Txn (Fund Inflow)', 'রসিদ / লেনদেন')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Invoice No', 'ইনভয়েস নং')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Flat / Owner', 'ফ্ল্যাট / মালিক')}</th>
                    <th className="px-4 py-3 font-semibold">{tx(language, 'Allocation Date', 'সমন্বয়ের তারিখ')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Invoice Amt', 'ইনভয়েস মূল্য')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'O/S Before', 'পূর্ববর্তী বকেয়া')}</th>
                    <th className="px-4 py-3 font-semibold text-right text-emerald-200">{tx(language, 'Allocated Amount', 'সমন্বিত পরিমাণ')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'O/S After', 'পরবর্তী বকেয়া')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Receipt', 'রসিদ')}</th>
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
                            {item.receiptStatus ? ` · ${translateStatus(item.receiptStatus, language)}` : ''}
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
                            {item.flatNo ? `${tx(language, 'Flat', 'ফ্ল্যাট')} ${item.flatNo}` : item.propertyId || '—'}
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
                              {tx(language, 'View Receipt', 'রসিদ দেখুন')}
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
                          <span>
                            {tx(
                              language,
                              `Loading bill-wise allocations for ${getMonthLabel(allocMonth, language)} (FY ${activeAllocFyOption?.label || '—'})...`,
                              `${getMonthLabel(allocMonth, language)} (অর্থবছর ${activeAllocFyOption?.label || '—'})-এর বিল সমন্বয় লোড হচ্ছে...`
                            )}
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {!(isStaffAllocationRegister && allocLoading) && allocationsForView.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-gray-500 italic">
                        {isStaffAllocationRegister
                          ? (allocRows.length === 0
                              ? tx(language, 'No records found for the selected period', 'নির্বাচিত সময়কালের জন্য কোনো রেকর্ড পাওয়া যায়নি')
                              : tx(language, 'No records found for the selected period matching your search.', 'নির্বাচিত সময়কালে আপনার অনুসন্ধানের সাথে মিলে এমন কোনো রেকর্ড পাওয়া যায়নি।'))
                          : tx(language, 'No payment allocation records found.', 'কোনো পেমেন্ট সমন্বয় রেকর্ড পাওয়া যায়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
                {allocationsForView.length > 0 && (
                  <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] text-xs font-bold text-[#29352D]">
                    <tr>
                      <td colSpan={7} className="px-4 py-2.5 text-right">{tx(language, 'Total Allocated (Displayed):', 'মোট সমন্বিত (প্রদর্শিত):')}</td>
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
                  {tx(language, 'Showing', 'দেখানো হচ্ছে')} {(allocPage - 1) * allocLimit + 1}–{Math.min(allocPage * allocLimit, allocTotal)} {tx(language, 'of', 'এর মধ্যে')}{' '}
                  <strong>{allocTotal}</strong> {tx(language, 'records for', 'টি রেকর্ড')} {getMonthLabel(allocMonth, language)} ({tx(language, 'FY', 'অর্থবছর')} {activeAllocFyOption?.label || '—'})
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
                      <span>{tx(language, 'Prev', 'পূর্ববর্তী')}</span>
                    </button>
                    <span className="font-semibold">
                      {tx(language, `Page ${allocPage} of ${allocTotalPages}`, `পৃষ্ঠা ${allocPage} / ${allocTotalPages}`)}
                    </span>
                    <button
                      type="button"
                      disabled={allocPage >= allocTotalPages || allocLoading}
                      onClick={() => setAllocPage((p) => Math.min(allocTotalPages, p + 1))}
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
        );
      })()}

      {/* SUBTAB 4: ADVANCE BALANCES */}
      {subTab === 'advances' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC]">
            <h3 className="font-bold text-[#29352D] text-sm">{tx(language, 'Advance Payments Register', 'অগ্রিম পেমেন্ট রেজিস্টার')}</h3>
            <p className="text-xs text-gray-500">{tx(language, 'Unallocated payments held for future monthly billing', 'ভবিষ্যতের মাসিক বিলের জন্য সংরক্ষিত অসমন্বিত অগ্রিম টাকা')}</p>
          </div>

          <div className="p-6 space-y-4">
            {advanceReceipts.map((rec) => (
              <div
                key={rec.Transaction_ID}
                className="flex items-center justify-between p-4 rounded-xl bg-amber-50/60 border border-amber-200 text-xs"
              >
                <div>
                  <span className="font-bold text-amber-900 text-sm">{tx(language, 'Flat', 'ফ্ল্যাট')} {rec.Flat_No} • {rec.Owner_Name}</span>
                  <p className="text-gray-600 mt-0.5">
                    {tx(language, 'Receipt:', 'রসিদ:')} {rec.Receipt_Number || rec.Transaction_ID} | {tx(language, 'Received:', 'প্রাপ্তি:')} ₹{fmtAmt(rec.Received_Amount)} {tx(language, 'via', 'মাধ্যমে')} {rec.Received_Mode}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-gray-500 block">{tx(language, 'Available Advance Credit', 'উপলব্ধ অগ্রিম স্থিতি')}</span>
                  <span className="text-lg font-bold text-amber-900">₹{fmtAmt(rec.Unallocated_Amount)}</span>
                </div>
              </div>
            ))}
            {advanceReceipts.length === 0 && (
              <p className="text-xs text-gray-500 italic text-center p-6">{tx(language, 'No advance balances remaining.', 'কোনো অগ্রিম স্থিতি অবশিষ্ট নেই।')}</p>
            )}
          </div>
        </div>
      )}

      {/* RECORD PAYMENT CONFIRMATION PREVIEW MODAL (Admin / Accountant) */}
      {recordPreviewDraft && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="record-payment-preview-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs no-print"
        >
          <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-[#E8E1D4] overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-3 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-[#29352D] flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[#536B4D]" />
                  {tx(language, 'Payment Confirmation Preview', 'পেমেন্ট নিশ্চিতকরণ প্রিভিউ')}
                </h3>
                <p className="text-[11px] text-gray-600 mt-0.5">
                  {tx(
                    language,
                    'Review all details below. Nothing has been saved yet—click "Confirm & Save Payment" to post into Google Sheets.',
                    'নিচের সমস্ত তথ্য যাচাই করুন। এখনো কোনো তথ্য সংরক্ষিত হয়নি—গুগল শিটে সংরক্ষণের জন্য "নিশ্চিত ও সংরক্ষণ করুন" ক্লিক করুন।'
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={recordingPayment}
                onClick={() => setRecordPreviewDraft(null)}
                aria-label={tx(language, 'Close preview', 'প্রিভিউ বন্ধ করুন')}
                className="rounded-lg p-1.5 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] cursor-pointer disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {actionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800 flex items-center gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Fund Inflow Register Summary */}
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E1D4] pb-2">
                  <span className="font-bold text-[#29352D] uppercase tracking-wide text-[11px]">
                    {tx(language, 'Fund Inflow Register Entry', 'ফান্ড ইনফ্লো রেজিস্টার তথ্য')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                    {tx(language, 'Status on Save: Confirmed', 'অবস্থা: নিশ্চিতকৃত')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Flat No. / PropertyID', 'ফ্ল্যাট / সম্পত্তি')}</span>
                    <strong className="text-[#29352D]">
                      {tx(language, 'Flat', 'ফ্ল্যাট')} {recordPreviewDraft.flatNo} ({recordPreviewDraft.propertyId})
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Owner Name / OwnerID', 'মালিকের নাম / আইডি')}</span>
                    <strong className="text-[#29352D]">
                      {recordPreviewDraft.ownerName} ({recordPreviewDraft.ownerId})
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Ownership ID', 'মালিকানা আইডি')}</span>
                    <strong className="font-mono text-[#29352D]">{recordPreviewDraft.ownershipId}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Date of Received', 'প্রাপ্তির তারিখ')}</span>
                    <strong className="text-[#29352D]">{formatDateDisplay(recordPreviewDraft.dateOfReceived, recordPreviewDraft.dateOfReceived)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Payment Mode & Reference', 'মাধ্যম ও রেফারেন্স')}</span>
                    <strong className="text-[#29352D]">
                      {recordPreviewDraft.receivedMode} {recordPreviewDraft.receivedReference ? `· ${recordPreviewDraft.receivedReference}` : '(Cash)'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Bank Account', 'ব্যাংক অ্যাকাউন্ট')}</span>
                    <strong className="text-[#29352D]">{recordPreviewDraft.bankAccountLabel}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Received Amount', 'প্রাপ্ত পরিমাণ')}</span>
                    <strong className="text-sm font-bold text-[#536B4D]">₹{fmtAmt(recordPreviewDraft.receivedAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Allocated Total', 'মোট সমন্বিত')}</span>
                    <strong className="text-[#29352D]">₹{fmtAmt(recordPreviewDraft.totalAllocatedAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Unallocated Amount', 'অসমন্বিত পরিমাণ')}</span>
                    <strong className="text-amber-800">₹{fmtAmt(recordPreviewDraft.unallocatedAmount)}</strong>
                  </div>
                </div>
                <div className="pt-2 border-t border-[#E8E1D4]/80 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'Remarks', 'মন্তব্য')}</span>
                    <span className="text-[#29352D]">{recordPreviewDraft.remarks || '—'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-500 block">{tx(language, 'File Reference', 'ফাইল রেফারেন্স')}</span>
                    <span className="text-[#29352D]">{recordPreviewDraft.fileReferenceLabel || '—'}</span>
                  </div>
                </div>
                <p className="text-[10px] text-gray-500 italic">
                  {tx(
                    language,
                    'Transaction_ID and sequential Receipt_Number will be generated automatically upon confirmation.',
                    'নিশ্চিতকরণের সাথে সাথে Transaction_ID এবং ক্রমিক Receipt_Number স্বয়ংক্রিয়ভাবে তৈরি হবে।'
                  )}
                </p>
              </div>

              {/* Bill Wise Details Preview */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-[#29352D] uppercase tracking-wide text-[11px]">
                    {tx(language, 'Bill Wise Details Breakdown', 'বিল অনুযায়ী সমন্বয়ের বিবরণ')}
                  </h4>
                  <span className="text-[11px] text-gray-500">
                    {recordPreviewDraft.allocations.length} {tx(language, 'invoice(s)', 'টি ইনভয়েস')}
                  </span>
                </div>

                {recordPreviewDraft.allocations.length === 0 ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-amber-900 text-xs">
                    {tx(
                      language,
                      'No pending invoices selected for allocation. The full ₹' + fmtAmt(recordPreviewDraft.receivedAmount) + ' will be recorded as Unallocated Advance.',
                      'সমন্বয়ের জন্য কোনো ইনভয়েস নির্বাচিত হয়নি। সম্পূর্ণ ₹' + fmtAmt(recordPreviewDraft.receivedAmount) + ' অগ্রিম হিসাবে সংরক্ষিত হবে।'
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-[#E8E1D4]">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                        <tr>
                          <th className="px-3 py-2 font-bold">{tx(language, 'Invoice No.', 'ইনভয়েস নম্বর')}</th>
                          <th className="px-3 py-2 font-bold text-right">{tx(language, 'Invoice Amt', 'বিলের অঙ্ক')}</th>
                          <th className="px-3 py-2 font-bold text-right">{tx(language, 'Previously Paid', 'পূর্বে পরিশোধিত')}</th>
                          <th className="px-3 py-2 font-bold text-right">{tx(language, 'O/S Before', 'পূর্ব বকেয়া')}</th>
                          <th className="px-3 py-2 font-bold text-right">{tx(language, 'Allocated Amt', 'সমন্বিত অঙ্ক')}</th>
                          <th className="px-3 py-2 font-bold text-right">{tx(language, 'O/S After', 'অবশিষ্ট বকেয়া')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E8E1D4]">
                        {recordPreviewDraft.allocations.map((row) => (
                          <tr key={row.invoiceId} className="bg-white">
                            <td className="px-3 py-2 font-semibold text-[#29352D]">
                              <div>{row.invoiceNumber}</div>
                              <div className="text-[10px] text-gray-500 font-normal">
                                {row.purpose} · {row.ownershipId}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono">₹{fmtAmt(row.invoiceAmount)}</td>
                            <td className="px-3 py-2 text-right font-mono text-gray-600">₹{fmtAmt(row.previouslyPaid)}</td>
                            <td className="px-3 py-2 text-right font-mono text-red-700">₹{fmtAmt(row.outstandingBefore)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-[#536B4D]">₹{fmtAmt(row.allocatedAmount)}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-[#29352D]">₹{fmtAmt(row.outstandingAfter)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[#E8E1D4] bg-[#F7F4EC]/70 px-6 py-4 text-xs">
              <button
                type="button"
                data-testid="record-payment-back-btn"
                disabled={recordingPayment}
                onClick={() => setRecordPreviewDraft(null)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#E8E1D4] bg-white font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{tx(language, 'Back to Edit', 'সম্পাদনায় ফিরুন')}</span>
              </button>
              <button
                type="button"
                data-testid="record-payment-confirm-btn"
                disabled={recordingPayment}
                onClick={() => void handleConfirmAndSaveRecordPayment()}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 shadow-xs cursor-pointer disabled:opacity-50"
              >
                {recordingPayment ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{tx(language, 'Saving Payment…', 'পেমেন্ট সংরক্ষণ হচ্ছে…')}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{tx(language, 'Confirm & Save Payment', 'নিশ্চিত ও সংরক্ষণ করুন')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL (Accountant / Admin) */}
      {confirmingReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-[#E8E1D4] space-y-4 text-xs">
            <h3 className="text-base font-bold text-[#29352D] border-b border-[#E8E1D4] pb-2">
              {tx(language, 'Confirm Receipt & Allocate', 'রসিদ যাচাই ও সমন্বয় করুন')}
            </h3>
            <p className="text-[#29352D]/80">
              {tx(language, 'Confirm bank realization of', 'ব্যাংকে জমার বিষয়টি নিশ্চিত করুন:')}{' '}
              <strong>₹{fmtAmt(confirmingReceipt.Received_Amount)}</strong>{' '}
              {tx(language, 'from', '— প্রদানকারী:')}{' '}
              <strong>{confirmingReceipt.Owner_Name}</strong> ({tx(language, 'Flat', 'ফ্ল্যাট')} {confirmingReceipt.Flat_No}).
            </p>
            <div className="p-3 rounded-xl bg-[#F7F4EC] space-y-1 font-mono text-[11px]">
              <p>{tx(language, 'Reference:', 'রেফারেন্স:')} {confirmingReceipt.Received_Reference}</p>
              <p>{tx(language, 'Mode:', 'মাধ্যম:')} {confirmingReceipt.Received_Mode}</p>
              <p>{tx(language, 'Target Account:', 'গন্তব্য অ্যাকাউন্ট:')} {confirmingReceipt.Bank_Account}</p>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
              <button
                onClick={() => setConfirmingReceipt(null)}
                className="px-4 py-2 rounded-xl border border-[#E8E1D4] text-[#29352D] hover:bg-neutral-100"
              >
                {tx(language, 'Cancel', 'বাতিল')}
              </button>
              <button
                onClick={() => handleConfirmReceipt(confirmingReceipt)}
                className="px-5 py-2 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 shadow-xs"
              >
                {tx(language, 'Verify & Apply Allocation', 'যাচাই ও সমন্বয় প্রয়োগ করুন')}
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
            title={tx(
              language,
              `Send Money Receipt via WhatsApp — ${whatsappReceipt.rec.Receipt_Number || whatsappReceipt.rec.Transaction_ID}`,
              `হোয়াটসঅ্যাপে মানি রসিদ পাঠান — ${whatsappReceipt.rec.Receipt_Number || whatsappReceipt.rec.Transaction_ID}`
            )}
            recipientName={contact.ownerName}
            flatNo={String(whatsappReceipt.rec.Flat_No || whatsappReceipt.rec.PropertyID || '')}
            initialPhone={contact.mobileNo}
            initialMessage={buildReceiptWhatsAppMessage({
              receipt: whatsappReceipt.rec,
              allocations: whatsappReceipt.allocs,
              societyName: societySettings.societyName || translations.en.appName,
              ownerName: contact.ownerName,
            })}
            createPdf={() =>
              generateReceiptPdfFile({
                receipt: whatsappReceipt.rec,
                allocations: whatsappReceipt.allocs,
                invoices,
                owners,
                ownerships,
                bankAccounts,
                creatorName: whatsappReceipt.rec.Created_By_Name || (whatsappReceipt.rec.Created_By === currentUser.UserID ? currentUser.Full_Name : undefined),
                societyName: societySettings.societyName || translations.en.appName,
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
