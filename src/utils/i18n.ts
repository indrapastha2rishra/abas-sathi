/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type Language = 'en' | 'bn';

export const translations = {
  en: {
    // Brand
    appName: 'ABAS SATHI',
    appNameBengali: 'আবাসসাথী',
    tagline: 'Smart Living. Better Community.',
    apartmentName: 'ABAS SATHI (আবাসসাথী)',
    apartmentAddress: '14/B, Raja Subodh Chandra Mallick Road, Jadavpur, Kolkata - 700032',

    // Roles
    roleAdmin: 'Admin',
    roleCommittee: 'Committee',
    roleAccountant: 'Accountant',
    roleResident: 'Resident',

    // Navigation Items
    navDashboard: 'Dashboard',
    navPropertiesResidents: 'Properties & Residents',
    navAllProperties: 'All Properties',
    navOwnerDirectory: 'Owner Directory',
    navOwnershipHistory: 'Ownership History',
    navTenantDetails: 'Tenant Details',
    navMaintenanceInvoices: 'Maintenance & Invoices',
    navGenerateInvoice: 'Generate Invoice',
    navInvoiceRegister: 'Invoice Register',
    navRateMaster: 'Rate Master',
    navElectricityCharges: 'Electricity Charges',
    navOtherCharges: 'Other Charges',
    navOutstandingBills: 'Outstanding Bills',
    navPayments: 'Payments & Receipts',
    navRecordPayment: 'Record Payment',
    navReceiptRegister: 'Receipt Register',
    navBillAllocation: 'Bill-wise Allocation',
    navAdvancePayments: 'Advance Payments',
    navActivityRequests: 'Activity Requests',
    navAllRequests: 'All Requests',
    navPendingRequests: 'Pending Requests',
    navInProgressRequests: 'In Progress',
    navCompletedRequests: 'Completed',
    navExpenses: 'Expenses & Vouchers',
    navAddExpense: 'Add Expense',
    navExpenseRegister: 'Expense Register',
    navExpenseCategories: 'Expense Categories',
    navPendingApproval: 'Pending Approval',
    navReports: 'Financial Reports',
    navMonthlyReceiptPayment: 'Monthly Receipt and Payment Statement',
    navFYReceiptPayment: 'FY Receipt & Payment',
    navBalanceSheet: 'FY Balance Sheet (Accrual)',
    navPropertyOutstanding: 'Property-wise Outstanding',
    navOwnerOutstanding: 'Owner-wise Outstanding',
    navOwnershipOutstanding: 'Ownership-wise Outstanding Maintenance',
    navOwnershipStatement: 'Ownership-wise Statement',
    navCollectionReport: 'Collection Report',
    navExpenseReport: 'Expense Report',
    navSettings: 'Settings & Cloud Sync',
    navUserManagement: 'User Management',
    navApartmentInfo: 'Apartment Profile',
    navNoticeGallery: 'Notices & Gallery',
    navPreventiveMaintenance: 'Preventive Maintenance',
    navAuditLog: 'Audit Log & Backup',
    navGoogleBackend: 'Google Cloud & Sheets Setup',

    // Resident Navigation
    navMyFlat: 'My Flat',
    navPropertyDetails: 'Flat Details',
    navMyBills: 'My Bills',
    navAllBills: 'All Bills',
    navPendingBills: 'Pending Bills',
    navPaidBills: 'Paid Bills',
    navPayNow: 'Pay Now',
    navPaymentHistory: 'Payment History',
    navRaiseRequest: 'Raise Service Request',
    navMyRequests: 'My Requests',
    navNoticesGallery: 'Notices & Gallery',
    navMyReports: 'My Reports',
    navAdvances: 'Advances',
    navFinancialTransactions: 'Financial Transactions',
    navReceiptVoucher: 'Receipt Voucher (RV)',
    navPaymentVoucher: 'Payment Voucher (PV)',
    navJournalVoucher: 'Journal Voucher (JV)',
    navContraVoucher: 'Contra Voucher (CV)',
    navYearEndClosing: 'Year-End Closing & Carry Forward',
    navRolePermissions: 'Role Permission Management',
    navMasterData: 'Master Data',
    navViewDashboardAs: 'View Dashboard As',
    navPortalTitleResident: 'Resident Portal Navigation',
    navPortalTitleSuffix: 'Navigation',
    navHomeMobile: 'Home',
    navBillsMobile: 'Bills',
    navRequestsMobile: 'Requests',
    navNoticesMobile: 'Notices',

    // Common Actions
    actionSearch: 'Search...',
    actionFilter: 'Filter',
    actionAdd: 'Add New',
    actionExport: 'Export to Excel / CSV',
    actionPrint: 'Print / Save PDF',
    actionDownload: 'Download',
    actionCancel: 'Cancel',
    actionSave: 'Save',
    actionSubmit: 'Submit Payment',
    actionConfirm: 'Confirm & Allocate',
    actionApprove: 'Approve',
    actionReject: 'Reject',
    actionClose: 'Close',
    actionView: 'View Details',
    actionRefresh: 'Refresh',
    actionSwitchRole: 'Switch Role / User',

    // Statuses
    statusPaid: 'Paid',
    statusUnpaid: 'Unpaid',
    statusPartiallyPaid: 'Partially Paid',
    statusOverdue: 'Overdue',
    statusPendingVerification: 'Pending Verification',
    statusCancelled: 'Cancelled',
    statusConfirmed: 'Confirmed',
    statusDraft: 'Draft',
    statusApproved: 'Approved',
    statusPending: 'Pending',
    statusInProgress: 'In Progress',
    statusCompleted: 'Completed',
    statusScheduled: 'Scheduled',
    statusActive: 'Active',
    statusInactive: 'Inactive',

    // Dashboard metrics
    statTotalProperties: 'Total Properties',
    statOccupancyRate: 'Occupancy Rate',
    statTenantRate: 'Tenant Rate',
    statCollectionRate: 'Maintenance Collection Rate',
    statTotalOutstanding: 'Total Outstanding',
    statMonthlyCollection: 'This Month Collection',
    statPendingApprovals: 'Pending Approvals',
    statOpenRequests: 'Open Service Requests',

    // Fund Summary (Items 5-9)
    fundSummaryTitle: 'Fund Summary (Financial Year)',
    fundSummarySubtitle: 'Financial Year wise liquidity, collections, and utilization ledger',
    statOpeningFundBalance: '5. Opening Fund Balance',
    statOpeningFundDesc: 'At beginning of FY',
    statTotalFundReceived: '6. Total Fund Received',
    statTotalFundReceivedDesc: 'Financial Year wise (Confirmed receipts)',
    statTotalFundUtilized: '7. Total Fund Utilized',
    statTotalFundUtilizedDesc: 'Financial Year wise',
    statAvailableFund: '8. Available Fund',
    statAvailableFundDesc: 'Opening + Received − Paid',
    statOutstandingCollection: '9. Outstanding Collection',
    statOutstandingCollectionDesc: 'Financial Year wise',

    // Database Sync & Header
    syncDatabaseProgress: 'Synchronizing Database...',
    syncDatabaseCompleted: 'Synchronization Completed – 100%',
    syncDatabaseFailed: 'Database Synchronization Failed',
    syncStageVerifying: 'Verifying session & permissions',
    syncStageLoading: 'Loading society records',
    syncStageSummary: 'Finalizing summary',
    syncRetry: 'Retry Sync',
    headerProfile: 'Profile',
    headerSignOut: 'Sign out',
    headerViewAsResident: 'View as Resident',
    headerStaffMode: 'Staff Mode',
    headerResidentModeNotice: 'To enable Resident Mode, link your current PropertyID and Ownership_ID in User Master.',
    headerDismiss: 'Dismiss',
    headerSwitchLanguageTitle: 'Switch Language / ভাষা পরিবর্তন করুন',
    headerPendingNotificationsSuffix: 'pending items',
    invoiceSeriesPreviewLabel: 'Next Invoice Number Series (from Billing Date FY)',
    invoiceSeriesFormatHint: 'Format: Society / Purpose / FY / Serial',

    // Currency
    currency: '₹',
  },
  bn: {
    // Brand
    appName: 'আবাসসাথী',
    appNameBengali: 'ABAS SATHI',
    tagline: 'স্মার্ট লিভিং। উন্নত সম্প্রদায়।',
    apartmentName: 'আবাসসাথী হাউজিং সোসাইটি',
    apartmentAddress: '১৪/বি, রাজা সুবোধ চন্দ্র মল্লিক রোড, যাদবপুর, কলকাতা - ৭০০০৩২',

    // Roles
    roleAdmin: 'অ্যাডমিন',
    roleCommittee: 'কমিটি সদস্য',
    roleAccountant: 'হিসাবরক্ষক',
    roleResident: 'বাসিন্দা',

    // Navigation Items
    navDashboard: 'ড্যাশবোর্ড',
    navPropertiesResidents: 'সম্পত্তি ও বাসিন্দা',
    navAllProperties: 'সমস্ত ফ্ল্যাট',
    navOwnerDirectory: 'মালিকদের তালিকা',
    navOwnershipHistory: 'মালিকানার ইতিহাস',
    navTenantDetails: 'ভাড়াটিয়ার বিবরণ',
    navMaintenanceInvoices: 'রক্ষণাবেক্ষণ ও ইনভয়েস',
    navGenerateInvoice: 'নতুন ইনভয়েস তৈরি',
    navInvoiceRegister: 'ইনভয়েস রেজিস্টার',
    navRateMaster: 'রেট মাস্টার',
    navElectricityCharges: 'বিদ্যুৎ বিল চার্জ',
    navOtherCharges: 'অন্যান্য চার্জ',
    navOutstandingBills: 'বকেয়া বিলসমূহ',
    navPayments: 'পেমেন্ট ও রসিদ',
    navRecordPayment: 'পেমেন্ট গ্রহণ',
    navReceiptRegister: 'মানি রসিদ রেজিস্টার',
    navBillAllocation: 'বিল অনুযায়ী সমন্বয়',
    navAdvancePayments: 'অগ্রিম জমা টাকা',
    navActivityRequests: 'সার্ভিস রিকোয়েস্ট',
    navAllRequests: 'সমস্ত রিকোয়েস্ট',
    navPendingRequests: 'অপেক্ষমাণ রিকোয়েস্ট',
    navInProgressRequests: 'চলমান কাজ',
    navCompletedRequests: 'সম্পন্ন রিকোয়েস্ট',
    navExpenses: 'সোসাইটির খরচ ও ভাউচার',
    navAddExpense: 'নতুন খরচ যুক্ত করুন',
    navExpenseRegister: 'খরচ রেজিস্টার',
    navExpenseCategories: 'খরচের বিভাগসমূহ',
    navPendingApproval: 'অনুমোদনের অপেক্ষায়',
    navReports: 'আর্থিক হিসাব ও রিপোর্ট',
    navMonthlyReceiptPayment: 'মাসিক প্রাপ্তি ও পরিশোধ বিবরণী',
    navFYReceiptPayment: 'বার্ষিক প্রাপ্তি ও পরিশোধ হিসাব',
    navBalanceSheet: 'বার্ষিক ব্যালেন্স শিট (বকেয়া ভিত্তিক)',
    navPropertyOutstanding: 'ফ্ল্যাটভিত্তিক বকেয়া রিপোর্ট',
    navOwnerOutstanding: 'মালিকভিত্তিক বকেয়া রিপোর্ট',
    navOwnershipOutstanding: 'মালিকানাভিত্তিক বকেয়া রক্ষণাবেক্ষণ',
    navOwnershipStatement: 'মালিকানাভিত্তিক বিবরণী',
    navCollectionReport: 'আদায় বিবরণী',
    navExpenseReport: 'ব্যয় বিবরণী',
    navSettings: 'সেটিংস ও ব্যাকএন্ড সংযোগ',
    navUserManagement: 'ইউজার ও ভূমিকা ব্যবস্থাপনা',
    navApartmentInfo: 'অ্যাপার্টমেন্ট প্রোফাইল',
    navNoticeGallery: 'নোটিশ বোর্ড ও গ্যালারি',
    navPreventiveMaintenance: 'প্রতিরোধমূলক রক্ষণাবেক্ষণ',
    navAuditLog: 'অডিট লগ ও ব্যাকআপ',
    navGoogleBackend: 'গুগল ক্লাউড ও শিটস সেটআপ',

    // Resident Navigation
    navMyFlat: 'আমার ফ্ল্যাট',
    navPropertyDetails: 'ফ্ল্যাটের বিবরণ',
    navMyBills: 'আমার বিলসমূহ',
    navAllBills: 'সমস্ত বিল',
    navPendingBills: 'বকেয়া বিল',
    navPaidBills: 'পরিশোধিত বিল',
    navPayNow: 'অনলাইনে জমা দিন',
    navPaymentHistory: 'পেমেন্টের ইতিহাস',
    navRaiseRequest: 'নতুন রিকোয়েস্ট পাঠান',
    navMyRequests: 'আমার রিকোয়েস্টসমূহ',
    navNoticesGallery: 'নোটিশ ও সোসাইটি গ্যালারি',
    navMyReports: 'আমার রিপোর্ট',
    navAdvances: 'অগ্রিম স্থিতি',
    navFinancialTransactions: 'আর্থিক ভাউচার ও লেনদেন',
    navReceiptVoucher: 'রসিদ ভাউচার (RV)',
    navPaymentVoucher: 'পেমেন্ট ভাউচার (PV)',
    navJournalVoucher: 'জার্নাল ভাউচার (JV)',
    navContraVoucher: 'কন্ট্রা ভাউচার (CV)',
    navYearEndClosing: 'বছর শেষ হিসাব বন্ধ ও জের',
    navRolePermissions: 'ভূমিকা ও অনুমতি ব্যবস্থাপনা',
    navMasterData: 'মাস্টার ডেটা',
    navViewDashboardAs: 'ড্যাশবোর্ড ভিউ নির্বাচন',
    navPortalTitleResident: 'বাসিন্দা পোর্টাল মেনু',
    navPortalTitleSuffix: 'নেভিগেশন',
    navHomeMobile: 'হোম',
    navBillsMobile: 'বিল',
    navRequestsMobile: 'রিকোয়েস্ট',
    navNoticesMobile: 'নোটিশ',

    // Common Actions
    actionSearch: 'অনুসন্ধান করুন...',
    actionFilter: 'ফিল্টার',
    actionAdd: 'নতুন যোগ করুন',
    actionExport: 'এক্সেলে ডাউনলোড',
    actionPrint: 'প্রিন্ট / PDF সংরক্ষণ',
    actionDownload: 'ডাউনলোড',
    actionCancel: 'বাতিল',
    actionSave: 'সংরক্ষণ করুন',
    actionSubmit: 'পেমেন্ট জমা দিন',
    actionConfirm: 'যাচাই ও অনুমোদন করুন',
    actionApprove: 'অনুমোদন করুন',
    actionReject: 'প্রত্যাখ্যান করুন',
    actionClose: 'বন্ধ করুন',
    actionView: 'বিবরণ দেখুন',
    actionRefresh: 'রিফ্রেশ',
    actionSwitchRole: 'ব্যবহারকারী পরিবর্তন',

    // Statuses
    statusPaid: 'পরিশোধিত',
    statusUnpaid: 'অপরিশোধিত',
    statusPartiallyPaid: 'আংশিক পরিশোধিত',
    statusOverdue: 'মেয়াদোত্তীর্ণ বকেয়া',
    statusPendingVerification: 'যাচাইয়ের অপেক্ষায়',
    statusCancelled: 'বাতিলকৃত',
    statusConfirmed: 'নিশ্চিতকৃত',
    statusDraft: 'খসড়া',
    statusApproved: 'অনুমোদিত',
    statusPending: 'অপেক্ষমাণ',
    statusInProgress: 'চলমান',
    statusCompleted: 'সম্পন্ন',
    statusScheduled: 'নির্ধারিত',
    statusActive: 'সক্রিয়',
    statusInactive: 'নিষ্ক্রিয়',

    // Dashboard metrics
    statTotalProperties: 'মোট ফ্ল্যাট সংখ্যা',
    statOccupancyRate: 'বসবাসের হার',
    statTenantRate: 'ভাড়াটিয়ার হার',
    statCollectionRate: 'রক্ষণাবেক্ষণ আদায়ের হার',
    statTotalOutstanding: 'মোট বকেয়া টাকার পরিমাণ',
    statMonthlyCollection: 'চলতি মাসের মোট আদায়',
    statPendingApprovals: 'অপেক্ষমাণ অনুমোদন',
    statOpenRequests: 'সমাধানহীন সার্ভিস রিকোয়েস্ট',

    // Fund Summary (Items 5-9)
    fundSummaryTitle: 'তহবিল বিবরণী (অর্থবছরভিত্তিক)',
    fundSummarySubtitle: 'চলতি অর্থবছরের প্রারম্ভিক স্থিতি, প্রাপ্তি, ব্যয় ও অবশিষ্ট তহবিলের হিসাব',
    statOpeningFundBalance: '৫. প্রারম্ভিক তহবিল স্থিতি',
    statOpeningFundDesc: 'অর্থবছরের শুরুতে (ব্যাংক ও ক্যাশ স্থিতি)',
    statTotalFundReceived: '৬. মোট তহবিল প্রাপ্তি',
    statTotalFundReceivedDesc: 'অর্থবছরভিত্তিক (নিশ্চিতকৃত রসিদ)',
    statTotalFundUtilized: '৭. মোট তহবিল ব্যবহার / ব্যয়',
    statTotalFundUtilizedDesc: 'অর্থবছরভিত্তিক',
    statAvailableFund: '৮. অবশিষ্ট তহবিল',
    statAvailableFundDesc: 'প্রারম্ভিক + প্রাপ্তি − পরিশোধিত',
    statOutstandingCollection: '৯. বকেয়া রক্ষণাবেক্ষণ আদায়',
    statOutstandingCollectionDesc: 'অর্থবছরভিত্তিক',

    // Database Sync & Header
    syncDatabaseProgress: 'ডেটাবেস সিঙ্ক হচ্ছে...',
    syncDatabaseCompleted: 'সিঙ্ক্রোনাইজেশন সম্পন্ন হয়েছে – ১০০%',
    syncDatabaseFailed: 'ডেটাবেস সিঙ্ক ব্যর্থ হয়েছে',
    syncStageVerifying: 'সেশন ও অনুমতি যাচাই করা হচ্ছে',
    syncStageLoading: 'সোসাইটির তথ্য লোড হচ্ছে',
    syncStageSummary: 'তথ্য সারাংশ চূড়ান্ত করা হচ্ছে',
    syncRetry: 'পুনরায় চেষ্টা করুন',
    headerProfile: 'প্রোফাইল',
    headerSignOut: 'লগ আউট',
    headerViewAsResident: 'বাসিন্দা হিসেবে দেখুন',
    headerStaffMode: 'স্টাফ মোড',
    headerResidentModeNotice: 'Resident Mode চালু করতে User Master-এ আপনার অ্যাকাউন্টের সাথে বর্তমান PropertyID ও Ownership_ID যুক্ত করতে হবে।',
    headerDismiss: 'বন্ধ করুন',
    headerSwitchLanguageTitle: 'ভাষা পরিবর্তন করুন / Switch Language',
    headerPendingNotificationsSuffix: 'টি অপেক্ষমাণ বিষয়',
    invoiceSeriesPreviewLabel: 'পরবর্তী ইনভয়েস নম্বর সিরিজ (বিলিং তারিখ অর্থবছর অনুযায়ী)',
    invoiceSeriesFormatHint: 'ফরম্যাট: সোসাইটি / উদ্দেশ্য / অর্থবছর / ক্রমিক',

    // Currency
    currency: '₹',
  },
};

export function tx(language: Language, en: string, bn: string): string {
  return language === 'bn' ? bn : en;
}

export function translateRole(role: unknown, language: Language): string {
  const clean = String(role || '').trim();
  if (language !== 'bn') return clean;
  switch (clean) {
    case 'Admin':
      return translations.bn.roleAdmin;
    case 'Committee':
      return translations.bn.roleCommittee;
    case 'Accountant':
      return translations.bn.roleAccountant;
    case 'Resident':
      return translations.bn.roleResident;
    default:
      return clean;
  }
}

export function translateStatus(status: unknown, language: Language): string {
  const raw = String(status || '').trim();
  if (!raw || language !== 'bn') return raw;
  switch (raw) {
    case 'Paid':
      return translations.bn.statusPaid;
    case 'Unpaid':
      return translations.bn.statusUnpaid;
    case 'Partially Paid':
      return translations.bn.statusPartiallyPaid;
    case 'Overdue':
      return translations.bn.statusOverdue;
    case 'Pending Verification':
      return translations.bn.statusPendingVerification;
    case 'Cancelled':
      return translations.bn.statusCancelled;
    case 'Confirmed':
      return translations.bn.statusConfirmed;
    case 'Draft':
      return translations.bn.statusDraft;
    case 'Approved':
      return translations.bn.statusApproved;
    case 'Pending':
      return translations.bn.statusPending;
    case 'Pending Approval':
      return translations.bn.navPendingApproval;
    case 'In Progress':
      return translations.bn.statusInProgress;
    case 'Completed':
      return translations.bn.statusCompleted;
    case 'Scheduled':
      return translations.bn.statusScheduled;
    case 'Active':
      return translations.bn.statusActive;
    case 'Inactive':
      return translations.bn.statusInactive;
    case 'Rejected':
      return 'প্রত্যাখ্যাত';
    case 'Current':
      return 'বর্তমান';
    case 'Transferred':
      return 'হস্তান্তরিত';
    case 'Self Occupied':
      return 'নিজস্ব বসবাস';
    case 'Tenant Occupied':
      return 'ভাড়াটিয়া বসবাস';
    case 'Vacant':
      return 'খালি';
    case 'Clear':
      return 'পরিশোধিত';
    case 'Unallocated Advance':
      return 'অসমন্বিত অগ্রিম';
    case 'Verified':
      return 'যাচাইকৃত';
    case 'Under Review':
      return 'পর্যালোচনাধীন';
    case 'Not Submitted':
      return 'জমা হয়নি';
    case 'Submitted':
      return 'জমা হয়েছে';
    case 'Balanced':
      return 'সুষম (Balanced)';
    case 'Not balanced':
      return 'সুষম নয়';
    case 'Posted':
      return 'পোস্ট করা হয়েছে';
    case 'Low':
      return 'কম';
    case 'Medium':
      return 'মাঝারি';
    case 'High':
      return 'উচ্চ';
    case 'Emergency':
      return 'জরুরি';
    default:
      return raw;
  }
}

