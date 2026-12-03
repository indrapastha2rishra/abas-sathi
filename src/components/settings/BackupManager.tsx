import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateTimeDisplay } from '../../utils/dateFormat';
import { tx, translateStatus } from '../../utils/i18n';

export const BackupManager: React.FC = () => {
  const { createSocietyBackup, configureAutomatedBackup, restoreSocietyBackup, listSocietyBackups, listRecoveryOperations, language } = useApp();
  const [rows,setRows]=useState<any[]>([]);
  const [recoveryRows,setRecoveryRows]=useState<any[]>([]);
  const [backupId,setBackupId]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const refresh=async()=>{try{const [b,r]=await Promise.all([listSocietyBackups(),listRecoveryOperations()]);setRows(b);setRecoveryRows(r);}catch(e:any){setMessage(e?.message||tx(language,'Could not load backup/recovery history.','ব্যাকআপ/পুনরুদ্ধার ইতিহাস লোড করা যায়নি।'));}};
  useEffect(()=>{void refresh();},[]);
  const manual=async()=>{setBusy(true);setMessage('');try{const r:any=await createSocietyBackup();setMessage(tx(language,`Backup completed. File ID: ${r.data?.fileId||'See backup history'}`,`ব্যাকআপ সম্পন্ন হয়েছে। ফাইল আইডি: ${r.data?.fileId||'ব্যাকআপ ইতিহাস দেখুন'}`));await refresh();}catch(e:any){setMessage(e?.message||tx(language,'Backup failed.','ব্যাকআপ ব্যর্থ হয়েছে।'));}finally{setBusy(false);}};
  const schedule=async(enabled:boolean)=>{setBusy(true);setMessage('');try{const r:any=await configureAutomatedBackup(enabled);setMessage(enabled?tx(language,`Daily backup enabled (approx. ${r.data?.approximateHour}:00, ${r.data?.timeZone}).`,`দৈনিক ব্যাকআপ চালু হয়েছে (আনুমানিক ${r.data?.approximateHour}:00, ${r.data?.timeZone})।`):tx(language,'Daily backup disabled.','দৈনিক ব্যাকআপ বন্ধ করা হয়েছে।'));}catch(e:any){setMessage(e?.message||tx(language,'Could not update schedule.','সময়সূচি হালনাগাদ করা যায়নি।'));}finally{setBusy(false);}};
  const restore=async()=>{if(!backupId.trim())return;if(!window.confirm(tx(language,'Restore will replace the current society database sheets. A pre-restore copy is created automatically. Continue?','পুনরুদ্ধার করলে বর্তমান সোসাইটি ডাটাবেজ শিটগুলো প্রতিস্থাপিত হবে। স্বয়ংক্রিয়ভাবে একটি পূর্ববর্তী কপি সংরক্ষিত হবে। এগিয়ে যাবেন?')))return;setBusy(true);setMessage('');try{const r:any=await restoreSocietyBackup(backupId.trim());setMessage(tx(language,`Restore completed. Pre-restore backup ID: ${r.data?.preRestoreBackupId||'not returned'}`,`পুনরুদ্ধার সম্পন্ন হয়েছে। পূর্ববর্তী ব্যাকআপ আইডি: ${r.data?.preRestoreBackupId||'ফেরত আসেনি'}`));await refresh();}catch(e:any){setMessage(e?.message||tx(language,'Restore failed.','পুনরুদ্ধার ব্যর্থ হয়েছে।'));}finally{setBusy(false);}};
  return <div className="space-y-4">
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
      <strong>{tx(language,'Important:','গুরুত্বপূর্ণ:')}</strong> {tx(language,"Automated backups run using the Apps Script owner's authorization and script timezone. Restore replaces society database sheets. Test restore on a separate test society before using this in production.",'স্বয়ংক্রিয় ব্যাকআপ Apps Script মালিকের অনুমোদন ও টাইমজোন অনুযায়ী চলে। পুনরুদ্ধার সোসাইটি ডাটাবেজ শিট প্রতিস্থাপন করে। প্রোডাকশনে ব্যবহারের আগে আলাদা টেস্ট সোসাইটিতে পরীক্ষা করুন।')}
    </div>
    <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <h3 className="font-bold text-sm">{tx(language,'Backup Schedule','ব্যাকআপ সময়সূচি')}</h3>
      <p className="text-xs text-gray-600">{tx(language,'Daily trigger at approximately 02:00 in the Apps Script project timezone. The central master and active society spreadsheets are copied to private Drive folders.','Apps Script প্রজেক্ট টাইমজোনে প্রতিদিন আনুমানিক রাত ০২:০০টায় ব্যাকআপ চলে। সেন্ট্রাল মাস্টার ও সক্রিয় সোসাইটি স্প্রেডশিট প্রাইভেট Drive ফোল্ডারে কপি হয়।')}</p>
      <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void schedule(true)} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold">{tx(language,'Enable Daily Backup','দৈনিক ব্যাকআপ চালু করুন')}</button><button disabled={busy} onClick={()=>void schedule(false)} className="rounded-lg border px-4 py-2 text-xs font-bold">{tx(language,'Disable Schedule','সময়সূচি বন্ধ করুন')}</button><button disabled={busy} onClick={()=>void manual()} className="rounded-lg border px-4 py-2 text-xs font-bold">{tx(language,'Create Backup Now','এখনই ব্যাকআপ নিন')}</button></div>
    </div>
    <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <div className="flex justify-between items-center"><h3 className="font-bold text-sm">{tx(language,'Restore from Backup','ব্যাকআপ থেকে পুনরুদ্ধার')}</h3><button onClick={()=>void refresh()} className="text-xs font-bold text-[#536B4D]">{tx(language,'Refresh history','ইতিহাস রিফ্রেশ')}</button></div>
      <label className="block text-xs font-semibold">{tx(language,'Backup File ID','ব্যাকআপ ফাইল আইডি')}<input value={backupId} onChange={e=>setBackupId(e.target.value)} placeholder={tx(language,'Paste a backup file ID from the list below','নিচের তালিকা থেকে ব্যাকআপ ফাইল আইডি পেস্ট করুন')} className="mt-1 w-full border rounded-lg p-2 font-mono"/></label>
      <button disabled={busy||!backupId.trim()} onClick={()=>void restore()} className="rounded-lg bg-red-700 text-white px-4 py-2 text-xs font-bold disabled:opacity-50">{tx(language,'Restore Database','ডাটাবেজ পুনরুদ্ধার করুন')}</button>
    </div>
    {message&&<p className="rounded-lg border border-[#E8E1D4] bg-white p-3 text-xs">{message}</p>}
    <div className="rounded-xl border border-[#E8E1D4] bg-white overflow-hidden">
      <div className="p-4 font-bold text-sm">{tx(language,'Backup History','ব্যাকআপ ইতিহাস')}</div>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-[#536B4D] text-white"><tr><th className="p-2">{tx(language,'Created','তৈরির সময়')}</th><th className="p-2">{tx(language,'File Name','ফাইলের নাম')}</th><th className="p-2">{tx(language,'Type','ধরন')}</th><th className="p-2">{tx(language,'Status','অবস্থা')}</th><th className="p-2">{tx(language,'File ID','ফাইল আইডি')}</th><th className="p-2">{tx(language,'Action','কার্যক্রম')}</th></tr></thead><tbody>
        {rows.map(r=><tr key={r.Backup_ID} className="border-b"><td className="p-2">{formatDateTimeDisplay(r.Created_At,'—')}</td><td className="p-2">{r.File_Name}</td><td className="p-2">{r.Backup_Type}</td><td className="p-2">{translateStatus(r.Status,language)}</td><td className="p-2 font-mono">{r.File_ID}</td><td className="p-2"><button onClick={()=>setBackupId(r.File_ID)} className="font-bold text-[#536B4D]">{tx(language,'Select','নির্বাচন করুন')}</button></td></tr>)}
      </tbody></table>{!rows.length&&<p className="p-4 text-xs text-gray-500">{tx(language,'No backup records are available.','কোনো ব্যাকআপ রেকর্ড পাওয়া যায়নি।')}</p>}</div>
    </div>
    <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
      <div className="p-4"><h3 className="font-bold text-sm text-amber-900">{tx(language,'Incomplete Operations — Manual Reconciliation Queue','অসম্পূর্ণ কার্যক্রম — ম্যানুয়াল সমন্বয় তালিকা')}</h3><p className="text-xs text-gray-600 mt-1">{tx(language,'Do not retry a STARTED operation blindly. Compare the target register, operation ID and audit log first.','STARTED অবস্থার কার্যক্রম সরাসরি পুনরায় চালাবেন না। আগে লক্ষ্য রেজিস্টার, অপারেশন আইডি ও অডিট লগ মিলিয়ে দেখুন।')}</p></div>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-amber-100"><tr><th className="p-2">{tx(language,'Operation ID','অপারেশন আইডি')}</th><th className="p-2">{tx(language,'Action','কার্যক্রম')}</th><th className="p-2">{tx(language,'Record ID','রেকর্ড আইডি')}</th><th className="p-2">{tx(language,'Status','অবস্থা')}</th><th className="p-2">{tx(language,'Created','তৈরির সময়')}</th></tr></thead><tbody>{recoveryRows.map(r=><tr key={r.Operation_ID} className="border-b"><td className="p-2 font-mono">{r.Operation_ID}</td><td className="p-2">{r.Action}</td><td className="p-2">{r.Record_ID}</td><td className="p-2">{translateStatus(r.Status,language)}</td><td className="p-2">{formatDateTimeDisplay(r.Created_At,'—')}</td></tr>)}</tbody></table>{!recoveryRows.length&&<p className="p-4 text-xs text-gray-500">{tx(language,'No incomplete operations found.','কোনো অসম্পূর্ণ কার্যক্রম পাওয়া যায়নি।')}</p>}</div>
    </div>
  </div>;
};
