/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BillWiseDetails,
  ExpenseRegister,
  FundInflowRegister,
  InvoiceRegister,
} from '../types/database';
import { formatDateDisplay } from './dateFormat';
import { isExcludedAllocationStatus, roundMoney } from './invoiceOutstanding';
import { toReportAmount, toReportDateKey } from './reportHelpers';

export interface MonthlyReceiptStatementRow {
  transactionId: string;
  receiptNumber: string;
  ownerName: string;
  flatNo: string;
  dateOfReceived: string;
  purpose: string;
  receivedAmount: number;
  receivedMode: string;
}

export interface MonthlyPaymentStatementRow {
  expenseId: string;
  voucherNo: string;
  expenseCategory: string;
  paymentDate: string;
  payeeName: string;
  particulars: string;
  paymentAmount: number;
  paymentMode: string;
}

export function buildMonthlyReceiptStatementRows(params: {
  receipts: Array<Partial<FundInflowRegister> & Record<string, any>>;
  billAllocations?: BillWiseDetails[];
  invoices?: InvoiceRegister[];
}): MonthlyReceiptStatementRow[] {
  const { receipts = [], billAllocations = [], invoices = [] } = params;

  const invoiceById = new Map<string, InvoiceRegister>();
  const invoiceByNumber = new Map<string, InvoiceRegister>();
  (invoices || []).forEach((inv) => {
    const id = String(inv.InvoiceID || '').trim().toUpperCase();
    const num = String(inv.Invoice_Number || '').trim().toUpperCase();
    if (id) invoiceById.set(id, inv);
    if (num) invoiceByNumber.set(num, inv);
  });

  const allocationsByTxn = new Map<string, BillWiseDetails[]>();
  (billAllocations || []).forEach((alloc) => {
    if (isExcludedAllocationStatus(alloc as any)) return;
    const txnId = String(alloc.Transaction_ID || '').trim().toUpperCase();
    if (!txnId) return;
    const list = allocationsByTxn.get(txnId) || [];
    list.push(alloc);
    allocationsByTxn.set(txnId, list);
  });

  return (receipts || []).map((rec) => {
    const txnId = String(rec.Transaction_ID || '').trim();
    const txnKey = txnId.toUpperCase();
    const matchedAllocations = txnKey ? allocationsByTxn.get(txnKey) || [] : [];

    const purposeLabels: string[] = [];
    const seenPurposes = new Set<string>();

    const serverPurpose = String((rec as any).Purpose || '').trim();
    if (serverPurpose) {
      serverPurpose
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach((part) => {
          const key = part.toLowerCase();
          if (!seenPurposes.has(key)) {
            seenPurposes.add(key);
            purposeLabels.push(part);
          }
        });
    }

    matchedAllocations.forEach((alloc) => {
      const allocPurpose = String((alloc as any).Purpose || '').trim();
      const invIdKey = String(alloc.InvoiceID || '').trim().toUpperCase();
      const invNumKey = String(alloc.Invoice_Number || '').trim().toUpperCase();
      const inv =
        (invIdKey ? invoiceById.get(invIdKey) : undefined) ||
        (invNumKey ? invoiceByNumber.get(invNumKey) : undefined);
      const pLabel = String(inv?.Purpose || allocPurpose || '').trim();
      if (pLabel && !seenPurposes.has(pLabel.toLowerCase())) {
        seenPurposes.add(pLabel.toLowerCase());
        purposeLabels.push(pLabel);
      }
    });

    let purpose = purposeLabels.join(', ');
    if (!purpose) {
      const remarks = String(rec.Remarks || '').trim();
      if (toReportAmount(rec.Unallocated_Amount) > 0 && toReportAmount(rec.Unallocated_Amount) >= toReportAmount(rec.Received_Amount)) {
        purpose = 'Advance Receipt';
      } else if (remarks) {
        purpose = remarks;
      } else {
        purpose = '—';
      }
    }

    return {
      transactionId: txnId,
      receiptNumber: String(rec.Receipt_Number || txnId || '—').trim(),
      ownerName: String(rec.Owner_Name || 'Resident').trim() || 'Resident',
      flatNo: String(rec.Flat_No || rec.PropertyID || '—').trim() || '—',
      dateOfReceived: toReportDateKey(rec.Date_Of_Received) || String(rec.Date_Of_Received || ''),
      purpose,
      receivedAmount: roundMoney(Math.max(0, toReportAmount(rec.Received_Amount))),
      receivedMode: String(rec.Received_Mode || '—').trim() || '—',
    };
  });
}

export function buildMonthlyPaymentStatementRows(
  expenses: Array<Partial<ExpenseRegister> & Record<string, any>> = []
): MonthlyPaymentStatementRow[] {
  return (expenses || []).map((exp) => ({
    expenseId: String(exp.Expense_ID || '').trim(),
    voucherNo: String(exp.Voucher_No || exp.Expense_ID || '—').trim(),
    expenseCategory: String(exp.Expense_Category || 'Expense').trim() || 'Expense',
    paymentDate: toReportDateKey(exp.Payment_Date) || String(exp.Payment_Date || ''),
    payeeName: String(exp.Payee_Name || '—').trim() || '—',
    particulars: String(exp.Particulars || exp.Remarks || '—').trim() || '—',
    paymentAmount: roundMoney(Math.max(0, toReportAmount(exp.Payment_Amount))),
    paymentMode: String(exp.Payment_Mode || '—').trim() || '—',
  }));
}

export function formatMonthlyReceiptOwnerFlat(
  row: Pick<MonthlyReceiptStatementRow, 'ownerName' | 'flatNo'>,
  separator = '–'
): string {
  const owner = String(row.ownerName || 'Resident').trim() || 'Resident';
  const rawFlat = String(row.flatNo || '—').trim() || '—';
  const cleanFlat = rawFlat.replace(/^flat\s*/i, '').trim() || rawFlat;
  return `${owner} ${separator} Flat ${cleanFlat}`;
}

export function formatMonthlyReceiptDescription(row: MonthlyReceiptStatementRow): string {
  const dateText = formatDateDisplay(row.dateOfReceived, '—');
  const purposeText = String(row.purpose || '—').trim() || '—';
  const modeText = String(row.receivedMode || '—').trim() || '—';
  return `${dateText} | ${purposeText} | ${modeText}`;
}

export function formatMonthlyPaymentDescription(row: MonthlyPaymentStatementRow): string {
  const dateText = formatDateDisplay(row.paymentDate, '—');
  const payeeText = String(row.payeeName || '—').trim() || '—';
  const particularsText = String(row.particulars || '—').trim() || '—';
  const modeText = String(row.paymentMode || '—').trim() || '—';
  return `${dateText} | ${payeeText} | ${particularsText} | ${modeText}`;
}

