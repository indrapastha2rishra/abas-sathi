/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  UserRole,
  UserMaster,
  PropertyMaster,
  OwnerMaster,
  OwnershipHistory,
  TenantMaster,
  RateMaster,
  RatePropertyMapping,
  InvoiceRegister,
  FundInflowRegister,
  BillWiseDetails,
  ExpenseRegister,
  ExpenseCategoryMaster,
  BankAccountMaster,
  ActivityRequestRegister,
  NoticeMaster,
  GalleryMaster,
  GalleryPhoto,
  PreventiveMaintenanceMaster,
  AuditLog,
  FinancialYearMaster,
  AccountHeadMaster,
  PropertyUtilityDetails,
  PaymentMode,
} from '../types/database';
import {
  extractLatestElectricityReadingsFromInvoices,
  normalizeAreaBasis,
  resolveRateUnitAmount,
  type ElectricityReadingSnapshot,
} from '../utils/invoiceGenerationHelpers';
import { normalizeCalculationMethod } from '../utils/calculations';

import { Language, translations } from '../utils/i18n';
import { authRequest, BackendRequestError, retryableRequest } from '../utils/authClient';
import { normalizeAuthRole } from '../utils/authValidation';
import { computeInvoiceOutstandingBills, roundMoney, toInvoiceAmount } from '../utils/invoiceOutstanding';
import { normalizeModuleRows } from '../utils/moduleRowNormalizer';
import { resolveInitialExpenseStatus, type EditableExpensePatch } from '../utils/expenseEditHelpers';
import { hasExpenseRegisterPermission, permissionGranted, moduleForTab, actionForTab, type PermissionAction, type RolePermissionRecord } from '../utils/permissions';
import {
  buildScopeKey,
  clearAllUserDataCaches,
  clearFundBalanceCache,
  invalidateScopedSnapshotModules,
  readCachedPermissions,
  readScopedSnapshot,
  writeCachedPermissions,
  writeScopedSnapshotModules,
} from '../utils/localDataCache';
import { matchesFinancialYearAndMonth } from '../utils/registerPeriodFilter';
import {
  filterResidentScopedRecords,
  type ActiveFinancialYearRef,
  type ResidentFinancialSummaryData,
  type ResidentOwnershipEditableFields,
} from '../utils/residentPortalHelpers';
import {
  buildPreviewScopeSegment,
  canSwitchToPreviewRole,
  resolveAdminResidentPreviewTarget,
} from '../utils/rolePreviewHelpers';
import { trackCriticalActivity } from '../utils/appUpdateManager';

export interface GoogleBackendConfig {
  spreadsheetId: string;
  driveFolderId: string;
  appsScriptWebAppUrl: string;
}

export interface SocietySettings {
  societyCode: string;
  societyName: string;
  societyAddress: string;
  societyRegistrationNo: string;
  societyPhone?: string;
  societyEmail?: string;
  societyLogo?: string;
}

const buildSocietySettings = (rawSoc: any = {}, fallback: Partial<SocietySettings> = {}): SocietySettings => ({
  societyCode: String(rawSoc?.societyCode ?? fallback.societyCode ?? '').trim(),
  societyName: String(rawSoc?.societyName ?? fallback.societyName ?? '').trim(),
  societyAddress: String(rawSoc?.societyAddress ?? fallback.societyAddress ?? '').trim(),
  societyRegistrationNo: String(rawSoc?.societyRegistrationNo ?? fallback.societyRegistrationNo ?? '').trim(),
  societyPhone: String(rawSoc?.societyPhone ?? fallback.societyPhone ?? '').trim(),
  societyEmail: String(rawSoc?.societyEmail ?? fallback.societyEmail ?? '').trim(),
  societyLogo: String(rawSoc?.societyLogo ?? fallback.societyLogo ?? '').trim(),
});

export interface DatabaseSyncProgress {
  active: boolean;
  phase: 'idle' | 'syncing' | 'completed' | 'error';
  percent: number;
  stage: 'verifying' | 'loading' | 'summary' | 'completed' | 'error';
  error?: string;
}

export interface ModulePeriodPageParams {
  module: 'invoices' | 'receipts' | 'expenses' | 'billWiseDetails';
  fyId?: string;
  fromDate?: string;
  toDate?: string;
  month?: number;
  status?: string;
  page?: number;
  limit?: number;
  sort?: 'asc' | 'desc';
  forceRefresh?: boolean;
}

export interface ModulePeriodPageResult<T = any> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// Row normalization lives in ../utils/moduleRowNormalizer so string IDs and flat numbers are never coerced to numbers.

interface AppContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: typeof translations['en'];

  // Current session & role
  currentUser: UserMaster;
  setCurrentUser: (user: UserMaster) => void;
  activeRole: UserRole;
  actualRole: UserRole;
  isResidentMode: boolean;
  isRolePreview: boolean;
  isAdminResidentPreview: boolean;
  previewPropertyId: string;
  setPreviewPropertyId: (propertyId: string) => void;
  toggleResidentMode: () => boolean;
  hasPermission: (moduleName: string, action?: PermissionAction) => boolean;
  canAccessTab: (tab: string) => boolean;
  rolePermissions: RolePermissionRecord[];
  permissionsReady: boolean;
  refreshRolePermissions: () => Promise<void>;
  deleteRolePermission: (permissionId: string) => Promise<void>;
  setActiveRole: (role: UserRole) => void;
  switchUser: (userId: string) => void;
  residentProperty: PropertyMaster | null;
  residentOwnershipId: string | null;
  societyProperties: PropertyMaster[];
  societyOwnerships: OwnershipHistory[];

  // Active view
  activeTab: string;
  setActiveTab: (tab: string) => void;

  // Database records
  properties: PropertyMaster[];
  owners: OwnerMaster[];
  ownerships: OwnershipHistory[];
  tenants: TenantMaster[];
  rates: RateMaster[];
  ratePropertyMappings: RatePropertyMapping[];
  invoices: InvoiceRegister[];
  receipts: FundInflowRegister[];
  billAllocations: BillWiseDetails[];
  expenses: ExpenseRegister[];
  expenseCategories: ExpenseCategoryMaster[];
  bankAccounts: BankAccountMaster[];
  activityRequests: ActivityRequestRegister[];
  notices: NoticeMaster[];
  gallery: GalleryMaster[];
  galleryPhotos: GalleryPhoto[];
  preventiveMaintenance: PreventiveMaintenanceMaster[];
  auditLogs: AuditLog[];
  financialYears: FinancialYearMaster[];
  accountHeads: AccountHeadMaster[];
  propertyUtilities: PropertyUtilityDetails[];
  users: UserMaster[];
  activeFinancialYear: ActiveFinancialYearRef | null;
  residentFinancialSummary: ResidentFinancialSummaryData | null;
  isRefreshingData: boolean;
  isDashboardLoading: boolean;
  dataLoadError: string;
  syncProgress: DatabaseSyncProgress;
  refreshActiveData: () => Promise<void>;
  periodDataRevision: number;
  fetchModulePeriodPage: <T = any>(params: ModulePeriodPageParams) => Promise<ModulePeriodPageResult<T>>;
  fetchPropertyBillingHistory: (propertyId: string) => Promise<{ invoices: InvoiceRegister[]; receipts: FundInflowRegister[] }>;
  ensureBankAccountsLoaded: () => Promise<BankAccountMaster[]>;

  // Modals & previews
  previewInvoice: InvoiceRegister | null;
  setPreviewInvoice: (inv: InvoiceRegister | null) => void;
  previewReceipt: FundInflowRegister | null;
  setPreviewReceipt: (rec: FundInflowRegister | null) => void;
  previewVoucher: ExpenseRegister | null;
  setPreviewVoucher: (exp: ExpenseRegister | null) => void;

  // Actions
  cancelInvoice: (invoiceId: string, reason: string) => Promise<void>;
  generateInvoice: (params: {
    propertyId: string;
    rateId: string;
    billingDate?: string;
    billPeriodFrom: string;
    billPeriodTo: string;
    dueDate: string;
    lateFee?: number;
    discount?: number;
    adjustment?: number;
    invoiceDescription?: string;
    remarks?: string;
    quantity?: number;
    electricityMeterReading?: number;
    electricityMeterReadingDate?: string;
    previousMeterReading?: number;
    meterResetApproved?: boolean;
    meterResetReason?: string;
    adjustAdvance?: boolean;
  }) => Promise<InvoiceRegister & {
    advanceAdjusted?: number;
    advanceUsage?: Array<{
      transactionId: string;
      receiptNumber: string;
      dateOfReceived: string;
      adjustedAmount: number;
      remainingAdvance: number;
    }>;
  }>;
  generateInvoicesBatch: (
    items: Array<{
      propertyId: string;
      flatNo?: string;
      rateId: string;
      billingDate?: string;
      billPeriodFrom: string;
      billPeriodTo: string;
      dueDate: string;
      lateFee?: number;
      discount?: number;
      adjustment?: number;
      invoiceDescription?: string;
      remarks?: string;
      quantity?: number;
      electricityMeterReading?: number;
      electricityMeterReadingDate?: string;
      previousMeterReading?: number;
      meterResetApproved?: boolean;
      meterResetReason?: string;
      adjustAdvance?: boolean;
    }>,
    options?: { adjustAdvance?: boolean }
  ) => Promise<{
    summary: {
      totalSelected: number;
      successCount: number;
      failedCount: number;
      duplicateCount: number;
      totalAmount: number;
      totalAdvanceAdjusted?: number;
      totalOutstandingAmount?: number;
    };
    generatedInvoices: InvoiceRegister[];
    failures: Array<{ propertyId: string; flatNo: string; reason: string }>;
    duplicates: Array<{ propertyId: string; flatNo: string; reason: string }>;
    advanceUsageByInvoiceId?: Record<string, Array<{
      transactionId: string;
      receiptNumber: string;
      dateOfReceived: string;
      adjustedAmount: number;
      remainingAdvance: number;
    }>>;
  }>;
  fetchElectricityPreviousReadings: () => Promise<Record<string, ElectricityReadingSnapshot>>;

  submitResidentPayment: (params: {
    invoiceIds: string[];
    amount: number;
    mode: PaymentMode;
    reference: string;
    bankAccount: string;
    remarks?: string;
    proofFileName?: string;
    propertyId?: string;
  }) => Promise<FundInflowRegister>;

  confirmAndAllocatePayment: (receiptId: string, customAllocations?: { invoiceId: string; amount: number }[], receiptRecord?: FundInflowRegister) => Promise<FundInflowRegister>;

  recordConfirmedPayment: (params: {
    requestId?: string;
    propertyId: string;
    ownershipId: string;
    ownerId: string;
    dateOfReceived: string;
    amount: number;
    mode: PaymentMode;
    reference: string;
    bankAccount: string;
    remarks?: string;
    fileReference?: string;
    allocations: Array<{ invoiceId: string; amount: number }>;
  }) => Promise<{
    receipt: FundInflowRegister;
    allocations: BillWiseDetails[];
    transactionId: string;
    receiptNo: string;
  }>;

  reconcileAdvanceBalances: () => Promise<{
    voidedLegacyRowsCount: number;
    voidedAllocationIds: string[];
    updatedReceiptsCount: number;
    updatedReceipts: Array<{
      Transaction_ID: string;
      Receipt_Number: string;
      Previous_Unallocated_Amount: number;
      Unallocated_Amount: number;
    }>;
  }>;

  addExpense: (params: Omit<ExpenseRegister, 'Expense_ID' | 'Voucher_No' | 'Created_At' | 'Created_By' | 'Approved_At' | 'Approved_By' | 'Cancelled_At' | 'Cancelled_By' | 'Cancellation_Reason'>) => Promise<ExpenseRegister>;
  updateExpense: (expenseId: string, params: EditableExpensePatch) => Promise<ExpenseRegister>;

  approveExpense: (expenseId: string) => Promise<void>;
  markExpensePaid: (expenseId: string, expenseRecord?: ExpenseRegister) => Promise<void>;

  createActivityRequest: (params: {
    category: ActivityRequestRegister['Request_Category'];
    subject: string;
    description: string;
    priority: ActivityRequestRegister['Priority'];
    attachment?: string;
  }) => Promise<ActivityRequestRegister>;

  updateActivityRequest: (
    requestId: string,
    updates: Partial<Pick<ActivityRequestRegister, 'Request_Status' | 'Assigned_To' | 'Admin_Remarks' | 'Completion_Date' | 'Completion_Proof'>>
  ) => Promise<void>;

  createNotice: (notice: Omit<NoticeMaster, 'Notice_ID' | 'Notice_Number' | 'Created_At' | 'Created_By'>) => Promise<void>;

  // Backend & society settings
  googleConfig: GoogleBackendConfig;
  updateGoogleConfig: (config: Partial<GoogleBackendConfig>) => void;
  societySettings: SocietySettings;
  updateSocietySettings: (settings: Partial<SocietySettings>) => Promise<SocietySettings>;
  uploadPrivateFile: (
    file: File,
    category: string,
    propertyId?: string,
    ownerId?: string,
    relatedModule?: string,
    relatedRecordId?: string,
    options?: {
      proofFlow?: 'society_payment' | 'record_payment';
      receiptNumber?: string;
      paymentDate?: string;
      onProgress?: (percent: number, stage: 'preparing' | 'uploading' | 'done') => void;
    }
  ) => Promise<{fileId:string;fileName:string;mimeType:string}>;
  createModuleRecord: (module: string, record: Record<string, unknown>) => Promise<any>;
  updateModuleRecord: (module: string, recordId: string, record: Record<string, unknown>) => Promise<any>;
  updateResidentOwnershipRecord: (ownershipId: string, updates: Partial<ResidentOwnershipEditableFields>) => Promise<OwnershipHistory>;
  cancelModuleRecord: (module: string, recordId: string, reason: string) => Promise<any>;
  getPrivateFile: (fileId: string, propertyId?: string) => Promise<any>;
  createSocietyBackup: () => Promise<any>;
  configureAutomatedBackup: (enabled: boolean) => Promise<any>;
  listSocietyBackups: () => Promise<any[]>;
  listRecoveryOperations: () => Promise<any[]>;
  restoreSocietyBackup: (backupFileId: string) => Promise<any>;
  listPrivateFiles: (category?: string) => Promise<any[]>;
  getReport: (reportType: string, filters?: Record<string, unknown>) => Promise<any>;
  createReportSnapshot: (asOfDate: string, remarks?: string) => Promise<any>;
  approveReportSnapshot: (snapshotId: string) => Promise<any>;
  listReportSnapshots: () => Promise<any[]>;
  postOpeningBalances: (entries: Array<{accountCode?:string;accountName:string;accountType:string;debit:number;credit:number}>, effectiveDate: string) => Promise<any>;
  getFundBalanceSummary: () => Promise<any>;
  getYearEndClosingPreview: (fyId: string, initialCashOpening?: number) => Promise<any>;
  finalizeYearEndClosing: (fyId: string, rows: any[], remarks?: string, initialCashOpening?: number) => Promise<any>;
}

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode; sessionUser?: any }> = ({ children, sessionUser }) => {
  const initialSession = (() => {
    try { return JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch { return {}; }
  })();
  const initialRole: UserRole = normalizeAuthRole(initialSession?.user?.role) || 'Resident';
  const initialScopeKey = initialSession?.token
    ? buildScopeKey(initialSession.societyCode, initialSession.user?.userId, initialRole, false)
    : '';
  const initialSnapshot = initialScopeKey ? readScopedSnapshot(initialScopeKey) : null;
  const initialModules = initialSnapshot?.modules || {};
  const initialPermissions = initialSession?.token
    ? readCachedPermissions(initialSession.societyCode, initialRole)
    : [];

  const [language, setLanguageState] = useState<Language>(() => {
    try {
      if (typeof window === 'undefined') return 'en';
      const saved = window.localStorage.getItem('abasSathiLanguage');
      return saved === 'bn' ? 'bn' : 'en';
    } catch {
      return 'en';
    }
  });
  const setLanguage = (lang: Language) => {
    const next: Language = lang === 'bn' ? 'bn' : 'en';
    setLanguageState(next);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('abasSathiLanguage', next);
      }
    } catch {}
  };
  const [users, setUsers] = useState<UserMaster[]>([]);
  const [currentUser, setCurrentUser] = useState<UserMaster>(() => { try { const s = initialSession; const u = s.user || {}; return { UserID:u.userId || '', Full_Name:u.fullName || '', Email_ID:u.email || '', Mobile_No:u.mobile || '', Role:normalizeAuthRole(u.role) || 'Resident', PropertyID:u.propertyId || null, Ownership_ID:u.ownershipId || null, OwnerID:u.ownerId || null, Account_Status:(u.accountStatus as UserMaster['Account_Status']) || 'Active', Last_Login:new Date().toISOString(), Created_By:'', Created_At:'' }; } catch { return { UserID:'', Full_Name:'', Email_ID:'', Mobile_No:'', Role:'Resident', PropertyID:null, Ownership_ID:null, OwnerID:null, Account_Status:'Active', Last_Login:'', Created_By:'', Created_At:'' }; } });
  const [activeRole, setActiveRole] = useState<UserRole>(initialRole);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const actualRole: UserRole = currentUser.Role || 'Resident';
  const [isResidentMode, setIsResidentMode] = useState(false);
  const [previewPropertyId, setPreviewPropertyIdState] = useState<string>('');
  const [rolePermissions, setRolePermissions] = useState<RolePermissionRecord[]>(initialPermissions);
  const [permissionsReady, setPermissionsReady] = useState<boolean>(initialPermissions.length > 0);

  // Database collections (synchronously hydrated from scoped local snapshot for <1ms UI boot)
  const [properties, setProperties] = useState<PropertyMaster[]>(() => (initialModules.properties?.data || []) as PropertyMaster[]);
  const [societyProperties, setSocietyProperties] = useState<PropertyMaster[]>(() => (initialRole === 'Admin' && Array.isArray(initialModules.properties?.data) ? initialModules.properties.data : []) as PropertyMaster[]);
  const [owners, setOwners] = useState<OwnerMaster[]>(() => (initialModules.owners?.data || []) as OwnerMaster[]);
  const [ownerships, setOwnerships] = useState<OwnershipHistory[]>(() => (initialModules.ownershipHistory?.data || []) as OwnershipHistory[]);
  const [societyOwnerships, setSocietyOwnerships] = useState<OwnershipHistory[]>(() => (initialRole === 'Admin' && Array.isArray(initialModules.ownershipHistory?.data) ? initialModules.ownershipHistory.data : []) as OwnershipHistory[]);
  const [tenants, setTenants] = useState<TenantMaster[]>(() => (initialModules.tenants?.data || []) as TenantMaster[]);
  const [rates, setRates] = useState<RateMaster[]>(() => (initialModules.rates?.data || []) as RateMaster[]);
  const [ratePropertyMappings, setRatePropertyMappings] = useState<RatePropertyMapping[]>(() => (initialModules.ratePropertyMapping?.data || []) as RatePropertyMapping[]);
  const [invoices, setInvoices] = useState<InvoiceRegister[]>(() => (initialModules.invoices?.data || []) as InvoiceRegister[]);
  const [receipts, setReceipts] = useState<FundInflowRegister[]>(() => (initialModules.receipts?.data || []) as FundInflowRegister[]);
  const [billAllocations, setBillAllocations] = useState<BillWiseDetails[]>(() => (initialModules.billWiseDetails?.data || []) as BillWiseDetails[]);
  const [expenses, setExpenses] = useState<ExpenseRegister[]>(() => (initialModules.expenses?.data || []) as ExpenseRegister[]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategoryMaster[]>(() => (initialModules.expenseCategories?.data || []) as ExpenseCategoryMaster[]);
  const [bankAccounts, setBankAccounts] = useState<BankAccountMaster[]>(() => (initialModules.bankAccounts?.data || []) as BankAccountMaster[]);
  const [activityRequests, setActivityRequests] = useState<ActivityRequestRegister[]>(() => (initialModules.activityRequests?.data || []) as ActivityRequestRegister[]);
  const [notices, setNotices] = useState<NoticeMaster[]>(() => (initialModules.notices?.data || []) as NoticeMaster[]);
  const [gallery, setGallery] = useState<GalleryMaster[]>(() => (initialModules.gallery?.data || []) as GalleryMaster[]);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryPhoto[]>(() => (initialModules.galleryPhotos?.data || []) as GalleryPhoto[]);
  const [preventiveMaintenance, setPreventiveMaintenance] = useState<PreventiveMaintenanceMaster[]>(() => (initialModules.preventiveMaintenance?.data || []) as PreventiveMaintenanceMaster[]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => (initialModules.auditLogs?.data || []) as AuditLog[]);
  const [financialYears, setFinancialYears] = useState<FinancialYearMaster[]>(() => (initialModules.financialYears?.data || []) as FinancialYearMaster[]);
  const [accountHeads, setAccountHeads] = useState<AccountHeadMaster[]>(() => (initialModules.accountHeads?.data || []) as AccountHeadMaster[]);
  const [propertyUtilities, setPropertyUtilities] = useState<PropertyUtilityDetails[]>(() => (initialModules.propertyUtilityDetails?.data || []) as PropertyUtilityDetails[]);
  const isRolePreview = activeRole !== actualRole;
  const isAdminResidentPreview = actualRole === 'Admin' && activeRole === 'Resident';
  const residentPreviewTarget = resolveAdminResidentPreviewTarget({
    actualRole,
    activeRole,
    currentUserPropertyId: currentUser.PropertyID,
    currentUserOwnershipId: currentUser.Ownership_ID,
    previewPropertyId,
    societyProperties,
    properties,
    societyOwnerships,
    ownerships,
  });
  const effectiveResidentPropertyId = isAdminResidentPreview
    ? residentPreviewTarget.propertyId
    : String(currentUser.PropertyID || '').trim();
  const effectiveResidentOwnershipId = isAdminResidentPreview
    ? residentPreviewTarget.ownershipId
    : String(currentUser.Ownership_ID || '').trim();
  const residentOwnershipId: string | null = effectiveResidentOwnershipId || null;
  const currentPreviewScope = buildPreviewScopeSegment(actualRole, activeRole, effectiveResidentPropertyId);
  const setPreviewPropertyId = (propertyId: string) => {
    setPreviewPropertyIdState(String(propertyId || '').trim());
  };
  const [societySettings, setSocietySettings] = useState<SocietySettings>(() => {
    try {
      const s = initialSession || {};
      const summaryCacheKey = s.societyCode && s.user?.userId ? `abasSathiDashboardSummary:${s.societyCode}:${s.user.userId}` : '';
      const cachedSummary = summaryCacheKey ? JSON.parse(sessionStorage.getItem(summaryCacheKey) || 'null') : null;
      const soc = cachedSummary?.society || {};
      return buildSocietySettings(soc, s);
    } catch {
      return { societyCode: '', societyName: '', societyAddress: '', societyRegistrationNo: '', societyPhone: '', societyEmail: '', societyLogo: '' };
    }
  });
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [periodDataRevision, setPeriodDataRevision] = useState(0);
  const [activeFinancialYear, setActiveFinancialYear] = useState<ActiveFinancialYearRef | null>(() => {
    try {
      const s = initialSession || {};
      const summaryCacheKey = s.societyCode && s.user?.userId ? `abasSathiDashboardSummary:${s.societyCode}:${s.user.userId}` : '';
      const cachedSummary = summaryCacheKey ? JSON.parse(sessionStorage.getItem(summaryCacheKey) || 'null') : null;
      return cachedSummary?.activeFinancialYear || null;
    } catch {
      return null;
    }
  });
  const [residentFinancialSummary, setResidentFinancialSummary] = useState<ResidentFinancialSummaryData | null>(() => {
    try {
      const s = initialSession || {};
      const summaryCacheKey = s.societyCode && s.user?.userId ? `abasSathiDashboardSummary:${s.societyCode}:${s.user.userId}` : '';
      const cachedSummary = summaryCacheKey ? JSON.parse(sessionStorage.getItem(summaryCacheKey) || 'null') : null;
      return cachedSummary?.residentFinancialSummary || null;
    } catch {
      return null;
    }
  });
  const [isRefreshingData, setIsRefreshingData] = useState(false);
  const [isDashboardLoading, setIsDashboardLoading] = useState(false);
  const [dataLoadError, setDataLoadError] = useState('');
  const [syncProgress, setSyncProgress] = useState<DatabaseSyncProgress>({
    active: false,
    phase: 'idle',
    percent: 0,
    stage: 'verifying',
  });
  const syncRunIdRef = useRef(0);
  const syncHideTimerRef = useRef<number | null>(null);
  const forceRefreshRef = useRef(false);
  const refreshResolversRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    return () => {
      if (syncHideTimerRef.current !== null) {
        window.clearTimeout(syncHideTimerRef.current);
      }
    };
  }, []);

  // Document preview modals
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRegister | null>(null);
  const [previewReceipt, setPreviewReceipt] = useState<FundInflowRegister | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<ExpenseRegister | null>(null);

  // Google backend configuration. Saved locally in this browser.
  const [googleConfig, setGoogleConfig] = useState<GoogleBackendConfig>(() => {
    const defaults: GoogleBackendConfig = {
      spreadsheetId: '',
      driveFolderId: '',
      //appsScriptWebAppUrl: 'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQhQ3hWunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec',
      appsScriptWebAppUrl: 'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQhQ3hWunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec',
    };
    try {
      if (typeof window === 'undefined') return defaults;
      const saved = window.localStorage.getItem('abasSathiGoogleConfig');
      if (!saved) return defaults;
      const parsed = JSON.parse(saved);
      const legacyUrls = [
        'https://script.google.com/macros/s/AKfycbzkKY-gpDVkUQqQ3hWunjLNCILa5TymDNx0iOp6s6w02tzZ_Zc3yRDNBqqZY9x7Jw/exec',
        'https://script.google.com/macros/s/AKfycbxxlu1phgG2mxJE-atFXlwEqixpVUHHaSUWndNgvDhRTPPU8X7vSORZnvxKvYCZ6Jvj0w/exec'
      ];
      const configuredUrl = String(parsed.appsScriptWebAppUrl || '').trim();
      const sanitized = {
        ...defaults, ...parsed,
        appsScriptWebAppUrl: (!configuredUrl || legacyUrls.includes(configuredUrl)) ? defaults.appsScriptWebAppUrl : configuredUrl,
        spreadsheetId: '', driveFolderId: ''
      };
      window.localStorage.setItem('abasSathiGoogleConfig', JSON.stringify(sanitized));
      return sanitized;
    } catch {
      return defaults;
    }
  });

  const updateGoogleConfig = (cfg: Partial<GoogleBackendConfig>) => {
    setGoogleConfig((prev) => {
      const next = { ...prev, ...cfg, spreadsheetId: '', driveFolderId: '' };
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem('abasSathiGoogleConfig', JSON.stringify(next));
        }
      } catch (error) {
        console.error('ABAS SATHI: Could not save Google configuration:', error);
      }
      return next;
    });
  };

  const syncSocietyToSession = (next: SocietySettings) => {
    try {
      const latest = JSON.parse(localStorage.getItem('abasSathiSession') || '{}');
      if (latest.token) {
        latest.societyCode = next.societyCode || latest.societyCode || '';
        latest.societyName = next.societyName;
        latest.societyAddress = next.societyAddress;
        latest.societyRegistrationNo = next.societyRegistrationNo;
        if (next.societyPhone !== undefined) latest.societyPhone = next.societyPhone;
        if (next.societyEmail !== undefined) latest.societyEmail = next.societyEmail;
        if (next.societyLogo !== undefined) latest.societyLogo = next.societyLogo;
        localStorage.setItem('abasSathiSession', JSON.stringify(latest));
      }
    } catch {}
  };

  const updateSocietySettings = async (patch: Partial<SocietySettings>): Promise<SocietySettings> => {
    const payload = {
      societyName: String(patch.societyName ?? societySettings.societyName ?? '').trim(),
      societyAddress: String(patch.societyAddress ?? societySettings.societyAddress ?? '').trim(),
      societyRegistrationNo: String(patch.societyRegistrationNo ?? societySettings.societyRegistrationNo ?? '').trim(),
      ...(patch.societyPhone !== undefined ? { societyPhone: String(patch.societyPhone).trim() } : {}),
      ...(patch.societyEmail !== undefined ? { societyEmail: String(patch.societyEmail).trim() } : {}),
      ...(patch.societyLogo !== undefined ? { societyLogo: String(patch.societyLogo).trim() } : {}),
    };
    const result: any = await apiCall('updateSocietySettings', payload);
    const serverSoc = result?.society || {};
    const next = buildSocietySettings(serverSoc, {
      ...societySettings,
      ...payload,
    });
    setSocietySettings(next);
    syncSocietyToSession(next);
    return next;
  };

  const t = translations[language];
  const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const pendingRequestIds = useRef(new Map<string,string>());
  const moduleDataCache = useRef(new Map<string,{at:number;data:any[]}>());
  // Seed in-memory cache once from the synchronous local snapshot so recent reloads skip redundant reads.
  const cacheSeededRef = useRef(false);
  if (!cacheSeededRef.current && initialScopeKey) {
    cacheSeededRef.current = true;
    Object.entries(initialModules).forEach(([mod, entry]) => {
      if (entry && Array.isArray(entry.data)) {
        moduleDataCache.current.set(`${initialScopeKey}:${mod}`, { at: Number(entry.at || 0), data: entry.data });
      }
    });
  }
  // In-flight read registry: concurrent components/navigation share one backend request.
  const inFlightReads = useRef(new Map<string,Promise<any>>());
  const periodPageCache = useRef(new Map<string, { at: number; result: ModulePeriodPageResult<any> }>());
  const inFlightPeriodReads = useRef(new Map<string, Promise<ModulePeriodPageResult<any>>>());
  const propertyHistoryCache = useRef(new Map<string, { at: number; data: { invoices: InvoiceRegister[]; receipts: FundInflowRegister[] } }>());
  const inFlightPropertyHistoryReads = useRef(new Map<string, Promise<{ invoices: InvoiceRegister[]; receipts: FundInflowRegister[] }>>());
  const clearPeriodPageCache = (moduleName?: 'invoices' | 'receipts' | 'expenses' | 'billWiseDetails') => {
    if (!moduleName) {
      periodPageCache.current.clear();
      propertyHistoryCache.current.clear();
      return;
    }
    const token = `:period:${moduleName}:`;
    for (const key of Array.from(periodPageCache.current.keys())) {
      if (key.includes(token)) periodPageCache.current.delete(key);
    }
    propertyHistoryCache.current.clear();
  };
  const readCacheTtlMs = 30000;
  const apiCall = async <T = any,>(action: string, payload: Record<string, unknown> = {}): Promise<T> => {
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    if (!saved.token) throw new Error('Your login session has expired. Please sign in again.');
    const readActions = new Set(['getModuleData','getMyPermissions','getDashboardData','getRoleDashboardData','getDashboardSummary','getReports','getFundBalanceSummary','getYearEndClosingPreview','listReportSnapshots','getElectricityPreviousReadings']);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!readActions.has(action)) {
        throw new BackendRequestError(
          'You are currently offline. Financial transactions and database updates are disabled until you reconnect.',
          undefined,
          true,
          'OFFLINE'
        );
      }
      throw new BackendRequestError(
        'You are currently offline. Please reconnect to access the latest apartment data.',
        undefined,
        true,
        'OFFLINE'
      );
    }

    const suppliedId = typeof payload.requestId === 'string' ? payload.requestId : '';
    const requestPayload = { ...payload }; delete requestPayload.requestId;
    const fingerprint = action + '|' + JSON.stringify(requestPayload);
    const requestId = suppliedId || pendingRequestIds.current.get(fingerprint) || newRequestId();
    pendingRequestIds.current.set(fingerprint, requestId);
    if (pendingRequestIds.current.size > 100) pendingRequestIds.current.delete(pendingRequestIds.current.keys().next().value as string);
    const request = {
      action,
      token: saved.token,
      ...requestPayload,
      requestId,
      viewAsResident: isResidentMode,
      ...(actualRole === 'Admin' && activeRole !== 'Admin' ? { previewRole: activeRole } : {}),
      ...(actualRole === 'Admin' && activeRole === 'Resident' && effectiveResidentPropertyId
        ? {
            previewPropertyId: effectiveResidentPropertyId,
            ...(effectiveResidentOwnershipId ? { previewOwnershipId: effectiveResidentOwnershipId } : {}),
          }
        : {}),
    };
    const apiStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Only retry writes whose backend handlers persist requestId in the operation
    // ledger. Reusing the same ID makes an ambiguous network retry idempotent.
    const idempotentActions = new Set([
      'createRecord','updateRecord','cancelRecord','generateInvoice','generateInvoicesBatch','cancelInvoice',
      'submitPayment','confirmPayment','rejectPayment','allocatePayment','recordConfirmedPayment','reconcileAdvanceBalances',
      'createExpense','updateExpense','approveExpense','markExpensePaid','cancelExpense',
      'postOpeningBalances','finalizeYearEndClosing'
    ]);
    const heavyReadActions = new Set(['getDashboardSummary','getRoleDashboardData','getDashboardData','getReports','getFundBalanceSummary','getYearEndClosingPreview']);
    const requestTimeoutMs = action === 'uploadPrivateFile' ? 60000 : heavyReadActions.has(action) ? 45000 : 30000;
    try {
      const executeApiRequest = async (): Promise<T> =>
        retryableRequest(
          () => authRequest<T>(request, { timeoutMs: requestTimeoutMs }),
          {
            maxRetries: readActions.has(action) ? 2 : idempotentActions.has(action) ? 1 : 0,
            baseDelayMs: 350,
          }
        );
      const result: T = readActions.has(action)
        ? await executeApiRequest()
        : await trackCriticalActivity(`Database transaction (${action})`, executeApiRequest);
      pendingRequestIds.current.delete(fingerprint);
      const apiElapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - apiStartedAt);
      console.info('ABAS SATHI API timing', { action, elapsedMs: apiElapsed, role: saved.user?.role || 'unknown' });
      // Invalidate snapshots only after writes; reads must not evict warm module caches.
      if (!readActions.has(action)) {
        const affected = typeof requestPayload.module === 'string' ? requestPayload.module : '';
        const scopeKey = buildScopeKey(saved.societyCode, saved.user?.userId, saved.user?.role, isResidentMode, currentPreviewScope);
        if (affected) {
          for (const key of moduleDataCache.current.keys()) if (key.endsWith(':' + affected)) moduleDataCache.current.delete(key);
          invalidateScopedSnapshotModules(scopeKey, [affected]);
          if (affected === 'invoices' || affected === 'receipts' || affected === 'expenses' || affected === 'billWiseDetails') {
            clearPeriodPageCache(affected);
            setPeriodDataRevision((v) => v + 1);
          }
        } else {
          moduleDataCache.current.clear();
          invalidateScopedSnapshotModules(scopeKey);
          clearPeriodPageCache();
          if (['generateInvoice', 'generateInvoicesBatch', 'cancelInvoice', 'submitPayment', 'confirmPayment', 'rejectPayment', 'allocatePayment', 'recordConfirmedPayment', 'reconcileAdvanceBalances', 'createExpense', 'updateExpense', 'approveExpense', 'markExpensePaid', 'cancelExpense'].includes(action)) {
            setPeriodDataRevision((v) => v + 1);
          }
        }
        if (['generateInvoice','generateInvoicesBatch','confirmPayment','allocatePayment','recordConfirmedPayment','reconcileAdvanceBalances','markExpensePaid','cancelExpense','postOpeningBalances','finalizeYearEndClosing'].includes(action)) {
          clearFundBalanceCache(saved.societyCode, saved.user?.userId);
        }
        try {
          const summaryPrefix = `abasSathiDashboardSummary:${saved.societyCode}:${saved.user?.userId}`;
          for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
            const key = sessionStorage.key(i);
            if (key && (key === summaryPrefix || key.startsWith(`${summaryPrefix}:`))) {
              sessionStorage.removeItem(key);
            }
          }
        } catch {}
      }
      // Mirror the backend's sliding six-hour session TTL so an actively used
      // session is not discarded by an old client-side expiry timestamp.
      try {
        const latest = JSON.parse(localStorage.getItem('abasSathiSession') || '{}');
        if (latest.token === saved.token) {
          latest.expiresAt = Date.now() + 21600 * 1000;
          localStorage.setItem('abasSathiSession', JSON.stringify(latest));
        }
      } catch {}
      return result;
    } catch (error) {
      // Keep the same requestId for a deliberate retry after an ambiguous network failure.
      throw error;
    }
  };

  // Load only the modules required by the active screen, hydrating immediately from cache and refreshing progressively.
  useEffect(() => {
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    let session: any = {};
    try { session = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    if (!session.token || !baseUrl) { setPermissionsReady(true); return; }
    let cancelled = false;

    const sessionRole = normalizeAuthRole(session.user?.role) || session.user?.role;
    const scopeKey = buildScopeKey(session.societyCode, session.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
    const permCacheRole = actualRole === 'Admin' ? 'Admin' : (isResidentMode ? 'Resident' : sessionRole);
    const cachedPerms = readCachedPermissions(session.societyCode, permCacheRole);
    if (cachedPerms.length > 0) {
      setRolePermissions(cachedPerms);
      setPermissionsReady(true);
    } else if (rolePermissions.length === 0) {
      setPermissionsReady(false);
    }

    if (actualRole === 'Admin' && societyProperties.length === 0) {
      const adminSnap = readScopedSnapshot(buildScopeKey(session.societyCode, session.user?.userId, sessionRole, false));
      if (Array.isArray(adminSnap?.modules?.properties?.data)) {
        setSocietyProperties(adminSnap.modules.properties.data as PropertyMaster[]);
      }
      if (Array.isArray(adminSnap?.modules?.ownershipHistory?.data) && societyOwnerships.length === 0) {
        setSocietyOwnerships(adminSnap.modules.ownershipHistory.data as OwnershipHistory[]);
      }
    }

    // Hydrate local snapshot immediately when switching modes/scopes.
    const localSnapshot = readScopedSnapshot(scopeKey);
    if (localSnapshot?.modules) {
      Object.entries(localSnapshot.modules).forEach(([mod, entry]) => {
        if (entry && Array.isArray(entry.data)) {
          const cacheKey = `${scopeKey}:${mod}`;
          if (!moduleDataCache.current.has(cacheKey)) {
            moduleDataCache.current.set(cacheKey, { at: Number(entry.at || 0), data: entry.data });
          }
        }
      });
    }

    const normalizeRows = normalizeModuleRows;

    const applyModuleRows = (key: string, normalizedRows: any[]) => {
      if (cancelled) return;
      switch (key) {
        case 'properties': {
          const toOptionalArea = (v: unknown): number | null => {
            if (v === '' || v == null) return null;
            const cleaned = String(v).replace(/,/g, '').replace(/\s*sq\.?\s*ft\.?$/i, '').trim();
            if (!cleaned) return null;
            const n = Number(cleaned);
            return Number.isFinite(n) ? n : null;
          };
          const mappedProps = normalizedRows.map((r: any) => ({
            ...r,
            PropertyID: String(r.PropertyID || ''), Flat_No: String(r.Flat_No || ''), Block_Tower: String(r.Block_Tower || ''),
            Floor_No: Number(r.Floor_No || 0),
            Carpet_Area: toOptionalArea(r.Carpet_Area),
            Allocated_Common_Area: toOptionalArea(r.Allocated_Common_Area),
            Structural_Area: toOptionalArea(r.Structural_Area),
            Super_Built_up_Area: toOptionalArea(r.Super_Built_up_Area),
            Occupancy_Status: r.Occupancy_Status === 'Occupied' ? 'Self Occupied' : (r.Occupancy_Status || 'Vacant'),
            Property_Status: r.Property_Status || 'Active',
          })) as PropertyMaster[];
          setProperties(mappedProps);
          if (activeRole !== 'Resident') {
            setSocietyProperties(mappedProps);
          }
          break;
        }
        case 'owners': setOwners(normalizedRows as OwnerMaster[]); break;
        case 'ownershipHistory': {
          const mappedOwnerships = normalizedRows as OwnershipHistory[];
          setOwnerships(mappedOwnerships);
          if (activeRole !== 'Resident') {
            setSocietyOwnerships(mappedOwnerships);
          }
          break;
        }
        case 'tenants': setTenants(normalizedRows as TenantMaster[]); break;
        case 'rates':
          setRates(normalizedRows.map((r: any) => {
            const areaBasis = normalizeAreaBasis(r.Area_Basis);
            return {
              ...r,
              Area_Basis: areaBasis,
              Calculation_Method: normalizeCalculationMethod(r.Calculation_Method, areaBasis),
              Rate_Per_SqFt_Unit: resolveRateUnitAmount(r),
            };
          }) as RateMaster[]);
          break;
        case 'ratePropertyMapping': setRatePropertyMappings(normalizedRows as RatePropertyMapping[]); break;
        case 'invoices': {
          const nextInvoices = normalizedRows as InvoiceRegister[];
          setInvoices(nextInvoices);
          setPreviewInvoice((curr) => {
            if (!curr) return curr;
            const currId = String(curr.InvoiceID || '').trim().toUpperCase();
            const currNo = String(curr.Invoice_Number || '').trim().toUpperCase();
            const updated = nextInvoices.find(
              (inv) =>
                (currId && String(inv.InvoiceID || '').trim().toUpperCase() === currId) ||
                (currNo && String(inv.Invoice_Number || '').trim().toUpperCase() === currNo)
            );
            return updated ? { ...curr, ...updated } : curr;
          });
          break;
        }
        case 'receipts': setReceipts(normalizedRows as FundInflowRegister[]); break;
        case 'billWiseDetails': setBillAllocations(normalizedRows as BillWiseDetails[]); break;
        case 'expenses': setExpenses(normalizedRows as ExpenseRegister[]); break;
        case 'expenseCategories': setExpenseCategories(normalizedRows as ExpenseCategoryMaster[]); break;
        case 'bankAccounts': setBankAccounts(normalizedRows as BankAccountMaster[]); break;
        case 'activityRequests': setActivityRequests(normalizedRows as ActivityRequestRegister[]); break;
        case 'notices': setNotices(normalizedRows as NoticeMaster[]); break;
        case 'gallery': setGallery(normalizedRows as GalleryMaster[]); break;
        case 'galleryPhotos': setGalleryPhotos(normalizedRows as GalleryPhoto[]); break;
        case 'preventiveMaintenance': setPreventiveMaintenance(normalizedRows as PreventiveMaintenanceMaster[]); break;
        case 'financialYears': setFinancialYears(normalizedRows as FinancialYearMaster[]); break;
        case 'accountHeads': setAccountHeads(normalizedRows as AccountHeadMaster[]); break;
        case 'propertyUtilityDetails': setPropertyUtilities(normalizedRows as PropertyUtilityDetails[]); break;
        case 'auditLogs': setAuditLogs(normalizedRows as AuditLog[]); break;
        case 'rolePermissions': {
          const freshPermissions = normalizedRows as RolePermissionRecord[];
          setRolePermissions(freshPermissions);
          writeCachedPermissions(session.societyCode, permCacheRole, freshPermissions);
          setPermissionsReady(true);
          break;
        }
      }
    };

    const modulePlan: Record<string, string[]> = {
      dashboard: activeRole === 'Resident' ? ['properties','owners','ownershipHistory','tenants','financialYears','invoices','receipts','billWiseDetails','activityRequests','notices','gallery','galleryPhotos','propertyUtilityDetails'] : ['properties','owners','ownershipHistory','tenants','rates','financialYears','invoices','receipts','billWiseDetails','activityRequests','notices','gallery','galleryPhotos','expenses','bankAccounts','preventiveMaintenance'],
      properties_all: ['properties','owners','ownershipHistory','tenants'], properties_owners: ['properties','owners','ownershipHistory','tenants'],
      properties_history: ['ownershipHistory','owners','properties','tenants'], properties_tenants: ['tenants','properties','owners','ownershipHistory'],
      invoices_generate: ['properties','rates','ownershipHistory','owners','invoices','ratePropertyMapping','receipts','billWiseDetails'],
      invoices_register: activeRole === 'Resident'
        ? ['financialYears','properties','owners','rates','ratePropertyMapping','ownershipHistory','billWiseDetails','receipts']
        : ['financialYears','properties','owners','rates','ratePropertyMapping','ownershipHistory','billWiseDetails'],
      invoices_rates: ['rates','ratePropertyMapping','properties'],
      invoices_outstanding: ['invoices','properties','owners','ownershipHistory','rates','billWiseDetails','receipts'],
      payments_record: ['receipts','invoices','properties','owners','ownershipHistory','bankAccounts','billWiseDetails'],
      payments_receipts: activeRole === 'Resident'
        ? ['financialYears','receipts','invoices','properties','owners','ownershipHistory','billWiseDetails']
        : ['financialYears','properties','owners','ownershipHistory','billWiseDetails','invoices','receipts',...(['Admin','Accountant'].includes(activeRole) ? ['bankAccounts'] : [])],
      payments_allocation: activeRole === 'Resident'
        ? ['financialYears','receipts','invoices','billWiseDetails','properties','owners','ownershipHistory']
        : ['financialYears','properties','owners','ownershipHistory','invoices','receipts','billWiseDetails',...(['Admin','Accountant'].includes(activeRole) ? ['bankAccounts'] : [])],
      payments_advances: ['receipts','invoices','billWiseDetails','properties','owners','ownershipHistory',...(['Admin','Accountant'].includes(activeRole) ? ['bankAccounts'] : [])], resident_flat: ['properties','owners','ownershipHistory','propertyUtilityDetails','tenants'],
      resident_bills: ['financialYears','properties','owners','ownershipHistory','receipts','billWiseDetails'], resident_pay: ['invoices','properties','owners','ownershipHistory','receipts','billWiseDetails'], resident_history: ['financialYears','properties','owners','ownershipHistory','receipts','billWiseDetails','invoices'],
      resident_requests: ['activityRequests','properties','ownershipHistory'], requests_all: ['activityRequests','properties'], requests_pending: ['activityRequests','properties'],
      expenses_add: ['expenseCategories','bankAccounts','properties'], expenses_register: ['financialYears','expenseCategories','bankAccounts','properties'],
      expenses_categories: ['expenseCategories','expenses','bankAccounts'],
      reports_monthly: ['invoices','receipts','expenses','properties','owners','billWiseDetails','bankAccounts','financialYears'],
      reports_fy: ['invoices','receipts','expenses','properties','owners','billWiseDetails','bankAccounts','financialYears','rates'],
      reports_expense_summary: ['expenses','expenseCategories','bankAccounts'],
      reports_property_due: ['invoices','receipts','billWiseDetails','properties','owners','ownershipHistory'],
      reports_owner_due: ['invoices','receipts','billWiseDetails','properties','owners','ownershipHistory'],
      reports_ownership_due: ['invoices','receipts','billWiseDetails','properties','owners','ownershipHistory','rates'],
      reports_balancesheet: ['invoices','receipts','expenses','bankAccounts','accountHeads','financialYears'],
      reports_year_end: ['financialYears','bankAccounts'],
      financial_rv: ['accountHeads','financialYears'], financial_pv: ['accountHeads','financialYears'], financial_jv: ['accountHeads','financialYears'], financial_cv: ['accountHeads','financialYears'],
      resident_notices: ['properties','ownershipHistory','tenants','notices','gallery','galleryPhotos'], resident_reports: ['financialYears','properties','owners','ownershipHistory','tenants','propertyUtilityDetails','invoices','receipts','billWiseDetails','activityRequests','notices','gallery','galleryPhotos'], settings_maintenance: ['preventiveMaintenance','properties'], settings_audit: ['auditLogs']
    };
    const isForcedRefresh = forceRefreshRef.current;
    forceRefreshRef.current = false;

    const toFriendlyLoadError = (err: unknown): string => {
      const msg = String((err as any)?.message || err || '').trim();
      const lower = msg.toLowerCase();
      if (
        lower.includes('resident profile not found') ||
        lower.includes('propertyid is not assigned') ||
        lower.includes('ownership_id is not assigned') ||
        lower.includes('your account is inactive') ||
        lower.includes('ownership mapping') ||
        lower.includes('assigned propertyid') ||
        lower.includes('assigned ownership') ||
        lower.includes('required sheet is missing') ||
        lower.includes('missing required column') ||
        lower.includes('required column(s) missing') ||
        lower.includes('header row is missing') ||
        lower.includes('permission denied') ||
        lower.includes('unexpected response format') ||
        lower.includes('offline') ||
        lower.includes('session has expired') ||
        lower.includes('http ')
      ) {
        return msg;
      }
      if (msg && msg !== '[object Object]') {
        return msg;
      }
      return 'Unable to load data. Please retry.';
    };

    const load = async () => {
      if (!cancelled) {
        setDataLoadError('');
        setIsDashboardLoading(true);
      }
      try {
        if (actualRole === 'Resident' && !isResidentMode) {
          const uid = String(currentUser.UserID || '').trim();
          const status = String(currentUser.Account_Status || '').trim();
          const pid = String(currentUser.PropertyID || '').trim();
          const oid = String(currentUser.Ownership_ID || '').trim();
          if (!uid) {
            if (!cancelled) {
              setDataLoadError('Resident profile not found.');
              setPermissionsReady(true);
            }
            return;
          }
          if (status.toLowerCase() !== 'active') {
            if (!cancelled) {
              setDataLoadError('Your account is inactive.');
              setPermissionsReady(true);
            }
            return;
          }
          if (!pid) {
            if (!cancelled) {
              setDataLoadError('Your PropertyID is not assigned.');
              setPermissionsReady(true);
            }
            return;
          }
          if (!oid) {
            if (!cancelled) {
              setDataLoadError('Your Ownership_ID is not assigned.');
              setPermissionsReady(true);
            }
            return;
          }
        }
        const permModuleMap: Record<string, string> = {
          properties: 'Properties & Residents', owners: 'Owner Management', ownershipHistory: 'Ownership History',
          tenants: 'Tenant Management', rates: 'Maintenance & Invoices', invoices: 'Maintenance & Invoices',
          receipts: 'Payments', billWiseDetails: 'Bill Wise Details', expenses: 'Expenses',
          expenseCategories: 'Expenses', bankAccounts: 'Bank Accounts', activityRequests: 'Activity Requests',
          notices: 'Notices', gallery: 'Gallery', galleryPhotos: 'Gallery', preventiveMaintenance: 'Preventive Maintenance',
          ratePropertyMapping: 'Maintenance & Invoices', propertyUtilityDetails: 'Properties & Residents',
          financialYears: 'Financial Year Management', accountHeads: 'Account Heads', auditLogs: 'Audit Log',
        };
        const residentPermAliases: Record<string, string[]> = {
          properties: ['Properties & Residents', 'My Flat', 'Payment History', 'Fund Inflow', 'My Bills', 'Pay Now', 'Resident Portal'],
          owners: ['Owner Management', 'My Flat', 'Payment History', 'Fund Inflow', 'My Bills', 'Resident Portal'],
          ownershipHistory: ['Ownership History', 'My Flat', 'Payment History', 'Fund Inflow', 'My Bills', 'Resident Portal'],
          tenants: ['Tenant Management', 'My Flat', 'Resident Portal'],
          propertyUtilityDetails: ['Properties & Residents', 'My Flat', 'Resident Portal'],
          invoices: ['Maintenance & Invoices', 'My Bills', 'Pay Now', 'Payment History', 'Fund Inflow', 'Resident Portal'],
          receipts: ['Payments', 'Fund Inflow', 'Payment History', 'Pay Now', 'My Bills', 'Resident Portal'],
          billWiseDetails: ['Bill Wise Details', 'Payments', 'Fund Inflow', 'My Bills', 'Payment History', 'Pay Now', 'Resident Portal'],
          activityRequests: ['Activity Requests', 'Resident Portal'],
          notices: ['Notices', 'Notices & Gallery', 'Resident Portal'],
          gallery: ['Gallery', 'Notices & Gallery', 'Resident Portal'],
          galleryPhotos: ['Gallery', 'Notices & Gallery', 'Resident Portal'],
          financialYears: ['Financial Year Management', 'My Bills', 'Payment History', 'Fund Inflow', 'Maintenance & Invoices', 'Resident Portal'],
        };
        const reportCalculationKeys = new Set([
          'invoices',
          'receipts',
          'billWiseDetails',
          'rates',
          'financialYears',
          'properties',
          'owners',
          'ownershipHistory',
        ]);
        const effectiveRoleForLoad = activeRole;
        const canLoadModule = (key: string, permRows: RolePermissionRecord[] = rolePermissions): boolean => {
          if (key === 'bankAccounts' && !['Admin', 'Accountant'].includes(effectiveRoleForLoad)) return false;
          if (key === 'auditLogs' && !['Admin', 'Accountant'].includes(effectiveRoleForLoad)) return false;
          if (key === 'rolePermissions') return true;
          if (permRows.length === 0) return true;
          if (effectiveRoleForLoad === 'Resident') {
            const candidates = residentPermAliases[key];
            if (candidates) {
              return candidates.some(m => permissionGranted(permRows, 'Resident', m, 'Can_View'));
            }
          }
          const modName = permModuleMap[key];
          if (!modName) return true;
          if (key === 'expenses' || key === 'expenseCategories') {
            if (hasExpenseRegisterPermission(permRows, effectiveRoleForLoad, 'Can_View')) return true;
          }
          if (permissionGranted(permRows, effectiveRoleForLoad, modName, 'Can_View')) return true;
          if (key === 'receipts' && permissionGranted(permRows, effectiveRoleForLoad, 'Fund Inflow', 'Can_View')) return true;
          const hasReportOrMaintView =
            permissionGranted(permRows, effectiveRoleForLoad, 'Reports', 'Can_View') ||
            permissionGranted(permRows, effectiveRoleForLoad, 'Maintenance & Invoices', 'Can_View');
          if (hasReportOrMaintView && reportCalculationKeys.has(key)) {
            return true;
          }
          if (key === 'billWiseDetails') {
            return permissionGranted(permRows, effectiveRoleForLoad, 'Payments', 'Can_View')
              || permissionGranted(permRows, effectiveRoleForLoad, 'Fund Inflow', 'Can_View');
          }
          const hasExplicitModuleRow = (moduleLabel: string) =>
            permRows.some(
              (r) =>
                String(r.Role || '').trim().toLowerCase() === effectiveRoleForLoad.toLowerCase() &&
                String(r.Module_Name || '').trim().toLowerCase() === moduleLabel.toLowerCase()
            );
          if (key === 'ownershipHistory' && !hasExplicitModuleRow('Ownership History')) {
            return permissionGranted(permRows, effectiveRoleForLoad, 'Properties & Residents', 'Can_View');
          }
          return false;
        };
        const requested = Array.from(new Set([...(modulePlan[activeTab] || []), 'rolePermissions'])).filter(key => (key !== 'bankAccounts' || ['Admin','Accountant'].includes(activeRole)) && (key !== 'expenses' || activeRole !== 'Resident'));
        const permittedRequested = requested.filter(key => canLoadModule(key));

        const fetchModulePage = async (module: string, page: number) => {
          const payload = {
            action: module === 'rolePermissions' && actualRole !== 'Admin' ? 'getMyPermissions' : 'getModuleData',
            token: session.token,
            module,
            page,
            limit: 200,
            viewAsResident: isResidentMode,
            ...(actualRole === 'Admin' && activeRole !== 'Admin' ? { previewRole: activeRole } : {}),
            ...(actualRole === 'Admin' && activeRole === 'Resident' && effectiveResidentPropertyId
              ? {
                  previewPropertyId: effectiveResidentPropertyId,
                  ...(effectiveResidentOwnershipId ? { previewOwnershipId: effectiveResidentOwnershipId } : {}),
                }
              : {}),
          };
          return retryableRequest(
            () => authRequest<any>(payload, { timeoutMs: 30000, url: baseUrl }),
            {
              maxRetries: 2,
              baseDelayMs: 350,
              isCancelled: () => cancelled,
            }
          );
        };

        const loadOne = async (module: string, forceRefresh = false) => {
          const cacheKey = `${scopeKey}:${module}`;
          const cached = moduleDataCache.current.get(cacheKey);
          if (!forceRefresh && cached && Date.now() - cached.at < readCacheTtlMs) return cached.data;
          const pending = inFlightReads.current.get(cacheKey);
          if (pending) return pending;
          const moduleStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const task = (async () => {
            const firstResult = await fetchModulePage(module, 1);
            if (!Array.isArray(firstResult?.data)) {
              throw new BackendRequestError(`Unexpected response format for ${module}`, undefined, true);
            }
            const all: any[] = [...firstResult.data];
            const pages = Math.min(100, Math.max(1, Number(firstResult.pagination?.totalPages || 1)));
            if (pages > 1) {
              const restPages = Array.from({ length: pages - 1 }, (_, i) => i + 2);
              const restResults = await Promise.all(restPages.map(p => fetchModulePage(module, p)));
              restResults.forEach((res) => {
                if (!Array.isArray(res?.data)) {
                  throw new BackendRequestError(`Unexpected response format for ${module}`, undefined, true);
                }
                all.push(...res.data);
              });
            }
            const normalized = normalizeRows(all);
            const now = Date.now();
            moduleDataCache.current.set(cacheKey, { at: now, data: normalized });
            if (module !== 'rolePermissions') {
              writeScopedSnapshotModules(scopeKey, { [module]: normalized }, now);
            }
            console.info('ABAS SATHI module timing', { module, elapsedMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - moduleStartedAt), rows: normalized.length, pages, role: activeRole });
            return normalized;
          })();
          inFlightReads.current.set(cacheKey, task);
          try { return await task; } finally { inFlightReads.current.delete(cacheKey); }
        };

        // Instantly hydrate any cached/stale module arrays into React state (<1ms UI response) before background network fetches.
        permittedRequested.forEach((mod) => {
          const cached = moduleDataCache.current.get(`${scopeKey}:${mod}`);
          if (cached && Array.isArray(cached.data)) {
            applyModuleRows(mod, cached.data);
          }
        });

        const syncRunId = ++syncRunIdRef.current;
        if (syncHideTimerRef.current !== null) {
          window.clearTimeout(syncHideTimerRef.current);
          syncHideTimerRef.current = null;
        }
        let syncStarted = false;
        let syncTotalSteps = 0;
        let syncCompletedSteps = 0;
        let syncFailed = false;

        const beginHonestSync = (estimatedSteps: number, stage: DatabaseSyncProgress['stage'] = 'verifying') => {
          if (cancelled || syncRunIdRef.current !== syncRunId || estimatedSteps <= 0) return;
          syncStarted = true;
          syncTotalSteps = Math.max(1, estimatedSteps);
          syncCompletedSteps = 0;
          syncFailed = false;
          setSyncProgress({
            active: true,
            phase: 'syncing',
            percent: 10,
            stage,
          });
        };

        const addExpectedSyncSteps = (extra: number) => {
          if (extra > 0) syncTotalSteps += extra;
        };

        const advanceHonestSyncStep = (nextStage: DatabaseSyncProgress['stage'] = 'loading') => {
          if (!syncStarted || syncFailed || cancelled || syncRunIdRef.current !== syncRunId) return;
          syncCompletedSteps += 1;
          const computed = Math.min(
            95,
            Math.max(12, Math.round(10 + (syncCompletedSteps / Math.max(syncTotalSteps, syncCompletedSteps)) * 85))
          );
          setSyncProgress((prev) =>
            prev.phase === 'error'
              ? prev
              : {
                  active: true,
                  phase: 'syncing',
                  percent: Math.max(prev.percent, computed),
                  stage: nextStage,
                }
          );
        };

        const failHonestSync = (errorMsg: string) => {
          syncFailed = true;
          if (!syncStarted || cancelled || syncRunIdRef.current !== syncRunId) return;
          setSyncProgress((prev) => ({
            active: true,
            phase: 'error',
            percent: Math.max(10, prev.percent),
            stage: 'error',
            error: errorMsg || 'Synchronization failed.',
          }));
        };

        const completeHonestSync = () => {
          if (!syncStarted || syncFailed || cancelled || syncRunIdRef.current !== syncRunId) return;
          setSyncProgress({
            active: true,
            phase: 'completed',
            percent: 100,
            stage: 'completed',
          });
          if (syncHideTimerRef.current !== null) {
            window.clearTimeout(syncHideTimerRef.current);
          }
          syncHideTimerRef.current = window.setTimeout(() => {
            if (syncRunIdRef.current === syncRunId) {
              setSyncProgress((prev) =>
                prev.phase === 'completed' ? { ...prev, active: false } : prev
              );
            }
          }, 2800);
        };

        const loadPermissionsFast = (): Promise<RolePermissionRecord[]> => {
          const permCacheKey = `${scopeKey}:rolePermissions`;
          const permCached = moduleDataCache.current.get(permCacheKey);
          if (!isForcedRefresh && permCached && Date.now() - permCached.at < readCacheTtlMs) {
            applyModuleRows('rolePermissions', permCached.data);
            return Promise.resolve(permCached.data as RolePermissionRecord[]);
          }
          return loadOne('rolePermissions', isForcedRefresh)
            .then(rows => {
              applyModuleRows('rolePermissions', rows);
              return rows as RolePermissionRecord[];
            })
            .catch(err => {
              if (cancelled) return rolePermissions;
              if (err instanceof BackendRequestError && err.code === 'AUTH_ERROR') {
                clearAllUserDataCaches();
                localStorage.removeItem('abasSathiSession');
                window.location.reload();
                return rolePermissions;
              }
              const fallbackPerms =
                rolePermissions.length > 0
                  ? rolePermissions
                  : cachedPerms.length > 0
                    ? cachedPerms
                    : [];
              if (fallbackPerms.length > 0) {
                console.warn('ABAS SATHI role permissions background refresh skipped; retaining cached permissions', {
                  role: activeRole,
                  error: String((err as any)?.message || err || 'Unknown error'),
                });
                setPermissionsReady(true);
                return fallbackPerms;
              }
              console.error('ABAS SATHI module load error', {
                module: 'Role Permissions',
                role: activeRole,
                error: String((err as any)?.message || err || 'Unknown error'),
              });
              setPermissionsReady(true);
              return rolePermissions;
            });
        };

        if (activeTab === 'dashboard') {
          // Check if dashboard modules are already warm (<30s); otherwise fetch getRoleDashboardData once and populate all module caches.
          const dashCoreCandidates = activeRole === 'Resident'
            ? ['properties','owners','ownershipHistory','financialYears','invoices','receipts','billWiseDetails','activityRequests','notices','gallery','galleryPhotos']
            : ['properties','owners','ownershipHistory','tenants','rates','financialYears','invoices','receipts','billWiseDetails','expenses','activityRequests','notices','gallery','galleryPhotos','preventiveMaintenance',...(['Admin', 'Accountant'].includes(activeRole) ? ['bankAccounts'] : [])];
          const dashCoreModules = rolePermissions.length > 0
            ? dashCoreCandidates.filter((mod) => permittedRequested.includes(mod))
            : dashCoreCandidates;
          const allDashWarm = !isForcedRefresh && dashCoreModules.every((mod) => {
            const c = moduleDataCache.current.get(`${scopeKey}:${mod}`);
            return c && Date.now() - c.at < readCacheTtlMs;
          });

          const permCacheKey = `${scopeKey}:rolePermissions`;
          const permCached = moduleDataCache.current.get(permCacheKey);
          const permCacheWarm = !isForcedRefresh && Boolean(permCached && Date.now() - permCached.at < readCacheTtlMs);

          // Keep dashboard summary cache check before planning honest sync steps.
          const summaryCacheKey = currentPreviewScope
            ? `abasSathiDashboardSummary:${session.societyCode}:${session.user?.userId}:${currentPreviewScope}`
            : `abasSathiDashboardSummary:${session.societyCode}:${session.user?.userId}`;
          let hasFreshSummary = false;
          if (!isForcedRefresh) {
            try {
              const cachedSummary = JSON.parse(sessionStorage.getItem(summaryCacheKey) || 'null');
              if (cachedSummary && Date.now() - Number(cachedSummary.at || 0) < 60000) {
                hasFreshSummary = true;
                if (cachedSummary.society && !cancelled) {
                  const nextSoc = buildSocietySettings(cachedSummary.society, session);
                  setSocietySettings(nextSoc);
                }
                if (cachedSummary.activeFinancialYear && !cancelled) {
                  setActiveFinancialYear(cachedSummary.activeFinancialYear);
                }
                if (cachedSummary.residentFinancialSummary && !cancelled) {
                  setResidentFinancialSummary(cachedSummary.residentFinancialSummary);
                }
              }
            } catch {}
          }

          const initialSyncSteps =
            (allDashWarm && !permCacheWarm ? 1 : 0) +
            (allDashWarm ? 0 : 1) +
            (!hasFreshSummary ? 1 : 0);
          if (initialSyncSteps > 0 || isForcedRefresh) {
            beginHonestSync(Math.max(1, initialSyncSteps), permCacheWarm ? 'loading' : 'verifying');
          }

          let dashLoadedOk = allDashWarm;
          let dashboardProvidedPerms = false;
          let capturedDashError = '';
          let authReloadTriggered = false;

          const dashDataPromise = allDashWarm
            ? Promise.resolve<RolePermissionRecord[] | null>(null)
            : apiCall<any>('getRoleDashboardData', { viewAsResident: isResidentMode, ...(isForcedRefresh ? { refresh: true } : {}) })
                .then((result) => {
                  const entries = Object.entries(result.data || {});
                  const now = Date.now();
                  const snapshotUpdates: Record<string, any[]> = {};
                  entries.forEach(([key, value]) => {
                    const normalized = normalizeRows(value as any[]);
                    moduleDataCache.current.set(`${scopeKey}:${key}`, { at: now, data: normalized });
                    snapshotUpdates[key] = normalized;
                    applyModuleRows(key, normalized);
                  });
                  let hydratedPerms: RolePermissionRecord[] | null = null;
                  if (Array.isArray(result.rolePermissions) && result.rolePermissions.length > 0) {
                    const normalizedPerms = normalizeRows(result.rolePermissions) as RolePermissionRecord[];
                    moduleDataCache.current.set(`${scopeKey}:rolePermissions`, { at: now, data: normalizedPerms });
                    applyModuleRows('rolePermissions', normalizedPerms);
                    dashboardProvidedPerms = true;
                    hydratedPerms = normalizedPerms;
                  }
                  if (result.society && !cancelled) {
                    const nextSoc = buildSocietySettings(result.society, session);
                    setSocietySettings(nextSoc);
                    syncSocietyToSession(nextSoc);
                  }
                  if (result.activeFinancialYear && !cancelled) {
                    setActiveFinancialYear(result.activeFinancialYear);
                  }
                  if (result.residentFinancialSummary && !cancelled) {
                    setResidentFinancialSummary(result.residentFinancialSummary);
                  } else if (activeRole !== 'Resident' && !cancelled) {
                    setResidentFinancialSummary(null);
                  }
                  try {
                    sessionStorage.setItem(summaryCacheKey, JSON.stringify({
                      at: Date.now(),
                      summary: result.summary || {},
                      society: result.society || {},
                      ...(result.activeFinancialYear ? { activeFinancialYear: result.activeFinancialYear } : {}),
                      ...(result.residentFinancialSummary ? { residentFinancialSummary: result.residentFinancialSummary } : {}),
                    }));
                  } catch {}
                  writeScopedSnapshotModules(scopeKey, snapshotUpdates, now);
                  dashLoadedOk = true;
                  advanceHonestSyncStep('loading');
                  return hydratedPerms;
                })
                .catch((err) => {
                  if (cancelled) return null;
                  dashLoadedOk = false;
                  capturedDashError = toFriendlyLoadError(err);
                  console.error('ABAS SATHI module load error', { module: 'Role Dashboard Data', role: activeRole, error: String((err as any)?.message || err || 'Unknown error') });
                  if (err instanceof BackendRequestError && err.code === 'AUTH_ERROR') {
                    authReloadTriggered = true;
                    clearAllUserDataCaches();
                    localStorage.removeItem('abasSathiSession');
                    window.location.reload();
                  }
                  return null;
                });

          let resolvedPerms: RolePermissionRecord[] = rolePermissions;
          if (allDashWarm) {
            resolvedPerms = await loadPermissionsFast().then((res) => {
              if (!permCacheWarm) advanceHonestSyncStep('loading');
              return res;
            });
          } else {
            const dashPerms = await dashDataPromise;
            if (Array.isArray(dashPerms) && dashPerms.length > 0) {
              resolvedPerms = dashPerms;
            } else if (!cancelled && !authReloadTriggered && !dashboardProvidedPerms) {
              resolvedPerms = await loadPermissionsFast();
            }
          }
          if (!cancelled) {
            setPermissionsReady(true);
            if (capturedDashError) {
              setDataLoadError(capturedDashError);
              failHonestSync(capturedDashError);
            }
          }

          // Silently pre-warm commonly visited secondary master modules and any permitted calculation modules missing from backend cache.
          let prefetchPromise: Promise<unknown> = Promise.resolve();
          if (!cancelled && !capturedDashError) {
            const effectivePerms = Array.isArray(resolvedPerms) && resolvedPerms.length > 0 ? resolvedPerms : rolePermissions;
            const prefetchCandidates = activeRole === 'Resident'
              ? ['propertyUtilityDetails', 'galleryPhotos', 'financialYears']
              : ['owners', 'ownershipHistory', 'rates', 'expenseCategories', 'financialYears', 'galleryPhotos', ...(['Admin', 'Accountant'].includes(activeRole) ? ['bankAccounts'] : [])];
            const calcModulesToVerify =
              dashLoadedOk && activeRole !== 'Resident'
                ? Array.from(reportCalculationKeys).filter((mod) => canLoadModule(mod, effectivePerms))
                : [];
            const prefetchPool = Array.from(new Set([...prefetchCandidates, ...calcModulesToVerify]));
            const missingPrefetch = prefetchPool.filter((mod) => {
              if (mod === 'expenseCategories') {
                if (effectivePerms.length > 0 && !permissionGranted(effectivePerms, effectiveRoleForLoad, 'Expenses', 'Can_View')) {
                  return false;
                }
              } else if (!canLoadModule(mod, effectivePerms)) {
                return false;
              }
              const c = moduleDataCache.current.get(`${scopeKey}:${mod}`);
              return !c || Date.now() - c.at >= readCacheTtlMs;
            });
            if (missingPrefetch.length > 0) {
              if (!syncStarted) {
                beginHonestSync(missingPrefetch.length + (!hasFreshSummary ? 1 : 0), 'loading');
              } else {
                addExpectedSyncSteps(missingPrefetch.length);
              }
              prefetchPromise = Promise.allSettled(
                missingPrefetch.map((mod) =>
                  loadOne(mod)
                    .then((rows) => applyModuleRows(mod, rows))
                    .catch(() => undefined)
                    .finally(() => advanceHonestSyncStep('loading'))
                )
              );
            }
          }

          await prefetchPromise;

          if (!hasFreshSummary && dashLoadedOk && !cancelled) {
            if (syncStarted) {
              setSyncProgress((prev) =>
                prev.phase === 'syncing' ? { ...prev, stage: 'summary' } : prev
              );
            }
            await apiCall<any>('getDashboardSummary', { viewAsResident: isResidentMode })
              .then((result) => {
                try {
                  sessionStorage.setItem(summaryCacheKey, JSON.stringify({
                    at: Date.now(),
                    summary: result.summary || {},
                    society: result.society || {},
                    ...(result.activeFinancialYear ? { activeFinancialYear: result.activeFinancialYear } : {}),
                    ...(result.residentFinancialSummary ? { residentFinancialSummary: result.residentFinancialSummary } : {}),
                  }));
                } catch {}
                if (result.society && !cancelled) {
                  const nextSoc = buildSocietySettings(result.society, session);
                  setSocietySettings(nextSoc);
                  syncSocietyToSession(nextSoc);
                }
                if (result.activeFinancialYear && !cancelled) {
                  setActiveFinancialYear(result.activeFinancialYear);
                }
                if (result.residentFinancialSummary && !cancelled) {
                  setResidentFinancialSummary(result.residentFinancialSummary);
                }
                console.info('ABAS SATHI dashboard summary timing', { role: activeRole, status: result.status || 'unknown' });
                advanceHonestSyncStep('summary');
              })
              .catch((err) => {
                console.warn('ABAS SATHI dashboard summary background refresh skipped', { role: activeRole, error: String(err || 'Unknown error') });
                advanceHonestSyncStep('summary');
              });
          }

          if (!capturedDashError && !cancelled) {
            completeHonestSync();
          }
        } else {
          // Progressive per-module loading: each screen updates as soon as each module resolves.
          const summaryCacheKey = currentPreviewScope
            ? `abasSathiDashboardSummary:${session.societyCode}:${session.user?.userId}:${currentPreviewScope}`
            : `abasSathiDashboardSummary:${session.societyCode}:${session.user?.userId}`;
          const needsResidentFinancialSummary =
            activeRole === 'Resident' &&
            ['resident_bills', 'resident_pay', 'resident_history', 'resident_reports'].includes(activeTab);
          let hasFreshResidentSummary = false;
          if (needsResidentFinancialSummary && !isForcedRefresh) {
            try {
              const cachedSummary = JSON.parse(sessionStorage.getItem(summaryCacheKey) || 'null');
              if (cachedSummary && Date.now() - Number(cachedSummary.at || 0) < 60000 && cachedSummary.residentFinancialSummary) {
                hasFreshResidentSummary = true;
                if (!cancelled) {
                  if (cachedSummary.activeFinancialYear) setActiveFinancialYear(cachedSummary.activeFinancialYear);
                  setResidentFinancialSummary(cachedSummary.residentFinancialSummary);
                }
              }
            } catch {}
          }
          const shouldFetchResidentSummary = needsResidentFinancialSummary && !hasFreshResidentSummary;

          const uncachedModules = permittedRequested.filter((mod) => {
            if (isForcedRefresh) return true;
            const c = moduleDataCache.current.get(`${scopeKey}:${mod}`);
            return !c || Date.now() - c.at >= readCacheTtlMs;
          });
          if (uncachedModules.length > 0 || isForcedRefresh || shouldFetchResidentSummary) {
            beginHonestSync(Math.max(1, uncachedModules.length + (shouldFetchResidentSummary ? 1 : 0)), 'loading');
          }
          let capturedTabError = '';
          const tasks: Array<Promise<unknown>> = permittedRequested.map((mod) => {
            const needsNetwork = isForcedRefresh || uncachedModules.includes(mod);
            if (mod === 'rolePermissions') {
              return loadPermissionsFast().finally(() => {
                if (needsNetwork) advanceHonestSyncStep('loading');
              });
            }
            return loadOne(mod, isForcedRefresh)
              .then((rows) => {
                applyModuleRows(mod, rows);
                if (needsNetwork) advanceHonestSyncStep('loading');
              })
              .catch((err) => {
                if (cancelled) return;
                if (!capturedTabError) capturedTabError = toFriendlyLoadError(err);
                console.error('ABAS SATHI module load error', { module: mod, role: activeRole, error: String((err as any)?.message || err || 'Unknown error') });
                if (err instanceof BackendRequestError && err.code === 'AUTH_ERROR') {
                  clearAllUserDataCaches();
                  localStorage.removeItem('abasSathiSession');
                  window.location.reload();
                }
              });
          });
          if (shouldFetchResidentSummary) {
            tasks.push(
              apiCall<any>('getDashboardSummary', {
                viewAsResident: isResidentMode,
                ...(isForcedRefresh ? { refresh: true } : {}),
              })
                .then((result) => {
                  try {
                    sessionStorage.setItem(summaryCacheKey, JSON.stringify({
                      at: Date.now(),
                      summary: result.summary || {},
                      society: result.society || {},
                      ...(result.activeFinancialYear ? { activeFinancialYear: result.activeFinancialYear } : {}),
                      ...(result.residentFinancialSummary ? { residentFinancialSummary: result.residentFinancialSummary } : {}),
                    }));
                  } catch {}
                  if (!cancelled) {
                    if (result.activeFinancialYear) setActiveFinancialYear(result.activeFinancialYear);
                    if (result.residentFinancialSummary) setResidentFinancialSummary(result.residentFinancialSummary);
                  }
                  advanceHonestSyncStep('summary');
                })
                .catch(() => {
                  advanceHonestSyncStep('summary');
                })
            );
          }
          await Promise.allSettled(tasks);
          if (!cancelled) {
            if (capturedTabError) {
              setDataLoadError(capturedTabError);
              failHonestSync(capturedTabError);
            } else if (syncStarted) {
              completeHonestSync();
            }
          }
        }

        if (cancelled) return;
        setPermissionsReady(true);
        console.info('ABAS SATHI screen load timing', { tab: activeTab, role: activeRole, modules: permittedRequested.length });
      } catch (error:any) {
        setPermissionsReady(true);
        const friendlyErr = toFriendlyLoadError(error);
        if (!cancelled) {
          setDataLoadError(friendlyErr);
          setSyncProgress((prev) =>
            prev.active
              ? {
                  active: true,
                  phase: 'error',
                  percent: Math.max(10, prev.percent),
                  stage: 'error',
                  error: friendlyErr,
                }
              : prev
          );
        }
        console.error('ABAS SATHI selective database load failed:', error);
        if (String(error?.message || '').toLowerCase().includes('session')) {
          clearAllUserDataCaches();
          localStorage.removeItem('abasSathiSession'); window.location.reload();
        }
      } finally {
        if (!cancelled) {
          setIsRefreshingData(false);
          setIsDashboardLoading(false);
        }
        const pendingResolvers = refreshResolversRef.current.splice(0);
        pendingResolvers.forEach((resolve) => resolve());
      }
    };
    load();
    return () => { cancelled = true; };
  }, [
    googleConfig.appsScriptWebAppUrl,
    activeTab,
    actualRole,
    activeRole,
    isResidentMode,
    activeRole === 'Resident' ? effectiveResidentPropertyId : '',
    refreshNonce,
    currentUser.UserID,
    currentUser.PropertyID,
    currentUser.Ownership_ID,
    currentUser.Account_Status,
  ]);

  const refreshActiveData = async () => {
    let session: any = {};
    try { session = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    if (!session.token) return;
    const sessionRole = normalizeAuthRole(session.user?.role) || session.user?.role;
    const scopeKey = buildScopeKey(session.societyCode, session.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
    for (const key of Array.from(moduleDataCache.current.keys())) {
      if (key.startsWith(`${scopeKey}:`)) moduleDataCache.current.delete(key);
    }
    clearPeriodPageCache();
    invalidateScopedSnapshotModules(scopeKey);
    clearFundBalanceCache(session.societyCode, session.user?.userId);
    forceRefreshRef.current = true;
    setIsRefreshingData(true);
    setPeriodDataRevision((v) => v + 1);
    await new Promise<void>((resolve) => {
      refreshResolversRef.current.push(resolve);
      setRefreshNonce((n) => n + 1);
    });
  };

  const fetchModulePeriodPage = async <T = any,>(
    params: ModulePeriodPageParams
  ): Promise<ModulePeriodPageResult<T>> => {
    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(params.limit) || 50)));
    const fyId = String(params.fyId || '').trim();
    const fromDate = String(params.fromDate || '').trim();
    const toDate = String(params.toDate || '').trim();
    const month = typeof params.month === 'number' ? params.month : 0;
    const status = String(params.status || '').trim();
    const sort = params.sort === 'desc' || params.sort === 'asc' ? params.sort : '';
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}

    if (!saved.token || !baseUrl) {
      const rawSourceRows =
        params.module === 'invoices'
          ? invoices
          : params.module === 'receipts'
            ? receipts
            : params.module === 'expenses'
              ? expenses
              : billAllocations;
      const localPropId = residentProperty?.PropertyID || effectiveResidentPropertyId || currentUser.PropertyID;
      const localOwnId = residentOwnershipId || currentUser.Ownership_ID;
      const localOwnerIds = Array.from(
        new Set(
          [
            ...ownerships
              .filter(
                (o) =>
                  String(o.PropertyID || '').trim().toUpperCase() === String(localPropId || '').trim().toUpperCase() &&
                  (!localOwnId || String(o.Ownership_ID || '').trim().toUpperCase() === String(localOwnId || '').trim().toUpperCase())
              )
              .map((o) => String(o.OwnerID || '').trim())
              .filter(Boolean),
            ...(!isAdminResidentPreview && currentUser.OwnerID ? [String(currentUser.OwnerID).trim()] : []),
          ].filter(Boolean)
        )
      );
      const sourceRows =
        activeRole === 'Resident' && params.module !== 'expenses'
          ? filterResidentScopedRecords(rawSourceRows as any[], localPropId, localOwnId, {
              ownerIds: localOwnerIds,
              allowBlankOwnershipIfOwnerMatches: params.module === 'receipts',
            })
          : rawSourceRows;
      const dateField =
        params.module === 'invoices'
          ? 'Billing_Date'
          : params.module === 'receipts'
            ? 'Date_Of_Received'
            : params.module === 'expenses'
              ? 'Payment_Date'
              : 'Allocation_Date';
      const statusField =
        params.module === 'invoices'
          ? 'Invoice_Status'
          : params.module === 'receipts'
            ? 'Receipt_Status'
            : params.module === 'expenses'
              ? 'Expense_Status'
              : 'Status';
      const filtered = sourceRows.filter((row: any) => {
        if (status && String(row?.[statusField] || '') !== status) return false;
        if (fromDate || toDate || (month >= 1 && month <= 12)) {
          return matchesFinancialYearAndMonth(row?.[dateField] || row?.Created_At, fromDate, toDate, month);
        }
        return true;
      });
      const ordered = sort === 'desc' ? filtered.slice().reverse() : filtered;
      const total = ordered.length;
      const totalPages = Math.ceil(total / limit);
      const start = (page - 1) * limit;
      return {
        data: ordered.slice(start, start + limit) as T[],
        pagination: { page, limit, total, totalPages },
      };
    }

    const sessionRole = normalizeAuthRole(saved.user?.role) || saved.user?.role || activeRole;
    const scopeKey = buildScopeKey(saved.societyCode, saved.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
    const cacheKey = `${scopeKey}:period:${params.module}:${fyId}:${fromDate}:${toDate}:${month}:${status}:${sort}:${page}:${limit}`;

    if (!params.forceRefresh) {
      const cached = periodPageCache.current.get(cacheKey);
      if (cached && Date.now() - cached.at < readCacheTtlMs) {
        return cached.result as ModulePeriodPageResult<T>;
      }
    }

    const pending = inFlightPeriodReads.current.get(cacheKey);
    if (pending) return pending as Promise<ModulePeriodPageResult<T>>;

    const task = (async () => {
      const result: any = await apiCall('getModuleData', {
        module: params.module,
        page,
        limit,
        ...(fyId ? { fyId } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
        ...(month >= 1 && month <= 12 ? { month } : {}),
        ...(status ? { status } : {}),
        ...(sort ? { sort } : {}),
      });
      if (!Array.isArray(result?.data)) {
        throw new BackendRequestError(`Unexpected response format for ${params.module}`, undefined, true);
      }
      const normalized = normalizeModuleRows(result.data);
      const total = Math.max(0, Number(result.pagination?.total ?? normalized.length));
      const totalPages = Math.max(0, Number(result.pagination?.totalPages ?? Math.ceil(total / limit)));
      const pageResult: ModulePeriodPageResult<T> = {
        data: normalized as T[],
        pagination: {
          page: Number(result.pagination?.page || page),
          limit: Number(result.pagination?.limit || limit),
          total,
          totalPages,
        },
      };
      periodPageCache.current.set(cacheKey, { at: Date.now(), result: pageResult });
      return pageResult;
    })();

    inFlightPeriodReads.current.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightPeriodReads.current.delete(cacheKey);
    }
  };

  const fetchPropertyBillingHistory = async (
    propertyId: string
  ): Promise<{ invoices: InvoiceRegister[]; receipts: FundInflowRegister[] }> => {
    const cleanPropertyId = String(propertyId || '').trim();
    if (!cleanPropertyId) return { invoices: [], receipts: [] };
    const normPropId = cleanPropertyId.toUpperCase();
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}

    if (!saved.token || !baseUrl) {
      return {
        invoices: invoices.filter((inv) => String(inv.PropertyID || '').trim().toUpperCase() === normPropId),
        receipts: receipts.filter((rec) => String(rec.PropertyID || '').trim().toUpperCase() === normPropId),
      };
    }

    const sessionRole = normalizeAuthRole(saved.user?.role) || saved.user?.role || activeRole;
    const scopeKey = buildScopeKey(saved.societyCode, saved.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
    const cacheKey = `${scopeKey}:propHistory:${normPropId}`;

    const cached = propertyHistoryCache.current.get(cacheKey);
    if (cached && Date.now() - cached.at < readCacheTtlMs) {
      return cached.data;
    }

    const pending = inFlightPropertyHistoryReads.current.get(cacheKey);
    if (pending) return pending;

    const fetchAllPagesForProperty = async <T,>(mod: 'invoices' | 'receipts'): Promise<T[]> => {
      const extraParams = {
        ...(mod === 'invoices' ? { includeAllFinancialYears: true } : {}),
        ...(actualRole === 'Admin' && activeRole === 'Resident' && !effectiveResidentPropertyId
          ? { previewPropertyId: cleanPropertyId }
          : {}),
      };
      const first: any = await apiCall('getModuleData', {
        module: mod,
        propertyId: cleanPropertyId,
        page: 1,
        limit: 200,
        ...extraParams,
      });
      const rows: any[] = Array.isArray(first?.data) ? [...first.data] : [];
      const totalPages = Math.max(1, Number(first?.pagination?.totalPages || 1));
      for (let p = 2; p <= totalPages; p += 1) {
        const next: any = await apiCall('getModuleData', {
          module: mod,
          propertyId: cleanPropertyId,
          page: p,
          limit: 200,
          ...extraParams,
        });
        if (Array.isArray(next?.data)) rows.push(...next.data);
      }
      return normalizeModuleRows(rows) as T[];
    };

    const task = (async () => {
      const [invRes, recRes] = await Promise.allSettled([
        fetchAllPagesForProperty<InvoiceRegister>('invoices'),
        fetchAllPagesForProperty<FundInflowRegister>('receipts'),
      ]);
      if (invRes.status === 'rejected' && recRes.status === 'rejected') {
        throw invRes.reason;
      }
      const payload = {
        invoices: invRes.status === 'fulfilled' ? invRes.value : [],
        receipts: recRes.status === 'fulfilled' ? recRes.value : [],
      };
      if (invRes.status === 'fulfilled' && recRes.status === 'fulfilled') {
        propertyHistoryCache.current.set(cacheKey, { at: Date.now(), data: payload });
      }
      return payload;
    })();

    inFlightPropertyHistoryReads.current.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightPropertyHistoryReads.current.delete(cacheKey);
    }
  };

  const ensureBankAccountsLoaded = async (): Promise<BankAccountMaster[]> => {
    if (bankAccounts.length > 0) return bankAccounts;
    if (!['Admin', 'Accountant'].includes(activeRole)) return bankAccounts;
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    if (!saved.token || !baseUrl) return bankAccounts;
    const sessionRole = normalizeAuthRole(saved.user?.role) || saved.user?.role || activeRole;
    const scopeKey = buildScopeKey(saved.societyCode, saved.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
    const cacheKey = `${scopeKey}:bankAccounts`;
    const cached = moduleDataCache.current.get(cacheKey);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0 && Date.now() - cached.at < readCacheTtlMs) {
      setBankAccounts(cached.data as BankAccountMaster[]);
      return cached.data as BankAccountMaster[];
    }
    try {
      const first: any = await apiCall('getModuleData', {
        module: 'bankAccounts',
        page: 1,
        limit: 200,
      });
      const rows: any[] = Array.isArray(first?.data) ? [...first.data] : [];
      const totalPages = Math.min(20, Math.max(1, Number(first?.pagination?.totalPages || 1)));
      for (let p = 2; p <= totalPages; p += 1) {
        const next: any = await apiCall('getModuleData', {
          module: 'bankAccounts',
          page: p,
          limit: 200,
        });
        if (Array.isArray(next?.data)) rows.push(...next.data);
      }
      const normalized = normalizeModuleRows(rows) as BankAccountMaster[];
      const now = Date.now();
      moduleDataCache.current.set(cacheKey, { at: now, data: normalized });
      writeScopedSnapshotModules(scopeKey, { bankAccounts: normalized }, now);
      setBankAccounts(normalized);
      return normalized;
    } catch {
      return bankAccounts;
    }
  };

  // Helper to add audit log
  const logAction = (action: AuditLog['Action_Type'], module: string, recordId: string, oldVal: string, newVal: string, remarks: string) => {
    const newLog: AuditLog = {
      Log_ID: `LOG-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      UserID: currentUser.UserID,
      User_Name: currentUser.Full_Name,
      Action_Type: action,
      Module_Name: module,
      Record_ID: recordId,
      Old_Value: oldVal,
      New_Value: newVal,
      Action_DateTime: new Date().toISOString().replace('T', ' ').substring(0, 19),
      Remarks: remarks,
    };
    setAuditLogs((prev) => [newLog, ...prev]);
  };

  // Find resident's property (for Admin Resident preview, falls back to societyProperties pool)
  const residentProperty = effectiveResidentPropertyId
    ? (societyProperties.find((p) => String(p.PropertyID || '').trim().toUpperCase() === effectiveResidentPropertyId.toUpperCase())
      || properties.find((p) => String(p.PropertyID || '').trim().toUpperCase() === effectiveResidentPropertyId.toUpperCase())
      || null)
    : (activeRole === 'Resident' ? null : (properties[0] || null));

  const switchUser = (userId: string) => {
    // Role simulation is disabled in the authenticated production context.
    // Only the authenticated user may be selected; this prevents client-side role spoofing.
    if (String(userId) !== String(currentUser.UserID)) return;
    setActiveRole(actualRole);
    setActiveTab('dashboard');
  };

  // Keep currentUser synchronized when App refreshes profile from backend getMyProfile.
  useEffect(() => {
    if (!sessionUser) return;
    const allowClear = Boolean((sessionUser as any)?.mappingCleared);
    const nextUid = String(sessionUser.userId || '').trim();
    const incomingPid = String(sessionUser.propertyId || '').trim();
    const incomingOid = String(sessionUser.ownershipId || '').trim();
    const incomingOwnerId = String((sessionUser as any).ownerId || '').trim();
    const nextStatus = (String(sessionUser.accountStatus || 'Active').trim() || 'Active') as UserMaster['Account_Status'];
    const nextRole = normalizeAuthRole(sessionUser.role) || currentUser.Role;
    setCurrentUser((prev) => {
      const nextPid = incomingPid || (allowClear ? null : prev.PropertyID || null);
      const nextOid = incomingOid || (allowClear ? null : prev.Ownership_ID || null);
      const nextOwnerId = incomingOwnerId || (allowClear ? null : prev.OwnerID || null);
      if (
        prev.UserID === nextUid &&
        (prev.PropertyID || null) === nextPid &&
        (prev.Ownership_ID || null) === nextOid &&
        (prev.OwnerID || null) === nextOwnerId &&
        prev.Account_Status === nextStatus &&
        prev.Role === nextRole &&
        prev.Full_Name === String(sessionUser.fullName || prev.Full_Name)
      ) {
        return prev;
      }
      return {
        ...prev,
        UserID: nextUid || prev.UserID,
        Full_Name: String(sessionUser.fullName || prev.Full_Name || ''),
        Email_ID: String(sessionUser.email || prev.Email_ID || ''),
        Mobile_No: String(sessionUser.mobile || prev.Mobile_No || ''),
        Role: nextRole,
        PropertyID: nextPid,
        Ownership_ID: nextOid,
        OwnerID: nextOwnerId,
        Account_Status: nextStatus,
      };
    });
  }, [
    sessionUser?.userId,
    sessionUser?.fullName,
    sessionUser?.email,
    sessionUser?.mobile,
    sessionUser?.role,
    sessionUser?.propertyId,
    sessionUser?.ownershipId,
    (sessionUser as any)?.ownerId,
    sessionUser?.accountStatus,
  ]);

  // Keep currentUser.Ownership_ID synchronized from Ownership History only for staff preview mode.
  // Real Residents must have an explicit Ownership_ID assigned in User Master.
  useEffect(() => {
    if (actualRole === 'Resident') return;
    if (!currentUser.PropertyID || currentUser.Ownership_ID || ownerships.length === 0) return;
    const match = ownerships.find(
      (o) =>
        String(o.PropertyID || '').trim().toUpperCase() === String(currentUser.PropertyID || '').trim().toUpperCase() &&
        String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
    );
    if (match?.Ownership_ID) {
      setCurrentUser((prev) => (prev.Ownership_ID ? prev : { ...prev, Ownership_ID: String(match.Ownership_ID) }));
    }
  }, [actualRole, currentUser.PropertyID, currentUser.Ownership_ID, ownerships]);

  const handleRoleChange = (role: UserRole) => {
    // UI display/preview mode only. This never changes the authenticated user's actual role.
    const hasLinkedProp = Boolean(currentUser.PropertyID && currentUser.Ownership_ID);
    if (!canSwitchToPreviewRole(actualRole, role, hasLinkedProp)) return;
    if (actualRole === 'Admin' && role === 'Resident' && !previewPropertyId) {
      const target = resolveAdminResidentPreviewTarget({
        actualRole: 'Admin',
        activeRole: 'Resident',
        currentUserPropertyId: currentUser.PropertyID,
        currentUserOwnershipId: currentUser.Ownership_ID,
        previewPropertyId: '',
        societyProperties,
        properties,
        societyOwnerships,
        ownerships,
      });
      if (target.propertyId) setPreviewPropertyIdState(target.propertyId);
    }
    setResidentFinancialSummary(null);
    setIsResidentMode(role === 'Resident' && actualRole !== 'Resident');
    setActiveRole(role);
    setActiveTab('dashboard');
  };
  const toggleResidentMode = () => {
    if (actualRole === 'Admin') {
      handleRoleChange(activeRole === 'Resident' ? 'Admin' : 'Resident');
      return true;
    }
    if (!['Committee','Accountant'].includes(actualRole)) return false;
    const matchedOwnershipId =
      currentUser.Ownership_ID ||
      ownerships.find(
        (o) =>
          String(o.PropertyID || '').trim() === String(currentUser.PropertyID || '').trim() &&
          String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
      )?.Ownership_ID ||
      null;
    if (matchedOwnershipId && !currentUser.Ownership_ID) {
      setCurrentUser((prev) => ({ ...prev, Ownership_ID: String(matchedOwnershipId) }));
    }
    if (!currentUser.PropertyID || (!currentUser.Ownership_ID && !matchedOwnershipId)) return false;
    setResidentFinancialSummary(null);
    setIsResidentMode(prev => {
      const next = !prev;
      setActiveRole(next ? 'Resident' : actualRole);
      return next;
    });
    setActiveTab('dashboard');
    return true;
  };
  const hasPermission = (moduleName: string, action: PermissionAction = 'Can_View') => {
    return permissionGranted(rolePermissions, activeRole, moduleName, action);
  };
  const canAccessTab = (tab: string) => {
    if (tab === 'profile' || tab === 'settings_about') return true;
    if (tab === 'settings_dashboard_view') return actualRole === 'Admin';
    if (tab === 'settings_role_permissions') return actualRole === 'Admin' && activeRole === 'Admin';
    if (tab === 'settings_master') return activeRole !== 'Resident' && actualRole !== 'Resident' && ['Account Heads','Financial Year Management','Bank Accounts','Properties & Residents','Owner Management','Expenses'].some(m=>hasPermission(m,'Can_View'));
    const effectiveRole = activeRole;
    if (effectiveRole === 'Resident') {
      const residentAliases: Record<string, string[]> = {
        dashboard: ['Dashboard', 'Resident Portal'],
        resident_flat: ['My Flat', 'Properties & Residents', 'Resident Portal'],
        resident_bills: ['My Bills', 'Maintenance & Invoices', 'Resident Portal'],
        resident_pay: ['Pay Now', 'Payments'],
        resident_history: ['Payment History', 'Payments', 'Fund Inflow', 'Resident Portal'],
        resident_requests: ['Activity Requests', 'Resident Portal'],
        resident_notices: ['Notices & Gallery', 'Notices', 'Gallery', 'Resident Portal'],
        resident_reports: ['Resident Portal', 'Reports', 'My Bills'],
      };
      const candidates = residentAliases[tab];
      if (candidates) {
        const reqAction = actionForTab(tab);
        return candidates.some((m) => hasPermission(m, 'Can_View') && hasPermission(m, reqAction));
      }
    }
    if (tab === 'expenses_register') {
      return (
        hasPermission('Expenses', 'Can_View') ||
        hasExpenseRegisterPermission(rolePermissions, effectiveRole, 'Can_View')
      );
    }
    const moduleName = moduleForTab(tab);
    return moduleName ? hasPermission(moduleName, 'Can_View') && hasPermission(moduleName, actionForTab(tab)) : false;
  };
  const refreshRolePermissions = async () => {
    const saved:any = (()=>{try{return JSON.parse(localStorage.getItem('abasSathiSession')||'{}')}catch{return {}}})();
    if(!saved.token)return;
    const res:any=await apiCall(actualRole==='Admin'?'getModuleData':'getMyPermissions',{module:'rolePermissions',viewAsResident:isResidentMode,page:1,limit:200});
    const rows = Array.isArray(res.data)?res.data:[];
    setRolePermissions(rows);
    const permCacheRole = actualRole === 'Admin' ? 'Admin' : (isResidentMode ? 'Resident' : saved.user?.role);
    writeCachedPermissions(saved.societyCode, permCacheRole, rows);
    const scopeKey = buildScopeKey(saved.societyCode, saved.user?.userId, saved.user?.role, isResidentMode, currentPreviewScope);
    moduleDataCache.current.set(`${scopeKey}:rolePermissions`, { at: Date.now(), data: rows });
  };
  const deleteRolePermission = async (permissionId:string) => {
    await apiCall('deleteRolePermission',{permissionId});
    await refreshRolePermissions();
  };

  const uploadPrivateFile: AppContextType['uploadPrivateFile'] = async (
    file,
    category,
    propertyId,
    ownerId,
    relatedModule,
    relatedRecordId,
    options
  ) => {
    const isPaymentProof = String(category || '').trim().toLowerCase() === 'payment proof';
    const maxBytes = isPaymentProof ? 512 * 1024 : 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(
        isPaymentProof
          ? 'File size exceeds the maximum allowed limit of 0.5 MB even after compression. Please select another file.'
          : 'File size must not exceed 5 MB.'
      );
    }
    const lowerName = String(file.name || '').trim().toLowerCase();
    const resolvedMime =
      file.type && ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())
        ? file.type.toLowerCase()
        : lowerName.endsWith('.pdf')
        ? 'application/pdf'
        : lowerName.endsWith('.png')
        ? 'image/png'
        : lowerName.endsWith('.webp')
        ? 'image/webp'
        : /\.(jpe?g)$/i.test(lowerName)
        ? 'image/jpeg'
        : '';
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(resolvedMime)) {
      throw new Error('Only PDF, JPG, JPEG, PNG and WEBP files are accepted.');
    }
    options?.onProgress?.(20, 'preparing');
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
    }
    const base64 = btoa(binary);
    options?.onProgress?.(55, 'uploading');
    const result: any = await apiCall('uploadPrivateFile', {
      fileName: file.name,
      mimeType: resolvedMime,
      base64,
      category,
      propertyId: propertyId || '',
      ownerId: ownerId || '',
      relatedModule: relatedModule || '',
      relatedRecordId: relatedRecordId || '',
      proofFlow: options?.proofFlow || '',
      receiptNumber: options?.receiptNumber || '',
      paymentDate: options?.paymentDate || '',
    });
    if (!result.data?.fileId) throw new Error('Drive upload did not return a file reference.');
    options?.onProgress?.(100, 'done');
    if (relatedModule === 'ownershipHistory' && relatedRecordId) {
      setOwnerships((prev) =>
        prev.map((o) =>
          String(o.Ownership_ID || '').trim().toUpperCase() === String(relatedRecordId).trim().toUpperCase()
            ? { ...o, Owner_Document: String(result.data.fileId) }
            : o
        )
      );
    }
    if (relatedModule === 'receipts' && relatedRecordId) {
      setReceipts((prev) =>
        prev.map((r) =>
          String(r.Transaction_ID || '').trim().toUpperCase() === String(relatedRecordId).trim().toUpperCase()
            ? { ...r, File_Reference: String(result.data.fileId) }
            : r
        )
      );
    }
    if (relatedModule === 'expenses' && relatedRecordId) {
      setExpenses((prev) =>
        prev.map((exp) =>
          String(exp.Expense_ID || '').trim().toUpperCase() === String(relatedRecordId).trim().toUpperCase()
            ? { ...exp, File_Reference: String(result.data.fileId) }
            : exp
        )
      );
    }
    return result.data;
  };

  const createModuleRecord = (module: string, record: Record<string, unknown>) =>
    apiCall('createRecord', { module, record });
  const updateModuleRecord = (module: string, recordId: string, record: Record<string, unknown>) =>
    apiCall('updateRecord', { module, recordId, record });
  const updateResidentOwnershipRecord = async (
    ownershipId: string,
    updates: Partial<ResidentOwnershipEditableFields>
  ): Promise<OwnershipHistory> => {
    if (isAdminResidentPreview) {
      throw new Error('Admin Resident Preview is read-only. Switch back to Admin view to edit ownership details.');
    }
    const targetId = String(ownershipId || '').trim();
    if (!targetId) throw new Error('Ownership_ID is required.');
    const existing = ownerships.find(
      (o) => String(o.Ownership_ID || '').trim().toUpperCase() === targetId.toUpperCase()
    );
    let savedSession: any = {};
    try { savedSession = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    if (savedSession.token && baseUrl) {
      const res: any = await apiCall('updateRecord', {
        module: 'ownershipHistory',
        recordId: targetId,
        record: updates,
      });
      const serverRow = res?.data?.record ? normalizeModuleRows([res.data.record])[0] : null;
      const merged = ({ ...(existing || {}), ...(updates || {}), ...(serverRow || {}), Ownership_ID: existing?.Ownership_ID || targetId }) as OwnershipHistory;
      setOwnerships((prev) => {
        const hasMatch = prev.some((o) => String(o.Ownership_ID || '').trim().toUpperCase() === targetId.toUpperCase());
        const nextList = hasMatch
          ? prev.map((o) => (String(o.Ownership_ID || '').trim().toUpperCase() === targetId.toUpperCase() ? merged : o))
          : [merged, ...prev];
        const sessionRole = normalizeAuthRole(savedSession.user?.role) || savedSession.user?.role || activeRole;
        const scopeKey = buildScopeKey(savedSession.societyCode, savedSession.user?.userId, sessionRole, isResidentMode, currentPreviewScope);
        const now = Date.now();
        moduleDataCache.current.set(`${scopeKey}:ownershipHistory`, { at: now, data: nextList });
        writeScopedSnapshotModules(scopeKey, { ownershipHistory: nextList }, now);
        return nextList;
      });
      return merged;
    }
    const localUpdated = ({ ...(existing || {}), ...(updates || {}), Ownership_ID: existing?.Ownership_ID || targetId }) as OwnershipHistory;
    setOwnerships((prev) =>
      prev.map((o) => (String(o.Ownership_ID || '').trim().toUpperCase() === targetId.toUpperCase() ? localUpdated : o))
    );
    return localUpdated;
  };
  const cancelModuleRecord = (module: string, recordId: string, reason: string) =>
    apiCall('cancelRecord', { module, recordId, reason });
  const getPrivateFile = (fileId: string, propertyId?: string) =>
    apiCall('getPrivateFile', { fileId, propertyId: propertyId || '' });
  const createSocietyBackup = () => apiCall('createSocietyBackup');
  const configureAutomatedBackup = (enabled: boolean) => apiCall('configureAutomatedBackup', { enabled });
  const restoreSocietyBackup = (backupFileId: string) => apiCall('restoreSocietyBackup', { backupFileId });
  const listSocietyBackups = async () => { const result:any=await apiCall('listSocietyBackups'); return Array.isArray(result.data)?result.data:[]; };
  const listRecoveryOperations = async () => { const result:any=await apiCall('listRecoveryOperations'); return Array.isArray(result.data)?result.data:[]; };
  const listPrivateFiles = async (category?: string) => {
    const result: any = await apiCall('listPrivateFiles', { category: category || '', limit: 200 });
    return Array.isArray(result.data) ? result.data : [];
  };
  const getReport = (reportType: string, filters: Record<string, unknown> = {}) =>
    apiCall('getReports', { reportType, ...filters });
  const createReportSnapshot = (asOfDate: string, remarks = '') =>
    apiCall('createReportSnapshot', { reportType: 'Balance Sheet', asOfDate, remarks });
  const approveReportSnapshot = (snapshotId: string) =>
    apiCall('approveReportSnapshot', { snapshotId });
  const listReportSnapshots = async () => { const result:any=await apiCall('listReportSnapshots'); return Array.isArray(result.data)?result.data:[]; };
  const postOpeningBalances = (entries: Array<{accountCode?:string;accountName:string;accountType:string;debit:number;credit:number}>, effectiveDate: string) =>
    apiCall('postOpeningBalances', { entries, effectiveDate });
  const getFundBalanceSummary = () => apiCall('getFundBalanceSummary');
  const getYearEndClosingPreview = (fyId: string, initialCashOpening = 0) => apiCall('getYearEndClosingPreview', { fyId, initialCashOpening });
  const finalizeYearEndClosing = (fyId: string, rows: any[], remarks = '', initialCashOpening = 0) => apiCall('finalizeYearEndClosing', { fyId, rows, remarks, initialCashOpening });

  const cancelInvoice = async (invoiceId: string, reason: string): Promise<void> => {
    await apiCall('cancelInvoice', { invoiceId, reason });
    setInvoices(prev=>prev.map(x=>x.InvoiceID===invoiceId?{...x,Invoice_Status:'Cancelled',Cancellation_Reason:reason}:x));
  };

  const applyAdvanceMutationResults = (data: any) => {
    const rawAllocations = Array.isArray(data?.allocationRows) ? data.allocationRows : [];
    const newAllocRows = rawAllocations.length > 0 ? (normalizeModuleRows(rawAllocations) as BillWiseDetails[]) : [];
    if (newAllocRows.length > 0) {
      setBillAllocations((prev) => {
        const seen = new Set(newAllocRows.map((a) => String(a.Allocation_ID || '').trim().toUpperCase()).filter(Boolean));
        return [...newAllocRows, ...prev.filter((a) => !seen.has(String(a.Allocation_ID || '').trim().toUpperCase()))];
      });
    }
    const rawReceiptUpdates = Array.isArray(data?.receiptUpdates) ? data.receiptUpdates : [];
    if (rawReceiptUpdates.length > 0) {
      const updateByTxn = new Map<string, number>();
      rawReceiptUpdates.forEach((u: any) => {
        const txnKey = String(u?.Transaction_ID || '').trim().toUpperCase();
        if (txnKey && Number.isFinite(Number(u?.Unallocated_Amount))) {
          updateByTxn.set(txnKey, Math.max(0, roundMoney(Number(u.Unallocated_Amount))));
        }
      });
      if (updateByTxn.size > 0) {
        setReceipts((prev) =>
          prev.map((rec) => {
            const k = String(rec.Transaction_ID || '').trim().toUpperCase();
            if (!updateByTxn.has(k)) return rec;
            return { ...rec, Unallocated_Amount: updateByTxn.get(k)! };
          })
        );
      }
    }
  };

  // Generate invoice on the server; UI state changes only after server confirmation.
  const generateInvoice = async (params: {
    propertyId: string; rateId: string; billingDate?: string; billPeriodFrom: string; billPeriodTo: string; dueDate: string;
    lateFee?: number; discount?: number; adjustment?: number; invoiceDescription?: string; remarks?: string; quantity?: number;
    electricityMeterReading?: number; electricityMeterReadingDate?: string; previousMeterReading?: number;
    meterResetApproved?: boolean; meterResetReason?: string; adjustAdvance?: boolean;
  }): Promise<InvoiceRegister & { advanceAdjusted?: number; advanceUsage?: any[] }> => {
    const result: any = await apiCall('generateInvoice', { ...params });
    const rawInvoice = result.data?.invoice;
    const normalizedInv = rawInvoice ? (normalizeModuleRows([rawInvoice])[0] as InvoiceRegister) : undefined;
    if (!normalizedInv) throw new Error('The server did not return the generated invoice. Refresh the invoice register before retrying.');
    const invoice: InvoiceRegister & { advanceAdjusted?: number; advanceUsage?: any[] } = {
      ...normalizedInv,
      Created_By_Name:
        normalizedInv.Created_By_Name ||
        (String(normalizedInv.Created_By || '').trim().toUpperCase() === String(currentUser.UserID || '').trim().toUpperCase()
          ? currentUser.Full_Name
          : undefined),
      Approved_By_Name:
        normalizedInv.Approved_By_Name ||
        (String(normalizedInv.Approved_By || '').trim().toUpperCase() === String(currentUser.UserID || '').trim().toUpperCase()
          ? currentUser.Full_Name
          : undefined),
      advanceAdjusted: Number(result.data?.advanceAdjusted || 0),
      advanceUsage: Array.isArray(result.data?.advanceUsage) ? result.data.advanceUsage : [],
    };
    setInvoices(prev => [invoice, ...prev.filter(x => x.InvoiceID !== invoice.InvoiceID)]);
    applyAdvanceMutationResults(result.data);
    void refreshActiveData().catch(() => {});
    return invoice;
  };

  const generateInvoicesBatch = async (
    items: Array<{
      propertyId: string; flatNo?: string; rateId: string; billingDate?: string; billPeriodFrom: string; billPeriodTo: string; dueDate: string;
      lateFee?: number; discount?: number; adjustment?: number; invoiceDescription?: string; remarks?: string; quantity?: number;
      electricityMeterReading?: number; electricityMeterReadingDate?: string; previousMeterReading?: number;
      meterResetApproved?: boolean; meterResetReason?: string; adjustAdvance?: boolean;
    }>,
    options?: { adjustAdvance?: boolean }
  ) => {
    const result: any = await apiCall('generateInvoicesBatch', {
      items,
      ...(options?.adjustAdvance ? { adjustAdvance: true } : {}),
    });
    const rawGenerated = Array.isArray(result.data?.generatedInvoices) ? result.data.generatedInvoices : [];
    const curUid = String(currentUser.UserID || '').trim().toUpperCase();
    const generatedInvoices = (normalizeModuleRows(rawGenerated) as InvoiceRegister[]).map((inv) => ({
      ...inv,
      Created_By_Name:
        inv.Created_By_Name ||
        (String(inv.Created_By || '').trim().toUpperCase() === curUid ? currentUser.Full_Name : undefined),
      Approved_By_Name:
        inv.Approved_By_Name ||
        (String(inv.Approved_By || '').trim().toUpperCase() === curUid ? currentUser.Full_Name : undefined),
    }));
    if (generatedInvoices.length > 0) {
      const seen = new Set(generatedInvoices.map((inv) => inv.InvoiceID));
      setInvoices((prev) => [...generatedInvoices, ...prev.filter((x) => !seen.has(x.InvoiceID))]);
    }
    applyAdvanceMutationResults(result.data);
    if (generatedInvoices.length > 0) {
      void refreshActiveData().catch(() => {});
    }
    return {
      summary: result.data?.summary || {
        totalSelected: items.length,
        successCount: generatedInvoices.length,
        failedCount: 0,
        duplicateCount: 0,
        totalAmount: generatedInvoices.reduce((s, inv) => s + toInvoiceAmount(inv.Net_Charge_Amount), 0),
        totalAdvanceAdjusted: 0,
        totalOutstandingAmount: generatedInvoices.reduce((s, inv) => s + toInvoiceAmount(inv.Outstanding_Amount), 0),
      },
      generatedInvoices,
      failures: Array.isArray(result.data?.failures) ? result.data.failures : [],
      duplicates: Array.isArray(result.data?.duplicates) ? result.data.duplicates : [],
      advanceUsageByInvoiceId: result.data?.advanceUsageByInvoiceId || {},
    };
  };

  const fetchElectricityPreviousReadings = async (): Promise<Record<string, ElectricityReadingSnapshot>> => {
    let saved: any = {};
    try { saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}'); } catch {}
    const baseUrl = googleConfig.appsScriptWebAppUrl.trim();
    if (!saved.token || !baseUrl) {
      return extractLatestElectricityReadingsFromInvoices(invoices);
    }
    const result: any = await apiCall('getElectricityPreviousReadings');
    const rawMap = result?.data && typeof result.data === 'object' ? result.data : {};
    const out: Record<string, ElectricityReadingSnapshot> = {};
    Object.entries(rawMap).forEach(([k, val]: [string, any]) => {
      if (!val || typeof val !== 'object') return;
      out[String(k).toUpperCase()] = {
        propertyId: String(val.propertyId || ''),
        ownershipId: String(val.ownershipId || ''),
        reading: Number(val.reading || 0),
        readingDate: String(val.readingDate || ''),
        invoiceNumber: String(val.invoiceNumber || ''),
        billPeriodTo: String(val.billPeriodTo || ''),
        billingDate: String(val.billingDate || ''),
      };
    });
    return out;
  };

  // Submit resident payment to the server. No local receipt is created before confirmation.
  const submitResidentPayment = async (params: {
    invoiceIds: string[]; amount: number; mode: PaymentMode; reference: string; bankAccount: string;
    remarks?: string; proofFileName?: string; propertyId?: string;
  }): Promise<FundInflowRegister> => {
    if (isAdminResidentPreview) {
      throw new Error('Admin Resident Preview is read-only. Switch back to Admin view or record payment via Payments.');
    }
    const prop =
      (params.propertyId
        ? properties.find(p => String(p.PropertyID || '').trim().toUpperCase() === String(params.propertyId).trim().toUpperCase())
        : null) ||
      residentProperty ||
      properties[0];
    if (!prop) throw new Error('No property is linked to this account.');
    const targetOwnershipId = residentOwnershipId || currentUser.Ownership_ID || '';
    const ownership =
      (activeRole === 'Resident' && targetOwnershipId
        ? ownerships.find(
            o =>
              String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase() &&
              String(o.Ownership_ID || '').trim().toUpperCase() === String(targetOwnershipId).trim().toUpperCase()
          )
        : undefined) ||
      ownerships.find(
        o =>
          String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase() &&
          String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
      ) ||
      ownerships.find(o => String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase());
    if (!ownership) throw new Error('Current ownership record is not available.');
    const result: any = await apiCall('submitPayment', {
      propertyId: prop.PropertyID, ownershipId: ownership.Ownership_ID,
      ownerId: ownership.OwnerID, amount: params.amount, mode: params.mode, reference: params.reference,
      bankAccount: params.bankAccount, remarks: params.remarks || (params.invoiceIds.length ? `Submitted against invoices: ${params.invoiceIds.join(', ')}` : 'Society payment recorded'),
      fileReference: params.proofFileName || '', invoiceIds: params.invoiceIds,
    });
    const rawReceipt = result.data?.receipt as FundInflowRegister | undefined;
    if (!rawReceipt) throw new Error('The server did not return the payment receipt. Check the payment register before retrying.');
    const receipt = (normalizeModuleRows([rawReceipt])[0] || rawReceipt) as FundInflowRegister;
    setReceipts(prev => [receipt, ...prev.filter(x => x.Transaction_ID !== receipt.Transaction_ID)]);
    void refreshActiveData().catch(() => {});
    return receipt;
  };

  // Payment confirmation and bill allocation are committed by the backend.
  const confirmAndAllocatePayment = async (
    receiptId: string, customAllocations?: { invoiceId: string; amount: number }[], receiptRecord?: FundInflowRegister
  ): Promise<FundInflowRegister> => {
    const receipt = receipts.find(r => r.Transaction_ID === receiptId || r.Receipt_Number === receiptId) || receiptRecord;
    if (!receipt) throw new Error('Payment record not found. Refresh the payment register.');
    let allocations = customAllocations || [];
    if (!customAllocations) {
      let remaining = Math.max(0, toInvoiceAmount(receipt.Received_Amount));
      const recProp = String(receipt.PropertyID || '').trim().toUpperCase();
      const recOwn = String(receipt.Ownership_ID || '').trim().toUpperCase();
      let sourceInvoices = invoices.filter(i => String(i.PropertyID || '').trim().toUpperCase() === recProp);
      if (sourceInvoices.length === 0 && receipt.PropertyID) {
        try {
          const res: any = await apiCall('getModuleData', {
            module: 'invoices',
            propertyId: receipt.PropertyID,
            page: 1,
            limit: 200,
          });
          if (Array.isArray(res?.data)) {
            sourceInvoices = normalizeModuleRows(res.data) as InvoiceRegister[];
          }
        } catch {
          sourceInvoices = [];
        }
      }
      allocations = computeInvoiceOutstandingBills(sourceInvoices, billAllocations, receipts)
        .filter(i => {
          const propMatch = String(i.PropertyID || '').trim().toUpperCase() === recProp;
          const ownMatch = !recOwn || !i.Ownership_ID || String(i.Ownership_ID || '').trim().toUpperCase() === recOwn;
          return propMatch && ownMatch && i.Calculated_Outstanding > 0;
        })
        .sort((a,b) => String(a.Due_Date).localeCompare(String(b.Due_Date)))
        .map(i => { const amount = Math.min(remaining, i.Calculated_Outstanding); remaining = roundMoney(remaining - amount); return { invoiceId: i.InvoiceID, amount }; })
        .filter(x => x.amount > 0);
    }
    const result: any = await apiCall('confirmPayment', { transactionId: receipt.Transaction_ID, allocations });
    const allocated = toInvoiceAmount(result.data?.allocated || 0), unallocated = toInvoiceAmount(result.data?.unallocated || 0);
    const allocMap = new Map(allocations.map(x => [x.invoiceId, x.amount]));
    const confirmedBankId = String(result.data?.bankAccount || receipt.Bank_Account || '');
    const matchedBank = bankAccounts.find(
      (b) => String(b.BankAccount_ID || '').trim().toUpperCase() === confirmedBankId.trim().toUpperCase()
    );
    const confirmedReceipt: FundInflowRegister = {
      ...receipt,
      Receipt_Status: 'Confirmed',
      Unallocated_Amount: unallocated,
      Receipt_Number: result.data?.receiptNo || receipt.Receipt_Number || '',
      Bank_Account: confirmedBankId,
      ...(result.data?.bankName || matchedBank?.Bank_Name
        ? { Bank_Name: String(result.data?.bankName || matchedBank?.Bank_Name) }
        : {}),
      Approved_By: result.data?.approvedBy || receipt.Approved_By || currentUser.UserID,
      Approved_By_Name: result.data?.approvedByName || receipt.Approved_By_Name || currentUser.Full_Name,
    };
    setReceipts(prev => prev.some(r => r.Transaction_ID === receipt.Transaction_ID) ? prev.map(r => r.Transaction_ID === receipt.Transaction_ID ? confirmedReceipt : r) : [confirmedReceipt, ...prev]);
    setInvoices(prev => prev.map(inv => {
      const amount = toInvoiceAmount(allocMap.get(inv.InvoiceID) || 0); if (!amount) return inv;
      const net = Math.max(0, toInvoiceAmount(inv.Net_Charge_Amount));
      const nextPaid = Math.min(net, roundMoney(Math.max(0, toInvoiceAmount(inv.Paid_Amount)) + amount));
      const outstanding = Math.max(0, roundMoney(net - nextPaid));
      return { ...inv, Paid_Amount: nextPaid, Outstanding_Amount: outstanding, Invoice_Status: outstanding <= 0 ? 'Paid' : 'Partially Paid' };
    }));
    const newAllocRows = normalizeModuleRows(Array.isArray(result.data?.allocationRows) ? result.data.allocationRows : []) as BillWiseDetails[];
    if (newAllocRows.length > 0) {
      setBillAllocations(prev => {
        const seen = new Set(newAllocRows.map((a) => String(a.Allocation_ID || '').trim()).filter(Boolean));
        return [...newAllocRows, ...prev.filter((a) => !seen.has(String(a.Allocation_ID || '').trim()))];
      });
    }
    setBankAccounts(prev => prev.map(b => b.BankAccount_ID === receipt.Bank_Account ? { ...b, Current_Balance: roundMoney(toInvoiceAmount(b.Current_Balance) + toInvoiceAmount(receipt.Received_Amount)) } : b));
    void allocated;
    void refreshActiveData().catch(() => {});
    return confirmedReceipt;
  };

  // Atomic Admin/Accountant confirmed payment recording -> writes Fund Inflow Register + Bill Wise Details.
  const recordConfirmedPayment: AppContextType['recordConfirmedPayment'] = async (params) => {
    let result: any;
    try {
      result = await apiCall('recordConfirmedPayment', {
        requestId: params.requestId,
        propertyId: params.propertyId,
        ownershipId: params.ownershipId,
        ownerId: params.ownerId,
        dateOfReceived: params.dateOfReceived,
        amount: params.amount,
        mode: params.mode,
        reference: params.reference,
        bankAccount: params.bankAccount,
        remarks: params.remarks || '',
        fileReference: params.fileReference || '',
        allocations: params.allocations,
      });
    } catch (error: any) {
      if (
        (error instanceof BackendRequestError && error.code === 'UNSUPPORTED_ACTION') ||
        /unsupported action/i.test(String(error?.message || ''))
      ) {
        throw new Error(
          'Your deployed Google Apps Script Web App does not yet include the upgraded recordConfirmedPayment handler. Please redeploy apps_script/Code.gs and retry.'
        );
      }
      throw error;
    }

    const data = result?.data || {};
    const rawReceipt = data.receipt || {};
    const normalizedReceipt = (normalizeModuleRows([rawReceipt])[0] || rawReceipt) as FundInflowRegister;
    const recordedBankId = String(data.bankAccount || normalizedReceipt.Bank_Account || params.bankAccount);
    const recordedBank = bankAccounts.find(
      (b) => String(b.BankAccount_ID || '').trim().toUpperCase() === recordedBankId.trim().toUpperCase()
    );
    const confirmedReceipt: FundInflowRegister = {
      ...normalizedReceipt,
      Transaction_ID: String(data.transactionId || normalizedReceipt.Transaction_ID || ''),
      Receipt_Number: String(data.receiptNo || normalizedReceipt.Receipt_Number || ''),
      PropertyID: String(normalizedReceipt.PropertyID || params.propertyId || '').trim(),
      Ownership_ID: String(normalizedReceipt.Ownership_ID || params.ownershipId || '').trim(),
      OwnerID: String(normalizedReceipt.OwnerID || params.ownerId || '').trim(),
      Bank_Account: recordedBankId,
      ...((normalizedReceipt as any).Bank_Name || data.bankName || recordedBank?.Bank_Name
        ? { Bank_Name: String((normalizedReceipt as any).Bank_Name || data.bankName || recordedBank?.Bank_Name) }
        : {}),
      Receipt_Status: 'Confirmed',
      Unallocated_Amount: toInvoiceAmount(data.unallocated ?? normalizedReceipt.Unallocated_Amount ?? 0),
      Created_By_Name: normalizedReceipt.Created_By_Name || currentUser.Full_Name,
      Approved_By: String(normalizedReceipt.Approved_By || normalizedReceipt.Created_By || currentUser.UserID || ''),
      Approved_By_Name:
        normalizedReceipt.Approved_By_Name ||
        normalizedReceipt.Created_By_Name ||
        currentUser.Full_Name,
    };
    const newAllocRows = normalizeModuleRows(Array.isArray(data.allocationRows) ? data.allocationRows : []) as BillWiseDetails[];
    const allocMap = new Map(newAllocRows.map((row) => [String(row.InvoiceID || '').trim().toUpperCase(), row]));

    setReceipts((prev) => [
      confirmedReceipt,
      ...prev.filter((r) => String(r.Transaction_ID || '').trim().toUpperCase() !== confirmedReceipt.Transaction_ID.toUpperCase()),
    ]);
    if (newAllocRows.length > 0) {
      setBillAllocations((prev) => {
        const seen = new Set(newAllocRows.map((a) => String(a.Allocation_ID || '').trim()).filter(Boolean));
        return [...newAllocRows, ...prev.filter((a) => !seen.has(String(a.Allocation_ID || '').trim()))];
      });
    }
    setInvoices((prev) =>
      prev.map((inv) => {
        const allocRow = allocMap.get(String(inv.InvoiceID || '').trim().toUpperCase());
        if (!allocRow) return inv;
        const net = Math.max(0, toInvoiceAmount(inv.Net_Charge_Amount));
        const nextPaid = Math.min(net, roundMoney(toInvoiceAmount(allocRow.Previously_Paid) + toInvoiceAmount(allocRow.Allocated_Amount)));
        const outstanding = Math.max(0, roundMoney(net - nextPaid));
        return {
          ...inv,
          Paid_Amount: nextPaid,
          Outstanding_Amount: outstanding,
          Invoice_Status: outstanding <= 0 ? 'Paid' : 'Partially Paid',
        };
      })
    );
    const targetBankId = String(confirmedReceipt.Bank_Account || params.bankAccount || '').trim().toUpperCase();
    setBankAccounts((prev) =>
      prev.map((b) =>
        String(b.BankAccount_ID || '').trim().toUpperCase() === targetBankId
          ? { ...b, Current_Balance: roundMoney(toInvoiceAmount(b.Current_Balance) + toInvoiceAmount(confirmedReceipt.Received_Amount)) }
          : b
      )
    );

    void refreshActiveData().catch(() => {});

    return {
      receipt: confirmedReceipt,
      allocations: newAllocRows,
      transactionId: confirmedReceipt.Transaction_ID,
      receiptNo: confirmedReceipt.Receipt_Number,
    };
  };

  const reconcileAdvanceBalances = async () => {
    const result: any = await apiCall('reconcileAdvanceBalances', {});
    const data = result?.data || {};
    const voidedIds = new Set<string>(
      (Array.isArray(data.voidedAllocationIds) ? data.voidedAllocationIds : [])
        .map((id: unknown) => String(id || '').trim().toUpperCase())
        .filter(Boolean)
    );
    if (voidedIds.size > 0) {
      setBillAllocations((prev) =>
        prev.map((row) =>
          voidedIds.has(String(row.Allocation_ID || '').trim().toUpperCase())
            ? ({
                ...row,
                Allocation_Status: 'Void',
                Remarks: [String(row.Remarks || '').trim(), '[RECONCILED_LEGACY_ADVANCE]']
                  .filter(Boolean)
                  .join(' | '),
              } as BillWiseDetails)
            : row
        )
      );
    }
    applyAdvanceMutationResults({ receiptUpdates: data.updatedReceipts });
    void refreshActiveData().catch(() => {});
    return {
      voidedLegacyRowsCount: Number(data.voidedLegacyRowsCount || 0),
      voidedAllocationIds: Array.isArray(data.voidedAllocationIds) ? data.voidedAllocationIds : [],
      updatedReceiptsCount: Number(data.updatedReceiptsCount || 0),
      updatedReceipts: Array.isArray(data.updatedReceipts) ? data.updatedReceipts : [],
    };
  };

  // Create expense in the server ledger. Admin-added expenses are auto-approved;
  // other roles begin in Pending Approval.
  const addExpense = async (params: Omit<ExpenseRegister,
    'Expense_ID' | 'Voucher_No' | 'Created_At' | 'Created_By' | 'Approved_At' | 'Approved_By' | 'Cancelled_At' | 'Cancelled_By' | 'Cancellation_Reason'
  >): Promise<ExpenseRegister> => {
    const result: any = await apiCall('createExpense', { record: params });
    const server = result.data?.expense || {};
    const now = new Date().toISOString();
    const fallbackStatus = resolveInitialExpenseStatus(activeRole);
    const createdStatus = (
      server.Expense_Status ||
      result.data?.expenseStatus ||
      fallbackStatus
    ) as ExpenseRegister['Expense_Status'];
    const isAutoApproved = String(createdStatus || '').trim().toLowerCase() === 'approved';
    const created: ExpenseRegister = {
      ...params,
      ...server,
      Expense_ID: result.data?.expenseId || server.Expense_ID,
      Voucher_No: result.data?.voucherNo || server.Voucher_No,
      Expense_Status: createdStatus,
      Created_By: currentUser.Full_Name,
      Created_At: now,
      Approved_By: isAutoApproved ? (server.Approved_By || currentUser.Full_Name) : '',
      Approved_At: isAutoApproved ? (server.Approved_At || now) : '',
      Cancelled_By: null,
      Cancelled_At: null,
      Cancellation_Reason: null,
    };
    setExpenses(prev => [created, ...prev]);
    clearPeriodPageCache();
    setPeriodDataRevision((v) => v + 1);
    return created;
  };

  const updateExpense = async (
    expenseId: string,
    params: EditableExpensePatch
  ): Promise<ExpenseRegister> => {
    const cleanId = String(expenseId || '').trim();
    if (!cleanId) throw new Error('Expense_ID is required.');
    const result: any = await apiCall('updateExpense', { expenseId: cleanId, record: params });
    const rawServer = result?.data?.expense ? normalizeModuleRows([result.data.expense])[0] : null;
    const existing = expenses.find((e) => String(e.Expense_ID || '').trim() === cleanId);
    const updated = {
      ...(existing || {}),
      ...params,
      ...(rawServer || {}),
      Expense_ID: existing?.Expense_ID || result?.data?.expenseId || cleanId,
      Voucher_No: existing?.Voucher_No || result?.data?.voucherNo || rawServer?.Voucher_No || '',
    } as ExpenseRegister;
    setExpenses((prev) => {
      const hasMatch = prev.some((e) => String(e.Expense_ID || '').trim() === cleanId);
      return hasMatch
        ? prev.map((e) => (String(e.Expense_ID || '').trim() === cleanId ? updated : e))
        : [updated, ...prev];
    });
    clearPeriodPageCache();
    setPeriodDataRevision((v) => v + 1);
    return updated;
  };

  // Existing UI action is labelled "Approve & Pay"; backend performs the guarded
  // approval/payment transition and bank balance update under one lock.
  const approveExpense = async (expenseId: string): Promise<void> => {
    await apiCall('approveExpense', { expenseId });
    const now = new Date().toISOString();
    setExpenses(prev => prev.map(e => e.Expense_ID === expenseId ? { ...e, Expense_Status: 'Approved', Approved_By: currentUser.Full_Name, Approved_At: now } : e));
    clearPeriodPageCache();
    setPeriodDataRevision((v) => v + 1);
  };

  const markExpensePaid = async (expenseId: string, expenseRecord?: ExpenseRegister): Promise<void> => {
    const expense = expenses.find(e => e.Expense_ID === expenseId) || expenseRecord;
    if (!expense) throw new Error('Expense record not found.');
    if (String(expense.Expense_Status || '').trim().toLowerCase() !== 'approved') throw new Error('Expense must be approved before payment.');
    await apiCall('markExpensePaid', { expenseId });
    const now = new Date().toISOString();
    setExpenses(prev => {
      const exists = prev.some(e => e.Expense_ID === expenseId);
      const updated = { ...expense, Expense_Status: 'Paid' as const, Payment_Date: now.slice(0,10) };
      return exists ? prev.map(e => e.Expense_ID === expenseId ? updated : e) : [updated, ...prev];
    });
    setBankAccounts(prev => prev.map(b => b.BankAccount_ID === expense.Bank_Account ? { ...b, Current_Balance: roundMoney(toInvoiceAmount(b.Current_Balance) - toInvoiceAmount(expense.Payment_Amount)) } : b));
    clearPeriodPageCache();
    setPeriodDataRevision((v) => v + 1);
  };

  // Activity Requests — server-persisted.
  const createActivityRequest = async (params: {
    category: ActivityRequestRegister['Request_Category']; subject: string; description: string;
    priority: ActivityRequestRegister['Priority']; attachment?: string;
  }): Promise<ActivityRequestRegister> => {
    if (isAdminResidentPreview) {
      throw new Error('Admin Resident Preview is read-only. Switch back to Admin view to manage activity requests.');
    }
    const prop = residentProperty || properties[0];
    if (!prop) throw new Error('No property is linked to this account.');
    const targetOwnershipId = residentOwnershipId || currentUser.Ownership_ID || '';
    const own =
      (targetOwnershipId
        ? ownerships.find(
            o =>
              String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase() &&
              String(o.Ownership_ID || '').trim().toUpperCase() === String(targetOwnershipId).trim().toUpperCase()
          )
        : undefined) ||
      ownerships.find(
        o =>
          String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase() &&
          String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
      ) ||
      ownerships.find(
        o => String(o.PropertyID || '').trim().toUpperCase() === String(prop.PropertyID || '').trim().toUpperCase()
      );
    const ownershipIdToUse = own?.Ownership_ID || targetOwnershipId || '';
    if (!ownershipIdToUse) throw new Error('Current ownership record not found.');
    const record = { PropertyID: prop.PropertyID, Ownership_ID: ownershipIdToUse,
      Requested_By: currentUser.UserID, Request_Date: new Date().toISOString().slice(0,10),
      Request_Category: params.category, Subject: params.subject, Description: params.description,
      Priority: params.priority, Attachment: params.attachment || '', Assigned_To: 'Pending Assignment',
      Request_Status: 'Pending', Admin_Remarks: '' };
    const result: any = await apiCall('createRecord', { module: 'activityRequests', record });
    const created: ActivityRequestRegister = { ...record, Request_ID: result.data?.recordId || `REQ-${Date.now()}`, 
      Request_Number: result.data?.data?.Request_Number || `REQ-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}` } as ActivityRequestRegister;
    setActivityRequests(prev => [created, ...prev]);
    return created;
  };

  const updateActivityRequest = async (requestId: string,
    updates: Partial<Pick<ActivityRequestRegister, 'Request_Status' | 'Assigned_To' | 'Admin_Remarks' | 'Completion_Date' | 'Completion_Proof'>>
  ): Promise<void> => {
    await apiCall('updateRecord', { module: 'activityRequests', recordId: requestId, record: updates });
    setActivityRequests(prev => prev.map(req => req.Request_ID === requestId ? { ...req, ...updates, Updated_At: new Date().toISOString() } : req));
  };

  const createNotice = async (notice: Omit<NoticeMaster, 'Notice_ID' | 'Notice_Number' | 'Created_At' | 'Created_By'>): Promise<void> => {
    const result: any = await apiCall('createRecord', { module: 'notices', record: notice });
    const created = { ...notice, Notice_ID: result.data?.recordId || `NOT-${Date.now()}`,
      Notice_Number: result.data?.data?.Notice_Number || `NOT-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`,
      Created_By: currentUser.Full_Name, Created_At: new Date().toISOString() } as NoticeMaster;
    setNotices(prev => [created, ...prev]);
  };

  return (
    <AppContext.Provider
      value={{
        language,
        setLanguage,
        t,
        currentUser,
        setCurrentUser,
        activeRole,
        actualRole,
        isResidentMode,
        isRolePreview,
        isAdminResidentPreview,
        previewPropertyId: effectiveResidentPropertyId,
        setPreviewPropertyId,
        toggleResidentMode,
        hasPermission,
        canAccessTab,
        rolePermissions,
        permissionsReady,
        refreshRolePermissions,
        deleteRolePermission,
        setActiveRole: handleRoleChange,
        switchUser,
        residentProperty,
        residentOwnershipId,
        societyProperties,
        societyOwnerships,
        activeTab,
        setActiveTab,
        properties,
        owners,
        ownerships,
        tenants,
        rates,
        ratePropertyMappings,
        invoices,
        receipts,
        billAllocations,
        expenses,
        expenseCategories,
        bankAccounts,
        activityRequests,
        notices,
        gallery,
        galleryPhotos,
        preventiveMaintenance,
        auditLogs,
        financialYears,
        accountHeads,
        propertyUtilities,
        users,
        activeFinancialYear,
        residentFinancialSummary,
        isRefreshingData,
        isDashboardLoading,
        dataLoadError,
        syncProgress,
        refreshActiveData,
        periodDataRevision,
        fetchModulePeriodPage,
        fetchPropertyBillingHistory,
        ensureBankAccountsLoaded,
        previewInvoice,
        setPreviewInvoice,
        previewReceipt,
        setPreviewReceipt,
        previewVoucher,
        setPreviewVoucher,
        generateInvoice,
        generateInvoicesBatch,
        fetchElectricityPreviousReadings,
        cancelInvoice,
        submitResidentPayment,
        confirmAndAllocatePayment,
        recordConfirmedPayment,
        reconcileAdvanceBalances,
        addExpense,
        updateExpense,
        approveExpense,
        markExpensePaid,
        createActivityRequest,
        updateActivityRequest,
        createNotice,
        googleConfig,
        updateGoogleConfig,
        societySettings,
        updateSocietySettings,
        uploadPrivateFile,
        createModuleRecord,
        updateModuleRecord,
        updateResidentOwnershipRecord,
        cancelModuleRecord,
        getPrivateFile,
        createSocietyBackup,
        configureAutomatedBackup,
        restoreSocietyBackup,
        listSocietyBackups,
        listRecoveryOperations,
        listPrivateFiles,
        getReport,
        createReportSnapshot,
        approveReportSnapshot,
        listReportSnapshots,
        postOpeningBalances,
        getFundBalanceSummary,
        getYearEndClosingPreview,
        finalizeYearEndClosing,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
