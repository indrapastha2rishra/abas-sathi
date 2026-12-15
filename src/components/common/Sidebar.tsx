/** @license SPDX-License-Identifier: Apache-2.0 */
import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { tx, translateRole } from '../../utils/i18n';
import { LayoutDashboard, Building2, Receipt, CreditCard, Wrench, TrendingDown, BarChart3, Settings, Home, FileText, Clock, Image, ShieldCheck, BookOpen, ChevronDown, ChevronRight, LogOut, Info } from 'lucide-react';
import { performSignOut } from '../../utils/authClient';
import { PWAInstallButton } from './PWAInstallButton';
import { APP_VERSION } from '../../utils/appVersion';
import { resolveActiveFinancialYearOption } from '../../utils/registerPeriodFilter';
import { hasExpenseRegisterPermission } from '../../utils/permissions';

interface Props { isOpen:boolean; onClose:()=>void; }
type NavItem={id:string;label:string;module:string;action?:'Can_View'|'Can_Create'|'Can_Edit'|'Can_Approve';icon?:any;adminOnlyActual?:boolean;publicAbout?:boolean};
type NavGroup={id:string;label:string;icon:any;items:NavItem[]};

export const Sidebar:React.FC<Props> = ({isOpen,onClose}) => {
  const {activeRole,actualRole,activeTab,setActiveTab,t,language,hasPermission,rolePermissions,financialYears,activeFinancialYear} = useApp();
  const activeFyOption = resolveActiveFinancialYearOption(financialYears, undefined, activeFinancialYear);
  const nav=(id:string)=>{setActiveTab(id);if(window.innerWidth<768)onClose();};
  const residentItems:(NavItem&{aliases?:string[]})[]=[
    {id:'dashboard',label:t.navDashboard,module:'Dashboard',aliases:['Resident Portal'],icon:LayoutDashboard},
    {id:'resident_flat',label:t.navMyFlat,module:'My Flat',aliases:['Properties & Residents','Resident Portal'],icon:Home},
    {id:'resident_bills',label:t.navMyBills,module:'My Bills',aliases:['Maintenance & Invoices','Resident Portal'],icon:Receipt},
    {id:'resident_pay',label:t.navPayNow,module:'Pay Now',aliases:['Payments'],action:'Can_Create',icon:CreditCard},
    {id:'resident_history',label:t.navPaymentHistory,module:'Payment History',aliases:['Payments','Fund Inflow','Resident Portal'],icon:Clock},
    {id:'resident_requests',label:t.navActivityRequests,module:'Activity Requests',aliases:['Resident Portal'],icon:Wrench},
    {id:'resident_notices',label:t.navNoticesGallery,module:'Notices & Gallery',aliases:['Notices','Gallery','Resident Portal'],icon:Image},
    {id:'resident_reports',label:t.navMyReports,module:'Resident Portal',aliases:['Reports','My Bills'],icon:BarChart3},
    {id:'settings_about',label:tx(language,'About ABAS SATHI','ABAS SATHI সম্পর্কে'),module:'Resident Portal',publicAbout:true,icon:Info},
    ...(actualRole==='Admin'?[{id:'settings_dashboard_view',label:t.navViewDashboardAs,module:'Dashboard',icon:ShieldCheck,adminOnlyActual:true}]:[])
  ];
  const groups:NavGroup[]=[
    {id:'properties',label:t.navPropertiesResidents,icon:Building2,items:[{id:'properties_all',label:t.navAllProperties,module:'Properties & Residents'},{id:'properties_owners',label:t.navOwnerDirectory,module:'Owner Management'},{id:'properties_history',label:t.navOwnershipHistory,module:'Ownership History'},{id:'properties_tenants',label:t.navTenantDetails,module:'Tenant Management'}]},
    {id:'invoices',label:t.navMaintenanceInvoices,icon:Receipt,items:[{id:'invoices_generate',label:t.navGenerateInvoice,module:'Maintenance & Invoices',action:'Can_Create'},{id:'invoices_register',label:t.navInvoiceRegister,module:'Maintenance & Invoices'},{id:'invoices_rates',label:t.navRateMaster,module:'Maintenance & Invoices'},{id:'invoices_outstanding',label:t.navOutstandingBills,module:'Maintenance & Invoices'}]},
    {id:'payments',label:t.navPayments,icon:CreditCard,items:[{id:'payments_record',label:t.navRecordPayment,module:'Payments',action:'Can_Create'},{id:'payments_receipts',label:t.navReceiptRegister,module:'Payments'},{id:'payments_allocation',label:t.navBillAllocation,module:'Bill Wise Details',action:'Can_Edit'},{id:'payments_advances',label:t.navAdvances,module:'Payments'}]},
    {id:'requests',label:t.navActivityRequests,icon:Wrench,items:[{id:'requests_all',label:t.navAllRequests,module:'Activity Requests'},{id:'requests_pending',label:t.navPendingRequests,module:'Activity Requests',action:'Can_Approve'}]},
    {id:'expenses',label:t.navExpenses,icon:TrendingDown,items:[{id:'expenses_add',label:t.navAddExpense,module:'Expenses',action:'Can_Create'},{id:'expenses_register',label:t.navExpenseRegister,module:'Expenses'},{id:'expenses_categories',label:t.navExpenseCategories,module:'Expenses'}]},
    {id:'financial',label:t.navFinancialTransactions,icon:BookOpen,items:[{id:'financial_rv',label:t.navReceiptVoucher,module:'Financial Transactions',action:'Can_Create'},{id:'financial_pv',label:t.navPaymentVoucher,module:'Financial Transactions',action:'Can_Create'},{id:'financial_jv',label:t.navJournalVoucher,module:'Financial Transactions',action:'Can_Create'},{id:'financial_cv',label:t.navContraVoucher,module:'Financial Transactions',action:'Can_Create'}]},
    {id:'reports',label:t.navReports,icon:BarChart3,items:[{id:'reports_monthly',label:t.navMonthlyReceiptPayment,module:'Reports'},{id:'reports_property_due',label:t.navPropertyOutstanding,module:'Reports'},{id:'reports_ownership_due',label:t.navOwnershipOutstanding,module:'Reports'},{id:'reports_ownership_statement',label:t.navOwnershipStatement,module:'Reports'},{id:'reports_year_end',label:t.navYearEndClosing,module:'Reports',action:'Can_Create'},{id:'reports_balancesheet',label:t.navBalanceSheet,module:'Reports'}]},
    {id:'settings',label:t.navSettings,icon:Settings,items:[...(actualRole==='Admin'?[{id:'settings_dashboard_view',label:t.navViewDashboardAs,module:'Settings',adminOnlyActual:true}]:[]),{id:'settings_google',label:t.navGoogleBackend,module:'Settings'},{id:'settings_users',label:t.navUserManagement,module:'User Management'},{id:'settings_role_permissions',label:t.navRolePermissions,module:'Role Permission Management'},{id:'settings_maintenance',label:t.navPreventiveMaintenance,module:'Preventive Maintenance'},{id:'settings_audit',label:t.navAuditLog,module:'Audit Log'},{id:'settings_about',label:tx(language,'About ABAS SATHI','ABAS SATHI সম্পর্কে'),module:'Settings',publicAbout:true}]}
  ];
  const visibleResident=residentItems.filter(item=>{if(item.publicAbout)return true;if(item.adminOnlyActual)return actualRole==='Admin';const mods=[item.module,...(item.aliases||[])];const reqAction=item.action||'Can_View';return mods.some(m=>hasPermission(m,'Can_View')&&hasPermission(m,reqAction));});
  const visibleGroups=groups.map(g=>({...g,items:g.items.filter(i=>{if(i.publicAbout)return true;if(i.adminOnlyActual)return actualRole==='Admin';if(i.id==='expenses_register'){return hasPermission('Expenses','Can_View')||hasExpenseRegisterPermission(rolePermissions,activeRole,'Can_View');}return hasPermission(i.module,'Can_View')&&hasPermission(i.module,i.action||'Can_View');})})).filter(g=>g.items.length>0);
  const visibleDashboard=hasPermission('Dashboard','Can_View');

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const matched = groups.find(g => g.items.some(i => i.id === activeTab));
    return matched ? { [matched.id]: true } : {};
  });

  useEffect(() => {
    const matched = groups.find(g => g.items.some(i => i.id === activeTab));
    if (matched) {
      setExpandedGroups(prev => (prev[matched.id] ? prev : { ...prev, [matched.id]: true }));
    }
  }, [activeTab]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  return <>
    {isOpen&&<div onClick={onClose} className="fixed inset-0 z-40 bg-black/40 md:hidden backdrop-blur-2xs no-print"/>}
    <aside className={`fixed top-16 bottom-0 left-0 z-40 w-64 md:w-72 border-r border-[#E8E1D4] bg-white transition-transform duration-200 md:static md:translate-x-0 overflow-y-auto no-print ${isOpen?'translate-x-0':'-translate-x-full'}`}>
      <div className="p-4 space-y-4">
        <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-[#536B4D]">{activeRole==='Resident'?t.navPortalTitleResident:`${translateRole(activeRole, language)} ${t.navPortalTitleSuffix}`}</div>
        {activeRole==='Resident'?visibleResident.map(item=>{const Icon=item.icon||FileText;return <button key={item.id} data-testid={`nav-${item.id}`} onClick={()=>nav(item.id)} className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold ${activeTab===item.id?'bg-[#536B4D] text-white shadow-xs':'text-[#29352D] hover:bg-[#F7F4EC]'}`}><Icon className="h-4 w-4"/><span>{item.label}</span></button>}) : <>
          {visibleDashboard&&<button onClick={()=>nav('dashboard')} className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold ${activeTab==='dashboard'?'bg-[#536B4D] text-white':'text-[#29352D] hover:bg-[#F7F4EC]'}`}><LayoutDashboard size={16}/>{t.navDashboard}</button>}
          {visibleGroups.map(group=>{
            const isExpanded = !!expandedGroups[group.id];
            return <div key={group.id} className="space-y-1">
              <div data-testid={`nav-group-${group.id}`} onClick={()=>toggleGroup(group.id)} className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-[#29352D] rounded-xl hover:bg-[#F7F4EC] transition-colors cursor-pointer">
                <div className="flex items-center gap-2 min-w-0">
                  <group.icon size={15} className="text-[#536B4D] shrink-0"/>
                  <span className="truncate">{group.label}</span>
                </div>
                <button
                  type="button"
                  onClick={(e)=>{e.stopPropagation();toggleGroup(group.id);}}
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded?tx(language,'Hide','লুকান'):tx(language,'Show','দেখুন')} ${group.label}`}
                  title={isExpanded?tx(language,'Hide submenu','সাবমেনু লুকান'):tx(language,'Show submenu','সাবমেনু দেখুন')}
                  className="p-1 rounded-lg text-[#536B4D] hover:bg-[#536B4D]/10 transition-colors cursor-pointer shrink-0"
                >
                  {isExpanded ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}
                </button>
              </div>
              {isExpanded && <div className="ml-5 pl-2 border-l-2 border-[#E8E1D4] space-y-1">{group.items.map(item=><button key={item.id} data-testid={`nav-${item.id}`} onClick={()=>nav(item.id)} className={`w-full text-left py-1.5 px-2 rounded-lg text-xs cursor-pointer ${activeTab===item.id?'text-[#536B4D] font-bold bg-[#536B4D]/10':'text-[#29352D]/80 hover:bg-[#F7F4EC]'}`}>{item.label}</button>)}</div>}
            </div>;
          })}
          {['Account Heads','Financial Year Management','Bank Accounts','Properties & Residents','Expenses'].some(m=>hasPermission(m,'Can_View'))&&<button onClick={()=>nav('settings_master')} className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold ${activeTab==='settings_master'?'bg-[#536B4D] text-white':'text-[#29352D] hover:bg-[#F7F4EC]'}`}><BookOpen size={16}/>{t.navMasterData}</button>}
        </>}
        <div className="pt-2 border-t border-[#E8E1D4]">
          <button
            type="button"
            data-testid="nav-sign-out"
            onClick={() => {
              if (window.innerWidth < 768) onClose();
              performSignOut();
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
            title={t.headerSignOut}
          >
            <LogOut size={16} className="shrink-0" />
            <span>{t.headerSignOut}</span>
          </button>
        </div>
        <div>
          <PWAInstallButton
            variant="menu"
            language={language}
            onAfterAction={() => {
              if (window.innerWidth < 768) onClose();
            }}
          />
        </div>
        <button
          type="button"
          onClick={() => nav('settings_about')}
          className="w-full text-left rounded-xl bg-[#F7F4EC] p-3 text-xs border border-[#E8E1D4] space-y-1 hover:border-[#536B4D]/40 transition-colors cursor-pointer"
          title={tx(language, 'View ABAS SATHI Version & Update Status', 'ABAS SATHI সংস্করণ ও আপডেট অবস্থা দেখুন')}
        >
          <p className="font-bold text-[#536B4D]">{tx(language,'Developer: Sanju Kr. Mallik','নির্মাতা: সঞ্জু কু. মল্লিক')}</p>
          <p className="text-[11px] text-[#29352D]/70">{tx(language,`Version: ${APP_VERSION}`,`সংস্করণ: ${APP_VERSION}`)}</p>
          <p className="text-[10px] text-[#C97958] font-medium">{tx(language,`FY ${activeFyOption.label} (Active)`,`অর্থবছর ${activeFyOption.label} (সক্রিয়)`)}</p>
          {activeRole!==actualRole&&<p className="text-[10px] font-semibold text-blue-700 flex items-center gap-1"><ShieldCheck size={12}/>{`${translateRole(activeRole, language)} ${tx(language,'Preview Mode','প্রিভিউ মোড')}`}</p>}
        </button>
        <div className="pt-2 border-t border-[#E8E1D4] text-center">
          <p className="text-[10px] font-medium text-[#29352D]/60 leading-relaxed">
            Copyright © 2026 ABAS SATHI. All Rights Reserved.
          </p>
        </div>
      </div>
    </aside>
  </>;
};
