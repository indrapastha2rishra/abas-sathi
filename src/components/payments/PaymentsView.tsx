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
  Eye,
} from 'lucide-react';
import { WhatsAppShareModal } from '../modals/WhatsAppShareModal';
import {
  buildReceiptWhatsAppMessage,
  canUseWhatsAppMessaging,
  resolveOwnerContactForRecord,
} from '../../utils/whatsappHelpers';
import { generateReceiptPdfFile } from '../../utils/pdfDocumentGenerator';
import { resolveApprovedByName, resolveBankNameForReceipt } from '../../utils/receiptPrintHelpers';
import type { BillWiseDetails, PaymentMode, FundInflowRegister, InvoiceRegister } from '../../types/database';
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
  classifyResidentPaymentHistoryIssue,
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
  type LinkedPaymentHistoryEntry,
} from '../../utils/paymentHistoryLinker';
import {
  autoAllocateAmountAcrossInvoices,
  buildRecordPaymentPreviewDraft,
  computePreviouslyPaidByInvoiceId,
  type RecordPaymentPreviewDraft,
} from '../../utils/recordPaymentHelpers';
import { buildAdvanceRegisterSummary } from '../../utils/advancePaymentHelpers';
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
    previewPropertyId,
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
    users,
    auditLogs,
    invoices,
    receipts,
    billAllocations,
    bankAccounts,
    financialYears,
    activeFinancialYear,
    residentFinancialSummary,
    submitResidentPayment,
    uploadPrivateFile,
    getPrivateFile,
    confirmAndAllocatePayment,
    recordConfirmedPayment,
    reconcileAdvanceBalances,
    fetchPropertyBillingHistory,
    ensureBankAccountsLoaded,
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

  // Financial Year & Month filtering state for Staff Receipt Register (Financial Year defaults to present FY)
  const isStaffReceiptRegister = activeRole !== 'Resident' && subTab === 'receipts';
  const fyOptions = useMemo(() => buildFinancialYearOptions(financialYears), [financialYears]);
  const residentActiveFyOption = useMemo(
    () => resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear),
    [financialYears, activeFinancialYear]
  );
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
    if (selectedFyId !== 'ALL' && !fyOptions.some((opt) => opt.fyId === selectedFyId)) {
      setSelectedFyId(defaultFyId);
    }
  }, [fyOptions, selectedFyId, defaultFyId]);

  const activeFyOption = useMemo(
    () => (selectedFyId === 'ALL' ? undefined : fyOptions.find((opt) => opt.fyId === selectedFyId) || fyOptions[0]),
    [fyOptions, selectedFyId]
  );

  const effectivePeriodRange = useMemo(
    () =>
      selectedFyId === 'ALL'
        ? { fromDate: '', toDate: '' }
        : resolveEffectiveMonthRangeInFY(activeFyOption?.startDate || '', activeFyOption?.endDate || '', selectedMonth),
    [selectedFyId, activeFyOption?.startDate, activeFyOption?.endDate, selectedMonth]
  );

  const activeFyIdRef = useRef(selectedFyId === 'ALL' ? '' : activeFyOption?.fyId || '');
  activeFyIdRef.current = selectedFyId === 'ALL' ? '' : activeFyOption?.fyId || '';

  const [receiptSearch, setReceiptSearch] = useState('');
  const [receiptStatusFilter, setReceiptStatusFilter] = useState('All');
  const [receiptNumberFilter, setReceiptNumberFilter] = useState('');
  const [paymentModeFilter, setPaymentModeFilter] = useState('All');
  const [fromDateFilter, setFromDateFilter] = useState('');
  const [toDateFilter, setToDateFilter] = useState('');
  const [selectedPaymentDetailKey, setSelectedPaymentDetailKey] = useState<string | null>(null);
  const [paymentDetailExtraInvoices, setPaymentDetailExtraInvoices] = useState<InvoiceRegister[]>([]);

  const canViewBankDetails = activeRole === 'Admin' || activeRole === 'Accountant';
  const safeSocietyLogo = /^(https:\/\/|data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,)/i.test(
    String(societySettings.societyLogo || '').trim()
  )
    ? String(societySettings.societyLogo || '').trim()
    : '';

  useEffect(() => {
    if (!isStaffReceiptRegister) return;
    let cancelled = false;
    const forceRefresh = forceNextFetchRef.current;
    forceNextFetchRef.current = false;
    setRegisterLoading(true);
    setRegisterError('');

    const hasCustomRange = Boolean(fromDateFilter || toDateFilter);
    fetchModulePeriodPage<FundInflowRegister>({
      module: 'receipts',
      fyId: hasCustomRange ? '' : activeFyIdRef.current,
      fromDate: fromDateFilter || effectivePeriodRange.fromDate,
      toDate: toDateFilter || effectivePeriodRange.toDate,
      month: hasCustomRange ? 0 : selectedMonth,
      page: registerPage,
      limit: registerLimit,
      sort: 'desc',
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
    selectedFyId,
    effectivePeriodRange.fromDate,
    effectivePeriodRange.toDate,
    fromDateFilter,
    toDateFilter,
    selectedMonth,
    registerPage,
    periodDataRevision,
    manualReloadTick,
  ]);

  const handleFyChange = (nextFyId: string) => {
    setSelectedFyId(nextFyId || defaultFyId);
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
    setReceiptNumberFilter('');
    setPaymentModeFilter('All');
    setFromDateFilter('');
    setToDateFilter('');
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
  const effectiveResidentPropertyId = String(
    residentProperty?.PropertyID || previewPropertyId || (!isAdminResidentPreview ? currentUser.PropertyID : '') || ''
  ).trim();
  const effectiveResidentOwnershipId = residentOwnershipId ?? currentUser.Ownership_ID;
  const effectiveResidentOwnerIds = useMemo(() => {
    const pidUpper = effectiveResidentPropertyId.toUpperCase();
    const oidUpper = String(effectiveResidentOwnershipId || '').trim().toUpperCase();
    const matchingOwnerships = (ownerships || []).filter((o) => {
      if (pidUpper && String(o.PropertyID || '').trim().toUpperCase() !== pidUpper) return false;
      if (oidUpper && String(o.Ownership_ID || '').trim().toUpperCase() !== oidUpper) return false;
      if (!oidUpper && !['current', 'active'].includes(String(o.Ownership_Status || '').trim().toLowerCase())) return false;
      return true;
    });
    const ids = matchingOwnerships.map((o) => String(o.OwnerID || '').trim()).filter(Boolean);
    if (!isAdminResidentPreview && currentUser.OwnerID) {
      ids.push(String(currentUser.OwnerID).trim());
    }
    return Array.from(new Set(ids));
  }, [ownerships, effectiveResidentPropertyId, effectiveResidentOwnershipId, isAdminResidentPreview, currentUser.OwnerID]);

  const residentScopedReceipts = useMemo(
    () =>
      activeRole === 'Resident'
        ? sortResidentReceiptsNewestFirst(
            filterResidentScopedRecords(receipts, effectiveResidentPropertyId, effectiveResidentOwnershipId, {
              ownerIds: effectiveResidentOwnerIds,
              allowBlankOwnershipIfOwnerMatches: true,
            }).filter((rec) =>
              matchesFinancialYearAndMonth(
                rec.Date_Of_Received || (rec as any).Date_of_Received || (rec as any).Received_Date || rec.Created_At,
                residentActiveFyOption.startDate,
                residentActiveFyOption.endDate,
                0
              )
            )
          )
        : receipts,
    [
      activeRole,
      receipts,
      effectiveResidentPropertyId,
      effectiveResidentOwnershipId,
      effectiveResidentOwnerIds,
      residentActiveFyOption.startDate,
      residentActiveFyOption.endDate,
    ]
  );
  const residentScopedInvoicesRaw = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(invoices, effectiveResidentPropertyId, effectiveResidentOwnershipId, {
            ownerIds: effectiveResidentOwnerIds,
          })
        : invoices,
    [activeRole, invoices, effectiveResidentPropertyId, effectiveResidentOwnershipId, effectiveResidentOwnerIds]
  );
  const residentScopedPrevUnpaidInvoices = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterResidentScopedRecords(
            residentFinancialSummary?.unpaidPreviousFyInvoices || [],
            effectiveResidentPropertyId,
            effectiveResidentOwnershipId,
            { ownerIds: effectiveResidentOwnerIds }
          )
        : [],
    [
      activeRole,
      residentFinancialSummary?.unpaidPreviousFyInvoices,
      effectiveResidentPropertyId,
      effectiveResidentOwnershipId,
      effectiveResidentOwnerIds,
    ]
  );
  const residentScopedAllocations = useMemo(
    () =>
      activeRole === 'Resident'
        ? filterScopedAllocationsForInvoices(
            billAllocations,
            effectiveResidentPropertyId,
            effectiveResidentOwnershipId,
            [...residentScopedInvoicesRaw, ...residentScopedPrevUnpaidInvoices],
            residentScopedReceipts,
            effectiveResidentOwnerIds
          )
        : billAllocations.filter((row) => !isExcludedAllocationStatus(row as any)),
    [
      activeRole,
      billAllocations,
      effectiveResidentPropertyId,
      effectiveResidentOwnershipId,
      residentScopedInvoicesRaw,
      residentScopedPrevUnpaidInvoices,
      residentScopedReceipts,
      effectiveResidentOwnerIds,
    ]
  );

  const computedInvoices = useMemo(
    () => computeInvoiceOutstandingBills(invoices, billAllocations, receipts),
    [invoices, billAllocations, receipts]
  );

  // Resident "Pay Now" flow state: combine Active FY computed bills + unpaid prior-FY carry-forward bills
  const myInvoices = useMemo(() => {
    const activeOutstanding = filterResidentScopedRecords(
      computedInvoices,
      effectiveResidentPropertyId,
      effectiveResidentOwnershipId,
      { ownerIds: effectiveResidentOwnerIds }
    ).filter(
      (i) => !isExcludedInvoiceStatus(i.Invoice_Status) && toAmt(i.Calculated_Outstanding) > 0
    );

    const seenKeys = new Set(
      activeOutstanding
        .map((i) => String(i.InvoiceID || i.Invoice_Number || '').trim().toUpperCase())
        .filter(Boolean)
    );

    const carriedForward = residentScopedPrevUnpaidInvoices
      .filter((i) => {
        const key = String(i.InvoiceID || i.Invoice_Number || '').trim().toUpperCase();
        if (!key || seenKeys.has(key)) return false;
        if (isExcludedInvoiceStatus(i.Invoice_Status)) return false;
        const due = roundMoney(Math.max(0, toAmt((i as any).Calculated_Outstanding ?? i.Outstanding_Amount)));
        return due > 0;
      })
      .map((i) => {
        const due = roundMoney(Math.max(0, toAmt((i as any).Calculated_Outstanding ?? i.Outstanding_Amount)));
        const net = toAmt(i.Net_Charge_Amount);
        const paid = roundMoney(Math.max(0, net - due));
        return {
          ...i,
          Paid_Amount: paid,
          Outstanding_Amount: due,
          Calculated_Paid: paid,
          Calculated_Outstanding: due,
        };
      });

    return sortResidentInvoicesNewestFirst([...activeOutstanding, ...carriedForward]);
  }, [
    computedInvoices,
    residentScopedPrevUnpaidInvoices,
    effectiveResidentPropertyId,
    effectiveResidentOwnershipId,
    effectiveResidentOwnerIds,
  ]);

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
  const [residentMonth, setResidentMonth] = useState<number>(0);
  const [expandedTxnIds, setExpandedTxnIds] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState('');
  const [proofDownloadError, setProofDownloadError] = useState('');

  const detailMergedInvoices = useMemo(() => {
    const map = new Map<string, InvoiceRegister>();
    invoices.forEach((inv) => {
      const k = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (k) map.set(k, inv);
    });
    residentScopedPrevUnpaidInvoices.forEach((inv) => {
      const k = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (k && !map.has(k)) map.set(k, inv);
    });
    paymentDetailExtraInvoices.forEach((inv) => {
      const k = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
      if (k && !map.has(k)) map.set(k, inv);
    });
    return Array.from(map.values());
  }, [invoices, residentScopedPrevUnpaidInvoices, paymentDetailExtraInvoices]);

  const paymentHistoryLinkData = useMemo(() => {
    const sourceReceipts = isStaffReceiptRegister ? registerReceipts : residentScopedReceipts;
    const sourceAllocations = residentScopedAllocations;
    const residentInvoicePool =
      residentScopedPrevUnpaidInvoices.length > 0 || paymentDetailExtraInvoices.length > 0
        ? Array.from(
            new Map(
              [...residentScopedInvoicesRaw, ...residentScopedPrevUnpaidInvoices, ...paymentDetailExtraInvoices]
                .map((inv) => [String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase(), inv] as const)
                .filter(([k]) => Boolean(k))
            ).values()
          )
        : residentScopedInvoicesRaw;
    return linkPaymentHistoryWithAllocations({
      receipts: sourceReceipts,
      billAllocations: sourceAllocations,
      invoices: activeRole === 'Resident' ? residentInvoicePool : detailMergedInvoices,
      properties,
      owners,
      ownerships,
    });
  }, [
    isStaffReceiptRegister,
    registerReceipts,
    residentScopedReceipts,
    residentScopedAllocations,
    activeRole,
    residentScopedInvoicesRaw,
    residentScopedPrevUnpaidInvoices,
    paymentDetailExtraInvoices,
    detailMergedInvoices,
    properties,
    owners,
    ownerships,
  ]);

  const getPaymentDetailKey = (entry: LinkedPaymentHistoryEntry): string =>
    entry.transactionId || entry.receiptNumber || '';

  const setSelectedPaymentDetail = (entry: LinkedPaymentHistoryEntry | null) => {
    setSelectedPaymentDetailKey(entry ? getPaymentDetailKey(entry) : null);
  };

  const selectedPaymentDetail = useMemo(() => {
    if (!selectedPaymentDetailKey) return null;
    return (
      paymentHistoryLinkData.entries.find((e) => getPaymentDetailKey(e) === selectedPaymentDetailKey) || null
    );
  }, [selectedPaymentDetailKey, paymentHistoryLinkData.entries]);

  useEffect(() => {
    if (!selectedPaymentDetail) {
      setPaymentDetailExtraInvoices([]);
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPaymentDetailKey(null);
    };
    window.addEventListener('keydown', handleEsc);

    if (canViewBankDetails && selectedPaymentDetail.receipt.Bank_Account && !(selectedPaymentDetail.receipt as any).Bank_Name && bankAccounts.length === 0) {
      void ensureBankAccountsLoaded();
    }

    let cancelled = false;
    if (selectedPaymentDetail.propertyId && selectedPaymentDetail.linkedAllocations.some((a) => !a.invoice)) {
      fetchPropertyBillingHistory(selectedPaymentDetail.propertyId)
        .then((res) => {
          if (!cancelled) setPaymentDetailExtraInvoices(res.invoices || []);
        })
        .catch(() => {
          if (!cancelled) setPaymentDetailExtraInvoices([]);
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleEsc);
    };
  }, [selectedPaymentDetail, canViewBankDetails, bankAccounts.length, ensureBankAccountsLoaded, fetchPropertyBillingHistory]);

  const residentFyOptForHistory = useMemo(
    () => (activeRole === 'Resident' ? residentActiveFyOption : undefined),
    [activeRole, residentActiveFyOption]
  );

  const filteredPaymentHistoryEntries = useMemo(
    () =>
      filterLinkedPaymentHistory(paymentHistoryLinkData.entries, {
        search: receiptSearch,
        status: receiptStatusFilter,
        paymentMode: paymentModeFilter,
        receiptNumber: receiptNumberFilter,
        fromDate: fromDateFilter,
        toDate: toDateFilter,
        fyFromDate: residentFyOptForHistory?.startDate || '',
        fyToDate: residentFyOptForHistory?.endDate || '',
        month: activeRole === 'Resident' ? residentMonth : 0,
      }),
    [
      paymentHistoryLinkData.entries,
      receiptSearch,
      receiptStatusFilter,
      paymentModeFilter,
      receiptNumberFilter,
      fromDateFilter,
      toDateFilter,
      residentFyOptForHistory,
      activeRole,
      residentMonth,
    ]
  );

  // Safe development-only diagnostics (strictly non-PII counts, IDs, and filter states — zero bank/contact data).
  useEffect(() => {
    if (!import.meta.env?.DEV || subTab !== 'receipts') return;
    const rawReceiptsCount = isStaffReceiptRegister ? registerReceipts.length : receipts.length;
    console.info('ABAS SATHI Payment History Diagnostics', {
      role: activeRole,
      apiStatus: registerError || dataLoadError ? 'error' : registerLoading || isDashboardLoading ? 'loading' : 'success',
      rawReceiptsCount,
      rawBillWiseDetailsCount: billAllocations.length,
      authenticatedScope:
        activeRole === 'Resident'
          ? {
              propertyId: effectiveResidentPropertyId || null,
              ownershipId: effectiveResidentOwnershipId || null,
              ownerIdsCount: effectiveResidentOwnerIds.length,
            }
          : { role: activeRole },
      preFilterReceiptsCount: isStaffReceiptRegister ? registerReceipts.length : residentScopedReceipts.length,
      scopedBillWiseDetailsCount: residentScopedAllocations.length,
      postFilterEntriesCount: filteredPaymentHistoryEntries.length,
      linkedReceiptsCount: paymentHistoryLinkData.entries.filter((e) => e.linkedAllocations.length > 0).length,
      unmatchedAllocationsCount: paymentHistoryLinkData.diagnostics.unmatchedAllocationsCount,
      unallocatedReceiptsCount: paymentHistoryLinkData.diagnostics.unallocatedReceiptsCount,
      activeFilters: {
        fyId: isStaffReceiptRegister ? selectedFyId : residentActiveFyOption.fyId,
        month: isStaffReceiptRegister ? selectedMonth : residentMonth,
        fromDate: fromDateFilter || null,
        toDate: toDateFilter || null,
        status: receiptStatusFilter,
        paymentMode: paymentModeFilter,
      },
    });
  }, [
    subTab,
    activeRole,
    isStaffReceiptRegister,
    registerReceipts.length,
    receipts.length,
    billAllocations.length,
    residentScopedReceipts.length,
    residentScopedAllocations.length,
    filteredPaymentHistoryEntries.length,
    paymentHistoryLinkData.entries,
    paymentHistoryLinkData.diagnostics.unmatchedAllocationsCount,
    paymentHistoryLinkData.diagnostics.unallocatedReceiptsCount,
    effectiveResidentPropertyId,
    effectiveResidentOwnershipId,
    effectiveResidentOwnerIds.length,
    selectedFyId,
    selectedMonth,
    residentActiveFyOption.fyId,
    residentMonth,
    fromDateFilter,
    toDateFilter,
    receiptStatusFilter,
    paymentModeFilter,
    registerError,
    dataLoadError,
    registerLoading,
    isDashboardLoading,
  ]);

  const handleDirectDownloadReceipt = async (entry: LinkedPaymentHistoryEntry) => {
    if (!entry.isConfirmed || !entry.receiptNumber) return;
    setActionError('');
    try {
      let invoicesForPdf = detailMergedInvoices;
      if (entry.propertyId && entry.linkedAllocations.some((a) => !a.invoice)) {
        try {
          const hist = await fetchPropertyBillingHistory(entry.propertyId);
          if (hist?.invoices?.length) {
            const invMap = new Map<string, InvoiceRegister>();
            invoicesForPdf.forEach((inv) => {
              const k = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
              if (k) invMap.set(k, inv);
            });
            hist.invoices.forEach((inv) => {
              const k = String(inv.InvoiceID || inv.Invoice_Number || '').trim().toUpperCase();
              if (k && !invMap.has(k)) invMap.set(k, inv);
            });
            invoicesForPdf = Array.from(invMap.values());
          }
        } catch {
          // Proceed with cached invoices
        }
      }
      const pdf = generateReceiptPdfFile({
        receipt: entry.receipt,
        allocations: entry.linkedAllocations.map((a) => a.allocation),
        invoices: invoicesForPdf,
        owners,
        ownerships,
        bankAccounts,
        includeBankDetails: canViewBankDetails,
        societyName: societySettings.societyName || translations.en.appName,
        societyAddress: societySettings.societyAddress,
        societyRegistrationNo: societySettings.societyRegistrationNo,
        societyPhone: societySettings.societyPhone,
        societyEmail: societySettings.societyEmail,
        societyLogo: safeSocietyLogo,
        approvedByName: resolveApprovedByName(entry.receipt, { users, currentUser, auditLogs }),
      });
      const url = URL.createObjectURL(pdf.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = pdf.fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err: any) {
      setActionError(err?.message || tx(language, 'Unable to download Money Receipt PDF.', 'মানি রসিদ পিডিএফ ডাউনলোড করা যায়নি।'));
    }
  };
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

  const [advanceSearch, setAdvanceSearch] = useState('');
  const [reconcilingAdvance, setReconcilingAdvance] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState('');
  const [reconcileError, setReconcileError] = useState('');

  const advanceSummary = useMemo(
    () =>
      buildAdvanceRegisterSummary({
        receipts,
        billAllocations,
        properties,
        owners,
        ownerships,
      }),
    [receipts, billAllocations, properties, owners, ownerships]
  );

  const filteredAdvanceRows = useMemo(() => {
    const q = advanceSearch.trim().toLowerCase();
    if (!q) return advanceSummary.rows;
    return advanceSummary.rows.filter((row) =>
      [
        row.receiptNumber,
        row.transactionId,
        row.flatNo,
        row.ownerName,
        row.ownershipId,
        row.paymentMode,
        row.receivedReference,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [advanceSummary.rows, advanceSearch]);

  const canReconcileAdvances =
    activeRole !== 'Resident' &&
    !isAdminResidentPreview &&
    hasPermission('Payments', 'Can_Edit') &&
    hasPermission('Bill Wise Details', 'Can_Edit');

  const handleReconcileAdvances = async () => {
    if (!canReconcileAdvances || reconcilingAdvance) return;
    setReconcilingAdvance(true);
    setReconcileMessage('');
    setReconcileError('');
    try {
      const res = await reconcileAdvanceBalances();
      setReconcileMessage(
        tx(
          language,
          `Reconciled successfully: ${res.voidedLegacyRowsCount} legacy UNALLOCATED_ADVANCE row(s) marked Void (history preserved) and ${res.updatedReceiptsCount} receipt balance(s) synced.`,
          `সফলভাবে সমন্বয় সম্পন্ন হয়েছে: ${res.voidedLegacyRowsCount}টি পুরানো UNALLOCATED_ADVANCE সারি Void হিসেবে চিহ্নিত (ইতিহাস সংরক্ষিত) এবং ${res.updatedReceiptsCount}টি রসিদের ব্যালেন্স আপডেট করা হয়েছে।`
        )
      );
    } catch (err: any) {
      setReconcileError(
        err?.message ||
          tx(language, 'Advance reconciliation failed.', 'অগ্রিম ব্যালেন্স সমন্বয় ব্যর্থ হয়েছে।')
      );
    } finally {
      setReconcilingAdvance(false);
    }
  };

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
                {t.navAdvancePayments} ({advanceSummary.rows.length})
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

              <form
                onSubmit={handleResidentSubmit}
                data-critical-activity={submittingPayment || compressingProof ? 'true' : undefined}
                data-critical-reason="Payment submission in progress"
                className="mt-4 space-y-4 text-xs"
              >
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
        const linkedEntries = paymentHistoryLinkData.entries;
        const filteredEntries = filteredPaymentHistoryEntries;
        const confirmedFiltered = filteredEntries.filter((e) => e.isConfirmed);
        const pendingFiltered = filteredEntries.filter((e) => e.isPending);
        const confirmedSum = roundMoney(confirmedFiltered.reduce((s, e) => s + e.receivedAmount, 0));
        const allocatedSum = roundMoney(confirmedFiltered.reduce((s, e) => s + e.allocatedAmount, 0));
        const advanceSum = roundMoney(confirmedFiltered.reduce((s, e) => s + e.unallocatedAmount, 0));
        const confirmedAllocCount = confirmedFiltered.reduce((s, e) => s + e.linkedAllocations.length, 0);
        const pendingFilteredAmount = roundMoney(pendingFiltered.reduce((s, e) => s + e.receivedAmount, 0));
        const colSpanCount = 12;
        const hasActiveHistoryFilters = Boolean(
          receiptSearch ||
          receiptStatusFilter !== 'All' ||
          paymentModeFilter !== 'All' ||
          receiptNumberFilter ||
          fromDateFilter ||
          toDateFilter ||
          (isStaffReceiptRegister && (selectedFyId !== defaultFyId || selectedMonth !== defaultMonth)) ||
          (activeRole === 'Resident' && residentMonth !== 0)
        );
        const residentHistoryIssue = classifyResidentPaymentHistoryIssue({
          dataLoadError,
          isResident: activeRole === 'Resident',
          isLoading: isDashboardLoading,
          propertyId: effectiveResidentPropertyId,
          ownershipId: effectiveResidentOwnershipId,
          ownerships,
          scopedReceiptsCount: residentScopedReceipts.length,
          filteredEntriesCount: filteredEntries.length,
        });
        return (
          <div className="space-y-4">
            {residentHistoryIssue && residentHistoryIssue.isError && (
              <div
                role="alert"
                className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3"
              >
                <span className="font-semibold">
                  {tx(language, residentHistoryIssue.messageEn, residentHistoryIssue.messageBn)}
                </span>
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
                  <p className="text-xs text-gray-500">{tx(language, 'Total Received Amount', 'মোট প্রাপ্ত পরিমাণ')}</p>
                  <p className="mt-1 text-lg font-bold text-emerald-700">₹{confirmedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tx(language, 'Confirmed receipts only', 'শুধুমাত্র নিশ্চিতকৃত রসিদ')} ({confirmedFiltered.length})</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">{tx(language, 'Total Allocated Amount', 'মোট সমন্বিত পরিমাণ')}</p>
                  <p className="mt-1 text-lg font-bold text-[#536B4D]">₹{allocatedSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{tx(language, 'Bill Wise Details', 'বিল অনুযায়ী বিবরণ')} ({confirmedAllocCount} {tx(language, 'bills', 'টি বিল')})</p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4">
                  <p className="text-xs text-gray-500">{tx(language, 'Total Unallocated Advance', 'মোট অসমন্বিত অগ্রিম')}</p>
                  <p className="mt-1 text-lg font-bold text-amber-700">₹{advanceSum.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    {tx(language, 'Pending', 'অপেক্ষমাণ')}: {hasActiveHistoryFilters ? pendingFiltered.length : pendingResidentReceipts.length} (₹{(hasActiveHistoryFilters ? pendingFilteredAmount : pendingResidentAmount).toLocaleString('en-IN', { maximumFractionDigits: 2 })})
                  </p>
                </div>
                <div className="rounded-2xl border border-[#E8E1D4] bg-white p-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-gray-500">{tx(language, 'Total Receipts', 'মোট রসিদ')}</p>
                    <p className="mt-1 text-lg font-bold text-[#29352D]">
                      {hasActiveHistoryFilters ? `${filteredEntries.length} / ${residentScopedReceipts.length}` : residentScopedReceipts.length}
                    </p>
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
              <div className="bg-white p-4 rounded-2xl border border-[#E8E1D4] shadow-2xs space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
                  <div>
                    <label htmlFor="resident-history-fy" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                    </label>
                    <div
                      id="resident-history-fy"
                      data-testid="resident-history-active-fy-badge"
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      {residentActiveFyOption.label} {tx(language, '(Active FY)', '(সক্রিয় অর্থবছর)')}
                    </div>
                  </div>
                  <div>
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
                  <div>
                    <label htmlFor="resident-history-from" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'From Date', 'শুরুর তারিখ')}
                    </label>
                    <input
                      id="resident-history-from"
                      type="date"
                      value={fromDateFilter}
                      onChange={(e) => setFromDateFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs text-[#29352D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="resident-history-to" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'To Date', 'শেষের তারিখ')}
                    </label>
                    <input
                      id="resident-history-to"
                      type="date"
                      value={toDateFilter}
                      onChange={(e) => setToDateFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs text-[#29352D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="resident-history-mode" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                      {tx(language, 'Payment Mode', 'পেমেন্ট মাধ্যম')}
                    </label>
                    <select
                      id="resident-history-mode"
                      value={paymentModeFilter}
                      onChange={(e) => setPaymentModeFilter(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
                    >
                      <option value="All">{tx(language, 'All Modes', 'সকল মাধ্যম')}</option>
                      <option value="UPI">UPI</option>
                      <option value="NEFT">NEFT</option>
                      <option value="IMPS">IMPS</option>
                      <option value="Cheque">{tx(language, 'Cheque', 'চেক')}</option>
                      <option value="Cash">{tx(language, 'Cash', 'নগদ')}</option>
                      <option value="Card">{tx(language, 'Card', 'কার্ড')}</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {hasActiveHistoryFilters ? (
                      <button
                        type="button"
                        onClick={() => {
                          setResidentMonth(0);
                          setReceiptSearch('');
                          setReceiptStatusFilter('All');
                          setReceiptNumberFilter('');
                          setPaymentModeFilter('All');
                          setFromDateFilter('');
                          setToDateFilter('');
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D] hover:bg-[#EFE9DC] cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5 text-[#536B4D]" />
                        <span>{tx(language, 'Reset', 'রিসেট')}</span>
                      </button>
                    ) : <span />}
                    <span className="text-[11px] text-gray-500">
                      <strong>{filteredEntries.length}</strong> / <strong>{linkedEntries.length}</strong>
                    </span>
                  </div>
                </div>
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
                    <div className="min-w-[160px]">
                      <label htmlFor="receipt-fy-filter" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        {tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                      </label>
                      <div className="relative">
                        <Calendar className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#536B4D]" />
                        <select
                          id="receipt-fy-filter"
                          aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                          value={selectedFyId}
                          onChange={(e) => handleFyChange(e.target.value)}
                          className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] pl-8 pr-3 py-2 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden cursor-pointer"
                        >
                          <option value="ALL">{tx(language, 'All Financial Years', 'সকল অর্থবছর')}</option>
                          {fyOptions.map((fy) => (
                            <option key={fy.fyId} value={fy.fyId}>
                              {fy.label}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="min-w-[150px]">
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
                        <option value={0}>{tx(language, 'All Months', 'সকল মাস')}</option>
                        {MONTH_OPTIONS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {language === 'bn' ? m.bnLabel : m.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-[135px]">
                      <label htmlFor="staff-receipt-from-date" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        {tx(language, 'From Date', 'শুরুর তারিখ')}
                      </label>
                      <input
                        id="staff-receipt-from-date"
                        type="date"
                        value={fromDateFilter}
                        onChange={(e) => { setFromDateFilter(e.target.value); setRegisterPage(1); }}
                        className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs text-[#29352D]"
                      />
                    </div>

                    <div className="min-w-[135px]">
                      <label htmlFor="staff-receipt-to-date" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        {tx(language, 'To Date', 'শেষের তারিখ')}
                      </label>
                      <input
                        id="staff-receipt-to-date"
                        type="date"
                        value={toDateFilter}
                        onChange={(e) => { setToDateFilter(e.target.value); setRegisterPage(1); }}
                        className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs text-[#29352D]"
                      />
                    </div>

                    <div className="min-w-[130px]">
                      <label htmlFor="staff-receipt-mode" className="block text-[11px] font-semibold text-[#536B4D] mb-1">
                        {tx(language, 'Payment Mode', 'পেমেন্ট মাধ্যম')}
                      </label>
                      <select
                        id="staff-receipt-mode"
                        value={paymentModeFilter}
                        onChange={(e) => setPaymentModeFilter(e.target.value)}
                        className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-semibold text-[#29352D]"
                      >
                        <option value="All">{tx(language, 'All Modes', 'সকল মাধ্যম')}</option>
                        <option value="UPI">UPI</option>
                        <option value="NEFT">NEFT</option>
                        <option value="IMPS">IMPS</option>
                        <option value="Cheque">{tx(language, 'Cheque', 'চেক')}</option>
                        <option value="Cash">{tx(language, 'Cash', 'নগদ')}</option>
                        <option value="Card">{tx(language, 'Card', 'কার্ড')}</option>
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
                      <strong className="text-[#536B4D]">
                        {fromDateFilter || toDateFilter
                          ? `${fromDateFilter || '...'} – ${toDateFilter || '...'}`
                          : getMonthLabel(selectedMonth, language)}
                      </strong>
                      {!(fromDateFilter || toDateFilter) && (
                        <>
                          <span className="text-gray-400">•</span>
                          <strong>
                            {selectedFyId === 'ALL'
                              ? tx(language, 'All Financial Years', 'সকল অর্থবছর')
                              : `${tx(language, 'FY', 'অর্থবছর')} ${activeFyOption?.label || '—'}`}
                          </strong>
                        </>
                      )}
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
              <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-[#29352D] text-sm">
                    {activeRole === 'Resident'
                      ? tx(language, 'My Payment History & Receipts', 'আমার পেমেন্টের ইতিহাস ও রসিদ')
                      : tx(language, 'Fund Inflow Register', 'প্রাপ্তি রেজিস্টার (Fund Inflow Register)')}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {tx(
                      language,
                      'Click any payment record to inspect full receipt details & bill-wise allocations',
                      'সম্পূর্ণ রসিদ ও বিল অনুযায়ী সমন্বয় দেখতে যেকোনো পেমেন্ট রেকর্ডে ক্লিক করুন'
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label={tx(language, 'Filter by Receipt Number', 'রসিদ নম্বর ফিল্টার')}
                    placeholder={tx(language, 'Receipt No...', 'রসিদ নম্বর...')}
                    value={receiptNumberFilter}
                    onChange={(e) => setReceiptNumberFilter(e.target.value)}
                    className="w-36 rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-mono text-[#29352D]"
                  />
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                    <input
                      type="text"
                      placeholder={activeRole === 'Resident'
                        ? tx(language, 'Search Receipt, Txn ID, UTR, Invoice...', 'রসিদ, লেনদেন আইডি, UTR বা ইনভয়েস...')
                        : tx(language, 'Search Receipt, Txn ID, Flat, Owner, Invoice...', 'রসিদ, লেনদেন আইডি, ফ্ল্যাট, মালিক...')}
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
                    <option value="Cancelled">{translateStatus('Cancelled', language)}</option>
                    <option value="Draft">{translateStatus('Draft', language)}</option>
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
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Receipt Number', 'রসিদ নম্বর')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Payment Date', 'পেমেন্ট তারিখ')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Flat Number', 'ফ্ল্যাট নং')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Owner Name', 'মালিকের নাম')}</th>
                      <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">{tx(language, 'Received Amount', 'প্রাপ্ত পরিমাণ')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Payment Mode', 'পেমেন্ট মাধ্যম')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Transaction Reference', 'লেনদেন রেফারেন্স')}</th>
                      <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">{tx(language, 'Allocated Amount', 'সমন্বিত পরিমাণ')}</th>
                      <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">{tx(language, 'Unallocated Amount', 'অসমন্বিত পরিমাণ')}</th>
                      <th className="px-3.5 py-3 font-semibold whitespace-nowrap">{tx(language, 'Adjusted Bills', 'সমন্বিত বিল')}</th>
                      <th className="px-3.5 py-3 font-semibold text-center whitespace-nowrap">{tx(language, 'Receipt Status', 'রসিদের অবস্থা')}</th>
                      <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">{tx(language, 'Actions', 'কার্যক্রম')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {filteredEntries.map((entry) => {
                      const rec = entry.receipt;
                      const allocs = entry.linkedAllocations;
                      const rawAllocs = allocs.map((item) => item.allocation);
                      const isExpanded = Boolean(expandedTxnIds[entry.transactionId]);
                      const canDownloadOfficialReceipt = Boolean(entry.isConfirmed && entry.receiptNumber);
                      return (
                        <React.Fragment key={entry.transactionId || entry.receiptNumber}>
                          <tr
                            data-testid={`payment-history-row-${entry.transactionId}`}
                            onClick={() => setSelectedPaymentDetail(entry)}
                            className="hover:bg-[#F7F4EC]/70 transition-colors cursor-pointer"
                          >
                            <td className="px-3.5 py-3 font-bold text-[#29352D] whitespace-nowrap">
                              <button
                                type="button"
                                data-testid={`receipt-number-link-${entry.transactionId}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedPaymentDetail(entry);
                                }}
                                className="text-left font-bold text-[#536B4D] hover:underline cursor-pointer"
                              >
                                {entry.receiptNumber || (
                                  <span className="text-amber-700 font-semibold">
                                    {tx(language, 'Pending Receipt', 'রসিদ অপেক্ষমাণ')}
                                  </span>
                                )}
                              </button>
                              {entry.transactionId && (
                                <div className="font-mono text-[10px] font-normal text-gray-500">{entry.transactionId}</div>
                              )}
                            </td>
                            <td className="px-3.5 py-3 text-gray-600 whitespace-nowrap">{formatDateDisplay(entry.dateOfReceived, '—')}</td>
                            <td className="px-3.5 py-3 font-bold text-[#536B4D] whitespace-nowrap">{entry.flatNo || '—'}</td>
                            <td className="px-3.5 py-3 font-medium text-[#29352D]">{entry.ownerName || '—'}</td>
                            <td className="px-3.5 py-3 text-right font-bold text-[#29352D] whitespace-nowrap">
                              ₹{fmtAmt(entry.receivedAmount)}
                            </td>
                            <td className="px-3.5 py-3 text-[#29352D] whitespace-nowrap">
                              {entry.receivedMode || '—'}
                            </td>
                            <td className="px-3.5 py-3 font-mono text-[11px] text-gray-600">
                              {entry.receivedReference || '—'}
                            </td>
                            <td className="px-3.5 py-3 text-right font-semibold text-emerald-700 whitespace-nowrap">
                              ₹{fmtAmt(entry.allocatedAmount)}
                            </td>
                            <td className="px-3.5 py-3 text-right font-semibold text-amber-700 whitespace-nowrap">
                              ₹{fmtAmt(entry.unallocatedAmount)}
                            </td>
                            <td className="px-3.5 py-3" onClick={(e) => e.stopPropagation()}>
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
                                        <span>{tx(language, 'Bills', 'বিল')} ({allocs.length})</span>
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
                            <td className="px-3.5 py-3 text-center whitespace-nowrap">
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
                            <td className="px-3.5 py-3 text-right whitespace-nowrap space-x-2" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                data-testid={`view-payment-details-${entry.transactionId}`}
                                onClick={() => setSelectedPaymentDetail(entry)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#29352D] hover:text-[#536B4D] hover:underline cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>{tx(language, 'Details', 'বিস্তারিত')}</span>
                              </button>
                              {entry.isPending && activeRole !== 'Resident' && hasPermission('Payments', 'Can_Approve') && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmingReceipt(rec)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold text-[11px] hover:bg-emerald-800 shadow-2xs cursor-pointer"
                                >
                                  {tx(language, 'Verify & Allocate', 'যাচাই ও সমন্বয়')}
                                </button>
                              )}
                              {canDownloadOfficialReceipt && (
                                <>
                                    <button
                                      type="button"
                                      data-testid={`download-receipt-pdf-${entry.transactionId}`}
                                      onClick={() => void handleDirectDownloadReceipt(entry)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[#536B4D] bg-white px-2 py-1 text-[11px] font-bold text-[#536B4D] hover:bg-[#536B4D] hover:text-white transition-colors cursor-pointer"
                                    >
                                      <Download className="h-3 w-3" />
                                      <span>{tx(language, 'Download Receipt', 'রসিদ ডাউনলোড')}</span>
                                    </button>
                                  <button
                                    type="button"
                                    onClick={() => setPreviewReceipt(rec)}
                                    className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer"
                                  >
                                    {tx(language, 'View Receipt', 'রসিদ দেখুন')}
                                  </button>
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
                              {selectedFyId === 'ALL'
                                ? tx(
                                    language,
                                    `Loading receipts for ${getMonthLabel(selectedMonth, language)} (All Financial Years)...`,
                                    `${getMonthLabel(selectedMonth, language)} (সকল অর্থবছর)-এর রসিদ লোড হচ্ছে...`
                                  )
                                : tx(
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
                          {isStaffReceiptRegister && registerError
                            ? <span className="text-red-700 not-italic font-semibold">{registerError}</span>
                            : isStaffReceiptRegister
                            ? (dataLoadError
                                ? <span className="text-red-700 not-italic font-semibold">{dataLoadError}</span>
                                : registerReceipts.length === 0
                                ? (hasActiveHistoryFilters
                                    ? tx(language, 'No payment records match the applied filters.', 'প্রয়োগকৃত ফিল্টারের সাথে কোনো পেমেন্ট রেকর্ড মেলেনি।')
                                    : tx(language, 'No payment records found in Fund Inflow Register.', 'প্রাপ্তি রেজিস্টারে কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।'))
                                : tx(language, 'No records found for the selected period matching your search or status filter.', 'নির্বাচিত সময়কালে আপনার অনুসন্ধান বা স্ট্যাটাসের সাথে মিলে এমন কোনো রেকর্ড পাওয়া যায়নি।'))
                            : activeRole === 'Resident'
                            ? (residentHistoryIssue
                                ? (residentHistoryIssue.isError
                                    ? <span className="text-red-700 not-italic font-semibold">{tx(language, residentHistoryIssue.messageEn, residentHistoryIssue.messageBn)}</span>
                                    : tx(language, residentHistoryIssue.messageEn, residentHistoryIssue.messageBn))
                                : tx(language, 'No payment records found for your flat/ownership.', 'আপনার ফ্ল্যাট বা মালিকানার জন্য কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।'))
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
                    <strong>{registerTotal}</strong> {tx(language, 'records for', 'টি রেকর্ড')} {getMonthLabel(selectedMonth, language)} (
                    {selectedFyId === 'ALL'
                      ? tx(language, 'All Financial Years', 'সকল অর্থবছর')
                      : `${tx(language, 'FY', 'অর্থবছর')} ${activeFyOption?.label || '—'}`}
                    )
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
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs" data-testid="advance-payments-register">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {tx(language, 'Advance Payments Register', 'অগ্রিম পেমেন্ট রেজিস্টার')}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(
                  language,
                  'Authoritative Confirmed advance balances from Fund Inflow Register (Confirmed Received − Valid Bill-Wise Allocations)',
                  'Fund Inflow Register অনুযায়ী নিশ্চিতকৃত অগ্রিম ব্যালেন্স (নিশ্চিত প্রাপ্তি − বৈধ বিল সমন্বয়)'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  value={advanceSearch}
                  onChange={(e) => setAdvanceSearch(e.target.value)}
                  placeholder={tx(language, 'Search receipt, txn, flat, owner...', 'রসিদ, ফ্ল্যাট, মালিক খুঁজুন...')}
                  className="rounded-xl border border-[#E8E1D4] bg-white pl-8 pr-3 py-1.5 text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
              {canReconcileAdvances && advanceSummary.needsReconciliation && (
                <button
                  type="button"
                  disabled={reconcilingAdvance}
                  onClick={handleReconcileAdvances}
                  data-testid="reconcile-advances-button"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {reconcilingAdvance ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  <span>{tx(language, 'Reconcile Advance Balances', 'অগ্রিম ব্যালেন্স সমন্বয় করুন')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="p-4 space-y-4">
            {/* Society Advance Summary Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
                <span className="text-[11px] text-gray-500 block">
                  {tx(language, 'Advance Receipts', 'অগ্রিম রসিদ সংখ্যা')}
                </span>
                <strong className="text-lg text-[#29352D]">{advanceSummary.rows.length}</strong>
              </div>
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
                <span className="text-[11px] text-gray-500 block">
                  {tx(language, 'Original Received Total', 'মোট প্রাপ্ত পরিমাণ')}
                </span>
                <strong className="text-lg text-[#29352D]">₹{fmtAmt(advanceSummary.totalOriginalReceived)}</strong>
              </div>
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3">
                <span className="text-[11px] text-gray-500 block">
                  {tx(language, 'Valid Allocations Total', 'মোট বৈধ বিল সমন্বয়')}
                </span>
                <strong className="text-lg text-[#29352D]">₹{fmtAmt(advanceSummary.totalAllocated)}</strong>
              </div>
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                <span className="text-[11px] text-amber-800 font-semibold block">
                  {tx(language, 'Total Society Available Advance', 'সোসাইটির মোট উপলব্ধ অগ্রিম')}
                </span>
                <strong className="text-lg text-amber-900" data-testid="society-total-available-advance">
                  ₹{fmtAmt(advanceSummary.totalAvailableAdvance)}
                </strong>
              </div>
            </div>

            {reconcileMessage && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{reconcileMessage}</span>
              </div>
            )}

            {reconcileError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-800 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{reconcileError}</span>
              </div>
            )}

            {advanceSummary.needsReconciliation && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 space-y-1.5" data-testid="advance-reconciliation-banner">
                <div className="flex items-center gap-2 font-bold">
                  <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>
                    {tx(
                      language,
                      'Legacy UNALLOCATED_ADVANCE rows / balance mismatch detected (excluded automatically from invoice totals)',
                      'পুরানো UNALLOCATED_ADVANCE সারি / ব্যালেন্স অমিল শনাক্ত হয়েছে (বিলের হিসাব থেকে স্বয়ংক্রিয়ভাবে বাদ দেওয়া হয়েছে)'
                    )}
                  </span>
                </div>
                <p className="text-[11px] text-amber-900">
                  {tx(
                    language,
                    `${advanceSummary.legacyInvalidRows.length} invalid placeholder row(s) and ${advanceSummary.receiptMismatches.length} receipt balance mismatch(es) found. Historical rows are never deleted; click "Reconcile Advance Balances" to mark placeholder rows Void and sync Fund Inflow Register.`,
                    `${advanceSummary.legacyInvalidRows.length}টি অবৈধ প্লেসহোল্ডার সারি এবং ${advanceSummary.receiptMismatches.length}টি রসিদ ব্যালেন্স অমিল পাওয়া গেছে। পুরানো রেকর্ড মুছে ফেলা হয় না; প্লেসহোল্ডার সারি Void চিহ্নিত করে ব্যালেন্স সিঙ্ক করতে "অগ্রিম ব্যালেন্স সমন্বয় করুন" ক্লিক করুন।`
                  )}
                </p>
                {advanceSummary.legacyInvalidRows.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {advanceSummary.legacyInvalidRows.slice(0, 6).map((issue, idx) => (
                      <span
                        key={`${issue.allocationId}-${idx}`}
                        className="inline-flex items-center rounded-md bg-white border border-amber-200 px-2 py-0.5 font-mono text-[10px] text-amber-900"
                      >
                        {issue.allocationId || 'ROW'} • {issue.transactionId} • {issue.invoiceId || '#N/A'} (₹{fmtAmt(issue.allocatedAmount)})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {filteredAdvanceRows.length === 0 ? (
              <p className="text-xs text-gray-500 italic text-center p-6">
                {tx(language, 'No advance balances remaining.', 'কোনো অগ্রিম স্থিতি অবশিষ্ট নেই।')}
              </p>
            ) : (
              <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#536B4D] text-white">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Receipt Number', 'রসিদ নম্বর')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Transaction ID', 'লেনদেন আইডি')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Flat No', 'ফ্ল্যাট')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Owner Name', 'মালিকের নাম')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Ownership ID', 'মালিকানা আইডি')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Date Received', 'প্রাপ্তির তারিখ')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Original Received', 'মোট প্রাপ্তি')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Total Allocated', 'মোট সমন্বয়')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Available Advance', 'উপলব্ধ অগ্রিম')}</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Payment Mode', 'পেমেন্ট মাধ্যম')}</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Receipt', 'রসিদ')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {filteredAdvanceRows.map((row) => (
                      <tr
                        key={row.transactionId}
                        data-testid={`advance-row-${row.transactionId}`}
                        className={row.needsReconciliation ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'bg-white hover:bg-neutral-50'}
                      >
                        <td className="px-3 py-2.5 font-bold text-[#29352D] whitespace-nowrap">
                          {row.receiptNumber || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#536B4D] whitespace-nowrap">
                          {row.transactionId}
                        </td>
                        <td className="px-3 py-2.5 font-bold text-[#29352D] whitespace-nowrap">
                          {row.flatNo || row.propertyId || '—'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {row.ownerName || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-gray-600 whitespace-nowrap">
                          {row.ownershipId || '—'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {row.dateReceived ? formatDateDisplay(row.dateReceived) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium whitespace-nowrap">
                          ₹{fmtAmt(row.originalReceivedAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-gray-700 whitespace-nowrap">
                          ₹{fmtAmt(row.totalAllocatedAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="inline-block rounded-md bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                            ₹{fmtAmt(row.availableAdvanceBalance)}
                          </span>
                          {row.needsReconciliation && (
                            <span className="block text-[10px] text-amber-800 mt-0.5">
                              {tx(language, 'Needs reconciliation', 'সমন্বয় প্রয়োজন')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {row.paymentMode || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewReceipt(row.receipt)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-[11px] font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                          >
                            <Eye className="h-3 w-3" />
                            <span>{tx(language, 'View', 'দেখুন')}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
                includeBankDetails: canViewBankDetails,
                creatorName: whatsappReceipt.rec.Created_By_Name || (whatsappReceipt.rec.Created_By === currentUser.UserID ? currentUser.Full_Name : undefined),
                societyName: societySettings.societyName || translations.en.appName,
                societyAddress: societySettings.societyAddress,
                societyRegistrationNo: societySettings.societyRegistrationNo,
                societyPhone: societySettings.societyPhone,
                societyEmail: societySettings.societyEmail,
                societyLogo: safeSocietyLogo,
              })
            }
          />
        );
      })()}

      {/* FULL PAYMENT DETAILS POPUP MODAL */}
      {selectedPaymentDetail && (() => {
        const detail = selectedPaymentDetail;
        const rec = detail.receipt;
        const resolvedDetailBank = canViewBankDetails
          ? resolveBankNameForReceipt(rec as any, bankAccounts) || String(rec.Bank_Account || '').trim() || '—'
          : '';
        const canDownloadOfficialReceipt = Boolean(detail.isConfirmed && detail.receiptNumber);
        const detailAllocs = detail.linkedAllocations;
        return (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="payment-details-modal"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto backdrop-blur-xs no-print"
            onClick={() => setSelectedPaymentDetail(null)}
          >
            <div
              className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-[#E8E1D4] overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="shrink-0 flex items-center justify-between gap-3 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Receipt className="h-5 w-5 text-[#536B4D] shrink-0" />
                    <h3 className="text-base font-bold text-[#29352D] truncate">
                      {detail.receiptNumber
                        ? `${tx(language, 'Payment Details', 'পেমেন্টের বিস্তারিত')} — ${detail.receiptNumber}`
                        : `${tx(language, 'Payment Details', 'পেমেন্টের বিস্তারিত')} — ${detail.transactionId}`}
                    </h3>
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        detail.isConfirmed
                          ? 'bg-emerald-100 text-emerald-800'
                          : detail.isRejected
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {translateStatus(detail.status, language)}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-gray-500 mt-0.5">
                    {tx(language, 'Transaction ID:', 'লেনদেন আইডি:')} {detail.transactionId || '—'}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="payment-details-close-btn"
                  onClick={() => setSelectedPaymentDetail(null)}
                  aria-label={tx(language, 'Close details', 'বিস্তারিত বন্ধ করুন')}
                  className="rounded-lg p-1.5 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
                {/* Society Identity Banner */}
                <div className="flex items-start gap-3 rounded-xl border border-[#E8E1D4] bg-white p-3.5">
                  {safeSocietyLogo ? (
                    <img
                      src={safeSocietyLogo}
                      alt={societySettings.societyName || translations.en.appName}
                      className="h-10 w-10 shrink-0 rounded-lg object-cover border border-[#E8E1D4]"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#536B4D] text-white shadow-2xs">
                      <svg
                        className="h-5 w-5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        <polyline points="9 22 9 12 15 12 15 22" />
                      </svg>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-bold text-[#29352D]">
                      {societySettings.societyName || translations.en.appName}
                    </h4>
                    {societySettings.societyAddress && (
                      <p className="text-[11px] text-[#29352D]/80 mt-0.5 whitespace-pre-line">
                        {societySettings.societyAddress}
                      </p>
                    )}
                    {(societySettings.societyPhone || societySettings.societyEmail || societySettings.societyRegistrationNo) && (
                      <p className="text-[10.5px] text-gray-500 mt-0.5">
                        {[
                          societySettings.societyPhone ? `Tel: ${societySettings.societyPhone}` : '',
                          societySettings.societyEmail ? `Email: ${societySettings.societyEmail}` : '',
                          societySettings.societyRegistrationNo ? `Reg. No.: ${societySettings.societyRegistrationNo}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Section A: Receipt Information */}
                <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/50 p-4 space-y-3">
                  <h4 className="font-bold text-[#536B4D] uppercase tracking-wide text-[11px] border-b border-[#E8E1D4] pb-2">
                    {tx(language, 'A. Receipt Information', 'ক. রসিদের তথ্য')}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Receipt Number', 'রসিদ নম্বর')}</span>
                      <strong className="text-[#29352D]">{detail.receiptNumber || tx(language, 'Not Assigned (Pending/Unconfirmed)', 'বরাদ্দ হয়নি')}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Transaction ID', 'লেনদেন আইডি')}</span>
                      <strong className="font-mono text-[#29352D]">{detail.transactionId || '—'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Payment Date', 'পেমেন্টের তারিখ')}</span>
                      <strong className="text-[#29352D]">{formatDateDisplay(detail.dateOfReceived, '—')}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Flat Number', 'ফ্ল্যাট নম্বর')}</span>
                      <strong className="text-[#536B4D]">{detail.flatNo ? `${tx(language, 'Flat', 'ফ্ল্যাট')} ${detail.flatNo}` : '—'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Owner Name', 'মালিকের নাম')}</span>
                      <strong className="text-[#29352D]">{detail.ownerName || '—'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Received Amount', 'প্রাপ্ত পরিমাণ')}</span>
                      <strong className="text-sm font-bold text-emerald-700">₹{fmtAmt(detail.receivedAmount)}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Payment Mode', 'পেমেন্টের মাধ্যম')}</span>
                      <strong className="text-[#29352D]">{detail.receivedMode || '—'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Transaction Reference', 'লেনদেন রেফারেন্স')}</span>
                      <strong className="font-mono text-[#29352D]">{detail.receivedReference || '—'}</strong>
                    </div>
                    {canViewBankDetails && (
                      <div data-testid="payment-detail-bank-account">
                        <span className="text-[10px] text-gray-500 block">{tx(language, 'Bank Account', 'ব্যাংক অ্যাকাউন্ট')}</span>
                        <strong className="text-[#29352D]">{resolvedDetailBank}</strong>
                      </div>
                    )}
                    <div>
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Receipt Status', 'রসিদের অবস্থা')}</span>
                      <strong className="text-[#29352D]">{translateStatus(detail.status, language)}</strong>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-[10px] text-gray-500 block">{tx(language, 'Remarks', 'মন্তব্য')}</span>
                      <span className="text-[#29352D]">{detail.remarks || '—'}</span>
                    </div>
                  </div>
                </div>

                {/* Section B: Bill-wise Payment Allocation */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-[#536B4D] uppercase tracking-wide text-[11px]">
                      {tx(language, 'B. Bill-wise Payment Allocation', 'খ. বিল অনুযায়ী পেমেন্ট সমন্বয়')}
                    </h4>
                    <span className="text-[11px] text-gray-500">
                      {detailAllocs.length} {tx(language, 'invoice(s) matched', 'টি ইনভয়েস সংযুক্ত')}
                    </span>
                  </div>
                  {detailAllocs.length > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-[#E8E1D4]">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="bg-[#536B4D] text-white">
                          <tr>
                            <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Invoice Number', 'ইনভয়েস নম্বর')}</th>
                            <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Invoice Amount', 'ইনভয়েস মূল্য')}</th>
                            <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Previously Paid', 'পূর্বে পরিশোধিত')}</th>
                            <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Outstanding Before', 'পূর্ববর্তী বকেয়া')}</th>
                            <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Allocated Amount', 'সমন্বিত পরিমাণ')}</th>
                            <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">{tx(language, 'Outstanding After', 'পরবর্তী বকেয়া')}</th>
                            <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{tx(language, 'Allocation Date', 'সমন্বয়ের তারিখ')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E8E1D4]">
                          {detailAllocs.map((a) => (
                            <tr key={a.allocationId || `${a.transactionId}-${a.invoiceNumber}`} className="bg-white">
                              <td className="px-3 py-2 font-semibold text-[#29352D]">
                                <div>{a.invoiceNumber}</div>
                                {a.invoicePurpose && (
                                  <div className="text-[10px] text-gray-500 font-normal">{a.invoicePurpose}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">₹{fmtAmt(a.invoiceAmount)}</td>
                              <td className="px-3 py-2 text-right font-mono text-gray-600">₹{fmtAmt(a.previouslyPaid)}</td>
                              <td className="px-3 py-2 text-right font-mono text-red-700">₹{fmtAmt(a.outstandingBefore)}</td>
                              <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">₹{fmtAmt(a.allocatedAmount)}</td>
                              <td className="px-3 py-2 text-right font-mono font-bold text-[#29352D]">₹{fmtAmt(a.outstandingAfter)}</td>
                              <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{formatDateDisplay(a.allocationDate, '—')}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-[#F7F4EC] border-t border-[#E8E1D4] font-bold text-[#29352D]">
                          <tr>
                            <td colSpan={4} className="px-3 py-2.5 text-right">
                              {tx(language, 'Total Allocated Amount', 'মোট সমন্বিত পরিমাণ')}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono text-emerald-700">
                              ₹{fmtAmt(detail.allocatedAmount)}
                            </td>
                            <td colSpan={2} className="px-3 py-2.5"></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/50 px-4 py-3 text-gray-600 italic">
                      {detail.isConfirmed
                        ? tx(language, 'No invoices allocated yet for this transaction.', 'এই লেনদেনের জন্য এখনো কোনো ইনভয়েস সমন্বয় করা হয়নি।')
                        : detail.isRejected
                        ? tx(language, 'Excluded from bill allocation because the payment was rejected or cancelled.', 'পেমেন্ট বাতিল বা প্রত্যাখ্যাত হওয়ায় কোনো বিল সমন্বয় হয়নি।')
                        : tx(language, 'Bill-wise allocation will be applied once the payment is verified and confirmed.', 'পেমেন্ট যাচাই ও নিশ্চিত হওয়ার পর বিল অনুযায়ী সমন্বয় প্রয়োগ হবে।')}
                    </div>
                  )}
                </div>

                {/* Section C: Unallocated Payment */}
                <div className={`rounded-xl border p-4 space-y-1.5 ${
                  detail.isRejected
                    ? 'border-red-200 bg-red-50/50'
                    : detail.unallocatedAmount > 0
                    ? 'border-amber-200 bg-amber-50/70'
                    : 'border-emerald-200 bg-emerald-50/60'
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-[#29352D] uppercase tracking-wide text-[11px]">
                      {tx(language, 'C. Unallocated Payment (Advance / Unallocated Payment)', 'গ. অসমন্বিত পেমেন্ট (অগ্রিম / অবশিষ্ট)')}
                    </h4>
                    <span className={`text-base font-bold font-mono ${
                      detail.isRejected ? 'text-red-700' : detail.unallocatedAmount > 0 ? 'text-amber-900' : 'text-emerald-800'
                    }`}>
                      ₹{fmtAmt(detail.unallocatedAmount)}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-600">
                    {detail.isConfirmed
                      ? `${tx(language, 'Calculated as Received Amount', 'হিসাব: প্রাপ্ত পরিমাণ')} (₹${fmtAmt(detail.receivedAmount)}) − ${tx(language, 'Total Allocated Amount', 'মোট সমন্বিত')} (₹${fmtAmt(detail.allocatedAmount)})`
                      : detail.isRejected
                      ? tx(language, 'Rejected / Cancelled payments carry zero valid advance balance.', 'বাতিল বা প্রত্যাখ্যাত পেমেন্টের কোনো অগ্রিম স্থিতি প্রযোজ্য নয়।')
                      : tx(language, 'Pending Verification until confirmed by society administration.', 'সোসাইটি কর্তৃপক্ষ দ্বারা নিশ্চিত না হওয়া পর্যন্ত অপেক্ষমাণ।')}
                  </p>
                  {detail.hasAllocationMismatch && detail.sheetUnallocatedAmount !== null && (
                    <p className="text-[11px] font-semibold text-amber-800">
                      {tx(
                        language,
                        `Note: Fund Inflow Register unallocated value (₹${fmtAmt(detail.sheetUnallocatedAmount)}) differs from Bill Wise Details reconciliation.`,
                        `দ্রষ্টব্য: শিটের অসমন্বিত মান (₹${fmtAmt(detail.sheetUnallocatedAmount)}) বিল সমন্বয়ের সাথে ভিন্ন।`
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[#E8E1D4] bg-[#F7F4EC]/70 px-6 py-4 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {canDownloadOfficialReceipt ? (
                    <>
                      <button
                        type="button"
                        data-testid="modal-download-receipt-pdf-btn"
                        onClick={() => void handleDirectDownloadReceipt(detail)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-4 py-2 font-bold text-white shadow-xs hover:bg-[#3F523A] cursor-pointer"
                      >
                        <Download className="h-4 w-4" />
                        <span>{tx(language, 'Download Receipt PDF', 'মানি রসিদ পিডিএফ ডাউনলোড')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPaymentDetail(null);
                          setPreviewReceipt(rec);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#536B4D] bg-white px-4 py-2 font-bold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                      >
                        <Printer className="h-4 w-4" />
                        <span>{tx(language, 'Print / View Receipt', 'প্রিন্ট / রসিদ দেখুন')}</span>
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {tx(
                          language,
                          'Official Receipt PDF is available only for Confirmed payments.',
                          'অফিসিয়াল মানি রসিদ পিডিএফ শুধুমাত্র নিশ্চিতকৃত পেমেন্টের জন্য উপলব্ধ।'
                        )}
                      </span>
                    </span>
                  )}
                  {rec.File_Reference && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadProof(rec)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3.5 py-2 font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5 text-[#536B4D]" />
                      <span>{tx(language, 'Download Proof', 'প্রমাণপত্র ডাউনলোড')}</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPaymentDetail(null)}
                  className="rounded-xl border border-[#E8E1D4] bg-white px-4 py-2 font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                >
                  {tx(language, 'Close', 'বন্ধ করুন')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
