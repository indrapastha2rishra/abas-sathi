import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { authRequest } from '../../utils/authClient';
import { useApp } from '../../context/AppContext';
import { tx, translateStatus } from '../../utils/i18n';

type ModuleOption = { key:string; label:string; bnLabel:string; id:string; canArchive:boolean; roles:string[]; permissionModule:string };
const MODULES: ModuleOption[] = [
  {key:'properties',label:'Property Master',bnLabel:'প্রপার্টি মাস্টার',id:'PropertyID',canArchive:true,roles:['Admin'],permissionModule:'Properties & Residents'},
  {key:'owners',label:'Owner Master',bnLabel:'মালিক মাস্টার',id:'OwnerID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Owner Management'},
  {key:'ownershipHistory',label:'Ownership History',bnLabel:'মালিকানার ইতিহাস',id:'Ownership_ID',canArchive:true,roles:['Admin'],permissionModule:'Ownership History'},
  {key:'rates',label:'Rate Master',bnLabel:'রেট মাস্টার',id:'RateID',canArchive:true,roles:['Admin'],permissionModule:'Maintenance & Invoices'},
  {key:'expenseCategories',label:'Expense Category Master',bnLabel:'ব্যয়ের খাত মাস্টার',id:'Category_ID',canArchive:true,roles:['Admin','Accountant'],permissionModule:'Expenses'},
  {key:'bankAccounts',label:'Bank Account Master',bnLabel:'ব্যাংক অ্যাকাউন্ট মাস্টার',id:'BankAccount_ID',canArchive:true,roles:['Admin','Accountant'],permissionModule:'Bank Accounts'},
  {key:'tenants',label:'Tenant Master',bnLabel:'ভাড়াটিয়া মাস্টার',id:'Tenant_ID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Tenant Management'},
  {key:'activityRequests',label:'Activity Request Register',bnLabel:'কার্যক্রম অনুরোধ রেজিস্টার',id:'Request_ID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Activity Requests'},
  {key:'notices',label:'Notice Master',bnLabel:'নোটিশ মাস্টার',id:'Notice_ID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Notices'},
  {key:'gallery',label:'Gallery Master',bnLabel:'গ্যালারি মাস্টার',id:'Gallery_ID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Gallery'},
  {key:'preventiveMaintenance',label:'Preventive Maintenance Master',bnLabel:'প্রতিরোধমূলক রক্ষণাবেক্ষণ মাস্টার',id:'Maintenance_ID',canArchive:true,roles:['Admin','Committee'],permissionModule:'Preventive Maintenance'},
  {key:'ratePropertyMapping',label:'Rate Property Mapping',bnLabel:'রেট-ফ্ল্যাট ম্যাপিং',id:'Rate_Mapping_ID',canArchive:true,roles:['Admin'],permissionModule:'Maintenance & Invoices'},
  {key:'propertyUtilityDetails',label:'Property Utility Details',bnLabel:'ফ্ল্যাট ইউটিলিটি বিবরণ',id:'Utility_ID',canArchive:true,roles:['Admin','Accountant'],permissionModule:'Properties & Residents'},
  {key:'financialYears',label:'Financial Year Master',bnLabel:'আর্থিক বছর মাস্টার',id:'FY_ID',canArchive:true,roles:['Admin','Accountant'],permissionModule:'Financial Year Management'},
  {key:'accountHeads',label:'Account Head Master',bnLabel:'অ্যাকাউন্ট হেড মাস্টার',id:'Account_ID',canArchive:true,roles:['Admin','Accountant'],permissionModule:'Account Heads'}
];
const SYSTEM_FIELDS = new Set(['Created_By','Created_At','Updated_By','Updated_At','Approved_By','Approved_At','Cancelled_By','Cancelled_At','Society_Code','Owner_Status','Ownership_Status','Ownership_End_Date','Password_Salt','Password_Hash']);

export const MasterDataManager: React.FC = () => {
  const { activeRole, actualRole, createModuleRecord, updateModuleRecord, cancelModuleRecord, hasPermission, language } = useApp();
  const allowed = useMemo(() => MODULES.filter(m => m.roles.includes(activeRole) && hasPermission(m.permissionModule,'Can_View')), [activeRole,hasPermission]);
  const [moduleKey,setModuleKey] = useState(allowed[0]?.key || 'properties');
  const selected = allowed.find(m=>m.key===moduleKey) || allowed[0];
  const [fields,setFields] = useState<string[]>([]);
  const [records,setRecords] = useState<Record<string,any>[]>([]);
  const [form,setForm] = useState<Record<string,any>>({});
  const [editing,setEditing] = useState<string|null>(null);
  const [loading,setLoading] = useState(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [search,setSearch] = useState('');

  const load = useCallback(async () => {
    if(!selected)return;
    setLoading(true);setError('');
    try {
      let session:any={};
      try{session=JSON.parse(localStorage.getItem('abasSathiSession')||'{}');}catch{session={};}
      const previewPayload=actualRole==='Admin'&&activeRole!=='Admin'?{previewRole:activeRole}:{};
      const schema:any=await authRequest({action:'getModuleSchema',token:session.token,module:selected.key,...previewPayload});
      const data:any=await authRequest({action:'getModuleData',token:session.token,module:selected.key,page:1,limit:200,...previewPayload});
      setFields((schema.fields||[]).filter((f:string)=>!SYSTEM_FIELDS.has(f)));
      setRecords(Array.isArray(data.data)?data.data:[]);
    } catch(e:any){setError(e?.message||tx(language,'Could not load module records.','মডিউলের রেকর্ড লোড করা যায়নি।'));}
    finally{setLoading(false);}
  },[selected?.key,language,actualRole,activeRole]);
  useEffect(()=>{void load();setEditing(null);setForm({});},[load]);

  const visible = records.filter(row=>Object.values(row).some(v=>String(v??'').toLowerCase().includes(search.toLowerCase())));
  const canCreate = !!selected && hasPermission(selected.permissionModule,'Can_Create');
  const canEdit = !!selected && hasPermission(selected.permissionModule,'Can_Edit');
  const canDelete = !!selected && hasPermission(selected.permissionModule,'Can_Delete');
  const beginNew = () => {if(!canCreate)return;setEditing('');setForm({});setError('');};
  const beginEdit = (row:Record<string,any>) => {setEditing(String(row[selected.id]));setForm({...row});setError('');};
  const save = async (e:React.FormEvent) => {
    e.preventDefault();if(!selected)return;setSaving(true);setError('');
    try {
      const clean={...form};
      if(editing){await updateModuleRecord(selected.key,editing,clean);}
      else {await createModuleRecord(selected.key,clean);}
      setEditing(null);setForm({});await load();
    } catch(e:any){setError(e?.message||tx(language,'Save failed. Your changes have not been confirmed.','সংরক্ষণ ব্যর্থ হয়েছে। আপনার পরিবর্তন নিশ্চিত হয়নি।'));}
    finally{setSaving(false);}
  };
  const archive = async (row:Record<string,any>) => {
    if(!selected?.canArchive||!canDelete)return;
    const reason=window.prompt(tx(language,'Enter a reason for archiving this record:','এই রেকর্ড সংরক্ষণাগারে পাঠানোর কারণ লিখুন:'));
    if(!reason?.trim())return;
    try{await cancelModuleRecord(selected.key,String(row[selected.id]),reason);await load();}
    catch(e:any){setError(e?.message||tx(language,'Archive failed.','আর্কাইভ ব্যর্থ হয়েছে।'));}
  };
  if(!allowed.length)return <div className="rounded-xl border p-5 text-sm text-gray-600">{tx(language,'No master data modules are available for this role.','এই ভূমিকার জন্য কোনো মাস্টার ডাটা মডিউল উপলব্ধ নেই।')}</div>;

  if(!selected)return null;

  return <div className="space-y-4">
    <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <div className="flex flex-col md:flex-row gap-3 md:items-end">
        <label className="text-xs font-semibold text-[#29352D] flex-1">{tx(language,'Master Module','মাস্টার মডিউল')}
          <select value={selected.key} onChange={e=>setModuleKey(e.target.value)} className="mt-1 w-full rounded-lg border border-[#E8E1D4] p-2 bg-white">
            {allowed.map(m=><option key={m.key} value={m.key}>{language==='bn'?m.bnLabel:m.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-[#29352D] flex-1">{tx(language,'Search records','রেকর্ড খুঁজুন')}
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder={tx(language,'Search any field...','যেকোনো তথ্য খুঁজুন...')} className="mt-1 w-full rounded-lg border border-[#E8E1D4] p-2"/>
        </label>
        {canCreate&&<button onClick={beginNew} className="rounded-lg bg-[#536B4D] px-4 py-2 text-white text-xs font-bold">{tx(language,'+ New Record','+ নতুন রেকর্ড')}</button>}
        <button onClick={()=>void load()} className="rounded-lg border px-4 py-2 text-xs font-bold">{tx(language,'Refresh','রিফ্রেশ')}</button>
      </div>
      {error&&<div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-800">{error}</div>}
      {loading?<p className="text-xs text-gray-500">{tx(language,'Loading records…','রেকর্ড লোড হচ্ছে…')}</p>:<div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-[#536B4D] text-white"><tr><th className="p-2">{tx(language,'Record ID','রেকর্ড আইডি')}</th><th className="p-2">{tx(language,'Summary','সারসংক্ষেপ')}</th><th className="p-2">{tx(language,'Status','অবস্থা')}</th><th className="p-2">{tx(language,'Actions','কার্যক্রম')}</th></tr></thead>
          <tbody>{visible.map((row,i)=>{const rawStatus=String(row.Property_Status||row.Owner_Status||row.Ownership_Status||row.Status||row.Request_Status||row.Notice_Status||row.FY_Status||'—');return <tr key={`${String(row[selected.id]||'row')}-${i}`} className="border-b border-[#eee]">
            <td className="p-2 font-mono">{String(row[selected.id]||'')}</td>
            <td className="p-2">{String(row.Owner_Name||row.Flat_No||row.Purpose||row.Subject||row.Account_Name||row.Asset_Name||row.Notice_Title||row.Category_Name||row.Tenant_Name||'Record')}</td>
            <td className="p-2">{translateStatus(rawStatus,language)}</td>
            <td className="p-2 whitespace-nowrap">{canEdit&&<button onClick={()=>beginEdit(row)} className="text-[#536B4D] font-bold mr-3">{tx(language,'Edit','সম্পাদনা')}</button>}
              {selected.canArchive&&canDelete&&<button onClick={()=>void archive(row)} className="text-red-700 font-bold">{selected.key==='ownershipHistory'?tx(language,'End Ownership','মালিকানা শেষ'):tx(language,'Archive','আর্কাইভ')}</button>}
            </td>
          </tr>;})}</tbody>
        </table>
        {!visible.length&&<p className="p-5 text-center text-xs text-gray-500">{tx(language,'No records found.','কোনো রেকর্ড পাওয়া যায়নি।')}</p>}
      </div>}
    </div>
    {editing!==null&&(editing===''?canCreate:canEdit)&&<form onSubmit={save} className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <div className="flex items-center justify-between"><h3 className="font-bold text-sm">{editing?tx(language,'Edit','সম্পাদনা'):tx(language,'Create','নতুন')} — {language==='bn'?selected.bnLabel:selected.label}</h3><button type="button" onClick={()=>{setEditing(null);setForm({});}} className="text-xs text-gray-500">{tx(language,'Close','বন্ধ')}</button></div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {fields.map(field=>{
          const isId=field===selected.id;
          const value=form[field]??'';
          const numeric=/(amount|area|rate|share|quantity|floor|balance|percentage|percent|fee|discount|adjustment|number)$/i.test(field);
          const date=/(date|_from|_to|_at)$/i.test(field);
          const long=/(remarks|address|description|particulars|document|notes)$/i.test(field);
          return <label key={field} className="text-xs font-semibold text-[#29352D]">{field.replace(/_/g,' ')}
            {long?<textarea rows={2} value={String(value)} disabled={isId&&!!editing} onChange={e=>setForm(v=>({...v,[field]:e.target.value}))} className="mt-1 w-full rounded-lg border border-[#E8E1D4] p-2 font-normal"/>:
            <input type={date?'date':numeric?'number':'text'} step={numeric?'any':undefined} value={date?String(value).slice(0,10):String(value)} disabled={isId&&!!editing} onChange={e=>setForm(v=>({...v,[field]:numeric?(e.target.value===''?'':Number(e.target.value)):e.target.value}))} className="mt-1 w-full rounded-lg border border-[#E8E1D4] p-2 font-normal"/>}
          </label>;
        })}
      </div>
      <div className="flex justify-end gap-2"><button type="button" onClick={()=>{setEditing(null);setForm({});}} className="rounded-lg border px-4 py-2 text-xs">{tx(language,'Cancel','বাতিল')}</button><button disabled={saving} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold">{saving?tx(language,'Saving…','সংরক্ষণ হচ্ছে…'):tx(language,'Save to Google Sheets','Google Sheets-এ সংরক্ষণ করুন')}</button></div>
    </form>}
  </div>;
};
