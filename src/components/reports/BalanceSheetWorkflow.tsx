import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { formatDateDisplay } from '../../utils/dateFormat';
import { tx, translateStatus } from '../../utils/i18n';

type Line={accountCode:string;accountName:string;accountType:string;debit:number;credit:number};
export const BalanceSheetWorkflow: React.FC<{ onReportLoaded?: (report: any) => void }> = ({ onReportLoaded }) => {
  const { currentUser, hasPermission, getReport, postOpeningBalances, createReportSnapshot, approveReportSnapshot, listReportSnapshots, language } = useApp();
  const [report,setReport]=useState<any>(null);
  const [snapshots,setSnapshots]=useState<any[]>([]);
  const [lines,setLines]=useState<Line[]>([{accountCode:'',accountName:'',accountType:'Asset',debit:0,credit:0}]);
  const [effectiveDate,setEffectiveDate]=useState(new Date().toISOString().slice(0,10));
  const [snapshotId,setSnapshotId]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const totals=useMemo(()=>({debit:lines.reduce((a,x)=>a+Number(x.debit||0),0),credit:lines.reduce((a,x)=>a+Number(x.credit||0),0)}),[lines]);
  const refresh=async()=>{setBusy(true);setMessage('');try{const r:any=await getReport('balanceSheet',{asOfDate:effectiveDate});setReport(r);onReportLoaded?.(r);if(['Admin','Accountant'].includes(currentUser.Role))setSnapshots(await listReportSnapshots());else setSnapshots([]);}catch(e:any){setMessage(e?.message||tx(language,'Could not load the balance sheet report.','ব্যালেন্স শিট রিপোর্ট লোড করা যায়নি।'));}finally{setBusy(false);}};
  useEffect(()=>{void refresh();},[effectiveDate]);
  const change=(i:number,k:keyof Line,v:string)=>setLines(prev=>prev.map((x,j)=>j===i?{...x,[k]:k==='debit'||k==='credit'?Number(v||0):v}:x));
  const submitOpening=async()=>{if(Math.abs(totals.debit-totals.credit)>0.009){setMessage(tx(language,'Opening debit and credit totals must match.','প্রারম্ভিক ডেবিট ও ক্রেডিটের মোট সমান হতে হবে।'));return;}
    if(!window.confirm(tx(language,'Post these opening balances as a permanent balanced journal batch? This can only be corrected with an adjustment journal.','এই প্রারম্ভিক ব্যালেন্সগুলো স্থায়ী ব্যালেন্সড জার্নাল ব্যাচ হিসেবে পোস্ট করবেন? পরবর্তীতে শুধুমাত্র সমন্বয় জার্নালের মাধ্যমে সংশোধন করা যাবে।')))return;
    setBusy(true);setMessage('');try{const r:any=await postOpeningBalances(lines.filter(x=>x.accountName.trim()&&(x.debit>0||x.credit>0)),effectiveDate);setMessage(tx(language,`Opening balances posted. Batch: ${r.data?.batchId}`,`প্রারম্ভিক ব্যালেন্স পোস্ট হয়েছে। ব্যাচ: ${r.data?.batchId}`));await refresh();}
    catch(e:any){setMessage(e?.message||tx(language,'Opening balance posting failed.','প্রারম্ভিক ব্যালেন্স পোস্ট ব্যর্থ হয়েছে।'));}finally{setBusy(false);}};
  const submitSnapshot=async()=>{setBusy(true);setMessage('');try{const r:any=await createReportSnapshot(effectiveDate,'System-generated balance sheet snapshot');setSnapshotId(r.data?.snapshotId||'');setMessage(tx(language,`Snapshot submitted for approval: ${r.data?.snapshotId||''}`,`অনুমোদনের জন্য স্ন্যাপশট জমা দেওয়া হয়েছে: ${r.data?.snapshotId||''}`));await refresh();}
    catch(e:any){setMessage(e?.message||tx(language,'Snapshot could not be created.','স্ন্যাপশট তৈরি করা যায়নি।'));}finally{setBusy(false);}};
  const approve=async()=>{setBusy(true);setMessage('');try{const r:any=await approveReportSnapshot(snapshotId);setMessage(tx(language,`Snapshot approved: ${r.data?.snapshotId}`,`স্ন্যাপশট অনুমোদিত হয়েছে: ${r.data?.snapshotId}`));await refresh();}
    catch(e:any){setMessage(e?.message||tx(language,'Approval failed.','অনুমোদন ব্যর্থ হয়েছে।'));}finally{setBusy(false);}};
  const data=report?.data||{};
  return <div className="space-y-4">
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
      {tx(language,"This is an internal accounting workflow, not an independent statutory audit. Opening balances must be verified by the society's accountant/auditor. Posted opening balances are immutable; corrections require a reviewed adjustment journal.",'এটি একটি অভ্যন্তরীণ হিসাব প্রক্রিয়া, স্বাধীন বিধিবদ্ধ নিরীক্ষা নয়। প্রারম্ভিক ব্যালেন্স সোসাইটির হিসাবরক্ষক/নিরীক্ষক দ্বারা যাচাই করা আবশ্যক। পোস্ট করা ব্যালেন্স অপরিবর্তনীয়; সংশোধনের জন্য সমন্বয় জার্নাল প্রয়োজন।')}
    </div>
    <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm">{tx(language,'Server-side Balance Sheet & Trial Balance','সার্ভার-ভিত্তিক ব্যালেন্স শিট ও ট্রায়াল ব্যালেন্স')}</h3>
          <p className="text-[11px] text-gray-500">{tx(language,'As of','তারিখ অনুযায়ী')} {formatDateDisplay(effectiveDate, '—')}</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-medium text-gray-600 flex items-center gap-1.5">
            <span>{tx(language,'As of:','তারিখ:')}</span>
            <input type="date" value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)} className="border border-[#E8E1D4] rounded-lg px-2 py-1 text-xs bg-[#F7F4EC]"/>
          </label>
          <button onClick={()=>void refresh()} disabled={busy} className="px-2.5 py-1 rounded-lg border border-[#E8E1D4] text-xs font-bold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer">{tx(language,'Refresh','রিফ্রেশ')}</button>
        </div>
      </div>
      {busy&&!report?<p className="text-xs text-gray-500">{tx(language,'Loading report…','রিপোর্ট লোড হচ্ছে…')}</p>:<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          <div className="rounded-lg bg-[#F7F4EC] p-3"><div className="text-gray-500">{tx(language,'Assets','সম্পদ')}</div><strong>₹{Number(data.assetTotal||0).toLocaleString('en-IN')}</strong></div>
          <div className="rounded-lg bg-[#F7F4EC] p-3"><div className="text-gray-500">{tx(language,'Liabilities','দায়')}</div><strong>₹{Number(data.liabilityTotal||0).toLocaleString('en-IN')}</strong></div>
          <div className="rounded-lg bg-[#F7F4EC] p-3"><div className="text-gray-500">{tx(language,'Equity incl. surplus','ইক্যুইটি ও উদ্বৃত্ত')}</div><strong>₹{Number(data.equityTotal||0).toLocaleString('en-IN')}</strong></div>
          <div className="rounded-lg bg-[#F7F4EC] p-3"><div className="text-gray-500">{tx(language,'Difference','পার্থক্য')}</div><strong>₹{Number(data.difference||0).toLocaleString('en-IN')}</strong></div>
        </div>
        <p className="text-xs">{tx(language,'Trial balance:','ট্রায়াল ব্যালেন্স:')} {translateStatus(data.balanced?'Balanced':'Not balanced',language)} · {tx(language,'Opening balances:','প্রারম্ভিক ব্যালেন্স:')} {data.hasOpeningBalances?translateStatus('Posted',language):tx(language,'Not posted','পোস্ট হয়নি')} · {tx(language,'Journal lines:','জার্নাল সারি:')} {data.postedJournalCount||0} · {tx(language,'Snapshot:','স্ন্যাপশট:')} {translateStatus(report?.auditStatus||'Draft',language)}</p>
        <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-[#536B4D] text-white"><tr><th className="p-2">{tx(language,'Account','হিসাব খাত')}</th><th className="p-2">{tx(language,'Type','ধরন')}</th><th className="p-2 text-right">{tx(language,'Debit','ডেবিট')}</th><th className="p-2 text-right">{tx(language,'Credit','ক্রেডিট')}</th><th className="p-2 text-right">{tx(language,'Net (Dr-Cr)','নেট (Dr-Cr)')}</th></tr></thead><tbody>{(data.accounts||[]).map((a:any)=><tr key={a.Account_Name} className="border-b"><td className="p-2">{a.Account_Name}</td><td className="p-2">{a.Account_Type}</td><td className="p-2 text-right">₹{Number(a.Debit||0).toFixed(2)}</td><td className="p-2 text-right">₹{Number(a.Credit||0).toFixed(2)}</td><td className="p-2 text-right">₹{Number(a.Net||0).toFixed(2)}</td></tr>)}{(data.accounts||[]).length===0&&<tr><td colSpan={5} className="p-4 text-center text-gray-500">{tx(language,`No posted journal entries found up to ${formatDateDisplay(effectiveDate, '—')}. Refer to the Account Head Master Opening Balance Reference below or post opening balances.`,`${formatDateDisplay(effectiveDate, '—')} পর্যন্ত কোনো পোস্ট করা জার্নাল এন্ট্রি পাওয়া যায়নি। নিচের অ্যাকাউন্ট হেড মাস্টার প্রারম্ভিক ব্যালেন্স দেখুন বা প্রারম্ভিক ব্যালেন্স পোস্ট করুন।`)}</td></tr>}</tbody></table></div>
      </>}
    </div>
    {currentUser.Role==='Admin'&&!data.hasOpeningBalances&&<div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <h3 className="font-bold text-sm">{tx(language,'Opening Balance Entry (one-time)','প্রারম্ভিক ব্যালেন্স এন্ট্রি (এককালীন)')}</h3>
      <label className="text-xs font-semibold">{tx(language,'Effective Date','কার্যকর তারিখ')}<input type="date" value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)} className="ml-2 border rounded p-1"/></label>
      {lines.map((line,i)=><div key={i} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
        <label className="text-xs">{tx(language,'Account Name','হিসাব খাতের নাম')}<input value={line.accountName} onChange={e=>change(i,'accountName',e.target.value)} className="mt-1 w-full border rounded p-2"/></label>
        <label className="text-xs">{tx(language,'Account Type','হিসাবের ধরন')}<select value={line.accountType} onChange={e=>change(i,'accountType',e.target.value)} className="mt-1 w-full border rounded p-2">{['Asset','Liability','Equity','Fund'].map(x=><option key={x} value={x}>{x}</option>)}</select></label>
        <label className="text-xs">{tx(language,'Debit','ডেবিট')}<input type="number" min="0" step="0.01" value={line.debit} onChange={e=>change(i,'debit',e.target.value)} className="mt-1 w-full border rounded p-2"/></label>
        <label className="text-xs">{tx(language,'Credit','ক্রেডিট')}<input type="number" min="0" step="0.01" value={line.credit} onChange={e=>change(i,'credit',e.target.value)} className="mt-1 w-full border rounded p-2"/></label>
        <button onClick={()=>setLines(prev=>prev.filter((_,j)=>j!==i))} className="text-xs text-red-700 p-2">{tx(language,'Remove','মুছুন')}</button>
      </div>)}
      <div className="flex flex-wrap justify-between gap-2 text-xs"><button onClick={()=>setLines(prev=>[...prev,{accountCode:'',accountName:'',accountType:'Asset',debit:0,credit:0}])} className="border rounded-lg px-3 py-2">{tx(language,'Add Account Line','নতুন হিসাব সারি যোগ করুন')}</button><span>{tx(language,'Debit','ডেবিট')} ₹{totals.debit.toFixed(2)} / {tx(language,'Credit','ক্রেডিট')} ₹{totals.credit.toFixed(2)}</span></div>
      <button disabled={busy||Math.abs(totals.debit-totals.credit)>0.009} onClick={()=>void submitOpening()} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold disabled:opacity-50">{tx(language,'Post Opening Balances','প্রারম্ভিক ব্যালেন্স পোস্ট করুন')}</button>
    </div>}
    {['Accountant','Admin'].includes(currentUser.Role)&&hasPermission('Reports','Can_Create')&&data.balanced&&data.hasOpeningBalances&&<button disabled={busy} onClick={()=>void submitSnapshot()} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold">{tx(language,'Submit Balance Sheet for Admin Approval','অ্যাডমিন অনুমোদনের জন্য ব্যালেন্স শিট জমা দিন')}</button>}
    {currentUser.Role==='Admin'&&hasPermission('Reports','Can_Approve')&&<div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-2">
      <h3 className="font-bold text-sm">{tx(language,'Approve Report Snapshot','রিপোর্ট স্ন্যাপশট অনুমোদন করুন')}</h3>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead><tr><th className="p-2">{tx(language,'Snapshot','স্ন্যাপশট')}</th><th className="p-2">{tx(language,'As Of','তারিখ')}</th><th className="p-2">{tx(language,'Created By','প্রস্তুতকারী')}</th><th className="p-2">{tx(language,'Status','অবস্থা')}</th><th className="p-2">{tx(language,'Select','নির্বাচন')}</th></tr></thead><tbody>{snapshots.filter(x=>x.Status==='Pending Approval').map(x=><tr key={x.Snapshot_ID} className="border-b"><td className="p-2 font-mono">{x.Snapshot_ID}</td><td className="p-2">{formatDateDisplay(x.As_Of_Date,'—')}</td><td className="p-2">{x.Created_By}</td><td className="p-2">{translateStatus(x.Status,language)}</td><td className="p-2"><button onClick={()=>setSnapshotId(x.Snapshot_ID)} className="text-[#536B4D] font-bold">{tx(language,'Select','নির্বাচন করুন')}</button></td></tr>)}</tbody></table></div>
      <input value={snapshotId} onChange={e=>setSnapshotId(e.target.value)} placeholder={tx(language,'Snapshot ID (created by another Accountant/Admin)','স্ন্যাপশট আইডি (অন্য হিসাবরক্ষক/অ্যাডমিন দ্বারা তৈরি)')} className="w-full border rounded-lg p-2 text-xs"/>
      <button disabled={busy||!snapshotId.trim()} onClick={()=>void approve()} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold">{tx(language,'Verify Hash & Approve','হ্যাশ যাচাই ও অনুমোদন করুন')}</button>
    </div>}
    {message&&<p className="rounded-lg border border-[#E8E1D4] bg-white p-3 text-xs">{message}</p>}
  </div>;
};
