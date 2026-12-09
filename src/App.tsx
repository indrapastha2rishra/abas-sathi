/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { authRequest, BackendRequestError } from './utils/authClient';
import { isActiveAuthenticatedProfile, normalizeAuthRole } from './utils/authValidation';
import { clearAllUserDataCaches } from './utils/localDataCache';
import { Login } from './components/auth/Login';
import { AppProvider, useApp } from './context/AppContext';
import type { UserRole } from './types/database';
import { tx, translateRole, type Language } from './utils/i18n';
import { ADMIN_PREVIEW_ROLES } from './utils/rolePreviewHelpers';
import { Header } from './components/common/Header';
import { Sidebar } from './components/common/Sidebar';
import { MobileBottomNav } from './components/common/MobileBottomNav';
import { OfflineBanner } from './components/common/OfflineBanner';
import { AppUpdateBanner } from './components/common/AppUpdateBanner';
import { AdminDashboard } from './components/dashboard/AdminDashboard';
import { ResidentDashboard } from './components/dashboard/ResidentDashboard';
import { PropertiesView } from './components/properties/PropertiesView';
import { InvoicesView } from './components/invoices/InvoicesView';
import { PaymentsView } from './components/payments/PaymentsView';
import { ActivityRequestsView } from './components/requests/ActivityRequestsView';
import { ExpensesView } from './components/expenses/ExpensesView';
import { ReportsView } from './components/reports/ReportsView';
import { SettingsView } from './components/settings/SettingsView';
import { MasterDataManager } from './components/settings/MasterDataManager';
import { ResidentFlatView } from './components/resident/ResidentFlatView';
import { ResidentNoticesView } from './components/resident/ResidentNoticesView';
import { ResidentReportsView } from './components/resident/ResidentReportsView';
import { InvoicePrintModal } from './components/modals/InvoicePrintModal';
import { ReceiptPrintModal } from './components/modals/ReceiptPrintModal';
import { ExpenseVoucherModal } from './components/modals/ExpenseVoucherModal';
import { AdminUsersView, ProfileView } from './components/settings/AccountViews';
import { FinancialTransactionsView } from './components/reports/FinancialTransactionsView';
import { ReceiptVerificationView } from './components/modals/ReceiptVerificationView';

class ViewErrorBoundary extends React.Component<
  { resetKey: string; children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { resetKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected view error.' };
  }
  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-red-200 bg-white p-6 text-center space-y-3">
          <h2 className="text-base font-bold text-red-700">Unable to display this view</h2>
          <p className="text-xs text-gray-600">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="px-4 py-2 rounded-xl bg-[#536B4D] text-white text-xs font-semibold cursor-pointer"
          >
            Retry View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const MainLayout: React.FC = () => {
  const {
    activeTab,
    activeRole,
    canAccessTab,
    isRolePreview,
    isAdminResidentPreview,
    actualRole,
    setActiveRole,
    previewPropertyId,
    setPreviewPropertyId,
    societyProperties,
    societyOwnerships,
    owners,
    permissionsReady,
    language,
  } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const renderContent = () => {
    if (!permissionsReady) return <div className="min-h-[45vh] flex items-center justify-center"><div className="rounded-2xl bg-white border border-[#E8E1D4] p-6 text-center shadow-sm"><div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-[#E8E1D4] border-t-[#536B4D]"/><p className="text-sm font-semibold text-[#29352D]">{tx(language, 'Loading dashboard & permissions…', 'ড্যাশবোর্ড ও অনুমতি লোড হচ্ছে…')}</p><p className="mt-1 text-xs text-slate-500">{tx(language, 'Please wait while your society data is verified.', 'অনুগ্রহ করে অপেক্ষা করুন, সোসাইটির তথ্য যাচাই হচ্ছে।')}</p></div></div>;
    if (!canAccessTab(activeTab)) return <div className="rounded-2xl border border-red-200 bg-white p-6 md:p-10 text-center space-y-2"><h2 className="text-lg font-bold text-red-700">{tx(language, 'Access Denied', 'প্রবেশাধিকার সংরক্ষিত')}</h2><p className="text-sm text-slate-600">{tx(language, 'Role_Permission configuration does not allow viewing this module. Missing permission defaults to DENY.', 'বর্তমান Role_Permission সেটিংস অনুযায়ী এই মডিউলটি দেখার অনুমতি নেই।')}</p><button onClick={()=>window.location.replace(window.location.pathname)} className="mt-3 px-4 py-2 rounded-lg bg-[#536B4D] text-white text-sm font-semibold">{tx(language, 'Return to Dashboard', 'ড্যাশবোর্ডে ফিরে যান')}</button></div>;
    if (activeTab === 'profile') return <ProfileView />;
    if (activeTab === 'settings_users') return <AdminUsersView />;
    // 1. Dashboard (Role-specific)
    if (activeTab === 'dashboard') {
      return activeRole === 'Resident' ? <ResidentDashboard /> : <AdminDashboard />;
    }

    // 2. Properties & Residents
    if (activeTab.startsWith('properties')) {
      return <PropertiesView subtab={activeTab} />;
    }

    // 3. Maintenance & Invoices
    if (activeTab.startsWith('invoices')) {
      return (
        <InvoicesView
          initialTab={
            activeTab === 'invoices_generate'
              ? 'generate'
              : activeTab === 'invoices_rates'
              ? 'rates'
              : activeTab === 'invoices_outstanding'
              ? 'outstanding'
              : 'register'
          }
        />
      );
    }

    // 4. Payments
    if (activeTab.startsWith('payments')) {
      return (
        <PaymentsView
          initialSubTab={
            activeTab === 'payments_record'
              ? 'record'
              : activeTab === 'payments_allocation'
              ? 'allocation'
              : activeTab === 'payments_advances'
              ? 'advances'
              : 'receipts'
          }
        />
      );
    }

    // 5. Activity Requests
    if (activeTab.startsWith('requests')) {
      return <ActivityRequestsView />;
    }

    // 6. Expenses
    if (activeTab.startsWith('expenses')) {
      return (
        <ExpensesView
          initialTab={
            activeTab === 'expenses_add'
              ? 'add'
              : activeTab === 'expenses_categories'
              ? 'categories'
              : 'register'
          }
        />
      );
    }

    // Financial Transactions
    if (activeTab.startsWith('financial_')) {
      return <FinancialTransactionsView initialType={activeTab === 'financial_pv' ? 'PV' : activeTab === 'financial_jv' ? 'JV' : activeTab === 'financial_cv' ? 'CV' : 'RV'} />;
    }

    // 7. Reports
    if (activeTab.startsWith('reports')) {
      return <ReportsView initialReport={activeTab} />;
    }

    // 8. Settings & Google Cloud
    if (activeTab.startsWith('settings')) {
      return <SettingsView initialSubTab={activeTab} />;
    }

    // Resident Portal sub-pages
    if (activeTab === 'resident_flat') {
      return <ResidentFlatView />;
    }
    if (activeTab === 'resident_bills') {
      return <InvoicesView initialTab="register" />;
    }
    if (activeTab === 'resident_pay') {
      return <PaymentsView initialSubTab="pay_now" />;
    }
    if (activeTab === 'resident_history') {
      return <PaymentsView initialSubTab="receipts" />;
    }
    if (activeTab === 'resident_requests') {
      return <ActivityRequestsView />;
    }
    if (activeTab === 'resident_notices') {
      return <ResidentNoticesView />;
    }
    if (activeTab === 'resident_reports') return <ResidentReportsView />;

    return activeRole === 'Resident' ? <ResidentDashboard /> : <AdminDashboard />;
  };

  return (
    <div className="min-h-screen bg-[#F7F4EC] text-[#29352D] flex flex-col">
      {/* Top Header */}
      <Header onToggleSidebar={() => setSidebarOpen(!sidebarOpen)} />
      <OfflineBanner language={language} />
      <AppUpdateBanner language={language} />

      <div className="flex flex-1">
        {/* Navigation Sidebar */}
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        {/* Main Content Area */}
        <main className="flex-1 p-4 md:p-6 lg:p-8 max-w-7xl mx-auto w-full pb-20 md:pb-8 overflow-x-hidden">
          {isRolePreview && (
            <div
              data-testid="role-preview-banner"
              className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print"
            >
              <div className="space-y-0.5">
                <div className="font-bold">
                  {tx(
                    language,
                    `${translateRole(activeRole, language)} Dashboard Preview (Signed in as ${translateRole(actualRole, language)})`,
                    `${translateRole(activeRole, language)} ড্যাশবোর্ড প্রিভিউ (মূল লগইন: ${translateRole(actualRole, language)})`
                  )}
                </div>
                <div className="text-[11px] text-blue-800/90">
                  {isAdminResidentPreview
                    ? tx(
                        language,
                        'Viewing Resident portal in read-only preview mode. Select any flat below or return to Admin view.',
                        'বাসিন্দা পোর্টালটি রিড-অনলি প্রিভিউ মোডে দেখা যাচ্ছে। নিচ থেকে যেকোনো ফ্ল্যাট বাছুন বা অ্যাডমিন ভিউতে ফিরুন।'
                      )
                    : tx(
                        language,
                        `Navigation, permissions, and data scope reflect ${translateRole(activeRole, language)} access.`,
                        `নেভিগেশন, অনুমতি ও তথ্য ${translateRole(activeRole, language)} ভূমিকার নিয়ম অনুযায়ী প্রদর্শিত হচ্ছে।`
                      )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isAdminResidentPreview && societyProperties.length > 0 && (
                  <label className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-950">
                    <span className="text-[11px] text-blue-700">{tx(language, 'Flat:', 'ফ্ল্যাট:')}</span>
                    <select
                      data-testid="admin-resident-flat-select"
                      aria-label={tx(language, 'Select flat for Resident preview', 'বাসিন্দা প্রিভিউয়ের জন্য ফ্ল্যাট নির্বাচন করুন')}
                      value={previewPropertyId}
                      onChange={(e) => setPreviewPropertyId(e.target.value)}
                      className="bg-transparent text-xs font-bold text-blue-950 focus:outline-none cursor-pointer max-w-[220px]"
                    >
                      {societyProperties.map((prop) => {
                        const propPid = String(prop.PropertyID || '').trim();
                        const activeOwn = societyOwnerships.find(
                          (o) =>
                            String(o.PropertyID || '').trim().toUpperCase() === propPid.toUpperCase() &&
                            ['current', 'active'].includes(String(o.Ownership_Status || '').trim().toLowerCase())
                        );
                        const ownerRec = activeOwn
                          ? owners.find((ow) => String(ow.OwnerID || '').trim().toUpperCase() === String(activeOwn.OwnerID || '').trim().toUpperCase())
                          : undefined;
                        const labelParts = [prop.Flat_No || propPid];
                        if (prop.Block_Tower) labelParts.push(`(${prop.Block_Tower})`);
                        if (ownerRec?.Owner_Name) labelParts.push(`- ${ownerRec.Owner_Name}`);
                        return (
                          <option key={propPid} value={propPid}>
                            {labelParts.join(' ')}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}
                {actualRole === 'Admin' && (
                  <div className="flex flex-wrap items-center gap-1">
                    {ADMIN_PREVIEW_ROLES.filter((r) => r !== 'Admin').map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setActiveRole(r as UserRole)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                          activeRole === r
                            ? 'bg-[#536B4D] text-white'
                            : 'bg-white text-blue-800 border border-blue-200 hover:bg-blue-100'
                        }`}
                      >
                        {translateRole(r, language)}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  data-testid="back-to-actual-role-btn"
                  onClick={() => setActiveRole(actualRole)}
                  className="rounded-lg bg-[#536B4D] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#3F523A] transition-colors cursor-pointer"
                >
                  {tx(language, `Back to ${actualRole}`, `${translateRole(actualRole, language)} ভিউতে ফিরুন`)}
                </button>
              </div>
            </div>
          )}
          <ViewErrorBoundary resetKey={`${activeTab}:${activeRole}:${previewPropertyId}`}>{renderContent()}</ViewErrorBoundary>
        </main>
      </div>

      {/* Resident Bottom Navigation (Mobile) */}
      <MobileBottomNav />

      {/* Print / Preview Modals */}
      <InvoicePrintModal />
      <ReceiptPrintModal />
      <ExpenseVoucherModal />
    </div>
  );
};

export default function App() {
  // Restore the local session immediately. Network verification is deliberately
  // background-only so returning users never wait on slow Apps Script startup.
  const [session, setSession] = useState<any>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('abasSathiSession') || 'null');
      if (saved && saved.token && saved.expiresAt > Date.now()) return saved;
      localStorage.removeItem('abasSathiSession');
      return null;
    } catch {
      localStorage.removeItem('abasSathiSession');
      return null;
    }
  });
  const [sessionCheck, setSessionCheck] = useState<'none'|'checking'|'verified'|'offline'>('none');

  const validateSavedSession = async () => {
    if (!session?.token) {
      setSessionCheck('none');
      return;
    }
    setSessionCheck('checking');
    try {
      const result: any = await authRequest(
        { action: 'getMyProfile', token: session.token },
        { timeoutMs: 12000 }
      );
      const profile = result?.profile || {};
      if (!isActiveAuthenticatedProfile(profile)) {
        throw new BackendRequestError('The saved session is no longer valid.', undefined, false, 'AUTH_ERROR');
      }
      const incomingProp = String(profile.PropertyID || '').trim();
      const incomingOwn = String(profile.Ownership_ID || '').trim();
      const incomingOwner = String(profile.OwnerID || '').trim();
      const normalizedRole = normalizeAuthRole(profile.Role) || String(profile.Role).trim();
      const allowExplicitClear = Boolean(
        profile.Mapping_Cleared || (profile.Mapping_Conflict && normalizedRole !== 'Resident')
      );
      const refreshed = {
        ...session,
        expiresAt: Date.now() + 21600 * 1000,
        user: {
          ...session.user,
          userId: String(profile.UserID),
          loginId: String(profile.Login_ID || session.user?.loginId || ''),
          fullName: String(profile.Full_Name || session.user?.fullName || ''),
          email: String(profile.Email_ID || session.user?.email || ''),
          mobile: String(profile.Mobile_No || session.user?.mobile || ''),
          role: normalizedRole,
          propertyId: incomingProp || (allowExplicitClear ? '' : String(session.user?.propertyId || '').trim()),
          ownershipId: incomingOwn || (allowExplicitClear ? '' : String(session.user?.ownershipId || '').trim()),
          ownerId: incomingOwner || (allowExplicitClear ? '' : String(session.user?.ownerId || '').trim()),
          mappingConflict: Boolean(profile.Mapping_Conflict),
          accountStatus: String(profile.Account_Status || '').trim(),
        },
      };
      localStorage.setItem('abasSathiSession', JSON.stringify(refreshed));
      setSession(refreshed);
      setSessionCheck('verified');
    } catch (error: any) {
      if (error instanceof BackendRequestError && error.code === 'AUTH_ERROR') {
        clearAllUserDataCaches();
        localStorage.removeItem('abasSathiSession');
        setSession(null);
        setSessionCheck('none');
      } else {
        // Keep local identity/session for offline shell only. Every data request
        // and write is still server-authenticated and will fail closed offline.
        setSessionCheck('offline');
      }
    }
  };


  useEffect(() => {
    if (session?.token) void validateSavedSession();
    // Validate only the session restored at initial mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  useEffect(() => {
    const onOffline = () => { if (session?.token) setSessionCheck('offline'); };
    const onOnline = () => { if (session?.token) void validateSavedSession(); };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
    // Session listeners are set up for the restored/new session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.token]);


  const signOutFromGate = async () => {
    const token = session?.token;
    try {
      if (token) await authRequest({ action: 'logout', token }, { timeoutMs: 5000 });
    } catch {
      // Local logout still proceeds if the network is unavailable.
    } finally {
      clearAllUserDataCaches();
      localStorage.removeItem('abasSathiSession');
      setSession(null);
      setSessionCheck('none');
    }
  };

  const [verificationSearch, setVerificationSearch] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.search : ''
  );
  const isReceiptVerification = new URLSearchParams(verificationSearch).get('verifyReceipt') === '1';

  const gateLang: Language = (() => {
    try { return localStorage.getItem('abasSathiLanguage') === 'bn' ? 'bn' : 'en'; } catch { return 'en'; }
  })();

  if (isReceiptVerification) {
    return (
      <>
        <OfflineBanner language={gateLang} />
        <AppUpdateBanner language={gateLang} />
        <ReceiptVerificationView
          search={verificationSearch}
          onBackToApp={() => {
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, '', window.location.pathname || '/');
            }
            setVerificationSearch('');
          }}
        />
      </>
    );
  }

  if (!session) {
    return (
      <>
        <OfflineBanner language={gateLang} />
        <AppUpdateBanner language={gateLang} />
        <Login onLogin={(newSession) => { setSession(newSession); setSessionCheck('verified'); }} />
      </>
    );
  }

  return (
    <AppProvider
      key={`${session?.user?.userId || ''}:${normalizeAuthRole(session?.user?.role) || session?.user?.role || ''}`}
      sessionUser={session?.user}
    >
      <>
        {sessionCheck === 'checking' && (
          <div className="w-full px-3 py-1.5 bg-emerald-50 text-emerald-800 text-xs font-medium text-center" role="status" aria-live="polite">
            {tx(gateLang, 'Session restored — verifying in background. App is opening.', 'সেশন পুনরুদ্ধার হয়েছে — ব্যাকগ্রাউন্ডে যাচাই চলছে। অ্যাপ খুলছে।')}
          </div>
        )}
        {sessionCheck === 'offline' && (
          <div className="w-full px-3 py-2 bg-amber-50 text-amber-900 text-xs font-medium text-center" role="status" aria-live="polite">
            {tx(gateLang, 'Offline / server unavailable. App shell is open; live data and any changes require connection.', 'অফলাইন বা সার্ভার অনুপলব্ধ। লাইভ তথ্য ও পরিবর্তনের জন্য ইন্টারনেট সংযোগ প্রয়োজন।')}
            <button className="ml-2 underline font-semibold" onClick={() => void validateSavedSession()}>{tx(gateLang, 'Retry', 'পুনরায় চেষ্টা')}</button>
            <button className="ml-2 underline font-semibold" onClick={() => void signOutFromGate()}>{tx(gateLang, 'Sign out', 'লগ আউট')}</button>
          </div>
        )}
        <MainLayout />
      </>
    </AppProvider>
  );
}
