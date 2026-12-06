import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { authRequest } from '../../utils/authClient';
import { useApp } from '../../context/AppContext';
import type { AccountHeadMaster } from '../../types/database';
import { formatDateDisplay } from '../../utils/dateFormat';
import { tx, translateStatus } from '../../utils/i18n';

type VoucherType = 'RV' | 'PV' | 'JV' | 'CV';
type Line = { accountId: string; debit: string; credit: string; narration: string };
type Voucher = { Voucher_ID: string; Voucher_No: string; Voucher_Type: VoucherType; Voucher_Date: string; Narration: string; Total_Debit: number; Total_Credit: number; Voucher_Status: string; Created_By?: string };
const today = new Date().toISOString().slice(0, 10);
const emptyLine = (): Line => ({ accountId: '', debit: '', credit: '', narration: '' });

export const FinancialTransactionsView: React.FC<{ initialType?: VoucherType }> = ({ initialType = 'RV' }) => {
  const { accountHeads, activeRole, actualRole, hasPermission, language, t } = useApp();
  const [type, setType] = useState<VoucherType>(initialType);
  const [date, setDate] = useState(today);
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const activeAccounts = useMemo(() => accountHeads.filter((a: AccountHeadMaster) => a.Status === 'Active'), [accountHeads]);
  const totals = useMemo(() => lines.reduce((a, x) => ({ debit: a.debit + Number(x.debit || 0), credit: a.credit + Number(x.credit || 0) }), { debit: 0, credit: 0 }), [lines]);
  const token = () => { try { return JSON.parse(localStorage.getItem('abasSathiSession') || '{}').token || ''; } catch { return ''; } };
  const call = async (action: string, payload: Record<string, unknown> = {}) => {
    const requestId = (typeof crypto !== 'undefined' && 'randomUUID' in crypto) ? crypto.randomUUID() : `acct-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const previewMeta = actualRole === 'Admin' && activeRole !== 'Admin' ? { previewRole: activeRole } : {};
    const result: any = await authRequest({ action, token: token(), requestId, ...previewMeta, ...payload });
    return result;
  };
  const refresh = useCallback(async () => {
    setBusy(true); setError('');
    try { const r: any = await call('listAccountingVouchers', { limit: 200 }); setVouchers(Array.isArray(r.data) ? r.data : []); }
    catch (e: any) { setError(e?.message || tx(language, 'Voucher register could not be loaded.', 'ভাউচার রেজিস্টার লোড করা যায়নি।')); }
    finally { setBusy(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRole, actualRole]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setType(initialType); }, [initialType]);
  const updateLine = (index: number, key: keyof Line, value: string) => setLines(prev => prev.map((x, i) => i === index ? { ...x, [key]: value } : x));
  const submit = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const payloadLines = lines.map(x => ({ accountId: x.accountId, debit: Number(x.debit || 0), credit: Number(x.credit || 0), narration: x.narration }));
      const r: any = await call('createAccountingVoucher', { voucherType: type, voucherDate: date, narration, lines: payloadLines });
      setMessage(tx(language, `Voucher ${r.data?.voucherNo || ''} created and sent for approval.`, `ভাউচার ${r.data?.voucherNo || ''} তৈরি হয়েছে এবং অনুমোদনের জন্য পাঠানো হয়েছে।`)); setNarration(''); setLines([emptyLine(), emptyLine()]); await refresh();
    } catch (e: any) { setError(e?.message || tx(language, 'Voucher could not be saved.', 'ভাউচার সংরক্ষণ করা যায়নি।')); }
    finally { setBusy(false); }
  };
  const action = async (actionName: string, voucherId: string) => {
    setBusy(true); setError(''); setMessage('');
    try { await call(actionName, { voucherId, reason: 'Cancelled by authorized administrator' }); setMessage(tx(language, 'Voucher action completed.', 'ভাউচার কার্যক্রম সম্পন্ন হয়েছে।')); await refresh(); }
    catch (e: any) { setError(e?.message || tx(language, 'Voucher action failed.', 'ভাউচার কার্যক্রম ব্যর্থ হয়েছে।')); }
    finally { setBusy(false); }
  };
  const canApprove = activeRole === 'Admin' && hasPermission('Financial Transactions','Can_Approve');
  const canCreateVoucher = hasPermission('Financial Transactions','Can_Create');
  const voucherLabels: Record<VoucherType, string> = {
    RV: tx(language, 'Receipt Voucher', 'প্রাপ্তি ভাউচার'),
    PV: tx(language, 'Payment Voucher', 'পরিশোধ ভাউচার'),
    JV: tx(language, 'Journal Voucher', 'জার্নাল ভাউচার'),
    CV: tx(language, 'Contra Voucher', 'কন্ট্রা ভাউচার'),
  };
  return <div className="space-y-5">
    <div><h2 className="text-xl font-bold text-[#29352D]">{t.navFinancialTransactions}</h2><p className="text-xs text-gray-500 mt-1">{tx(language, 'Voucher entry, approval and posting to the existing journal ledger.', 'বিদ্যমান জার্নাল খতিয়ানে ভাউচার এন্ট্রি, অনুমোদন ও পোস্টিং।')}</p></div>
    {activeRole !== 'Committee' && canCreateVoucher && <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-sm">{tx(language, 'Create Voucher', 'নতুন ভাউচার তৈরি করুন')}</h3><span className="text-[11px] text-gray-500">{tx(language, 'New vouchers require Admin approval before posting.', 'পোস্ট করার আগে নতুন ভাউচারের জন্য অ্যাডমিন অনুমোদন প্রয়োজন।')}</span></div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label className="text-xs font-semibold">{tx(language, 'Voucher Type', 'ভাউচারের ধরন')}<select value={type} onChange={e => setType(e.target.value as VoucherType)} className="mt-1 w-full border rounded-lg p-2 bg-white">{(['RV','PV','JV','CV'] as VoucherType[]).map(x => <option key={x} value={x}>{x} – {voucherLabels[x]}</option>)}</select></label>
        <label className="text-xs font-semibold">{tx(language, 'Voucher Date', 'ভাউচারের তারিখ')}<input type="date" value={date} onChange={e => setDate(e.target.value)} className="mt-1 w-full border rounded-lg p-2" /></label>
        <label className="text-xs font-semibold">{tx(language, 'Narration', 'বিবরণ')}<input value={narration} onChange={e => setNarration(e.target.value)} maxLength={500} placeholder={tx(language, 'Transaction description', 'লেনদেনের বিবরণ')} className="mt-1 w-full border rounded-lg p-2" /></label>
      </div>
      <div className="space-y-2">
        {lines.map((line, i) => <div key={i} className="grid grid-cols-1 md:grid-cols-[2fr_1fr_1fr_2fr_auto] gap-2 items-end rounded-lg bg-[#F7F4EC] p-2">
          <label className="text-[11px] font-semibold">{tx(language, 'Account Head', 'হিসাব খাত')}<select value={line.accountId} onChange={e => updateLine(i, 'accountId', e.target.value)} className="mt-1 w-full border rounded p-2 bg-white"><option value="">{tx(language, 'Select Account', 'হিসাব নির্বাচন করুন')}</option>{activeAccounts.map(a => <option key={a.Account_ID} value={a.Account_ID}>{a.Account_Code} – {a.Account_Name}</option>)}</select></label>
          <label className="text-[11px] font-semibold">{tx(language, 'Debit', 'ডেবিট')}<input type="number" min="0" step="0.01" value={line.debit} onChange={e => updateLine(i, 'debit', e.target.value)} className="mt-1 w-full border rounded p-2" /></label>
          <label className="text-[11px] font-semibold">{tx(language, 'Credit', 'ক্রেডিট')}<input type="number" min="0" step="0.01" value={line.credit} onChange={e => updateLine(i, 'credit', e.target.value)} className="mt-1 w-full border rounded p-2" /></label>
          <label className="text-[11px] font-semibold">{tx(language, 'Line Narration', 'সারির বিবরণ')}<input value={line.narration} onChange={e => updateLine(i, 'narration', e.target.value)} className="mt-1 w-full border rounded p-2" /></label>
          <button type="button" onClick={() => setLines(prev => prev.filter((_, j) => j !== i))} disabled={lines.length <= 2} className="text-xs text-red-700 px-2 py-2 disabled:opacity-30">{tx(language, 'Remove', 'মুছুন')}</button>
        </div>)}
        <button type="button" onClick={() => setLines(prev => [...prev, emptyLine()])} className="text-xs font-semibold text-[#536B4D] border rounded-lg px-3 py-2">{tx(language, '+ Add Journal Line', '+ জার্নাল সারি যোগ করুন')}</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><div className="text-xs font-semibold">{tx(language, 'Total Debit:', 'মোট ডেবিট:')} ₹{totals.debit.toFixed(2)} <span className="mx-2 text-gray-400">|</span> {tx(language, 'Total Credit:', 'মোট ক্রেডিট:')} ₹{totals.credit.toFixed(2)} <span className={`ml-2 ${Math.abs(totals.debit-totals.credit)<0.01 && totals.debit>0 ? 'text-green-700' : 'text-red-700'}`}>{translateStatus(Math.abs(totals.debit-totals.credit)<0.01 && totals.debit>0 ? 'Balanced' : 'Not balanced', language)}</span></div><button disabled={busy || !narration.trim() || !date || lines.length<2 || Math.abs(totals.debit-totals.credit)>0.009 || totals.debit<=0 || lines.some(x=>!x.accountId)} onClick={() => void submit()} className="rounded-lg bg-[#536B4D] text-white px-4 py-2 text-xs font-bold disabled:opacity-40">{tx(language, 'Save for Approval', 'অনুমোদনের জন্য সংরক্ষণ করুন')}</button></div>
      {activeAccounts.length===0 && <p className="text-xs text-amber-700">{tx(language, 'No Account Head records loaded. Configure active accounts in Account Head Master first.', 'কোনো অ্যাকাউন্ট হেড রেকর্ড লোড হয়নি। প্রথমে অ্যাকাউন্ট হেড মাস্টারে সক্রিয় হিসাব নির্ধারণ করুন।')}</p>}
    </div>}
    {error && <p className="rounded-lg border border-red-200 bg-red-50 text-red-800 p-3 text-xs">{error}</p>}{message && <p className="rounded-lg border border-green-200 bg-green-50 text-green-800 p-3 text-xs">{message}</p>}
    <div className="rounded-xl border border-[#E8E1D4] bg-white p-4 space-y-3"><div className="flex justify-between items-center"><h3 className="font-bold text-sm">{tx(language, 'Voucher Register', 'ভাউচার রেজিস্টার')}</h3><button onClick={() => void refresh()} disabled={busy} className="text-xs border rounded-lg px-3 py-1.5">{tx(language, 'Refresh', 'রিফ্রেশ')}</button></div><div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead className="bg-[#536B4D] text-white"><tr><th className="p-2">{tx(language, 'Voucher No.', 'ভাউচার নং')}</th><th className="p-2">{tx(language, 'Date', 'তারিখ')}</th><th className="p-2">{tx(language, 'Type', 'ধরন')}</th><th className="p-2">{tx(language, 'Narration', 'বিবরণ')}</th><th className="p-2 text-right">{tx(language, 'Debit', 'ডেবিট')}</th><th className="p-2 text-right">{tx(language, 'Credit', 'ক্রেডিট')}</th><th className="p-2">{tx(language, 'Status', 'অবস্থা')}</th><th className="p-2">{tx(language, 'Action', 'কার্যক্রম')}</th></tr></thead><tbody>{vouchers.map(v => <tr key={v.Voucher_ID} className="border-b"><td className="p-2 font-mono">{v.Voucher_No}</td><td className="p-2">{formatDateDisplay(v.Voucher_Date,'—')}</td><td className="p-2">{v.Voucher_Type}</td><td className="p-2">{v.Narration}</td><td className="p-2 text-right">₹{Number(v.Total_Debit||0).toFixed(2)}</td><td className="p-2 text-right">₹{Number(v.Total_Credit||0).toFixed(2)}</td><td className="p-2">{translateStatus(v.Voucher_Status, language)}</td><td className="p-2 whitespace-nowrap">{canApprove && v.Voucher_Status==='Pending Approval' && <button disabled={busy} onClick={()=>void action('approveAccountingVoucher',v.Voucher_ID)} className="text-[#536B4D] font-bold mr-2">{tx(language, 'Approve', 'অনুমোদন')}</button>}{canApprove && v.Voucher_Status==='Approved' && <button disabled={busy} onClick={()=>void action('postAccountingVoucher',v.Voucher_ID)} className="text-blue-700 font-bold mr-2">{tx(language, 'Post', 'পোস্ট')}</button>}{canApprove && ['Draft','Pending Approval','Approved'].includes(v.Voucher_Status) && <button disabled={busy} onClick={()=>void action('cancelAccountingVoucher',v.Voucher_ID)} className="text-red-700 font-bold">{tx(language, 'Cancel', 'বাতিল')}</button>}</td></tr>)}</tbody></table></div>{!vouchers.length && <p className="text-xs text-gray-500">{tx(language, 'No vouchers found.', 'কোনো ভাউচার পাওয়া যায়নি।')}</p>}</div>
  </div>;
};
