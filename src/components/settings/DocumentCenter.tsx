import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { authRequest } from '../../utils/authClient';
import { formatDateDisplay } from '../../utils/dateFormat';
import { tx } from '../../utils/i18n';

const CATEGORIES = ['Owner Document','Expense Voucher','Gallery Photo','Notice Attachment','Activity Request Attachment','Payment Proof','Invoice PDF'];
export const DocumentCenter: React.FC = () => {
  const { activeRole, actualRole, currentUser, properties, owners, uploadPrivateFile, listPrivateFiles, getPrivateFile, language } = useApp();
  const [category,setCategory]=useState(CATEGORIES[0]);
  const [propertyId,setPropertyId]=useState(String(currentUser.PropertyID||''));
  const [ownerId,setOwnerId]=useState('');
  const [relatedModule,setRelatedModule]=useState('ownershipHistory');
  const [relatedRecordId,setRelatedRecordId]=useState('');
  const [file,setFile]=useState<File|null>(null);
  const [rows,setRows]=useState<any[]>([]);
  const [propertyOptions,setPropertyOptions]=useState<any[]>([]);
  const [ownerOptions,setOwnerOptions]=useState<any[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const moduleForCategory:Record<string,string>={'Owner Document':'ownershipHistory','Expense Voucher':'expenses','Gallery Photo':'gallery','Notice Attachment':'notices','Activity Request Attachment':'activityRequests','Payment Proof':'receipts','Invoice PDF':'invoices'};
  const allowed=CATEGORIES.filter(c=>{
    if(activeRole==='Resident')return ['Activity Request Attachment','Payment Proof'].includes(c);
    if(activeRole==='Committee')return !['Owner Document','Property Document','Payment Proof'].includes(c);
    if(activeRole==='Accountant')return !['Owner Document','Property Document'].includes(c);
    return true;
  });
  useEffect(()=>{if(!allowed.includes(category)&&allowed[0]){setCategory(allowed[0]);setRelatedModule(moduleForCategory[allowed[0]]||'');}},[activeRole]);
  const refresh=async()=>{setBusy(true);try{setRows(await listPrivateFiles());}catch(e:any){setMessage(e?.message||tx(language,'Could not load documents.','নথিপত্র লোড করা যায়নি।'));}finally{setBusy(false);}};
  useEffect(()=>{void refresh();const loadOptions=async()=>{try{const session=JSON.parse(localStorage.getItem('abasSathiSession')||'{}');const previewMeta=actualRole==='Admin'&&activeRole!=='Admin'?{previewRole:activeRole}:{};const [p,o]=await Promise.all([authRequest<any>({action:'getModuleData',token:session.token,module:'properties',page:1,limit:100,...previewMeta}),authRequest<any>({action:'getModuleData',token:session.token,module:'owners',page:1,limit:200,...previewMeta})]);setPropertyOptions(p.data||[]);setOwnerOptions(o.data||[]);}catch{/* optional selectors remain empty if this role cannot read them */}};void loadOptions();},[activeRole,actualRole]);
  const upload=async(e:React.FormEvent)=>{e.preventDefault();if(!file){setMessage(tx(language,'Choose a file first.','প্রথমে একটি ফাইল নির্বাচন করুন।'));return;}setBusy(true);setMessage(tx(language,'Uploading to the society’s private Drive folder and linking the selected record…','সোসাইটির প্রাইভেট Drive ফোল্ডারে আপলোড করা হচ্ছে এবং নির্বাচিত রেকর্ডের সাথে সংযুক্ত করা হচ্ছে…'));
    try{const result=await uploadPrivateFile(file,category,propertyId||undefined,ownerId||undefined,relatedModule||undefined,relatedRecordId||undefined);setMessage(tx(language,`Uploaded: ${result.fileName}`,`আপলোড সম্পন্ন: ${result.fileName}`));setFile(null);await refresh();}
    catch(err:any){setMessage(err?.message||tx(language,'Upload failed.','আপলোড ব্যর্থ হয়েছে।'));}finally{setBusy(false);}
  };
  const download=async(row:any)=>{setBusy(true);setMessage('');try{const result:any=await getPrivateFile(row.File_ID,row.PropertyID||undefined);const bytes=Uint8Array.from(atob(result.data.base64),c=>c.charCodeAt(0));const blob=new Blob([bytes],{type:result.data.mimeType});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=result.data.fileName||row.File_Name||'document';a.click();URL.revokeObjectURL(url);}
    catch(err:any){setMessage(err?.message||tx(language,'Download denied or failed.','ডাউনলোড ব্যর্থ হয়েছে বা অনুমতি নেই।'));}finally{setBusy(false);}};
  return <div className="space-y-4">
    <form onSubmit={upload} className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3">
      <h3 className="font-bold text-sm text-[#29352D]">{tx(language,'Private Document Upload','ব্যক্তিগত নথি আপলোড')}</h3>
      <p className="text-xs text-gray-500">{tx(language,"Files are stored in the society's private Google Drive folder. Maximum 5 MB; PDF, JPG and PNG only.",'ফাইলগুলো সোসাইটির প্রাইভেট Google Drive ফোল্ডারে সংরক্ষিত হয়। সর্বোচ্চ ৫ MB; শুধুমাত্র PDF, JPG এবং PNG।')}</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="text-xs font-semibold">{tx(language,'Document Category','নথির ধরন')}<select value={category} onChange={e=>{setCategory(e.target.value);setRelatedModule(moduleForCategory[e.target.value]||'');}} className="mt-1 w-full border rounded-lg p-2">{allowed.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
        <label className="text-xs font-semibold">{tx(language,'Property (optional)','ফ্ল্যাট (ঐচ্ছিক)')}<select value={propertyId} onChange={e=>setPropertyId(e.target.value)} className="mt-1 w-full border rounded-lg p-2"><option value="">{tx(language,'Select property','ফ্ল্যাট নির্বাচন করুন')}</option>{(propertyOptions.length?propertyOptions:properties).map(p=><option key={p.PropertyID} value={p.PropertyID}>{p.Flat_No} — {p.PropertyID}</option>)}</select></label>
        <label className="text-xs font-semibold">{tx(language,'Owner (optional)','মালিক (ঐচ্ছিক)')}<select value={ownerId} onChange={e=>setOwnerId(e.target.value)} className="mt-1 w-full border rounded-lg p-2"><option value="">{tx(language,'Select owner','মালিক নির্বাচন করুন')}</option>{(ownerOptions.length?ownerOptions:owners).map(o=><option key={o.OwnerID} value={o.OwnerID}>{o.Owner_Name}</option>)}</select></label>
        <label className="text-xs font-semibold">{tx(language,'Linked Module','সংযুক্ত মডিউল')}<select value={relatedModule} onChange={e=>setRelatedModule(e.target.value)} className="mt-1 w-full border rounded-lg p-2"><option value="">{tx(language,'Do not link','সংযুক্ত করবেন না')}</option>{['ownershipHistory','expenses','gallery','notices','activityRequests','receipts','invoices'].map(m=><option key={m} value={m}>{m}</option>)}</select></label>
        <label className="text-xs font-semibold">{tx(language,'Linked Record ID (optional)','সংযুক্ত রেকর্ড আইডি (ঐচ্ছিক)')}<input value={relatedRecordId} onChange={e=>setRelatedRecordId(e.target.value)} className="mt-1 w-full border rounded-lg p-2"/></label>
        <label className="text-xs font-semibold">{tx(language,'Select File','ফাইল নির্বাচন করুন')}<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={e=>setFile(e.target.files?.[0]||null)} className="mt-1 w-full border rounded-lg p-2"/></label>
      </div>
      <button disabled={busy||!file} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold disabled:opacity-50">{busy?tx(language,'Uploading / saving…','আপলোড ও সংরক্ষণ হচ্ছে…'):tx(language,'Upload to Private Drive','প্রাইভেট Drive-এ আপলোড করুন')}</button>
      {message&&<p className="text-xs text-[#536B4D]">{message}</p>}
    </form>
    <div className="rounded-xl border border-[#E8E1D4] bg-white overflow-hidden">
      <div className="p-4 flex justify-between items-center"><h3 className="font-bold text-sm">{tx(language,'Document Registry','নথিপত্রের তালিকা')}</h3><button onClick={()=>void refresh()} className="text-xs font-bold text-[#536B4D]">{tx(language,'Refresh','রিফ্রেশ')}</button></div>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-[#536B4D] text-white"><tr><th className="p-2">{tx(language,'File','ফাইল')}</th><th className="p-2">{tx(language,'Category','ধরন')}</th><th className="p-2">{tx(language,'Property','ফ্ল্যাট')}</th><th className="p-2">{tx(language,'Uploaded','আপলোডের তারিখ')}</th><th className="p-2">{tx(language,'Action','কার্যক্রম')}</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.File_ID} className="border-b"><td className="p-2">{r.File_Name||r.File_ID}</td><td className="p-2">{r.Category}</td><td className="p-2">{r.PropertyID||'—'}</td><td className="p-2">{formatDateDisplay(r.Created_At,'—')}</td><td className="p-2"><button disabled={busy} onClick={()=>void download(r)} className="font-bold text-[#536B4D]">{tx(language,'Download','ডাউনলোড')}</button></td></tr>)}</tbody>
      </table>{!rows.length&&<p className="p-5 text-center text-xs text-gray-500">{busy?tx(language,'Loading…','লোড হচ্ছে…'):tx(language,'No documents registered.','কোনো নথি নিবন্ধিত নেই।')}</p>}</div>
    </div>
  </div>;
};
