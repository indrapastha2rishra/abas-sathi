import React,{useEffect,useState} from 'react';
import {authRequest} from '../../utils/authClient';
import {isStrongPassword} from '../../utils/authValidation';
import {useApp} from '../../context/AppContext';
import {UserPlus,CheckCircle, XCircle, UploadCloud, UserRound, ShieldCheck, Eye, EyeOff} from 'lucide-react';
import {tx, translateRole, translateStatus} from '../../utils/i18n';

const sessionToken=()=>{try{return JSON.parse(localStorage.getItem('abasSathiSession')||'{}').token||''}catch{return ''}};
const input='w-full rounded-xl border border-[#E8E1D4] px-3 py-2.5 text-sm outline-none focus:border-[#536B4D]';

export const AdminUsersView:React.FC=()=>{
 const {properties,ownerships,owners,activeRole,currentUser,getPrivateFile,language,t}=useApp();
 const [users,setUsers]=useState<any[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const [form,setForm]=useState({fullName:'',loginId:'',email:'',mobile:'',role:'Committee',propertyId:'',ownershipId:'',password:'',activateImmediately:true});
 const [showPassword,setShowPassword]=useState(false);
 const [editingUser,setEditingUser]=useState<any>(null);
 const token=sessionToken();
 const ownerNameById=new Map(owners.map(o=>[String(o.OwnerID||''),String(o.Owner_Name||'')]));
 const currentOwnershipsForProp=(propertyId:string)=>ownerships.filter(o=>String(o.PropertyID||'')===String(propertyId||'')&&String(o.Ownership_Status||'').trim().toLowerCase()==='current');
 const load=async()=>{setLoading(true);try{const r:any=await authRequest({action:'adminListUsers',token});setUsers(r.users||[])}catch(e:any){setError(e.message)}finally{setLoading(false)}};
 useEffect(()=>{if(activeRole==='Admin')load();},[activeRole]);
 const handleCreatePropertyChange=(propertyId:string)=>{
  const matched=currentOwnershipsForProp(propertyId);
  setForm(prev=>({...prev,propertyId,ownershipId:matched.length===1?String(matched[0].Ownership_ID||''):''}));
 };
 const create=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(!isStrongPassword(form.password)){setError(tx(language,'Password must be 12–128 characters and include uppercase, lowercase, number, and symbol.','পাসওয়ার্ড ১২–১২৮ অক্ষরের হতে হবে এবং বড় হাতের অক্ষর, ছোট হাতের অক্ষর, সংখ্যা ও বিশেষ চিহ্ন থাকতে হবে।'));return;}
  setBusy(true);setError('');setMessage('');
  try{
   const matched=form.role==='Resident'?currentOwnershipsForProp(form.propertyId).find(o=>String(o.Ownership_ID||'')===String(form.ownershipId||'')):undefined;
   const r:any=await authRequest({action:'adminCreateUser',token,...form,ownerId:matched?.OwnerID?String(matched.OwnerID):''});
   setMessage(r.message);
   setForm({fullName:'',loginId:'',email:'',mobile:'',role:'Committee',propertyId:'',ownershipId:'',password:'',activateImmediately:true});
   await load();
  }catch(e:any){setError(e.message)}finally{setBusy(false)}
 };
 const act=async(userId:string,action:'adminApproveUser'|'adminRejectUser')=>{setBusy(true);setError('');try{const r:any=await authRequest({action,token,userId});setMessage(r.message);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}};
 const setKyc=async(userId:string,status:string)=>{setBusy(true);setError('');try{const r:any=await authRequest({action:'adminSetKycStatus',token,userId,status});setMessage(r.message);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}};
 const downloadKyc=async(fileId:string,fileName:string)=>{setBusy(true);setError('');try{const r:any=await getPrivateFile(fileId);const bytes=Uint8Array.from(atob(r.data.base64),(c)=>c.charCodeAt(0));const blob=new Blob([bytes],{type:r.data.mimeType});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=fileName||r.data.fileName||'kyc-document';a.click();URL.revokeObjectURL(url)}catch(e:any){setError(e.message||tx(language,'KYC download failed.','KYC ডাউনলোড ব্যর্থ হয়েছে।'))}finally{setBusy(false)}};
 const [clearMappingConfirm,setClearMappingConfirm]=useState(false);
 const saveEdit=async(e:React.FormEvent)=>{
  e.preventDefault();
  if(!editingUser)return;
  setBusy(true);setError('');
  try{
   const updates:any={
    Full_Name:editingUser.Full_Name,
    Email_ID:editingUser.Email_ID,
    Mobile_No:editingUser.Mobile_No,
   };
   if(editingUser.Role!=='Admin')updates.Role=editingUser.Role;
   const nextProp=String(editingUser.PropertyID||'').trim();
   const nextOwn=String(editingUser.Ownership_ID||'').trim();
   const nextOwner=String(editingUser.OwnerID||'').trim();
   if(nextProp){
    updates.PropertyID=nextProp;
    if(nextOwn)updates.Ownership_ID=nextOwn;
    if(nextOwner)updates.OwnerID=nextOwner;
   }else if(clearMappingConfirm&&editingUser.Role!=='Resident'){
    updates.PropertyID='';
    updates.Ownership_ID='';
    updates.OwnerID='';
    updates.clearMappingConfirm=true;
   }
   const r:any=await authRequest({action:'adminUpdateUser',token,userId:editingUser.UserID,updates});
   setMessage(r.message);setEditingUser(null);setClearMappingConfirm(false);await load();
  }catch(e:any){setError(e.message)}finally{setBusy(false)}
 };
 const changeStatus=async(u:any)=>{const next=u.Account_Status==='Active'?'Inactive':'Active';if(!window.confirm(tx(language,`Set ${u.Full_Name} account to ${next}?`,`${u.Full_Name}-এর অ্যাকাউন্ট ${translateStatus(next,language)} করবেন?`)))return;setBusy(true);setError('');try{const r:any=await authRequest({action:'adminSetUserStatus',token,userId:u.UserID,status:next});setMessage(r.message);await load()}catch(e:any){setError(e.message)}finally{setBusy(false)}};
 if(activeRole!=='Admin')return <div className="rounded-2xl bg-white p-6">{tx(language,'Access denied. Only Admin can manage accounts.','প্রবেশাধিকার নেই। শুধুমাত্র অ্যাডমিন অ্যাকাউন্ট পরিচালনা করতে পারেন।')}</div>;
 return <div className="space-y-5">
  <div><h1 className="text-xl font-bold text-[#29352D] flex items-center gap-2"><UserPlus size={20}/> {t.navUserManagement}</h1><p className="text-sm text-slate-500 mt-1">{tx(language,'Only Admin can create, approve or reject Committee, Accountant and Resident accounts.','শুধুমাত্র অ্যাডমিন কমিটি, হিসাবরক্ষক ও বাসিন্দা অ্যাকাউন্ট তৈরি, অনুমোদন বা বাতিল করতে পারেন।')}</p></div>
  {message&&<div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{message}</div>}
  {error&&<div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
  <form onSubmit={create} className="rounded-2xl border border-[#E8E1D4] bg-white p-5 space-y-4">
   <h2 className="font-bold text-[#29352D]">{tx(language,'Create New User','নতুন ব্যবহারকারী তৈরি করুন')}</h2>
   <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
    <label className="text-xs font-semibold">{tx(language,'Full Name','পূর্ণ নাম')}<input required className={`${input} mt-1`} value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Login ID','লগইন আইডি')}<input required className={`${input} mt-1`} value={form.loginId} onChange={e=>setForm({...form,loginId:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Email','ইমেইল')}<input required type="email" className={`${input} mt-1`} value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Mobile','মোবাইল')}<input required className={`${input} mt-1`} value={form.mobile} onChange={e=>setForm({...form,mobile:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Role','ভূমিকা')}<select className={`${input} mt-1`} value={form.role} onChange={e=>setForm({...form,role:e.target.value,propertyId:e.target.value==='Resident'?form.propertyId:'',ownershipId:e.target.value==='Resident'?form.ownershipId:''})}><option value="Committee">{translateRole('Committee',language)}</option><option value="Accountant">{translateRole('Accountant',language)}</option><option value="Resident">{translateRole('Resident',language)}</option></select></label>
    {form.role==='Resident'&&<label className="text-xs font-semibold">{tx(language,'Property / Flat','ফ্ল্যাট / সম্পত্তি')}<select required className={`${input} mt-1`} value={form.propertyId} onChange={e=>handleCreatePropertyChange(e.target.value)}><option value="">{tx(language,'Select property','ফ্ল্যাট নির্বাচন করুন')}</option>{properties.map(p=><option key={p.PropertyID} value={p.PropertyID}>{p.Flat_No} ({p.PropertyID})</option>)}</select></label>}
    {form.role==='Resident'&&form.propertyId&&<label className="text-xs font-semibold md:col-span-2">{tx(language,'Current Ownership Record (auto-linked if single)','বর্তমান মালিকানা রেকর্ড (একক হলে স্বয়ংক্রিয়ভাবে যুক্ত হবে)')}<select className={`${input} mt-1`} value={form.ownershipId} onChange={e=>setForm({...form,ownershipId:e.target.value})}><option value="">{tx(language,'Auto-link current ownership','বর্তমান মালিকানা স্বয়ংক্রিয়ভাবে যুক্ত করুন')}</option>{currentOwnershipsForProp(form.propertyId).map(o=><option key={o.Ownership_ID} value={o.Ownership_ID}>{o.Ownership_ID} — {ownerNameById.get(String(o.OwnerID||''))||o.OwnerID}</option>)}</select></label>}
    <label className="text-xs font-semibold md:col-span-2">{tx(language,'Initial Password','প্রাথমিক পাসওয়ার্ড')}<div className="relative mt-1"><input required type={showPassword?'text':'password'} minLength={12} className={`${input} pr-10`} value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/><button type="button" onClick={()=>setShowPassword(v=>!v)} className="absolute right-2.5 top-2.5 text-slate-500 hover:text-[#29352D]" aria-label={showPassword?tx(language,'Hide password','পাসওয়ার্ড লুকান'):tx(language,'Show password','পাসওয়ার্ড দেখান')}>{showPassword?<EyeOff size={16}/>:<Eye size={16}/>}</button></div><span className="block mt-1 text-[11px] text-slate-500">{tx(language,'Minimum 12 characters with uppercase, lowercase, number and symbol. Share securely; user can reset it later.','সর্বনিম্ন ১২ অক্ষর—বড় হাতের অক্ষর, ছোট হাতের অক্ষর, সংখ্যা ও চিহ্নসহ। নিরাপদে শেয়ার করুন; ব্যবহারকারী পরে পরিবর্তন করতে পারবেন।')}</span></label>
    <label className="md:col-span-2 flex items-center gap-2 text-xs font-semibold text-[#29352D]"><input type="checkbox" checked={form.activateImmediately} onChange={e=>setForm({...form,activateImmediately:e.target.checked})}/>{tx(language,'Activate account immediately so user can sign in right away','অবিলম্বে অ্যাকাউন্ট সক্রিয় করুন যাতে ব্যবহারকারী সাথে সাথে লগইন করতে পারেন')}</label>
   </div>
   <button disabled={busy} className="rounded-xl bg-[#536B4D] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50 cursor-pointer">{busy?tx(language,'Saving...','সংরক্ষণ হচ্ছে...'):(form.activateImmediately?tx(language,'Create & Activate User','তৈরি ও সক্রিয় করুন'):tx(language,'Create Pending User','অপেক্ষমাণ ব্যবহারকারী তৈরি করুন'))}</button>
  </form>
  {editingUser&&<form onSubmit={saveEdit} className="rounded-2xl border border-[#E8E1D4] bg-white p-5 space-y-3">
   <h2 className="font-bold">{tx(language,'Edit User','ব্যবহারকারী সম্পাদনা')} — {editingUser.Login_ID}</h2>
   <div className="grid md:grid-cols-2 gap-3">
    <label className="text-xs font-semibold">{tx(language,'Full Name','পূর্ণ নাম')}<input required className={`${input} mt-1`} value={editingUser.Full_Name||''} onChange={e=>setEditingUser({...editingUser,Full_Name:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Email','ইমেইল')}<input required type="email" className={`${input} mt-1`} value={editingUser.Email_ID||''} onChange={e=>setEditingUser({...editingUser,Email_ID:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Mobile','মোবাইল')}<input required className={`${input} mt-1`} value={editingUser.Mobile_No||''} onChange={e=>setEditingUser({...editingUser,Mobile_No:e.target.value})}/></label>
    <label className="text-xs font-semibold">{tx(language,'Role','ভূমিকা')}<select disabled={editingUser.Role==='Admin'} className={`${input} mt-1`} value={editingUser.Role} onChange={e=>{const nextRole=e.target.value;setEditingUser({...editingUser,Role:nextRole});if(nextRole==='Resident')setClearMappingConfirm(false);}}><option value="Committee">{translateRole('Committee',language)}</option><option value="Accountant">{translateRole('Accountant',language)}</option><option value="Resident">{translateRole('Resident',language)}</option></select></label>
    {(editingUser.Role==='Resident'||Boolean(editingUser.PropertyID))&&<label className="text-xs font-semibold">{tx(language,'Property','ফ্ল্যাট')}<select required={editingUser.Role==='Resident'} className={`${input} mt-1`} value={editingUser.PropertyID||''} onChange={e=>{const pid=e.target.value;const matched=currentOwnershipsForProp(pid);const firstOwn=matched.length===1?matched[0]:null;setClearMappingConfirm(false);setEditingUser({...editingUser,PropertyID:pid,Ownership_ID:firstOwn?String(firstOwn.Ownership_ID||''):'',OwnerID:firstOwn?String(firstOwn.OwnerID||''):''});}}><option value="">{editingUser.Role==='Resident'?tx(language,'Select property','ফ্ল্যাট নির্বাচন করুন'):tx(language,'Keep / None','অপরিবর্তিত / নেই')}</option>{properties.map(p=><option key={p.PropertyID} value={p.PropertyID}>{p.Flat_No} ({p.PropertyID})</option>)}</select></label>}
    {(editingUser.Role==='Resident'||Boolean(editingUser.PropertyID))&&editingUser.PropertyID&&<label className="text-xs font-semibold">{tx(language,'Ownership ID','মালিকানা আইডি')}<select className={`${input} mt-1`} value={editingUser.Ownership_ID||''} onChange={e=>{const oid=e.target.value;const matched=currentOwnershipsForProp(editingUser.PropertyID).find(o=>String(o.Ownership_ID||'')===oid);setEditingUser({...editingUser,Ownership_ID:oid,OwnerID:matched?.OwnerID?String(matched.OwnerID):''});}}><option value="">{tx(language,'Auto-link current ownership','বর্তমান মালিকানা স্বয়ংক্রিয়ভাবে যুক্ত করুন')}</option>{currentOwnershipsForProp(editingUser.PropertyID).map(o=><option key={o.Ownership_ID} value={o.Ownership_ID}>{o.Ownership_ID} — {ownerNameById.get(String(o.OwnerID||''))||o.OwnerID}</option>)}</select></label>}
   </div>
   {editingUser.Role!=='Resident'&&(editingUser._origPropertyId||editingUser._origOwnershipId)&&(
    <label className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
     <input type="checkbox" checked={clearMappingConfirm} onChange={e=>{const checked=e.target.checked;setClearMappingConfirm(checked);if(checked){setEditingUser((prev:any)=>({...prev,PropertyID:'',Ownership_ID:'',OwnerID:''}));}else{setEditingUser((prev:any)=>({...prev,PropertyID:prev._origPropertyId||'',Ownership_ID:prev._origOwnershipId||'',OwnerID:prev._origOwnerId||''}));}}}/>
     <span>{tx(language,'Explicitly clear Property / Ownership mapping for this non-Resident user','এই অ-বাসিন্দা ব্যবহারকারীর ফ্ল্যাট/মালিকানা সংযোগ স্পষ্টভাবে মুছে ফেলুন')}</span>
    </label>
   )}
   <div className="flex gap-2"><button disabled={busy} className="rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white cursor-pointer">{tx(language,'Save User Changes','পরিবর্তন সংরক্ষণ')}</button><button type="button" onClick={()=>{setEditingUser(null);setClearMappingConfirm(false);}} className="rounded-xl border px-4 py-2 text-xs cursor-pointer">{tx(language,'Cancel','বাতিল')}</button></div>
  </form>}
  <div className="rounded-2xl border border-[#E8E1D4] bg-white overflow-hidden">
   <div className="p-4 border-b border-[#E8E1D4] flex justify-between"><h2 className="font-bold">{tx(language,'User Accounts','ব্যবহারকারী অ্যাকাউন্ট')}</h2><button onClick={load} className="text-xs font-bold text-[#536B4D]">{tx(language,'Refresh','রিফ্রেশ')}</button></div>
   {loading?<p className="p-5 text-sm text-slate-500">{tx(language,'Loading users...','ব্যবহারকারী লোড হচ্ছে...')}</p>:<div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-[#F7F4EC]"><tr>{[tx(language,'Name / Login ID','নাম / লগইন আইডি'),tx(language,'Role','ভূমিকা'),tx(language,'Email','ইমেইল'),tx(language,'Property / Ownership','ফ্ল্যাট / মালিকানা'),tx(language,'Account','অ্যাকাউন্ট'),tx(language,'KYC','KYC'),tx(language,'Action','কার্যক্রম')].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody className="divide-y divide-[#E8E1D4]">{users.map(u=><tr key={u.UserID}><td className="p-3"><b>{u.Full_Name}</b><div className="text-slate-500">{u.Login_ID}</div>{u.Mapping_Conflict&&<span className="mt-1 inline-block rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">{tx(language,'Mapping Conflict','সংযোগ ত্রুটি')}</span>}</td><td className="p-3">{translateRole(u.Role,language)}</td><td className="p-3">{u.Email_ID}</td><td className="p-3"><div>{u.PropertyID||'—'}</div>{u.Ownership_ID&&<div className="text-[10px] text-slate-500">{u.Ownership_ID}</div>}{u.OwnerID&&<div className="text-[10px] text-slate-400">{u.OwnerID}</div>}</td><td className="p-3">{translateStatus(u.Account_Status,language)}</td><td className="p-3"><div>{translateStatus(u.KYC_Status||'Not Submitted',language)}</div>{u.KYC_Documents?.length>0&&<div className="mt-1 space-y-1">{u.KYC_Documents.map((d:any,i:number)=><button key={i} type="button" onClick={()=>void downloadKyc(d.fileId,d.fileName)} className="block text-blue-700 underline">{d.fileName} — {tx(language,'Download','ডাউনলোড')}</button>)}<div className="flex gap-1"><button disabled={busy} onClick={()=>setKyc(u.UserID,'Verified')} className="text-emerald-700 underline">{tx(language,'Verify','যাচাই')}</button><button disabled={busy} onClick={()=>setKyc(u.UserID,'Under Review')} className="text-amber-700 underline">{tx(language,'Review','পর্যালোচনা')}</button></div></div>}</td><td className="p-3"><div className="flex flex-wrap gap-2 items-center">{u.Account_Status==='Pending'&&<><button disabled={busy} onClick={()=>act(u.UserID,'adminApproveUser')} title={tx(language,'Approve','অনুমোদন')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"><CheckCircle size={14}/><span>{tx(language,'Approve','অনুমোদন')}</span></button><button disabled={busy} onClick={()=>act(u.UserID,'adminRejectUser')} title={tx(language,'Reject','প্রত্যাখ্যান')} className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2 py-1 font-semibold text-red-600 hover:bg-red-100 cursor-pointer"><XCircle size={14}/><span>{tx(language,'Reject','প্রত্যাখ্যান')}</span></button></>}<button disabled={busy||u.Account_Status==='Pending'} onClick={()=>{setClearMappingConfirm(false);setEditingUser({...u,_origPropertyId:u.PropertyID||'',_origOwnershipId:u.Ownership_ID||'',_origOwnerId:u.OwnerID||''});}} className="text-[#536B4D] underline cursor-pointer">{tx(language,'Edit','সম্পাদনা')}</button>{u.Account_Status!=='Pending'&&<button disabled={busy||u.UserID===currentUser.UserID} onClick={()=>void changeStatus(u)} className="text-red-700 underline cursor-pointer">{u.Account_Status==='Active'?tx(language,'Deactivate','নিষ্ক্রিয় করুন'):tx(language,'Activate','সক্রিয় করুন')}</button>}</div></td></tr>)}</tbody></table></div>}
  </div>
 </div>;
};

export const ProfileView:React.FC=()=>{
 const {currentUser,getPrivateFile,language}=useApp();
 const [profile,setProfile]=useState<any>({fullName:currentUser.Full_Name,email:currentUser.Email_ID,mobile:currentUser.Mobile_No,address:'',emergencyContact:''});
 const [docs,setDocs]=useState<any[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const token=sessionToken();
 useEffect(()=>{authRequest<any>({action:'getMyProfile',token}).then(r=>{const p=r.profile||{};setProfile({fullName:p.Full_Name||currentUser.Full_Name,email:p.Email_ID||currentUser.Email_ID,mobile:p.Mobile_No||currentUser.Mobile_No,address:p.Profile_Address||'',emergencyContact:p.Emergency_Contact||''});setDocs(p.KYC_Documents||[])}).catch(e=>setError(e.message))},[]);
 const save=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError('');setMessage('');try{const r:any=await authRequest({action:'updateMyProfile',token,...profile});setMessage(r.message);try{const saved=JSON.parse(localStorage.getItem('abasSathiSession')||'{}');if(saved.user){saved.user.fullName=profile.fullName;saved.user.mobile=profile.mobile;localStorage.setItem('abasSathiSession',JSON.stringify(saved));}}catch{}}catch(e:any){setError(e.message)}finally{setBusy(false)}};
 const downloadKyc=async(fileId:string,fileName:string)=>{setBusy(true);setError('');try{const r:any=await getPrivateFile(fileId);const bytes=Uint8Array.from(atob(r.data.base64),(c)=>c.charCodeAt(0));const blob=new Blob([bytes],{type:r.data.mimeType});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=fileName||r.data.fileName||'kyc-document';a.click();URL.revokeObjectURL(url)}catch(e:any){setError(e.message||tx(language,'KYC download failed.','KYC ডাউনলোড ব্যর্থ হয়েছে।'))}finally{setBusy(false)}};
 const upload=async(e:React.ChangeEvent<HTMLInputElement>)=>{const file=e.target.files?.[0];if(!file)return;if(file.size>5*1024*1024){setError(tx(language,'Maximum file size is 5 MB.','সর্বোচ্চ ফাইলের আকার ৫ MB।'));return;}if(!['application/pdf','image/jpeg','image/png'].includes(file.type)){setError(tx(language,'Only PDF, JPG and PNG are accepted.','শুধুমাত্র PDF, JPG এবং PNG গ্রহণযোগ্য।'));return;}setBusy(true);setError('');try{const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)});const r:any=await authRequest({action:'uploadKycDocument',token,fileName:file.name,mimeType:file.type,base64});setDocs(r.documents||[]);setMessage(r.message)}catch(e:any){setError(e.message)}finally{setBusy(false);e.target.value=''}};
 const fieldLabels: [string, string][] = [
  [tx(language,'Full Name','পূর্ণ নাম'), 'fullName'],
  [tx(language,'Email','ইমেইল'), 'email'],
  [tx(language,'Mobile','মোবাইল'), 'mobile'],
  [tx(language,'Emergency Contact','জরুরি যোগাযোগ'), 'emergencyContact'],
  [tx(language,'Address','ঠিকানা'), 'address'],
 ];
 return <div className="max-w-3xl space-y-5"><div><h1 className="text-xl font-bold flex items-center gap-2"><UserRound size={20}/> {tx(language,'My Profile & KYC','আমার প্রোফাইল ও KYC')}</h1><p className="text-sm text-slate-500 mt-1">{tx(language,'Update your contact details and submit supporting documents for verification.','আপনার যোগাযোগের তথ্য হালনাগাদ করুন এবং যাচাইয়ের জন্য সহায়ক নথি জমা দিন।')}</p></div>
  {message&&<div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{message}</div>}{error&&<div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
  <form onSubmit={save} className="rounded-2xl border border-[#E8E1D4] bg-white p-5 space-y-3"><h2 className="font-bold">{tx(language,'Personal Information','ব্যক্তিগত তথ্য')}</h2>
   <div className="grid md:grid-cols-2 gap-3">{fieldLabels.map(([label,key])=><label key={key} className="text-xs font-semibold">{label}<input className={`${input} mt-1`} value={profile[key]} onChange={e=>setProfile({...profile,[key]:e.target.value})} required={['fullName','email','mobile'].includes(key)} disabled={key==='email'} /></label>)}</div>
   <div className="text-xs text-slate-500">{tx(language,'Login ID:','লগইন আইডি:')} {currentUser.UserID} · {tx(language,'Role:','ভূমিকা:')} {translateRole(currentUser.Role,language)} · {tx(language,'Property:','ফ্ল্যাট:')} {currentUser.PropertyID||tx(language,'Society level','সোসাইটি স্তর')}</div>
   <button disabled={busy} className="rounded-xl bg-[#536B4D] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{tx(language,'Save Profile','প্রোফাইল সংরক্ষণ')}</button>
  </form>
  <section className="rounded-2xl border border-[#E8E1D4] bg-white p-5 space-y-3"><h2 className="font-bold flex items-center gap-2"><ShieldCheck size={18}/> {tx(language,'KYC & Supporting Documents','KYC ও সহায়ক নথিপত্র')}</h2><p className="text-xs text-slate-500">{tx(language,"Accepted formats: PDF, JPG, PNG. Maximum 5 MB per file. Documents are stored in the society's private Google Drive folder; public link sharing is not enabled.",'গ্রহণযোগ্য ফরম্যাট: PDF, JPG, PNG। প্রতি ফাইলে সর্বোচ্চ ৫ MB। নথিপত্র সোসাইটির প্রাইভেট Google Drive ফোল্ডারে সংরক্ষিত হয়; পাবলিক লিংক শেয়ারিং চালু নেই।')}</p>
   <label className="flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#C8D2C3] bg-[#F7F4EC] p-6 text-sm font-semibold text-[#536B4D] cursor-pointer"><UploadCloud size={20}/> {tx(language,'Upload KYC Document','KYC নথি আপলোড করুন')}<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="hidden" onChange={upload} disabled={busy}/></label>
   {docs.length>0?<ul className="divide-y divide-[#E8E1D4]">{docs.map((d,i)=><li key={i} className="py-2 text-sm flex justify-between"><button type="button" className="text-blue-700 underline" onClick={()=>void downloadKyc(d.fileId,d.fileName)}>{d.fileName} — {tx(language,'Download','ডাউনলোড')}</button><span className="text-xs text-slate-500">{translateStatus(d.status||'Submitted',language)}</span></li>)}</ul>:<p className="text-sm text-slate-400">{tx(language,'No documents uploaded yet.','এখনও কোনো নথি আপলোড করা হয়নি।')}</p>}
  </section>
 </div>;
};
