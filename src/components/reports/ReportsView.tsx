/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { BalanceSheetWorkflow } from './BalanceSheetWorkflow';
import { YearEndClosingWorkflow } from './YearEndClosingWorkflow';
import {
  OwnershipOutstandingPrintModal,
  OwnershipPurposePrintGroup,
} from '../modals/OwnershipOutstandingPrintModal';
import { MonthlyReceiptPaymentPrintModal } from '../modals/MonthlyReceiptPaymentPrintModal';
import { OwnerOutstandingStatementPrintModal } from '../modals/OwnerOutstandingStatementPrintModal';
import {
  buildMonthlyPaymentStatementRows,
  buildMonthlyReceiptStatementRows,
  formatMonthlyPaymentDescription,
  formatMonthlyReceiptDescription,
  formatMonthlyReceiptOwnerFlat,
} from '../../utils/monthlyReceiptPaymentHelpers';
import { useApp } from '../../context/AppContext';
import { translations, tx, translateStatus } from '../../utils/i18n';
import { formatDateDisplay, formatDateTimeDisplay, formatMonthYearDisplay } from '../../utils/dateFormat';
import { readFundBalanceCache, writeFundBalanceCache } from '../../utils/localDataCache';
import {
  buildOwnerOutstandingStatementPrintData,
  computeConfirmedInvoiceMetrics,
  computeOwnerOutstandingRows,
  computeOwnershipOutstandingClient,
  computePropertyOutstandingRows,
  formatDueMonthsLabel,
  getFloorMeta,
  groupOwnershipOutstandingByFloor,
  groupOwnershipOutstandingByPurpose,
  normalizePurposeLabel,
  PropertyOutstandingRow,
  ReportKey,
  resolveFloorValue,
  resolveFYRangeForMonth,
  resolveReportKey,
  tabForReportKey,
  toReportAmount,
  toReportDateKey,
} from '../../utils/reportHelpers';
import {
  computeFinancialYearSummary,
  computeMonthlyReceiptPaymentSummary,
  computeYearlyReceiptPaymentSummary,
} from '../../utils/dashboardHelpers';
import {
  buildFinancialYearMonthOptions,
  buildFinancialYearOptions,
  formatLocalDateKey,
  resolveActiveFinancialYearOption,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveYearMonthForFyChange,
} from '../../utils/registerPeriodFilter';
import { roundMoney } from '../../utils/invoiceOutstanding';
import {
  BarChart3,
  Download,
  Printer,
  Image as ImageIcon,
  FileSpreadsheet,
  Info,
  RefreshCw,
} from 'lucide-react';

const formatINR = (val: unknown, decimals = 2) =>
  `₹${toReportAmount(val).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;

export const ReportsView: React.FC<{ initialReport?: string }> = ({ initialReport = 'reports_monthly' }) => {
  const {
    activeRole,
    currentUser,
    invoices,
    receipts,
    billAllocations,
    expenses,
    properties,
    owners,
    ownerships,
    bankAccounts,
    accountHeads,
    financialYears,
    activeFinancialYear,
    rates,
    societySettings,
    getReport,
    getFundBalanceSummary,
    setActiveTab,
    canAccessTab,
    hasPermission,
    language,
    t,
  } = useApp();

  const [activeReport, setActiveReport] = useState<ReportKey>(() => resolveReportKey(initialReport));
  const [selectedFyId, setSelectedFyId] = useState<string>(
    () =>
      resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear).fyId ||
      resolveDefaultFinancialYearId(buildFinancialYearOptions(financialYears))
  );
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const initialFy = resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear);
    return resolveYearMonthForFyChange({
      nextFyStartDate: initialFy.startDate,
      nextFyEndDate: initialFy.endDate,
      preferredMonth: resolveDefaultMonth(),
    });
  });
  const [propertyFilter, setPropertyFilter] = useState<'all' | 'pending' | 'clear'>('all');
  const [propertySearch, setPropertySearch] = useState('');
  const [ownershipViewMode, setOwnershipViewMode] = useState<'by_floor' | 'flat_list'>('by_floor');
  const [selectedOwnershipFloor, setSelectedOwnershipFloor] = useState<string>('all');
  const [selectedOwnershipPurpose, setSelectedOwnershipPurpose] = useState<string>('all');
  const [serverReport, setServerReport] = useState<any>(null);
  const [serverReportError, setServerReportError] = useState('');
  const [serverReportLoading, setServerReportLoading] = useState(false);
  const [balanceSheetReport, setBalanceSheetReport] = useState<any>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [showOwnershipPrintModal, setShowOwnershipPrintModal] = useState(false);
  const [showMonthlyPrintModal, setShowMonthlyPrintModal] = useState(false);
  const [showYearlyPrintModal, setShowYearlyPrintModal] = useState(false);
  const [showOwnerStatementPrintModal, setShowOwnerStatementPrintModal] = useState(false);
  const [ownerDueFyId, setOwnerDueFyId] = useState<string>('ALL');
  const [ownerDueOwnerFilter, setOwnerDueOwnerFilter] = useState<string>('all');

  const sessionInfo = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('abasSathiSession') || '{}');
    } catch {
      return {};
    }
  }, []);

  const [fundBalanceSummary, setFundBalanceSummary] = useState<any>(() =>
    readFundBalanceCache(sessionInfo.societyCode, sessionInfo.user?.userId)
  );

  // Sync activeReport whenever a sidebar Report button updates initialReport
  useEffect(() => {
    setActiveReport(resolveReportKey(initialReport));
  }, [initialReport]);

  // Keep Fund Balance Register summary warm for Opening Balance & FY linkage
  useEffect(() => {
    if (!['Admin', 'Accountant', 'Committee'].includes(activeRole)) return;
    let live = true;
    getFundBalanceSummary()
      .then((r: any) => {
        if (live && r?.data) {
          setFundBalanceSummary(r.data);
          writeFundBalanceCache(sessionInfo.societyCode, sessionInfo.user?.userId, r.data);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [activeRole, reloadNonce]);

  const fyOptions = useMemo(() => buildFinancialYearOptions(financialYears), [financialYears]);

  const defaultFyId = useMemo(() => {
    const activeOpt = resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear);
    if (activeOpt?.fyId && fyOptions.some((opt) => opt.fyId === activeOpt.fyId)) {
      return activeOpt.fyId;
    }
    return resolveDefaultFinancialYearId(fyOptions);
  }, [financialYears, activeFinancialYear, fyOptions]);

  useEffect(() => {
    if (fyOptions.length > 0 && !fyOptions.some((opt) => opt.fyId === selectedFyId)) {
      setSelectedFyId(defaultFyId);
    }
  }, [fyOptions, selectedFyId, defaultFyId]);

  const activeFyOption = useMemo(
    () =>
      fyOptions.find((opt) => opt.fyId === selectedFyId) ||
      fyOptions.find((opt) => opt.fyId === defaultFyId) ||
      fyOptions[0],
    [fyOptions, selectedFyId, defaultFyId]
  );

  const fyMonthOptions = useMemo(
    () => buildFinancialYearMonthOptions(activeFyOption?.startDate || '', activeFyOption?.endDate || ''),
    [activeFyOption?.startDate, activeFyOption?.endDate]
  );

  useEffect(() => {
    if (fyMonthOptions.length === 0) return;
    if (fyMonthOptions.some((m) => m.yearMonth === selectedMonth)) return;
    const preferredMonth = Number(selectedMonth.slice(5, 7)) || resolveDefaultMonth();
    setSelectedMonth(
      resolveYearMonthForFyChange({
        nextFyStartDate: activeFyOption?.startDate || '',
        nextFyEndDate: activeFyOption?.endDate || '',
        preferredMonth,
      })
    );
  }, [fyMonthOptions, selectedMonth, activeFyOption?.startDate, activeFyOption?.endDate]);

  const handleFyChange = (nextFyId: string) => {
    setSelectedFyId(nextFyId);
    const targetFy = fyOptions.find((opt) => opt.fyId === nextFyId);
    if (targetFy) {
      const currentMonthNum = Number(selectedMonth.slice(5, 7)) || resolveDefaultMonth();
      setSelectedMonth(
        resolveYearMonthForFyChange({
          nextFyStartDate: targetFy.startDate,
          nextFyEndDate: targetFy.endDate,
          preferredMonth: currentMonthNum,
        })
      );
    }
  };

  const activeFYRange = useMemo(() => {
    if (activeFyOption && activeFyOption.startDate && activeFyOption.endDate) {
      const matched = financialYears.find((fy) => String(fy.FY_ID) === String(activeFyOption.fyId));
      return {
        fyId: activeFyOption.fyId,
        fyName: matched?.FY_Name || `FY ${activeFyOption.label}`,
        startDate: activeFyOption.startDate,
        endDate: activeFyOption.endDate,
      };
    }
    return resolveFYRangeForMonth(selectedMonth, financialYears);
  }, [activeFyOption, financialYears, selectedMonth]);

  const activeMonthOption = useMemo(
    () => fyMonthOptions.find((m) => m.yearMonth === selectedMonth) || fyMonthOptions[0],
    [fyMonthOptions, selectedMonth]
  );

  const [selYear, selMonth] = selectedMonth.split('-').map(Number);
  const selLastDay = new Date(selYear || new Date().getFullYear(), selMonth || new Date().getMonth() + 1, 0).getDate();
  const monthStartKey = activeMonthOption?.fromDate || `${selectedMonth}-01`;
  const monthEndKey = activeMonthOption?.toDate || `${selectedMonth}-${String(selLastDay).padStart(2, '0')}`;
  const monthPeriodLabel = `${formatDateDisplay(monthStartKey)} to ${formatDateDisplay(monthEndKey)}`;

  // Fetch live server report when switching report type, month, or FY
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (activeReport === 'year_end' || activeReport === 'balancesheet') {
        if (!cancelled) {
          setServerReport(null);
          setServerReportError('');
          setServerReportLoading(false);
        }
        return;
      }
      setServerReportLoading(true);
      setServerReportError('');
      try {
        let type = 'receiptPayment';
        let filters: Record<string, unknown> = {};
        if (activeReport === 'property_due') {
          type = 'outstanding';
        } else if (activeReport === 'owner_due') {
          type = 'ownerOutstanding';
        } else if (activeReport === 'ownership_due') {
          type = 'ownershipOutstanding';
        } else if (activeReport === 'expense_summary') {
          type = 'expenseSummary';
          filters = { fromDate: monthStartKey, toDate: monthEndKey };
        } else if (activeReport === 'fy') {
          type = 'financialYear';
          filters = { fromDate: activeFYRange.startDate, toDate: activeFYRange.endDate };
        } else {
          filters = { fromDate: monthStartKey, toDate: monthEndKey };
        }
        const result: any = await getReport(type, filters);
        if (!cancelled) setServerReport(result);
      } catch (e: any) {
        if (!cancelled) setServerReportError(e?.message || 'Server report could not be loaded.');
      } finally {
        if (!cancelled) setServerReportLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeReport, monthStartKey, monthEndKey, activeFYRange.startDate, activeFYRange.endDate, reloadNonce]);

  const handleSelectReport = (key: ReportKey) => {
    setActiveReport(key);
    const targetTab = tabForReportKey(key);
    if (canAccessTab(targetTab)) {
      setActiveTab(targetTab);
    }
  };

  // Monthly Receipt & Payment (timezone-safe date matching + Fund Balance Register opening)

  const fyOpeningFallback = useMemo(() => {
    if (typeof fundBalanceSummary?.openingFundBalance === 'number') {
      return toReportAmount(fundBalanceSummary.openingFundBalance);
    }
    return roundMoney(bankAccounts.reduce((sum, b) => sum + toReportAmount(b.Opening_Balance), 0));
  }, [fundBalanceSummary, bankAccounts]);

  const monthlyClientSummary = useMemo(
    () =>
      computeMonthlyReceiptPaymentSummary({
        selectedMonth,
        fyStartDate: activeFYRange.startDate,
        openingFYBalance: fyOpeningFallback,
        receipts,
        expenses,
      }),
    [selectedMonth, activeFYRange.startDate, fyOpeningFallback, receipts, expenses]
  );

  const isMatchingPeriodServerReport = useMemo(() => {
    if (!serverReport?.period) return false;
    return (
      toReportDateKey(serverReport.period.from) === monthStartKey &&
      toReportDateKey(serverReport.period.to) === monthEndKey
    );
  }, [serverReport, monthStartKey, monthEndKey]);

  // Use server receipt/expense rows as backup if client state hasn't hydrated yet
  const effectiveMonthReceipts = useMemo(() => {
    if (monthlyClientSummary.monthReceipts.length > 0 || receipts.length > 0) {
      return monthlyClientSummary.monthReceipts;
    }
    return isMatchingPeriodServerReport && Array.isArray(serverReport?.data?.receipts) ? serverReport.data.receipts : [];
  }, [monthlyClientSummary.monthReceipts, receipts.length, isMatchingPeriodServerReport, serverReport]);

  const effectiveMonthExpenses = useMemo(() => {
    if (monthlyClientSummary.monthExpenses.length > 0 || expenses.length > 0) {
      return monthlyClientSummary.monthExpenses;
    }
    return isMatchingPeriodServerReport && Array.isArray(serverReport?.data?.expenses) ? serverReport.data.expenses : [];
  }, [monthlyClientSummary.monthExpenses, expenses.length, isMatchingPeriodServerReport, serverReport]);

  const monthlyReceiptRows = useMemo(
    () =>
      buildMonthlyReceiptStatementRows({
        receipts: effectiveMonthReceipts,
        billAllocations,
        invoices,
      }),
    [effectiveMonthReceipts, billAllocations, invoices]
  );

  const monthlyPaymentRows = useMemo(
    () => buildMonthlyPaymentStatementRows(effectiveMonthExpenses),
    [effectiveMonthExpenses]
  );

  const totalMonthInflow = useMemo(
    () =>
      receipts.length > 0
        ? monthlyClientSummary.totalMonthInflow
        : effectiveMonthReceipts.length > 0
          ? roundMoney(effectiveMonthReceipts.reduce((sum: number, r: any) => sum + Math.max(0, toReportAmount(r.Received_Amount)), 0))
          : isMatchingPeriodServerReport
            ? roundMoney(toReportAmount(serverReport?.data?.totalReceipts))
            : 0,
    [receipts.length, monthlyClientSummary.totalMonthInflow, effectiveMonthReceipts, isMatchingPeriodServerReport, serverReport]
  );

  const totalMonthOutflow = useMemo(
    () =>
      expenses.length > 0
        ? monthlyClientSummary.totalMonthOutflow
        : effectiveMonthExpenses.length > 0
          ? roundMoney(effectiveMonthExpenses.reduce((sum: number, e: any) => sum + Math.max(0, toReportAmount(e.Payment_Amount)), 0))
          : isMatchingPeriodServerReport
            ? roundMoney(toReportAmount(serverReport?.data?.totalPayments))
            : 0,
    [expenses.length, monthlyClientSummary.totalMonthOutflow, effectiveMonthExpenses, isMatchingPeriodServerReport, serverReport]
  );

  const computedOpeningAtMonthStart = useMemo(() => {
    if (
      activeReport === 'monthly' &&
      isMatchingPeriodServerReport &&
      typeof serverReport?.data?.openingBalance === 'number'
    ) {
      return roundMoney(toReportAmount(serverReport.data.openingBalance));
    }
    return monthlyClientSummary.openingAtMonthStart;
  }, [activeReport, isMatchingPeriodServerReport, serverReport, monthlyClientSummary.openingAtMonthStart]);

  const openingBankSource =
    (activeReport === 'monthly' && isMatchingPeriodServerReport && serverReport?.data?.openingSource) ||
    fundBalanceSummary?.sourceStatus ||
    'Fund Balance Register';

  const closingBank = roundMoney(computedOpeningAtMonthStart + totalMonthInflow - totalMonthOutflow);

  // Property-wise Outstanding (Client + Server merge)
  const clientPropertyDues = useMemo(
    () =>
      computePropertyOutstandingRows({
        properties,
        invoices,
        receipts,
        billAllocations,
        owners,
        ownerships,
      }),
    [properties, invoices, receipts, billAllocations, owners, ownerships]
  );

  const propertyDues = useMemo<PropertyOutstandingRow[]>(() => {
    if (clientPropertyDues.length > 0) return clientPropertyDues;
    if (activeReport === 'property_due' && Array.isArray(serverReport?.data)) {
      return serverReport.data.map((r: any) => {
        const due = toReportAmount(r.Outstanding);
        return {
          propertyId: String(r.PropertyID || ''),
          flatNo: String(r.Flat_No || r.PropertyID || ''),
          tower: String(r.Block_Tower || ''),
          ownerName: String(r.Owner_Name || 'Registered Owner'),
          invoiceCount: Number(r.Invoice_Count || 0),
          dueMonths: Number(r.Due_Months ?? r.dueMonths ?? 0),
          totalBilled: toReportAmount(r.Total_Billed),
          totalPaid: toReportAmount(r.Total_Paid),
          totalDue: due,
          status: due === 0 ? ('Clear' as const) : ('Pending' as const),
        };
      });
    }
    return [];
  }, [clientPropertyDues, activeReport, serverReport]);

  const filteredPropertyDues = useMemo(() => {
    const q = propertySearch.trim().toLowerCase();
    return propertyDues.filter((item) => {
      if (propertyFilter === 'pending' && item.totalDue <= 0) return false;
      if (propertyFilter === 'clear' && item.totalDue > 0) return false;
      if (!q) return true;
      return (
        item.flatNo.toLowerCase().includes(q) ||
        item.tower.toLowerCase().includes(q) ||
        item.ownerName.toLowerCase().includes(q) ||
        item.propertyId.toLowerCase().includes(q)
      );
    });
  }, [propertyDues, propertyFilter, propertySearch]);

  // Owner-wise Outstanding (Server + Client fallback, with optional FY & Owner filters)
  const activeOwnerDueFyOption = useMemo(
    () => (ownerDueFyId === 'ALL' ? null : fyOptions.find((opt) => opt.fyId === ownerDueFyId) || null),
    [ownerDueFyId, fyOptions]
  );

  const allClientOwnerDues = useMemo(
    () =>
      computeOwnerOutstandingRows({
        invoices,
        receipts,
        billAllocations,
        owners,
        properties,
        fyStartDate: activeOwnerDueFyOption?.startDate || '',
        fyEndDate: activeOwnerDueFyOption?.endDate || '',
      }),
    [invoices, receipts, billAllocations, owners, properties, activeOwnerDueFyOption]
  );

  const clientOwnerDues = useMemo(
    () =>
      computeOwnerOutstandingRows({
        invoices,
        receipts,
        billAllocations,
        owners,
        properties,
        fyStartDate: activeOwnerDueFyOption?.startDate || '',
        fyEndDate: activeOwnerDueFyOption?.endDate || '',
        selectedOwnerKey: ownerDueOwnerFilter,
      }),
    [invoices, receipts, billAllocations, owners, properties, activeOwnerDueFyOption, ownerDueOwnerFilter]
  );

  const ownerDues = useMemo(() => {
    const hasOwnerDueFilter = ownerDueFyId !== 'ALL' || ownerDueOwnerFilter !== 'all';
    if (!hasOwnerDueFilter && !(invoices.length > 0 || billAllocations.length > 0)) {
      if (activeReport === 'owner_due' && Array.isArray(serverReport?.data) && serverReport.data.length > 0) {
        return serverReport.data;
      }
    }
    return clientOwnerDues;
  }, [activeReport, serverReport, clientOwnerDues, ownerDueFyId, ownerDueOwnerFilter, invoices.length, billAllocations.length]);

  const ownerDueOwnerOptions = useMemo(() => {
    const source =
      allClientOwnerDues.length > 0
        ? allClientOwnerDues
        : Array.isArray(serverReport?.data)
          ? serverReport.data
          : [];
    const byKey = new Map<string, { key: string; label: string }>();
    source.forEach((r: any) => {
      const ownerId = String(r.OwnerID || '').trim();
      const ownerName = String(r.Owner_Name || 'Registered Owner').trim();
      const key = ownerId && ownerId !== '—' ? ownerId : ownerName;
      if (!key || byKey.has(key.toUpperCase())) return;
      const label = ownerId && ownerId !== '—' ? `${ownerName} (${ownerId})` : ownerName;
      byKey.set(key.toUpperCase(), { key, label });
    });
    return Array.from(byKey.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [allClientOwnerDues, serverReport?.data]);

  const ownerStatementPrintData = useMemo(
    () =>
      buildOwnerOutstandingStatementPrintData({
        invoices,
        receipts,
        billAllocations,
        ownerships,
        properties,
        owners,
        rates,
        fyStartDate: activeOwnerDueFyOption?.startDate || '',
        fyEndDate: activeOwnerDueFyOption?.endDate || '',
        selectedOwnerKey: ownerDueOwnerFilter,
      }),
    [invoices, receipts, billAllocations, ownerships, properties, owners, rates, activeOwnerDueFyOption, ownerDueOwnerFilter]
  );

  // Ownership-wise Outstanding Maintenance (Bill Wise Details Allocated_Amount grouped by Ownership_ID + Floor_No)
  const clientOwnershipDues = useMemo(
    () =>
      computeOwnershipOutstandingClient({
        invoices,
        receipts,
        billAllocations,
        ownerships,
        properties,
        owners,
        rates,
      }),
    [invoices, receipts, billAllocations, ownerships, properties, owners, rates]
  );

  const useClientOwnershipReport =
    (invoices.length > 0 || billAllocations.length > 0) &&
    (hasPermission('Bill Wise Details', 'Can_View') ||
      hasPermission('Reports', 'Can_View') ||
      hasPermission('Maintenance & Invoices', 'Can_View') ||
      serverReport?.reportType !== 'ownershipOutstanding');

  const enrichFloorOnRows = (rawRows: any[], clientSourceRows: any[] = []) => {
    const propById = new Map(properties.map((p) => [String(p.PropertyID || '').trim(), p]));
    const propByFlat = new Map(properties.map((p) => [String(p.Flat_No || '').trim().toLowerCase(), p]));
    const clientByOwnPurpose = new Map<string, any>();
    const clientByOwnOnly = new Map<string, any>();
    clientSourceRows.forEach((cr: any) => {
      const ownUp = String(cr.Ownership_ID || '').trim().toUpperCase();
      const purpUp = normalizePurposeLabel(cr.Purpose).toUpperCase();
      if (ownUp) {
        clientByOwnPurpose.set(`${ownUp}::${purpUp}`, cr);
        if (!clientByOwnOnly.has(ownUp)) clientByOwnOnly.set(ownUp, cr);
      }
    });
    return rawRows.map((r: any) => {
      const hasFloor = r.Floor_No !== undefined && r.Floor_No !== null && String(r.Floor_No).trim() !== '';
      const existingPayDate = String(r.Last_Payment_Date ?? r.lastPaymentDate ?? '').trim();
      const ownUp = String(r.Ownership_ID || '').trim().toUpperCase();
      const purpUp = normalizePurposeLabel(r.Purpose).toUpperCase();
      const clientMatch = ownUp
        ? clientByOwnPurpose.get(`${ownUp}::${purpUp}`) || clientByOwnOnly.get(ownUp)
        : undefined;
      const resolvedPayDate = existingPayDate || String(clientMatch?.Last_Payment_Date || '').trim();
      if (hasFloor && resolvedPayDate === existingPayDate) {
        return r;
      }
      const prop =
        propById.get(String(r.PropertyID || '').trim()) ||
        propByFlat.get(String(r.Flat_No || '').trim().toLowerCase());
      return {
        ...r,
        ...(hasFloor ? {} : { Floor_No: resolveFloorValue(prop, r) }),
        ...(resolvedPayDate ? { Last_Payment_Date: resolvedPayDate } : {}),
      };
    });
  };

  const ownershipDuesRows = useMemo(() => {
    const rawRows =
      !useClientOwnershipReport &&
      activeReport === 'ownership_due' &&
      serverReport?.reportType === 'ownershipOutstanding' &&
      Array.isArray(serverReport?.data)
        ? serverReport.data
        : clientOwnershipDues.data;
    return enrichFloorOnRows(rawRows, clientOwnershipDues.data);
  }, [useClientOwnershipReport, activeReport, serverReport, clientOwnershipDues.data, properties]);

  const ownershipPurposeDuesRows = useMemo(() => {
    const rawPurposeRows =
      !useClientOwnershipReport &&
      activeReport === 'ownership_due' &&
      serverReport?.reportType === 'ownershipOutstanding' &&
      Array.isArray(serverReport?.purposeRows)
        ? serverReport.purposeRows
        : clientOwnershipDues.purposeRows;
    return enrichFloorOnRows(
      rawPurposeRows && rawPurposeRows.length > 0 ? rawPurposeRows : ownershipDuesRows,
      clientOwnershipDues.purposeRows.length > 0 ? clientOwnershipDues.purposeRows : clientOwnershipDues.data
    );
  }, [useClientOwnershipReport, activeReport, serverReport, clientOwnershipDues.purposeRows, clientOwnershipDues.data, ownershipDuesRows, properties]);

  const ownershipDuesSummary = useMemo(() => {
    if (
      !useClientOwnershipReport &&
      activeReport === 'ownership_due' &&
      serverReport?.reportType === 'ownershipOutstanding' &&
      serverReport?.summary
    ) {
      return serverReport.summary;
    }
    return clientOwnershipDues.summary;
  }, [useClientOwnershipReport, activeReport, serverReport, clientOwnershipDues.summary]);

  const ownershipPurposeGroups = useMemo(
    () => groupOwnershipOutstandingByPurpose(ownershipPurposeDuesRows),
    [ownershipPurposeDuesRows]
  );

  useEffect(() => {
    if (
      selectedOwnershipPurpose !== 'all' &&
      !ownershipPurposeGroups.some((g) => g.purposeKey === selectedOwnershipPurpose)
    ) {
      setSelectedOwnershipPurpose('all');
    }
  }, [ownershipPurposeGroups, selectedOwnershipPurpose]);

  const activeOwnershipPurposeGroup = useMemo(
    () =>
      selectedOwnershipPurpose === 'all'
        ? null
        : ownershipPurposeGroups.find((g) => g.purposeKey === selectedOwnershipPurpose) || null,
    [ownershipPurposeGroups, selectedOwnershipPurpose]
  );

  const ownershipFloorGroups = useMemo(
    () =>
      groupOwnershipOutstandingByFloor(
        activeOwnershipPurposeGroup ? activeOwnershipPurposeGroup.rows : ownershipDuesRows,
        properties
      ),
    [activeOwnershipPurposeGroup, ownershipDuesRows, properties]
  );

  useEffect(() => {
    if (
      selectedOwnershipFloor !== 'all' &&
      !ownershipFloorGroups.some((g) => g.floorKey === selectedOwnershipFloor)
    ) {
      setSelectedOwnershipFloor('all');
    }
  }, [ownershipFloorGroups, selectedOwnershipFloor]);

  const filteredOwnershipFloorGroups = useMemo(
    () =>
      selectedOwnershipFloor === 'all'
        ? ownershipFloorGroups
        : ownershipFloorGroups.filter((g) => g.floorKey === selectedOwnershipFloor),
    [ownershipFloorGroups, selectedOwnershipFloor]
  );

  const filteredOwnershipPurposeSections = useMemo(() => {
    const baseGroups = activeOwnershipPurposeGroup ? [activeOwnershipPurposeGroup] : ownershipPurposeGroups;
    return baseGroups
      .map((pGrp) => {
        const allFloors = groupOwnershipOutstandingByFloor(pGrp.rows, properties);
        const visibleFloors =
          selectedOwnershipFloor === 'all'
            ? allFloors
            : allFloors.filter((f) => f.floorKey === selectedOwnershipFloor);
        const rows = visibleFloors.flatMap((f) => f.rows);
        return {
          purposeKey: pGrp.purposeKey,
          purposeLabel: pGrp.purposeLabel,
          ownershipCount: rows.length,
          invoiceCount: rows.reduce((s, r: any) => s + Number(r.Invoice_Count || 0), 0),
          pendingInvoiceCount: rows.reduce(
            (s, r: any) => s + Number(r.Pending_Invoice_Count ?? r.Invoice_Count ?? 0),
            0
          ),
          totalBilled: roundMoney(rows.reduce((s, r: any) => s + toReportAmount(r.Total_Billed), 0)),
          totalPaid: roundMoney(rows.reduce((s, r: any) => s + toReportAmount(r.Total_Paid), 0)),
          totalOutstanding: roundMoney(rows.reduce((s, r: any) => s + toReportAmount(r.Outstanding), 0)),
          floorGroups: visibleFloors,
          rows,
        };
      })
      .filter((sec) => sec.floorGroups.length > 0);
  }, [activeOwnershipPurposeGroup, ownershipPurposeGroups, selectedOwnershipFloor, properties]);

  const filteredOwnershipRows = useMemo(
    () => filteredOwnershipPurposeSections.flatMap((sec) => sec.rows),
    [filteredOwnershipPurposeSections]
  );

  const ownershipPrintPurposeGroups = useMemo<OwnershipPurposePrintGroup[]>(() => {
    const pickBestRange = (
      candidates: Array<{ from: string; to: string; hasExplicitFrom: boolean }>
    ): { from: string; to: string } => {
      let best: { from: string; to: string; hasExplicitFrom: boolean } | null = null;
      candidates.forEach((c) => {
        const to = String(c.to || c.from || '').trim();
        const from = String(c.from || c.to || '').trim();
        if (!/^\d{4}-\d{2}/.test(to)) return;
        const normalized = {
          from: /^\d{4}-\d{2}/.test(from) ? from.slice(0, 7) : to.slice(0, 7),
          to: to.slice(0, 7),
          hasExplicitFrom: c.hasExplicitFrom,
        };
        if (
          !best ||
          normalized.to > best.to ||
          (normalized.to === best.to &&
            ((normalized.hasExplicitFrom && !best.hasExplicitFrom) ||
              (normalized.hasExplicitFrom === best.hasExplicitFrom && normalized.from > best.from)))
        ) {
          best = normalized;
        }
      });
      return best ? { from: (best as any).from, to: (best as any).to } : { from: '', to: '' };
    };

    const clientPeriodByPurpose = new Map<string, { from: string; to: string; hasExplicitFrom: boolean }>();
    (clientOwnershipDues.byPurpose || []).forEach((g) => {
      const to = g.lastInvoicePeriodTo || g.lastInvoicePeriod || '';
      const from = g.lastInvoicePeriodFrom || '';
      if (to || from) {
        clientPeriodByPurpose.set(g.purposeKey, {
          from: from || to,
          to: to || from,
          hasExplicitFrom: Boolean(from),
        });
      }
    });

    const serverPeriodByPurpose = new Map<string, { from: string; to: string; hasExplicitFrom: boolean }>();
    if (
      !useClientOwnershipReport &&
      activeReport === 'ownership_due' &&
      serverReport?.reportType === 'ownershipOutstanding' &&
      Array.isArray(serverReport?.byPurpose)
    ) {
      serverReport.byPurpose.forEach((g: any) => {
        const pk = String(g?.purposeKey || '').trim().toLowerCase();
        const to = String(g?.lastInvoicePeriodTo || g?.lastInvoicePeriod || '').trim();
        const from = String(g?.lastInvoicePeriodFrom || '').trim();
        if (pk && (to || from)) {
          serverPeriodByPurpose.set(pk, {
            from: from || to,
            to: to || from,
            hasExplicitFrom: Boolean(from),
          });
        }
      });
    }

    return filteredOwnershipPurposeSections.map((sec) => {
      const candidates: Array<{ from: string; to: string; hasExplicitFrom: boolean }> = [];
      const serverLp = serverPeriodByPurpose.get(sec.purposeKey);
      if (serverLp) candidates.push(serverLp);
      const clientLp = clientPeriodByPurpose.get(sec.purposeKey);
      if (clientLp) candidates.push(clientLp);
      sec.rows.forEach((r: any) => {
        const to = String(r?.Last_Invoice_Period_To || r?.Last_Invoice_Period || '').trim();
        const from = String(r?.Last_Invoice_Period_From || '').trim();
        if (to || from) {
          candidates.push({
            from: from || to,
            to: to || from,
            hasExplicitFrom: Boolean(from),
          });
        }
      });
      const best = pickBestRange(candidates);
      return {
        purposeKey: sec.purposeKey,
        purposeLabel: sec.purposeLabel,
        ownershipCount: sec.ownershipCount,
        pendingInvoiceCount: sec.pendingInvoiceCount,
        totalOutstanding: sec.totalOutstanding,
        lastInvoicePeriod: best.to,
        lastInvoicePeriodFrom: best.from,
        lastInvoicePeriodTo: best.to,
        floorGroups: sec.floorGroups,
      };
    });
  }, [
    filteredOwnershipPurposeSections,
    clientOwnershipDues.byPurpose,
    useClientOwnershipReport,
    activeReport,
    serverReport,
  ]);

  const ownershipTotalAllocatedPaid = useMemo(() => {
    const base = activeOwnershipPurposeGroup ? activeOwnershipPurposeGroup.rows : ownershipDuesRows;
    return Math.round(base.reduce((s: number, r: any) => s + toReportAmount(r.Total_Paid), 0) * 100) / 100;
  }, [activeOwnershipPurposeGroup, ownershipDuesRows]);

  // Expense Summary (Server + Client fallback)
  const clientExpenseCategories = useMemo(() => {
    const grouped = new Map<string, { Category: string; Count: number; Total: number }>();
    effectiveMonthExpenses.forEach((e: any) => {
      const cat = String(e.Expense_Category || 'Uncategorized');
      const cur = grouped.get(cat) || { Category: cat, Count: 0, Total: 0 };
      cur.Count += 1;
      cur.Total = Math.round((cur.Total + toReportAmount(e.Payment_Amount)) * 100) / 100;
      grouped.set(cat, cur);
    });
    return Array.from(grouped.values()).sort((a, b) => b.Total - a.Total);
  }, [effectiveMonthExpenses]);

  const expenseCategoriesData = useMemo(() => {
    if (
      activeReport === 'expense_summary' &&
      isMatchingPeriodServerReport &&
      Array.isArray(serverReport?.data) &&
      serverReport.data.length > 0
    ) {
      return serverReport.data;
    }
    return clientExpenseCategories;
  }, [activeReport, isMatchingPeriodServerReport, serverReport, clientExpenseCategories]);

  // Financial Year summary (shared Admin calculation + server FY opening balance when viewing historical FYs)
  const isMatchingFYServerReport = useMemo(() => {
    if (activeReport !== 'fy' || !serverReport?.period) return false;
    return (
      toReportDateKey(serverReport.period.from) === toReportDateKey(activeFYRange.startDate) &&
      toReportDateKey(serverReport.period.to) === toReportDateKey(activeFYRange.endDate)
    );
  }, [activeReport, serverReport, activeFYRange.startDate, activeFYRange.endDate]);

  const fyPeriodLabel = useMemo(() => {
    const startText = formatDateDisplay(activeFYRange.startDate);
    const endText = formatDateDisplay(activeFYRange.endDate);
    return startText && endText ? `${startText} to ${endText}` : activeFYRange.fyName;
  }, [activeFYRange.startDate, activeFYRange.endDate, activeFYRange.fyName]);

  const fyOpeningEffective = useMemo(() => {
    if (isMatchingFYServerReport && typeof serverReport?.data?.openingFundBalance === 'number') {
      return toReportAmount(serverReport.data.openingFundBalance);
    }
    return fyOpeningFallback;
  }, [isMatchingFYServerReport, serverReport, fyOpeningFallback]);

  const fyOpeningSourceEffective =
    (isMatchingFYServerReport && serverReport?.data?.openingSource) ||
    fundBalanceSummary?.sourceStatus ||
    'Fund Balance Register';

  const yearlyClientSummary = useMemo(
    () =>
      computeYearlyReceiptPaymentSummary({
        startDate: activeFYRange.startDate,
        endDate: activeFYRange.endDate,
        openingFYBalance: fyOpeningEffective,
        receipts,
        expenses,
      }),
    [activeFYRange.startDate, activeFYRange.endDate, fyOpeningEffective, receipts, expenses]
  );

  const effectiveFYReceipts = useMemo(() => {
    if (yearlyClientSummary.fyReceipts.length > 0 || receipts.length > 0) {
      return yearlyClientSummary.fyReceipts;
    }
    return isMatchingFYServerReport && Array.isArray(serverReport?.data?.receipts) ? serverReport.data.receipts : [];
  }, [yearlyClientSummary.fyReceipts, receipts.length, isMatchingFYServerReport, serverReport]);

  const effectiveFYExpenses = useMemo(() => {
    if (yearlyClientSummary.fyExpenses.length > 0 || expenses.length > 0) {
      return yearlyClientSummary.fyExpenses;
    }
    return isMatchingFYServerReport && Array.isArray(serverReport?.data?.expenses) ? serverReport.data.expenses : [];
  }, [yearlyClientSummary.fyExpenses, expenses.length, isMatchingFYServerReport, serverReport]);

  const yearlyReceiptRows = useMemo(
    () =>
      buildMonthlyReceiptStatementRows({
        receipts: effectiveFYReceipts,
        billAllocations,
        invoices,
      }),
    [effectiveFYReceipts, billAllocations, invoices]
  );

  const yearlyPaymentRows = useMemo(
    () => buildMonthlyPaymentStatementRows(effectiveFYExpenses),
    [effectiveFYExpenses]
  );

  const totalYearInflow = useMemo(
    () =>
      receipts.length > 0
        ? yearlyClientSummary.totalFYInflow
        : effectiveFYReceipts.length > 0
          ? roundMoney(effectiveFYReceipts.reduce((sum: number, r: any) => sum + Math.max(0, toReportAmount(r.Received_Amount)), 0))
          : isMatchingFYServerReport
            ? roundMoney(toReportAmount(serverReport?.data?.receipts))
            : 0,
    [receipts.length, yearlyClientSummary.totalFYInflow, effectiveFYReceipts, isMatchingFYServerReport, serverReport]
  );

  const totalYearOutflow = useMemo(
    () =>
      expenses.length > 0
        ? yearlyClientSummary.totalFYOutflow
        : effectiveFYExpenses.length > 0
          ? roundMoney(effectiveFYExpenses.reduce((sum: number, e: any) => sum + Math.max(0, toReportAmount(e.Payment_Amount)), 0))
          : isMatchingFYServerReport
            ? roundMoney(toReportAmount(serverReport?.data?.paidExpenses))
            : 0,
    [expenses.length, yearlyClientSummary.totalFYOutflow, effectiveFYExpenses, isMatchingFYServerReport, serverReport]
  );

  const yearlyClosingBalance = roundMoney(fyOpeningEffective + totalYearInflow - totalYearOutflow);

  const fyClientSummary = useMemo(
    () =>
      computeFinancialYearSummary({
        fyName: activeFYRange.fyName,
        startDate: activeFYRange.startDate,
        endDate: activeFYRange.endDate,
        openingFundBalance: fyOpeningEffective,
        openingSource: fyOpeningSourceEffective,
        invoices,
        receipts,
        billAllocations,
        expenses,
        rates,
      }),
    [
      activeFYRange.fyName,
      activeFYRange.startDate,
      activeFYRange.endDate,
      fyOpeningEffective,
      fyOpeningSourceEffective,
      invoices,
      receipts,
      billAllocations,
      expenses,
      rates,
    ]
  );

  const fySummary = useMemo(() => {
    const hasClientLedgerData = invoices.length > 0 || receipts.length > 0 || expenses.length > 0;
    if (!hasClientLedgerData && isMatchingFYServerReport && serverReport?.data) {
      return { ...fyClientSummary, ...serverReport.data };
    }
    return fyClientSummary;
  }, [invoices.length, receipts.length, expenses.length, isMatchingFYServerReport, serverReport, fyClientSummary]);

  // Account Heads for Balance Sheet Reference (Sheet U)
  const effectiveAccountHeads = useMemo(() => {
    if (accountHeads.length > 0) return accountHeads;
    const serverHeads = balanceSheetReport?.data?.accountHeads;
    return Array.isArray(serverHeads) ? serverHeads : [];
  }, [accountHeads, balanceSheetReport]);

  const handleExportCSV = (filename: string, rows: string[][]) => {
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      rows.map((e) => e.map((val) => `"${String(val ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${filename}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrint = () => {
    if (activeReport === 'ownership_due') {
      flushSync(() => {
        setShowOwnershipPrintModal(true);
      });
      window.print();
      return;
    }
    window.print();
  };

  const canCreateYearEnd = hasPermission('Reports', 'Can_Create') || activeRole === 'Admin';

  return (
    <div className="space-y-6">
      {/* Title & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E8E1D4] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#29352D] flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-[#536B4D]" />
            {t.navReports}
          </h1>
          <p className="text-xs text-gray-500">
            {tx(
              language,
              'Cash-basis Receipt & Payment statements, verified outstanding ledgers, and balance sheet disclosures',
              'নগদ ভিত্তিক প্রাপ্তি ও পরিশোধ বিবরণী, যাচাইকৃত বকেয়া খতিয়ান এবং ব্যালেন্স শিট তথ্য'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 no-print">
          <button
            onClick={() => setReloadNonce((n) => n + 1)}
            className="flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#F7F4EC] transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#536B4D] ${serverReportLoading ? 'animate-spin' : ''}`} />
            <span>{tx(language, 'Refresh Data', 'তথ্য রিফ্রেশ করুন')}</span>
          </button>
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-white px-3 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#F7F4EC] transition-colors cursor-pointer"
          >
            <Printer className="h-4 w-4 text-[#536B4D]" />
            <span>{tx(language, 'Print Report', 'রিপোর্ট প্রিন্ট')}</span>
          </button>
        </div>
      </div>

      {/* Report Switcher Tabs */}
      <div className="flex flex-wrap gap-1 bg-[#F7F4EC] p-1.5 rounded-2xl border border-[#E8E1D4] no-print">
        <button
          onClick={() => handleSelectReport('monthly')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'monthly' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {t.navMonthlyReceiptPayment}
        </button>
        <button
          onClick={() => handleSelectReport('fy')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'fy' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {t.navFYReceiptPayment}
        </button>
        <button
          onClick={() => handleSelectReport('property_due')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'property_due' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {tx(
            language,
            `Property-wise Outstanding (${propertyDues.length || properties.length} Flats)`,
            `ফ্ল্যাটভিত্তিক বকেয়া (${propertyDues.length || properties.length}টি ফ্ল্যাট)`
          )}
        </button>
        <button
          onClick={() => handleSelectReport('expense_summary')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'expense_summary' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {tx(language, 'Expense Summary', 'ব্যয় সারাংশ')}
        </button>
        <button
          onClick={() => handleSelectReport('owner_due')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'owner_due' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {tx(language, 'Owner-wise Outstanding', 'মালিকভিত্তিক বকেয়া')}
        </button>
        <button
          onClick={() => handleSelectReport('ownership_due')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'ownership_due' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {t.navOwnershipOutstanding}
        </button>
        {canCreateYearEnd && (
          <button
            onClick={() => handleSelectReport('year_end')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeReport === 'year_end' ? 'bg-white text-[#536B4D] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
            }`}
          >
            {t.navYearEndClosing}
          </button>
        )}
        <button
          onClick={() => handleSelectReport('balancesheet')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeReport === 'balancesheet' ? 'bg-white text-[#C97958] shadow-xs' : 'text-[#29352D]/70 hover:text-[#29352D]'
          }`}
        >
          {tx(language, 'Balance Sheet Status (Accrual Basis)', 'ব্যালেন্স শিট অবস্থা (অ্যাক্রুয়াল ভিত্তি)')}
        </button>
      </div>

      {/* Live Server Status Banner (when syncing or error) */}
      {activeReport !== 'balancesheet' && activeReport !== 'year_end' && (serverReportLoading || serverReportError) && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between ${
            serverReportError
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-[#E8E1D4] bg-white text-gray-600'
          }`}
        >
          <span>
            {serverReportLoading
              ? tx(language, 'Syncing live report from Google Sheets…', 'Google Sheets থেকে লাইভ রিপোর্ট সিঙ্ক হচ্ছে…')
              : tx(
                  language,
                  `Live sheet sync note: ${serverReportError} (showing loaded society records).`,
                  `লাইভ শিট সিঙ্ক বার্তা: ${serverReportError} (লোড করা সোসাইটি রেকর্ড দেখানো হচ্ছে)।`
                )}
          </span>
          {serverReport?.generatedAt && (
            <span className="text-[10px] text-gray-500">{formatDateTimeDisplay(serverReport.generatedAt)}</span>
          )}
        </div>
      )}

      {/* REPORT 1: MONTHLY RECEIPT & PAYMENT STATEMENT */}
      {activeReport === 'monthly' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[#E8E1D4] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D] uppercase">
                  {tx(language, 'Accounting Basis: Pure Cash Flow', 'হিসাব পদ্ধতি: সম্পূর্ণ নগদ প্রবাহ')}
                </span>
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#F7F4EC] text-[#29352D] border border-[#E8E1D4]">
                  {tx(language, 'Opening Source:', 'প্রারম্ভিক উৎস:')} {openingBankSource}
                </span>
              </div>
              <h2 className="text-lg font-bold text-[#29352D] mt-1">
                {t.navMonthlyReceiptPayment}
              </h2>
              <p className="text-xs text-gray-500">
                {tx(
                  language,
                  `For the period of ${monthPeriodLabel} • Realized inflows and disbursed payments only`,
                  `সময়কাল: ${monthPeriodLabel} • শুধুমাত্র প্রকৃত প্রাপ্তি ও পরিশোধিত ব্যয়`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 no-print">
              <select
                aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                value={activeFyOption?.fyId || ''}
                onChange={(e) => handleFyChange(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-bold text-[#29352D] cursor-pointer"
              >
                {fyOptions.map((fy) => (
                  <option key={fy.fyId} value={fy.fyId}>
                    {tx(language, `FY ${fy.label}`, `অর্থবছর ${fy.label}`)}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                  </option>
                ))}
              </select>

              <select
                aria-label={tx(language, 'Report Month', 'রিপোর্টের মাস')}
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-bold text-[#29352D] cursor-pointer"
              >
                {fyMonthOptions.map((m) => (
                  <option key={m.yearMonth} value={m.yearMonth}>
                    {language === 'bn' ? m.bnLabel : m.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowMonthlyPrintModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E8E1D4] bg-white text-[#29352D] text-xs font-bold hover:bg-[#F7F4EC] transition-colors cursor-pointer"
              >
                <Printer className="h-4 w-4 text-[#536B4D]" />
                <span>{tx(language, 'Print/Download PDF', 'প্রিন্ট / PDF ডাউনলোড')}</span>
              </button>

              <button
                onClick={() => {
                  const rows: string[][] = [
                    [`${societySettings.societyName || 'Housing Society'} - Monthly Receipt and Payment Statement`],
                    ['Period', monthPeriodLabel],
                    ['Opening Source', openingBankSource],
                    ['Opening Balance', computedOpeningAtMonthStart.toFixed(2)],
                    ['Confirmed Cash Inflows', totalMonthInflow.toFixed(2)],
                    ['Paid Cash Outflows', totalMonthOutflow.toFixed(2)],
                    ['Net Cash Movement', (totalMonthInflow - totalMonthOutflow).toFixed(2)],
                    ['Closing Balance', closingBank.toFixed(2)],
                    [],
                    ['Type', 'Date', 'Ref / Voucher', 'Owner / Category', 'Flat / Payee', 'Purpose / Particulars', 'Mode', 'Amount (INR)'],
                    ...monthlyReceiptRows.map((r) => [
                      'Receipt',
                      formatDateDisplay(r.dateOfReceived),
                      r.receiptNumber,
                      r.ownerName,
                      r.flatNo,
                      r.purpose,
                      r.receivedMode,
                      r.receivedAmount.toFixed(2),
                    ]),
                    ...monthlyPaymentRows.map((p) => [
                      'Payment',
                      formatDateDisplay(p.paymentDate),
                      p.voucherNo,
                      p.expenseCategory,
                      p.payeeName,
                      p.particulars,
                      p.paymentMode,
                      p.paymentAmount.toFixed(2),
                    ]),
                  ];
                  handleExportCSV(`Monthly_Receipt_Payment_Statement_${formatMonthYearDisplay(selectedMonth)}`, rows);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{tx(language, 'Export CSV', 'CSV ডাউনলোড')}</span>
              </button>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-3.5">
              <span className="text-gray-500">{tx(language, 'Opening Fund Balance', 'প্রারম্ভিক তহবিল ব্যালেন্স')}</span>
              <strong className="block text-base text-[#29352D] mt-1">{formatINR(computedOpeningAtMonthStart)}</strong>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
              <span className="text-emerald-800">{tx(language, `Confirmed Receipts (${monthlyReceiptRows.length})`, `নিশ্চিতকৃত প্রাপ্তি (${monthlyReceiptRows.length})`)}</span>
              <strong className="block text-base text-emerald-900 mt-1">{formatINR(totalMonthInflow)}</strong>
            </div>
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5">
              <span className="text-red-800">{tx(language, `Paid Expenses (${monthlyPaymentRows.length})`, `পরিশোধিত ব্যয় (${monthlyPaymentRows.length})`)}</span>
              <strong className="block text-base text-red-900 mt-1">{formatINR(totalMonthOutflow)}</strong>
            </div>
            <div className="rounded-xl bg-[#536B4D]/10 border border-[#536B4D]/30 p-3.5">
              <span className="text-[#536B4D] font-semibold">{tx(language, 'Closing Fund Balance', 'সমাপনী তহবিল ব্যালেন্স')}</span>
              <strong className="block text-base text-[#29352D] mt-1">{formatINR(closingBank)}</strong>
            </div>
          </div>

          {/* Two-Column Side-by-Side T-Account Layout (Left: Receipts, Right: Payments) */}
          <div
            data-testid="monthly-report-taccount"
            className="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            {/* Left Side: Receipts Column */}
            <div className="rounded-xl border border-[#E8E1D4] overflow-hidden flex flex-col justify-between">
              <div>
                <div className="bg-[#536B4D] text-white px-4 py-2.5 flex justify-between items-center text-xs font-bold">
                  <span>{tx(language, 'RECEIPTS (INFLOWS)', 'প্রাপ্তি (আয়)')}</span>
                  <span>{tx(language, 'AMOUNT (₹)', 'টাকা (₹)')}</span>
                </div>
                <div className="px-4 py-2.5 bg-[#F7F4EC]/70 border-b border-[#E8E1D4] flex justify-between text-xs font-bold text-[#536B4D]">
                  <span>{tx(language, 'To Opening Bank & Cash Balance (b/d):', 'প্রারম্ভিক ব্যাংক ও নগদ ব্যালেন্স (b/d):')}</span>
                  <span>{formatINR(computedOpeningAtMonthStart)}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-3.5 py-2 font-bold">{tx(language, 'Owner & Flat / Receipt Details', 'মালিক ও ফ্ল্যাট / রশিদের বিবরণ')}</th>
                        <th className="px-3.5 py-2 font-bold text-right whitespace-nowrap">{tx(language, 'Amount', 'টাকা')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {monthlyReceiptRows.map((row, idx) => (
                        <tr key={row.transactionId || idx} className="hover:bg-neutral-50">
                          <td className="px-3.5 py-2 align-top">
                            <div className="font-semibold text-[#29352D] leading-snug">
                              {formatMonthlyReceiptOwnerFlat(row)}
                            </div>
                            <div className="text-[11px] text-gray-500 leading-snug mt-0.5">
                              {formatMonthlyReceiptDescription(row)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.receivedAmount)}
                          </td>
                        </tr>
                      ))}
                      {monthlyReceiptRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-3.5 py-4 text-center text-gray-400 italic">
                            {tx(language, `No confirmed cash receipts in ${formatMonthYearDisplay(selectedMonth)}.`, `${formatMonthYearDisplay(selectedMonth)}-এ কোনো নিশ্চিতকৃত নগদ প্রাপ্তি নেই।`)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="bg-[#F7F4EC] px-4 py-3 border-t border-[#E8E1D4] flex justify-between items-center text-xs font-bold">
                <span>{tx(language, 'Total Receipts (incl. Opening):', 'মোট প্রাপ্তি (প্রারম্ভিক সহ):')}</span>
                <span className="text-sm text-[#536B4D]">{formatINR(computedOpeningAtMonthStart + totalMonthInflow)}</span>
              </div>
            </div>

            {/* Right Side: Payments Column */}
            <div className="rounded-xl border border-[#E8E1D4] overflow-hidden flex flex-col justify-between">
              <div>
                <div className="bg-[#C97958] text-white px-4 py-2.5 flex justify-between items-center text-xs font-bold">
                  <span>{tx(language, 'PAYMENTS (OUTFLOWS)', 'পরিশোধ (ব্যয়)')}</span>
                  <span>{tx(language, 'AMOUNT (₹)', 'টাকা (₹)')}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-3.5 py-2 font-bold">{tx(language, 'Expense Category / Payment Details', 'ব্যয়ের খাত / পরিশোধের বিবরণ')}</th>
                        <th className="px-3.5 py-2 font-bold text-right whitespace-nowrap">{tx(language, 'Amount', 'টাকা')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {monthlyPaymentRows.map((row, idx) => (
                        <tr key={row.expenseId || idx} className="hover:bg-neutral-50">
                          <td className="px-3.5 py-2 align-top">
                            <div className="font-semibold text-[#536B4D] leading-snug">
                              {row.expenseCategory}
                            </div>
                            <div className="text-[11px] text-gray-500 leading-snug mt-0.5">
                              {formatMonthlyPaymentDescription(row)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.paymentAmount)}
                          </td>
                        </tr>
                      ))}
                      {monthlyPaymentRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-3.5 py-4 text-center text-gray-400 italic">
                            {tx(language, `No paid expenses disbursed in ${formatMonthYearDisplay(selectedMonth)}.`, `${formatMonthYearDisplay(selectedMonth)}-এ কোনো পরিশোধিত ব্যয় নেই।`)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2.5 bg-emerald-50/60 border-t border-[#E8E1D4] flex justify-between text-xs font-bold text-emerald-800">
                  <span>{tx(language, 'By Closing Fund Balance (c/d):', 'সমাপনী তহবিল ব্যালেন্স (c/d):')}</span>
                  <span>{formatINR(closingBank)}</span>
                </div>
              </div>
              <div className="bg-[#F7F4EC] px-4 py-3 border-t border-[#E8E1D4] flex justify-between items-center text-xs font-bold">
                <span>{tx(language, 'Total Outflows + Closing:', 'মোট পরিশোধ + সমাপনী:')}</span>
                <span className="text-sm text-[#C97958]">{formatINR(totalMonthOutflow + closingBank)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 2: YEARLY RECEIPT & PAYMENT STATEMENT (FY-WISE) */}
      {activeReport === 'fy' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[#E8E1D4] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold bg-[#536B4D]/10 text-[#536B4D] uppercase">
                  {tx(language, 'Accounting Basis: Pure Cash Flow', 'হিসাব পদ্ধতি: সম্পূর্ণ নগদ প্রবাহ')}
                </span>
                <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-[#F7F4EC] text-[#29352D] border border-[#E8E1D4]">
                  {tx(language, 'Opening Source:', 'প্রারম্ভিক উৎস:')} {fyOpeningSourceEffective}
                </span>
              </div>
              <h2 className="text-lg font-bold text-[#29352D] mt-1">
                {t.navFYReceiptPayment} — {fySummary.fyName || activeFYRange.fyName}
              </h2>
              <p className="text-xs text-gray-500">
                {tx(
                  language,
                  `For the Financial Year ${fySummary.fyName || activeFYRange.fyName} (${fyPeriodLabel}) • Realized inflows and disbursed payments only`,
                  `অর্থবছর: ${fySummary.fyName || activeFYRange.fyName} (${fyPeriodLabel}) • শুধুমাত্র প্রকৃত প্রাপ্তি ও পরিশোধিত ব্যয়`
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 no-print">
              <select
                aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                value={activeFyOption?.fyId || ''}
                onChange={(e) => handleFyChange(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 text-xs font-bold text-[#29352D] cursor-pointer"
              >
                {fyOptions.map((fy) => (
                  <option key={fy.fyId} value={fy.fyId}>
                    {tx(language, `FY ${fy.label}`, `অর্থবছর ${fy.label}`)}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowYearlyPrintModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E8E1D4] bg-white text-[#29352D] text-xs font-bold hover:bg-[#F7F4EC] transition-colors cursor-pointer"
              >
                <Printer className="h-4 w-4 text-[#536B4D]" />
                <span>{tx(language, 'Print/Download PDF', 'প্রিন্ট / PDF ডাউনলোড')}</span>
              </button>

              <button
                onClick={() => {
                  const rows: string[][] = [
                    [`${societySettings.societyName || 'Housing Society'} - Yearly Receipt and Payment Statement`],
                    ['Financial Year', fySummary.fyName || activeFYRange.fyName],
                    ['Period', fyPeriodLabel],
                    ['Opening Source', fyOpeningSourceEffective],
                    ['Opening Balance', fyOpeningEffective.toFixed(2)],
                    ['Confirmed Cash Inflows', totalYearInflow.toFixed(2)],
                    ['Paid Cash Outflows', totalYearOutflow.toFixed(2)],
                    ['Net Cash Movement', (totalYearInflow - totalYearOutflow).toFixed(2)],
                    ['Closing Balance', yearlyClosingBalance.toFixed(2)],
                    [],
                    ['Type', 'Date', 'Ref / Voucher', 'Owner / Category', 'Flat / Payee', 'Purpose / Particulars', 'Mode', 'Amount (INR)'],
                    ...yearlyReceiptRows.map((r) => [
                      'Receipt',
                      formatDateDisplay(r.dateOfReceived),
                      r.receiptNumber,
                      r.ownerName,
                      r.flatNo,
                      r.purpose,
                      r.receivedMode,
                      r.receivedAmount.toFixed(2),
                    ]),
                    ...yearlyPaymentRows.map((p) => [
                      'Payment',
                      formatDateDisplay(p.paymentDate),
                      p.voucherNo,
                      p.expenseCategory,
                      p.payeeName,
                      p.particulars,
                      p.paymentMode,
                      p.paymentAmount.toFixed(2),
                    ]),
                  ];
                  handleExportCSV(
                    `Yearly_Receipt_Payment_Statement_${(fySummary.fyName || activeFYRange.fyName).replace(/\s+/g, '_')}`,
                    rows
                  );
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>{tx(language, 'Export CSV', 'CSV ডাউনলোড')}</span>
              </button>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-3.5">
              <span className="text-gray-500">{tx(language, 'Opening Fund Balance', 'প্রারম্ভিক তহবিল ব্যালেন্স')}</span>
              <strong className="block text-base text-[#29352D] mt-1">{formatINR(fyOpeningEffective)}</strong>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
              <span className="text-emerald-800">{tx(language, `Confirmed Receipts (${yearlyReceiptRows.length})`, `নিশ্চিতকৃত প্রাপ্তি (${yearlyReceiptRows.length})`)}</span>
              <strong className="block text-base text-emerald-900 mt-1">{formatINR(totalYearInflow)}</strong>
            </div>
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5">
              <span className="text-red-800">{tx(language, `Paid Expenses (${yearlyPaymentRows.length})`, `পরিশোধিত ব্যয় (${yearlyPaymentRows.length})`)}</span>
              <strong className="block text-base text-red-900 mt-1">{formatINR(totalYearOutflow)}</strong>
            </div>
            <div className="rounded-xl bg-[#536B4D]/10 border border-[#536B4D]/30 p-3.5">
              <span className="text-[#536B4D] font-semibold">{tx(language, 'Closing Fund Balance', 'সমাপনী তহবিল ব্যালেন্স')}</span>
              <strong className="block text-base text-[#29352D] mt-1">{formatINR(yearlyClosingBalance)}</strong>
            </div>
          </div>

          {/* Two-Column Side-by-Side T-Account Layout (Left: Receipts, Right: Payments) */}
          <div
            data-testid="yearly-report-taccount"
            className="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            {/* Left Side: Receipts Column */}
            <div className="rounded-xl border border-[#E8E1D4] overflow-hidden flex flex-col justify-between">
              <div>
                <div className="bg-[#536B4D] text-white px-4 py-2.5 flex justify-between items-center text-xs font-bold">
                  <span>{tx(language, 'RECEIPTS (INFLOWS)', 'প্রাপ্তি (আয়)')}</span>
                  <span>{tx(language, 'AMOUNT (₹)', 'টাকা (₹)')}</span>
                </div>
                <div className="px-4 py-2.5 bg-[#F7F4EC]/70 border-b border-[#E8E1D4] flex justify-between text-xs font-bold text-[#536B4D]">
                  <span>{tx(language, 'To Opening Bank & Cash Balance (b/d):', 'প্রারম্ভিক ব্যাংক ও নগদ ব্যালেন্স (b/d):')}</span>
                  <span>{formatINR(fyOpeningEffective)}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-3.5 py-2 font-bold">{tx(language, 'Owner & Flat / Receipt Details', 'মালিক ও ফ্ল্যাট / রশিদের বিবরণ')}</th>
                        <th className="px-3.5 py-2 font-bold text-right whitespace-nowrap">{tx(language, 'Amount', 'টাকা')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {yearlyReceiptRows.map((row, idx) => (
                        <tr key={row.transactionId || idx} className="hover:bg-neutral-50">
                          <td className="px-3.5 py-2 align-top">
                            <div className="font-semibold text-[#29352D] leading-snug">
                              {formatMonthlyReceiptOwnerFlat(row)}
                            </div>
                            <div className="text-[11px] text-gray-500 leading-snug mt-0.5">
                              {formatMonthlyReceiptDescription(row)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.receivedAmount)}
                          </td>
                        </tr>
                      ))}
                      {yearlyReceiptRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-3.5 py-4 text-center text-gray-400 italic">
                            {tx(language, `No confirmed cash receipts in ${fySummary.fyName || activeFYRange.fyName}.`, `${fySummary.fyName || activeFYRange.fyName}-এ কোনো নিশ্চিতকৃত নগদ প্রাপ্তি নেই।`)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="bg-[#F7F4EC] px-4 py-3 border-t border-[#E8E1D4] flex justify-between items-center text-xs font-bold">
                <span>{tx(language, 'Total Receipts (incl. Opening):', 'মোট প্রাপ্তি (প্রারম্ভিক সহ):')}</span>
                <span className="text-sm text-[#536B4D]">{formatINR(roundMoney(fyOpeningEffective + totalYearInflow))}</span>
              </div>
            </div>

            {/* Right Side: Payments Column */}
            <div className="rounded-xl border border-[#E8E1D4] overflow-hidden flex flex-col justify-between">
              <div>
                <div className="bg-[#C97958] text-white px-4 py-2.5 flex justify-between items-center text-xs font-bold">
                  <span>{tx(language, 'PAYMENTS (OUTFLOWS)', 'পরিশোধ (ব্যয়)')}</span>
                  <span>{tx(language, 'AMOUNT (₹)', 'টাকা (₹)')}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                      <tr>
                        <th className="px-3.5 py-2 font-bold">{tx(language, 'Expense Category / Payment Details', 'ব্যয়ের খাত / পরিশোধের বিবরণ')}</th>
                        <th className="px-3.5 py-2 font-bold text-right whitespace-nowrap">{tx(language, 'Amount', 'টাকা')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E1D4]">
                      {yearlyPaymentRows.map((row, idx) => (
                        <tr key={row.expenseId || idx} className="hover:bg-neutral-50">
                          <td className="px-3.5 py-2 align-top">
                            <div className="font-semibold text-[#536B4D] leading-snug">
                              {row.expenseCategory}
                            </div>
                            <div className="text-[11px] text-gray-500 leading-snug mt-0.5">
                              {formatMonthlyPaymentDescription(row)}
                            </div>
                          </td>
                          <td className="px-3.5 py-2 text-right font-semibold whitespace-nowrap align-top">
                            {formatINR(row.paymentAmount)}
                          </td>
                        </tr>
                      ))}
                      {yearlyPaymentRows.length === 0 && (
                        <tr>
                          <td colSpan={2} className="px-3.5 py-4 text-center text-gray-400 italic">
                            {tx(language, `No paid expenses disbursed in ${fySummary.fyName || activeFYRange.fyName}.`, `${fySummary.fyName || activeFYRange.fyName}-এ কোনো পরিশোধিত ব্যয় নেই।`)}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 py-2.5 bg-emerald-50/60 border-t border-[#E8E1D4] flex justify-between text-xs font-bold text-emerald-800">
                  <span>{tx(language, 'By Closing Fund Balance (c/d):', 'সমাপনী তহবিল ব্যালেন্স (c/d):')}</span>
                  <span>{formatINR(yearlyClosingBalance)}</span>
                </div>
              </div>
              <div className="bg-[#F7F4EC] px-4 py-3 border-t border-[#E8E1D4] flex justify-between items-center text-xs font-bold">
                <span>{tx(language, 'Total Outflows + Closing:', 'মোট পরিশোধ + সমাপনী:')}</span>
                <span className="text-sm text-[#C97958]">{formatINR(roundMoney(totalYearOutflow + yearlyClosingBalance))}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 3: PROPERTY-WISE OUTSTANDING */}
      {activeReport === 'property_due' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {tx(language, 'Property-wise Outstanding Ledger', 'ফ্ল্যাটভিত্তিক বকেয়া খতিয়ান')}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(language, `Live status across ${propertyDues.length} community units`, `${propertyDues.length}টি ইউনিটের লাইভ অবস্থা`)} • {tx(language, 'Pending:', 'বকেয়া:')} {propertyDues.filter((p) => p.totalDue > 0).length} • {tx(language, 'Total Due:', 'মোট বকেয়া:')}{' '}
                <strong className="text-red-700">
                  {formatINR(propertyDues.reduce((s, p) => s + p.totalDue, 0))}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 no-print">
              <input
                type="text"
                value={propertySearch}
                onChange={(e) => setPropertySearch(e.target.value)}
                placeholder={tx(language, 'Search flat or owner…', 'ফ্ল্যাট বা মালিক খুঁজুন…')}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={propertyFilter}
                onChange={(e) => setPropertyFilter(e.target.value as 'all' | 'pending' | 'clear')}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold"
              >
                <option value="all">{tx(language, `All Flats (${propertyDues.length})`, `সকল ফ্ল্যাট (${propertyDues.length})`)}</option>
                <option value="pending">{tx(language, `Pending Dues (${propertyDues.filter((p) => p.totalDue > 0).length})`, `বকেয়া রয়েছে (${propertyDues.filter((p) => p.totalDue > 0).length})`)}</option>
                <option value="clear">{tx(language, `Cleared (${propertyDues.filter((p) => p.totalDue === 0).length})`, `পরিশোধিত (${propertyDues.filter((p) => p.totalDue === 0).length})`)}</option>
              </select>
              <button
                onClick={() => {
                  const rows = [
                    ['PropertyID', 'Flat_No', 'Block_Tower', 'Owner_Name', 'Invoices', 'Due_Month', 'Total_Billed', 'Total_Paid', 'Outstanding_Due', 'Status'],
                    ...filteredPropertyDues.map((p) => [
                      p.propertyId,
                      p.flatNo,
                      p.tower,
                      p.ownerName,
                      String(p.invoiceCount),
                      formatDueMonthsLabel(p.dueMonths, 'en'),
                      p.totalBilled.toFixed(2),
                      p.totalPaid.toFixed(2),
                      p.totalDue.toFixed(2),
                      p.status,
                    ]),
                  ];
                  handleExportCSV('Property_Outstanding_Ledger', rows);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> {tx(language, 'Export CSV', 'CSV ডাউনলোড')} ({filteredPropertyDues.length})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Flat No', 'ফ্ল্যাট নং')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Block / Tower', 'ব্লক / টাওয়ার')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Owner Name', 'মালিকের নাম')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Invoices', 'বিল সংখ্যা')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Due Month', 'বকেয়া মাস')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Billed (₹)', 'মোট বিল (₹)')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Paid (₹)', 'পরিশোধিত (₹)')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Outstanding (₹)', 'বকেয়া (₹)')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{tx(language, 'Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {filteredPropertyDues.map((item) => (
                  <tr key={item.propertyId} className="hover:bg-neutral-50 transition-colors">
                    <td className="px-4 py-3 font-bold text-sm text-[#29352D]">{item.flatNo}</td>
                    <td className="px-4 py-3 font-medium text-[#536B4D]">{item.tower || '—'}</td>
                    <td className="px-4 py-3 font-medium">{item.ownerName}</td>
                    <td className="px-4 py-3 text-right">{item.invoiceCount}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap font-medium text-gray-700">{formatDueMonthsLabel(item.dueMonths, language)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(item.totalBilled)}</td>
                    <td className="px-4 py-3 text-right text-emerald-700">{formatINR(item.totalPaid)}</td>
                    <td className="px-4 py-3 text-right font-bold">
                      {item.totalDue > 0 ? (
                        <span className="text-red-700">{formatINR(item.totalDue)}</span>
                      ) : (
                        <span className="text-emerald-700">₹0.00 ({translateStatus('Clear', language)})</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          item.totalDue === 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {translateStatus(item.status, language)}
                      </span>
                    </td>
                  </tr>
                ))}
                {filteredPropertyDues.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-gray-500">
                      {serverReportLoading
                        ? tx(language, 'Loading property outstanding records…', 'ফ্ল্যাটভিত্তিক বকেয়া রেকর্ড লোড হচ্ছে…')
                        : tx(language, 'No matching property records found.', 'কোনো মিল থাকা ফ্ল্যাট রেকর্ড পাওয়া যায়নি।')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 4: EXPENSE SUMMARY */}
      {activeReport === 'expense_summary' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {tx(language, 'Category-wise Expense Summary', 'খাতভিত্তিক ব্যয় সারাংশ')}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(language, `Paid vouchers for ${monthPeriodLabel}`, `${monthPeriodLabel} সময়কালের পরিশোধিত ভাউচার`)} • {tx(language, 'Total Paid:', 'মোট পরিশোধিত:')}{' '}
                <strong className="text-[#C97958]">
                  {formatINR(expenseCategoriesData.reduce((s: number, r: any) => s + toReportAmount(r.Total), 0))}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 no-print">
              <select
                aria-label={tx(language, 'Financial Year', 'অর্থবছর (FY)')}
                value={activeFyOption?.fyId || ''}
                onChange={(e) => handleFyChange(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-bold text-[#29352D] cursor-pointer"
              >
                {fyOptions.map((fy) => (
                  <option key={fy.fyId} value={fy.fyId}>
                    {tx(language, `FY ${fy.label}`, `অর্থবছর ${fy.label}`)}{fy.isCurrent ? tx(language, ' (Current)', ' (চলতি)') : ''}
                  </option>
                ))}
              </select>

              <select
                aria-label={tx(language, 'Report Month', 'রিপোর্টের মাস')}
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-bold text-[#29352D] cursor-pointer"
              >
                {fyMonthOptions.map((m) => (
                  <option key={m.yearMonth} value={m.yearMonth}>
                    {language === 'bn' ? m.bnLabel : m.label}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  const rows = [
                    ['Expense_Category', 'Paid_Vouchers', 'Total_Paid'],
                    ...expenseCategoriesData.map((r: any) => [
                      String(r.Category || ''),
                      String(r.Count || 0),
                      toReportAmount(r.Total).toFixed(2),
                    ]),
                  ];
                  handleExportCSV(`Expense_Summary_${formatMonthYearDisplay(selectedMonth)}`, rows);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> {tx(language, 'Export CSV', 'CSV ডাউনলোড')}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Expense Category', 'ব্যয়ের খাত')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Paid Vouchers', 'পরিশোধিত ভাউচার')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Total Paid (₹)', 'মোট পরিশোধিত (₹)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {expenseCategoriesData.map((r: any) => (
                  <tr key={r.Category} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-semibold text-[#29352D]">{r.Category}</td>
                    <td className="px-4 py-3 text-right">{r.Count}</td>
                    <td className="px-4 py-3 text-right font-bold text-[#C97958]">{formatINR(r.Total)}</td>
                  </tr>
                ))}
                {expenseCategoriesData.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center text-gray-500">
                      {tx(language, `No paid expenses recorded for ${formatMonthYearDisplay(selectedMonth)}.`, `${formatMonthYearDisplay(selectedMonth)}-এর জন্য কোনো পরিশোধিত ব্যয় রেকর্ড নেই।`)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 5: OWNER-WISE OUTSTANDING */}
      {activeReport === 'owner_due' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-[#E8E1D4] bg-[#F7F4EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {tx(language, 'Owner-wise Outstanding Ledger', 'মালিকভিত্তিক বকেয়া খতিয়ান')}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(language, 'Owners with pending dues:', 'বকেয়া থাকা মালিক সংখ্যা:')} {ownerDues.length} • {tx(language, 'Total Outstanding:', 'মোট বকেয়া:')}{' '}
                <strong className="text-red-700">
                  {formatINR(ownerDues.reduce((s: number, r: any) => s + toReportAmount(r.Outstanding), 0))}
                </strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 no-print">
              <select
                aria-label={tx(language, 'Filter by Financial Year', 'অর্থবর্ষ অনুযায়ী ফিল্টার')}
                value={ownerDueFyId}
                onChange={(e) => setOwnerDueFyId(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold text-[#29352D]"
              >
                <option value="ALL">
                  {tx(language, 'All Financial Years (Cumulative)', 'সকল অর্থবর্ষ (ক্রমপুঞ্জিত)')}
                </option>
                {fyOptions.map((fy) => (
                  <option key={fy.fyId} value={fy.fyId}>
                    FY {fy.label}
                  </option>
                ))}
              </select>
              <select
                aria-label={tx(language, 'Filter by Owner', 'মালিক অনুযায়ী ফিল্টার')}
                value={ownerDueOwnerFilter}
                onChange={(e) => setOwnerDueOwnerFilter(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-white px-3 py-1.5 text-xs font-semibold text-[#29352D] max-w-[240px]"
              >
                <option value="all">{tx(language, 'All Owners', 'সকল মালিক')}</option>
                {ownerDueOwnerOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowOwnerStatementPrintModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#162D4C] text-white text-xs font-bold hover:bg-[#0F1F36] cursor-pointer shadow-2xs"
              >
                <ImageIcon className="h-3.5 w-3.5" /> Print View / Save as Image
              </button>
              <button
                onClick={() => {
                  const rows = [
                    ['OwnerID', 'Owner_Name', 'Flats', 'Invoices', 'Due_Month', 'Total_Billed', 'Total_Paid', 'Outstanding'],
                    ...ownerDues.map((r: any) => [
                      String(r.OwnerID || ''),
                      String(r.Owner_Name || ''),
                      String(r.Flat_Numbers || ''),
                      String(r.Invoice_Count || 0),
                      formatDueMonthsLabel(r.Due_Months, 'en'),
                      toReportAmount(r.Total_Billed).toFixed(2),
                      toReportAmount(r.Total_Paid).toFixed(2),
                      toReportAmount(r.Outstanding).toFixed(2),
                    ]),
                  ];
                  handleExportCSV('Owner_Outstanding_Ledger', rows);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] no-print cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> {tx(language, 'Export CSV', 'CSV ডাউনলোড')}
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#536B4D] text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Owner ID', 'মালিক আইডি')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Owner Name', 'মালিকের নাম')}</th>
                  <th className="px-4 py-3 font-semibold">{tx(language, 'Flats', 'ফ্ল্যাটসমূহ')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Invoices', 'বিল সংখ্যা')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Due Month', 'বকেয়া মাস')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Billed (₹)', 'মোট বিল (₹)')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Paid (₹)', 'পরিশোধিত (₹)')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{tx(language, 'Outstanding (₹)', 'বকেয়া (₹)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E1D4]">
                {ownerDues.map((r: any, idx: number) => (
                  <tr key={`${r.OwnerID}-${idx}`} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-mono text-gray-600">{r.OwnerID || '—'}</td>
                    <td className="px-4 py-3 font-bold text-[#29352D]">{r.Owner_Name || 'Registered Owner'}</td>
                    <td className="px-4 py-3">{r.Flat_Numbers || `${r.Property_Count || 0} unit(s)`}</td>
                    <td className="px-4 py-3 text-right">{r.Invoice_Count || 0}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap font-medium text-gray-700">{formatDueMonthsLabel(r.Due_Months, language)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(r.Total_Billed)}</td>
                    <td className="px-4 py-3 text-right text-emerald-700">{formatINR(r.Total_Paid)}</td>
                    <td className="px-4 py-3 text-right font-bold text-red-700">{formatINR(r.Outstanding)}</td>
                  </tr>
                ))}
                {ownerDues.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-gray-500">
                      {serverReportLoading
                        ? tx(language, 'Loading owner-wise outstanding ledger…', 'মালিকভিত্তিক বকেয়া খতিয়ান লোড হচ্ছে…')
                        : tx(language, 'No owner-wise outstanding dues found.', 'মালিকভিত্তিক কোনো বকেয়া পাওয়া যায়নি।')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REPORT 6: OWNERSHIP-WISE OUTSTANDING MAINTENANCE (BY FLOOR & OWNERSHIP_ID) */}
      {activeReport === 'ownership_due' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-3">
            <div>
              <h3 className="font-bold text-[#29352D] text-sm">
                {t.navOwnershipOutstanding}
              </h3>
              <p className="text-xs text-gray-500">
                {tx(
                  language,
                  'Segregated by Purpose · Grouped by Floor (Floor No.) & Ownership_ID • Paid checked from Bill Wise Details (Invoice & Owner wise)',
                  'উদ্দেশ্য অনুযায়ী বিভক্ত · ফ্লোর (Floor No.) ও Ownership_ID অনুসারে বিন্যস্ত • Bill Wise Details থেকে পরিশোধ যাচাইকৃত'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 no-print">
              <select
                aria-label={tx(language, 'Filter by Purpose', 'উদ্দেশ্য অনুযায়ী ফিল্টার')}
                value={selectedOwnershipPurpose}
                onChange={(e) => setSelectedOwnershipPurpose(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
              >
                <option value="all">{tx(language, `All Purposes (${ownershipPurposeGroups.length})`, `সকল খাত (${ownershipPurposeGroups.length})`)}</option>
                {ownershipPurposeGroups.map((g) => (
                  <option key={g.purposeKey} value={g.purposeKey}>
                    {g.purposeLabel} ({g.ownershipCount})
                  </option>
                ))}
              </select>

              <select
                aria-label={tx(language, 'Filter by Floor', 'ফ্লোর অনুযায়ী ফিল্টার')}
                value={selectedOwnershipFloor}
                onChange={(e) => setSelectedOwnershipFloor(e.target.value)}
                className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D]"
              >
                <option value="all">{tx(language, `All Floors (${ownershipFloorGroups.length})`, `সকল ফ্লোর (${ownershipFloorGroups.length})`)}</option>
                {ownershipFloorGroups.map((g) => (
                  <option key={g.floorKey} value={g.floorKey}>
                    {g.floorLabel} ({g.ownershipCount})
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setOwnershipViewMode('by_floor')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    ownershipViewMode === 'by_floor'
                      ? 'bg-white text-[#536B4D] shadow-2xs font-bold'
                      : 'text-[#29352D]/70 hover:text-[#29352D]'
                  }`}
                >
                  {tx(language, 'By Purpose & Floor', 'খাত ও ফ্লোর অনুযায়ী')}
                </button>
                <button
                  type="button"
                  onClick={() => setOwnershipViewMode('flat_list')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    ownershipViewMode === 'flat_list'
                      ? 'bg-white text-[#536B4D] shadow-2xs font-bold'
                      : 'text-[#29352D]/70 hover:text-[#29352D]'
                  }`}
                >
                  {tx(language, 'All Ownerships', 'সকল মালিকানা')}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  flushSync(() => {
                    setShowOwnershipPrintModal(true);
                  });
                  window.print();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E8E1D4] bg-white text-[#29352D] text-xs font-bold hover:bg-[#F7F4EC] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5 text-[#536B4D]" /> {tx(language, 'Print/Download PDF', 'প্রিন্ট / PDF ডাউনলোড')}
              </button>
              <button
                onClick={() => {
                  const rows = [
                    ['Purpose', 'Floor_No', 'Ownership_ID', 'Flat_No', 'Owner_Name', 'Start_Date', 'End_Date', 'Status', 'Invoices', 'Due_Month', 'Billed', 'Allocated_Paid', 'Outstanding', 'Link_Status'],
                    ...filteredOwnershipRows.map((r: any) => [
                      normalizePurposeLabel(r.Purpose),
                      getFloorMeta(r.Floor_No).floorLabel,
                      String(r.Ownership_ID || ''),
                      String(r.Flat_No || ''),
                      String(r.Owner_Name || r.OwnerID || ''),
                      formatDateDisplay(r.Ownership_Start_Date, '—'),
                      formatDateDisplay(r.Ownership_End_Date, 'Current'),
                      String(r.Ownership_Status || ''),
                      String(r.Invoice_Count || 0),
                      formatDueMonthsLabel(r.Due_Months, 'en'),
                      toReportAmount(r.Total_Billed).toFixed(2),
                      toReportAmount(r.Total_Paid).toFixed(2),
                      toReportAmount(r.Outstanding).toFixed(2),
                      String(r.Data_Link_Status || ''),
                    ]),
                  ];
                  handleExportCSV('Ownership_Outstanding_By_Purpose_And_Floor', rows);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#536B4D] text-white text-xs font-bold hover:bg-[#3F523A] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" /> {tx(language, 'Export CSV', 'CSV ডাউনলোড')} ({filteredOwnershipRows.length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-3.5">
              <span className="text-gray-600">{tx(language, 'Purposes / Floors', 'খাত / ফ্লোর')}</span>
              <strong className="block text-lg text-[#29352D] mt-1">
                {ownershipPurposeGroups.length} / {ownershipFloorGroups.length}
              </strong>
            </div>
            <div className="rounded-xl bg-[#F7F4EC] border border-[#E8E1D4] p-3.5">
              <span className="text-gray-600">{tx(language, 'Ownership Records with Dues', 'বকেয়াসহ মালিকানা রেকর্ড')}</span>
              <strong className="block text-lg text-[#29352D] mt-1">
                {activeOwnershipPurposeGroup
                  ? activeOwnershipPurposeGroup.ownershipCount
                  : Number(ownershipDuesSummary?.ownershipCount || 0)}
              </strong>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
              <span className="text-emerald-800">{tx(language, 'Allocated Paid (Bill Wise Details)', 'সমন্বিত পরিশোধ (Bill Wise Details)')}</span>
              <strong className="block text-lg text-emerald-800 mt-1">{formatINR(ownershipTotalAllocatedPaid)}</strong>
            </div>
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5">
              <span className="text-red-800">{tx(language, 'Total Outstanding', 'মোট বকেয়া')}</span>
              <strong className="block text-lg text-red-700 mt-1">
                {formatINR(
                  activeOwnershipPurposeGroup
                    ? activeOwnershipPurposeGroup.totalOutstanding
                    : ownershipDuesSummary?.totalOutstanding
                )}
              </strong>
            </div>
          </div>

          {Number(ownershipDuesSummary?.unlinkedInvoiceCount || 0) > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900">
              {tx(language, 'Unlinked Legacy Invoices:', 'সংযোগবিহীন পুরনো ইনভয়েস:')} <strong>{Number(ownershipDuesSummary?.unlinkedInvoiceCount || 0)}</strong> {tx(language, 'invoice(s) have no Ownership_ID linked.', 'টি ইনভয়েসে কোনো Ownership_ID সংযুক্ত নেই।')}
            </div>
          )}

          {/* Purpose-wise Summary Strip */}
          {ownershipPurposeGroups.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#536B4D]">
                  {tx(language, 'Purpose-wise Summary', 'উদ্দেশ্যভিত্তিক বকেয়া সারসংক্ষেপ')}
                </span>
                {selectedOwnershipPurpose !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedOwnershipPurpose('all')}
                    className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer no-print"
                  >
                    {tx(language, 'Show All Purposes', 'সকল খাত দেখুন')}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {ownershipPurposeGroups.map((pGrp) => {
                  const isSelected = selectedOwnershipPurpose === pGrp.purposeKey;
                  return (
                    <button
                      key={pGrp.purposeKey}
                      type="button"
                      onClick={() =>
                        setSelectedOwnershipPurpose((cur) => (cur === pGrp.purposeKey ? 'all' : pGrp.purposeKey))
                      }
                      className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#536B4D] bg-[#536B4D]/10'
                          : 'border-[#E8E1D4] bg-[#F7F4EC]/60 hover:bg-[#F7F4EC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-[#29352D] truncate">{pGrp.purposeLabel}</span>
                        <span className="text-[10px] font-semibold text-gray-500 shrink-0">
                          {tx(language, `${pGrp.ownershipCount} unit${pGrp.ownershipCount === 1 ? '' : 's'}`, `${pGrp.ownershipCount}টি ইউনিট`)}
                        </span>
                      </div>
                      <strong className="block text-sm text-red-700 mt-1">{formatINR(pGrp.totalOutstanding)}</strong>
                      <span className="block text-[10px] text-emerald-700 mt-0.5">
                        {tx(language, `Paid: ${formatINR(pGrp.totalPaid)} · Pending Inv: ${pGrp.pendingInvoiceCount}`, `পরিশোধ: ${formatINR(pGrp.totalPaid)} · বকেয়া বিল: ${pGrp.pendingInvoiceCount}`)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Floor-wise Summary Strip (Single-row style matching Purpose Summary, Outstanding Amount only) */}
          {ownershipFloorGroups.length > 0 && (
            <div data-testid="ownership-report-floor-summary" className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#536B4D]">
                  {tx(language, 'Floor-wise Summary', 'ফ্লোরভিত্তিক বকেয়া সারসংক্ষেপ')}
                  {activeOwnershipPurposeGroup ? ` (${activeOwnershipPurposeGroup.purposeLabel})` : ''}
                </span>
                {selectedOwnershipFloor !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedOwnershipFloor('all')}
                    className="text-xs font-semibold text-[#536B4D] hover:underline cursor-pointer no-print"
                  >
                    {tx(language, 'Show All Floors', 'সকল ফ্লোর দেখুন')}
                  </button>
                )}
              </div>
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/50 p-2.5 flex flex-wrap items-center gap-2 text-xs">
                {ownershipFloorGroups.map((grp) => {
                  const isSelected = selectedOwnershipFloor === grp.floorKey;
                  return (
                    <button
                      key={grp.floorKey}
                      type="button"
                      onClick={() =>
                        setSelectedOwnershipFloor((cur) => (cur === grp.floorKey ? 'all' : grp.floorKey))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#536B4D] bg-[#536B4D]/10 ring-1 ring-[#536B4D]'
                          : 'border-[#E8E1D4] bg-white hover:bg-[#F7F4EC]'
                      }`}
                    >
                      <span className="font-bold text-[#29352D]">{grp.floorLabel}:</span>
                      <strong className="text-sm text-red-700">{formatINR(grp.totalOutstanding)}</strong>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Segregated by Purpose & Grouped by Floor Display */}
          {ownershipViewMode === 'by_floor' && (
            <div className="space-y-6">
              {filteredOwnershipPurposeSections.map((pSec) => (
                <div key={pSec.purposeKey} className="rounded-2xl border-2 border-[#536B4D]/35 bg-[#F7F4EC]/25 p-3 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E1D4] pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-[#536B4D] px-2.5 py-1 text-xs font-bold text-white">
                        {tx(language, 'Purpose:', 'খাত:')} {pSec.purposeLabel}
                      </span>
                      <span className="text-xs font-semibold text-gray-600">
                        {tx(
                          language,
                          `${pSec.ownershipCount} ownership${pSec.ownershipCount === 1 ? '' : 's'} · ${pSec.floorGroups.length} floor${pSec.floorGroups.length === 1 ? '' : 's'}`,
                          `${pSec.ownershipCount}টি মালিকানা · ${pSec.floorGroups.length}টি ফ্লোর`
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="text-gray-600">{tx(language, 'Billed:', 'মোট বিল:')} <strong className="text-[#29352D]">{formatINR(pSec.totalBilled)}</strong></span>
                      <span className="text-emerald-700">{tx(language, 'Paid:', 'পরিশোধিত:')} <strong>{formatINR(pSec.totalPaid)}</strong></span>
                      <span className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-0.5 text-red-700 font-bold">
                        {tx(language, 'Purpose Due:', 'খাতভিত্তিক বকেয়া:')} {formatINR(pSec.totalOutstanding)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {pSec.floorGroups.map((grp) => (
                      <div key={`${pSec.purposeKey}-${grp.floorKey}`} className="overflow-hidden rounded-xl border border-[#E8E1D4] bg-white">
                        <div className="bg-[#536B4D] text-white px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm">{grp.floorLabel}</span>
                            <span className="rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-semibold">
                              {tx(language, `${grp.ownershipCount} ownership${grp.ownershipCount === 1 ? '' : 's'}`, `${grp.ownershipCount}টি মালিকানা`)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-4 text-[11px]">
                            <span>{tx(language, 'Billed:', 'বিল:')} <strong>{formatINR(grp.totalBilled)}</strong></span>
                            <span>{tx(language, 'Paid (Allocated):', 'পরিশোধিত (সমন্বিত):')} <strong>{formatINR(grp.totalPaid)}</strong></span>
                            <span className="rounded-md bg-white px-2 py-0.5 text-red-700 font-bold">
                              {tx(language, 'Floor Due:', 'ফ্লোর বকেয়া:')} {formatINR(grp.totalOutstanding)}
                            </span>
                          </div>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-[#F7F4EC] text-[#29352D] border-b border-[#E8E1D4]">
                              <tr>
                                <th className="p-3 font-bold">{tx(language, 'Ownership ID', 'মালিকানা আইডি')}</th>
                                <th className="p-3 font-bold">{tx(language, 'Flat No.', 'ফ্ল্যাট নং')}</th>
                                <th className="p-3 font-bold">{tx(language, 'Owner', 'মালিক')}</th>
                                <th className="p-3 font-bold">{tx(language, 'Ownership Period', 'মালিকানা সময়কাল')}</th>
                                <th className="p-3 font-bold">{tx(language, 'Status', 'অবস্থা')}</th>
                                <th className="p-3 font-bold text-right">{tx(language, 'Invoices', 'বিল সংখ্যা')}</th>
                                <th className="p-3 font-bold text-right">{tx(language, 'Due Month', 'বকেয়া মাস')}</th>
                                <th className="p-3 font-bold text-right">{tx(language, 'Billed', 'বিল')}</th>
                                <th className="p-3 font-bold text-right">{tx(language, 'Paid (Allocated)', 'পরিশোধিত (সমন্বিত)')}</th>
                                <th className="p-3 font-bold text-right text-red-700">{tx(language, 'Outstanding', 'বকেয়া')}</th>
                                <th className="p-3 font-bold">{tx(language, 'Link', 'সংযোগ')}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E8E1D4]">
                              {grp.rows.map((r: any, i: number) => (
                                <tr key={`${pSec.purposeKey}-${r.Ownership_ID}-${r.PropertyID}-${i}`} className="hover:bg-neutral-50">
                                  <td className="p-3 font-mono">{r.Ownership_ID}</td>
                                  <td className="p-3">
                                    <span className="font-bold text-[#536B4D]">{r.Flat_No || '—'}</span>
                                  </td>
                                  <td className="p-3 font-bold text-[#29352D]">{r.Owner_Name || r.OwnerID || '—'}</td>
                                  <td className="p-3 whitespace-nowrap">
                                    {formatDateDisplay(r.Ownership_Start_Date, '—')} {tx(language, 'to', 'থেকে')} {formatDateDisplay(r.Ownership_End_Date, translateStatus('Current', language))}
                                  </td>
                                  <td className="p-3">{translateStatus(r.Ownership_Status, language)}</td>
                                  <td className="p-3 text-right">{r.Invoice_Count}</td>
                                  <td className="p-3 text-right whitespace-nowrap font-medium text-gray-700">{formatDueMonthsLabel(r.Due_Months, language)}</td>
                                  <td className="p-3 text-right">{formatINR(r.Total_Billed)}</td>
                                  <td className="p-3 text-right text-emerald-700">{formatINR(r.Total_Paid)}</td>
                                  <td className="p-3 text-right font-semibold text-red-700">{formatINR(r.Outstanding)}</td>
                                  <td className="p-3">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                        r.Data_Link_Status === 'Linked' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                      }`}
                                    >
                                      {r.Data_Link_Status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot className="bg-[#F7F4EC]/80 border-t border-[#E8E1D4] font-bold text-[#29352D]">
                              <tr>
                                <td colSpan={5} className="p-3">{grp.floorLabel} {tx(language, 'Subtotal', 'উপমোট')}</td>
                                <td className="p-3 text-right">{grp.invoiceCount}</td>
                                <td className="p-3"></td>
                                <td className="p-3 text-right">{formatINR(grp.totalBilled)}</td>
                                <td className="p-3 text-right text-emerald-700">{formatINR(grp.totalPaid)}</td>
                                <td className="p-3 text-right text-red-700">{formatINR(grp.totalOutstanding)}</td>
                                <td className="p-3"></td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {filteredOwnershipPurposeSections.length === 0 && (
                <div className="rounded-xl border border-[#E8E1D4] p-6 text-center text-xs text-gray-500">
                  {serverReportLoading
                    ? tx(language, 'Loading ownership-wise outstanding report…', 'মালিকানাভিত্তিক বকেয়া রিপোর্ট লোড হচ্ছে…')
                    : tx(language, 'No outstanding ownership dues found.', 'কোনো মালিকানাভিত্তিক বকেয়া পাওয়া যায়নি।')}
                </div>
              )}
            </div>
          )}

          {/* Flat List Display (All Ownerships with Purpose & Floor Columns) */}
          {ownershipViewMode === 'flat_list' && (
            <div className="overflow-x-auto rounded-xl border border-[#E8E1D4]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="p-3">{tx(language, 'Purpose', 'খাত')}</th>
                    <th className="p-3">{tx(language, 'Floor', 'ফ্লোর')}</th>
                    <th className="p-3">{tx(language, 'Ownership ID', 'মালিকানা আইডি')}</th>
                    <th className="p-3">{tx(language, 'Flat No.', 'ফ্ল্যাট নং')}</th>
                    <th className="p-3">{tx(language, 'Owner', 'মালিক')}</th>
                    <th className="p-3">{tx(language, 'Ownership Period', 'মালিকানা সময়কাল')}</th>
                    <th className="p-3">{tx(language, 'Status', 'অবস্থা')}</th>
                    <th className="p-3 text-right">{tx(language, 'Invoices', 'বিল সংখ্যা')}</th>
                    <th className="p-3 text-right">{tx(language, 'Due Month', 'বকেয়া মাস')}</th>
                    <th className="p-3 text-right">{tx(language, 'Billed', 'বিল')}</th>
                    <th className="p-3 text-right">{tx(language, 'Paid (Allocated)', 'পরিশোধিত (সমন্বিত)')}</th>
                    <th className="p-3 text-right">{tx(language, 'Outstanding', 'বকেয়া')}</th>
                    <th className="p-3">{tx(language, 'Link', 'সংযোগ')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {filteredOwnershipRows.map((r: any, i: number) => (
                    <tr key={`${r.Purpose || ''}-${r.Ownership_ID}-${r.PropertyID}-${i}`} className="hover:bg-neutral-50">
                      <td className="p-3 font-semibold text-[#536B4D]">{normalizePurposeLabel(r.Purpose)}</td>
                      <td className="p-3 font-semibold text-[#29352D]">{getFloorMeta(r.Floor_No).floorLabel}</td>
                      <td className="p-3 font-mono">{r.Ownership_ID}</td>
                      <td className="p-3">
                        <span className="font-bold">{r.Flat_No || '—'}</span>
                      </td>
                      <td className="p-3 font-bold text-[#29352D]">{r.Owner_Name || r.OwnerID || '—'}</td>
                      <td className="p-3 whitespace-nowrap">
                        {formatDateDisplay(r.Ownership_Start_Date, '—')} {tx(language, 'to', 'থেকে')} {formatDateDisplay(r.Ownership_End_Date, translateStatus('Current', language))}
                      </td>
                      <td className="p-3">{translateStatus(r.Ownership_Status, language)}</td>
                      <td className="p-3 text-right">{r.Invoice_Count}</td>
                      <td className="p-3 text-right whitespace-nowrap font-medium text-gray-700">{formatDueMonthsLabel(r.Due_Months, language)}</td>
                      <td className="p-3 text-right">{formatINR(r.Total_Billed)}</td>
                      <td className="p-3 text-right text-emerald-700">{formatINR(r.Total_Paid)}</td>
                      <td className="p-3 text-right font-semibold text-red-700">{formatINR(r.Outstanding)}</td>
                      <td className="p-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.Data_Link_Status === 'Linked' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {r.Data_Link_Status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredOwnershipRows.length === 0 && (
                    <tr>
                      <td colSpan={13} className="p-6 text-center text-gray-500">
                        {serverReportLoading
                          ? tx(language, 'Loading ownership-wise outstanding report…', 'মালিকানাভিত্তিক বকেয়া রিপোর্ট লোড হচ্ছে…')
                          : tx(language, 'No outstanding ownership dues found.', 'কোনো মালিকানাভিত্তিক বকেয়া পাওয়া যায়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11px] text-amber-700">
            {tx(
              language,
              'Outstanding is segregated by Purpose, grouped by Floor (Floor No.) and Ownership_ID, calculated by summing Allocated_Amount from Bill Wise Details (Invoice & Owner wise) and deducting from Invoice Register Net_Charge_Amount.',
              'বকেয়া খাত অনুযায়ী বিভক্ত এবং ফ্লোর (Floor No.) ও Ownership_ID অনুসারে বিন্যস্ত; Bill Wise Details থেকে Allocated_Amount যোগ করে Invoice Register-এর Net_Charge_Amount থেকে বিয়োগ করে হিসাব করা হয়েছে।'
            )}
          </p>
        </div>
      )}

      {/* REPORT 7: YEAR-END CLOSING */}
      {activeReport === 'year_end' && <YearEndClosingWorkflow />}

      {/* REPORT 8: ACCRUAL BALANCE SHEET DISCLOSURE (SECTION 5 NOTE & SECTION 13) */}
      {activeReport === 'balancesheet' && (
        <div className="rounded-2xl border border-[#E8E1D4] bg-white p-6 shadow-2xs space-y-6">
          <div className="border-b border-[#E8E1D4] pb-4">
            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold bg-[#C97958]/10 text-[#C97958] uppercase">
              {tx(language, 'Financial Architecture Compliance', 'আর্থিক কাঠামো অনুসরণ')}
            </span>
            <h2 className="text-lg font-bold text-[#29352D] mt-1">
              {tx(language, 'Statutory Balance Sheet Disclosure', 'বিধিবদ্ধ ব্যালেন্স শিট তথ্য ও অ্যাকাউন্টিং পদ্ধতি')}
            </h2>
            <p className="text-xs text-gray-500">
              {tx(language, 'Mandatory disclosure in compliance with Section 5 (Table U Note) & Section 13', 'সেকশন ৫ (টেবিল U নোট) এবং সেকশন ১৩ অনুযায়ী বাধ্যতামূলক প্রকাশ')}
            </p>
          </div>

          {/* Explicit Accounting Basis Banner */}
          <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2 leading-relaxed">
            <div className="flex items-center gap-2 font-bold text-sm text-amber-950">
              <Info className="h-5 w-5 text-amber-700" />
              {tx(language, 'Accounting Basis Notice:', 'হিসাব পদ্ধতি সংক্রান্ত বিজ্ঞপ্তি:')}
            </div>
            <p>
              {tx(
                language,
                'A true accrual-based Balance Sheet requires double-entry General Journal Vouchers, Journal Details, Depreciation Schedules, and Prepaid Expense amortization. In strict compliance with the project guidelines:',
                'একটি প্রকৃত অ্যাক্রুয়াল-ভিত্তিক ব্যালেন্স শিটের জন্য ডাবল-এন্ট্রি জেনারেল জার্নাল ভাউচার, জার্নাল ডিটেইলস, অবচয় তালিকা এবং প্রিপেইড ব্যয় সমন্বয় প্রয়োজন। প্রকল্প নির্দেশিকা অনুসারে:'
              )}
            </p>
            <p className="font-semibold italic">
              {tx(
                language,
                '"Do not show a falsely complete Balance Sheet using only cash receipts and payments. Clearly identify the accounting basis of every report. For Balance Sheet, do not invent missing journal entries, assets or liabilities."',
                '"শুধুমাত্র নগদ প্রাপ্তি ও পরিশোধ ব্যবহার করে অসম্পূর্ণ বা কৃত্রিম ব্যালেন্স শিট দেখানো যাবে না। প্রতিটি রিপোর্টের হিসাব পদ্ধতি স্পষ্টভাবে উল্লেখ করতে হবে এবং কোনো কাল্পনিক জার্নাল এন্ট্রি, সম্পদ বা দায় তৈরি করা যাবে না।"'
              )}
            </p>
            <p>
              {tx(
                language,
                'In Phase 1, ABAS SATHI maintains complete cash-basis Receipt & Payment books and provides the Account Head Master ledger balances below.',
                'প্রথম ধাপে ABAS SATHI সম্পূর্ণ নগদ-ভিত্তিক প্রাপ্তি ও পরিশোধ খতিয়ান সংরক্ষণ করে এবং নিচে অ্যাকাউন্ট হেড মাস্টার ব্যালেন্স প্রদর্শন করে।'
              )}
            </p>
          </div>

          <BalanceSheetWorkflow onReportLoaded={setBalanceSheetReport} />

          {/* Account Head Master Reference */}
          <div>
            <h3 className="font-bold text-sm text-[#29352D] mb-3">
              {tx(language, 'Account Head Master Opening Balance Reference (Sheet U)', 'অ্যাকাউন্ট হেড মাস্টার প্রারম্ভিক ব্যালেন্স তথ্য (Sheet U)')}
            </h3>
            <div className="rounded-xl border border-[#E8E1D4] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#536B4D] text-white">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">{tx(language, 'Account Code', 'হিসাব কোড')}</th>
                    <th className="px-4 py-2.5 font-semibold">{tx(language, 'Account Head Name', 'হিসাব খাতের নাম')}</th>
                    <th className="px-4 py-2.5 font-semibold">{tx(language, 'Type', 'ধরন')}</th>
                    <th className="px-4 py-2.5 font-semibold text-right">{tx(language, 'Balance (₹)', 'ব্যালেন্স (₹)')}</th>
                    <th className="px-4 py-2.5 font-semibold text-center">{tx(language, 'Dr / Cr', 'Dr / Cr')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E1D4]">
                  {effectiveAccountHeads.map((acc: any, idx: number) => (
                    <tr key={acc.Account_ID || acc.Account_Code || idx} className="hover:bg-neutral-50">
                      <td className="px-4 py-2.5 font-mono text-gray-500">{acc.Account_Code || '—'}</td>
                      <td className="px-4 py-2.5 font-bold text-[#29352D]">{acc.Account_Name || '—'}</td>
                      <td className="px-4 py-2.5 font-medium">{acc.Account_Type || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-bold text-[#29352D]">
                        {formatINR(acc.Opening_Balance)}
                      </td>
                      <td className="px-4 py-2.5 text-center font-bold text-[#536B4D]">{acc.Balance_Type || '—'}</td>
                    </tr>
                  ))}
                  {effectiveAccountHeads.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-gray-500">
                        {tx(language, 'No Account Head Master opening balances configured yet.', 'অ্যাকাউন্ট হেড মাস্টারে এখনও কোনো প্রারম্ভিক ব্যালেন্স নির্ধারিত হয়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <OwnershipOutstandingPrintModal
        isOpen={showOwnershipPrintModal}
        onClose={() => setShowOwnershipPrintModal(false)}
        floorGroups={filteredOwnershipFloorGroups}
        purposeGroups={ownershipPrintPurposeGroups}
        selectedPurposeLabel={activeOwnershipPurposeGroup?.purposeLabel || 'All Purposes'}
        totalOutstanding={
          selectedOwnershipFloor === 'all' && !activeOwnershipPurposeGroup
            ? toReportAmount(ownershipDuesSummary?.totalOutstanding)
            : filteredOwnershipPurposeSections.reduce((sum, s) => sum + toReportAmount(s.totalOutstanding), 0)
        }
        ownershipCount={
          selectedOwnershipFloor === 'all' && !activeOwnershipPurposeGroup
            ? Number(ownershipDuesSummary?.ownershipCount || filteredOwnershipRows.length)
            : new Set(filteredOwnershipRows.map((r: any) => String(r.Ownership_ID || ''))).size
        }
        unlinkedInvoiceCount={Number(ownershipDuesSummary?.unlinkedInvoiceCount || 0)}
        printedDate={(() => {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        })()}
        societyName={societySettings.societyName || translations.en.appName}
        societyAddress={societySettings.societyAddress}
        societyRegistrationNo={societySettings.societyRegistrationNo}
      />
      <MonthlyReceiptPaymentPrintModal
        isOpen={showMonthlyPrintModal}
        onClose={() => setShowMonthlyPrintModal(false)}
        societyName={societySettings.societyName || translations.en.appName}
        societyAddress={societySettings.societyAddress}
        societyRegistrationNo={societySettings.societyRegistrationNo}
        periodLabel={monthPeriodLabel}
        openingBalance={computedOpeningAtMonthStart}
        openingSource={openingBankSource}
        totalReceipts={totalMonthInflow}
        totalPayments={totalMonthOutflow}
        closingBalance={closingBank}
        receiptRows={monthlyReceiptRows}
        paymentRows={monthlyPaymentRows}
        printedDate={formatLocalDateKey()}
      />
      <MonthlyReceiptPaymentPrintModal
        isOpen={showYearlyPrintModal}
        onClose={() => setShowYearlyPrintModal(false)}
        societyName={societySettings.societyName || translations.en.appName}
        societyAddress={societySettings.societyAddress}
        societyRegistrationNo={societySettings.societyRegistrationNo}
        periodLabel={fyPeriodLabel}
        openingBalance={fyOpeningEffective}
        openingSource={fyOpeningSourceEffective}
        totalReceipts={totalYearInflow}
        totalPayments={totalYearOutflow}
        closingBalance={yearlyClosingBalance}
        receiptRows={yearlyReceiptRows}
        paymentRows={yearlyPaymentRows}
        printedDate={formatLocalDateKey()}
        statementTitle="Yearly Receipt and Payment Statement"
        badgeLabel="YEARLY RECEIPT AND PAYMENT STATEMENT"
        verificationLabel="End-of-Year Verification & Authorisation"
        fileNamePrefix={`Yearly_Receipt_Payment_Statement_${(fySummary.fyName || activeFYRange.fyName).replace(/\s+/g, '_')}`}
        testIdPrefix="yearly-statement"
        emptyReceiptsText={`No confirmed cash receipts recorded for ${fySummary.fyName || activeFYRange.fyName}.`}
        emptyPaymentsText={`No paid expenses disbursed for ${fySummary.fyName || activeFYRange.fyName}.`}
      />
      <OwnerOutstandingStatementPrintModal
        isOpen={showOwnerStatementPrintModal}
        onClose={() => setShowOwnerStatementPrintModal(false)}
        statementData={ownerStatementPrintData}
        fyLabel={
          ownerDueFyId === 'ALL'
            ? 'All Financial Years (Cumulative)'
            : `FY ${activeOwnerDueFyOption?.label || ownerDueFyId}`
        }
        printedDate={formatLocalDateKey()}
        societyName={societySettings.societyName || translations.en.appName}
        societyAddress={societySettings.societyAddress}
        societyRegistrationNo={societySettings.societyRegistrationNo}
      />
    </div>
  );
};
