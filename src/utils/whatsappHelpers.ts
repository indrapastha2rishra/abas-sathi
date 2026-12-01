/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
} from '../types/database';
import { formatDateDisplay } from './dateFormat';
import { roundMoney, toInvoiceAmount } from './invoiceOutstanding';

export function canUseWhatsAppMessaging(role: unknown): boolean {
  const normalized = String(role || '').trim();
  return normalized === 'Admin' || normalized === 'Accountant';
}

export function normalizeWhatsAppPhone(rawPhone: unknown, defaultCountryCode = '91'): string {
  let digits = String(rawPhone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `${defaultCountryCode}${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `${defaultCountryCode}${digits}`;
  }
  return digits.length >= 10 ? digits : '';
}

export function resolveOwnerContactForRecord(
  record: {
    OwnerID?: unknown;
    Owner_Name?: unknown;
    Ownership_ID?: unknown;
    PropertyID?: unknown;
  } | null | undefined,
  owners: OwnerMaster[] = [],
  ownerships: OwnershipHistory[] = []
): { ownerName: string; mobileNo: string; normalizedPhone: string } {
  if (!record) {
    return { ownerName: 'Resident', mobileNo: '', normalizedPhone: '' };
  }

  const norm = (v: unknown) => String(v ?? '').trim().toUpperCase();
  const recordOwnerId = norm(record.OwnerID);
  const recordOwnershipId = norm(record.Ownership_ID);
  const recordPropertyId = norm(record.PropertyID);

  let matchedOwner: OwnerMaster | undefined = recordOwnerId
    ? owners.find((o) => norm(o.OwnerID) === recordOwnerId)
    : undefined;

  if (!matchedOwner && recordOwnershipId) {
    const osh = ownerships.find((o) => norm(o.Ownership_ID) === recordOwnershipId);
    if (osh?.OwnerID) {
      matchedOwner = owners.find((o) => norm(o.OwnerID) === norm(osh.OwnerID));
    }
  }

  if (!matchedOwner && recordPropertyId) {
    const propOwnership =
      ownerships.find(
        (o) =>
          norm(o.PropertyID) === recordPropertyId &&
          String(o.Ownership_Status || '').trim().toLowerCase() === 'current'
      ) || ownerships.find((o) => norm(o.PropertyID) === recordPropertyId);
    if (propOwnership?.OwnerID) {
      matchedOwner = owners.find((o) => norm(o.OwnerID) === norm(propOwnership.OwnerID));
    }
  }

  const ownerName =
    String(record.Owner_Name || matchedOwner?.Owner_Name || '').trim() || 'Resident';
  const mobileNo = String(matchedOwner?.Mobile_No || '').trim();
  const normalizedPhone = normalizeWhatsAppPhone(mobileNo);

  return { ownerName, mobileNo, normalizedPhone };
}

const fmtINR = (val: unknown): string =>
  `₹${roundMoney(toInvoiceAmount(val)).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export function buildInvoiceWhatsAppMessage(params: {
  invoice: Partial<InvoiceRegister>;
  societyName?: string;
  ownerName?: string;
  paidAmount?: number;
  outstandingAmount?: number;
  totalOutstandingAsOnBillingDate?: number;
}): string {
  const { invoice, societyName, ownerName, paidAmount, outstandingAmount, totalOutstandingAsOnBillingDate } = params;
  const socName = String(societyName || 'Housing Society').trim();
  const recipient = String(ownerName || invoice.Owner_Name || 'Resident').trim();
  const invNo = String(invoice.Invoice_Number || invoice.InvoiceID || '—').trim();
  const flatNo = String(invoice.Flat_Number || invoice.PropertyID || '—').trim();
  const purpose = String(invoice.Purpose || 'Maintenance').trim();
  const billingDate = formatDateDisplay(invoice.Billing_Date, '—');
  const periodFrom = formatDateDisplay(invoice.Bill_Period_From, '—');
  const periodTo = formatDateDisplay(invoice.Bill_Period_To, '—');
  const dueDate = formatDateDisplay(invoice.Due_Date, '—');

  const netCharge = Math.max(0, roundMoney(toInvoiceAmount(invoice.Net_Charge_Amount)));
  const paid =
    typeof paidAmount === 'number' && Number.isFinite(paidAmount)
      ? Math.max(0, roundMoney(paidAmount))
      : Math.max(0, roundMoney(toInvoiceAmount(invoice.Paid_Amount)));
  const due =
    typeof outstandingAmount === 'number' && Number.isFinite(outstandingAmount)
      ? Math.max(0, roundMoney(outstandingAmount))
      : Math.max(0, roundMoney(netCharge - paid));

  const lines = [
    `*${socName}*`,
    `*Maintenance Invoice Notification*`,
    '',
    `Dear ${recipient},`,
    `Your society invoice has been issued with the following details:`,
    '',
    `• Invoice No: *${invNo}*`,
    `• Flat No: *${flatNo}*`,
    `• Purpose: ${purpose}`,
    `• Billing Date: ${billingDate}`,
    `• Billing Period: ${periodFrom} to ${periodTo}`,
    `• Due Date: ${dueDate}`,
    `• Net Invoice Amount: *${fmtINR(netCharge)}*`,
    `• Paid Amount: ${fmtINR(paid)}`,
    `• Balance Due: *${fmtINR(due)}*`,
    `• Status: ${String(invoice.Invoice_Status || (due <= 0 ? 'Paid' : 'Unpaid'))}`,
  ];

  if (
    typeof totalOutstandingAsOnBillingDate === 'number' &&
    Number.isFinite(totalOutstandingAsOnBillingDate) &&
    totalOutstandingAsOnBillingDate > due
  ) {
    lines.push(
      `• Total Outstanding as on ${billingDate}: *${fmtINR(totalOutstandingAsOnBillingDate)}*`
    );
  }

  lines.push('', 'Kindly arrange payment on or before the due date.', '', `Thank you,`, socName);
  return lines.join('\n');
}

export function buildReceiptWhatsAppMessage(params: {
  receipt: Partial<FundInflowRegister>;
  allocations?: BillWiseDetails[];
  societyName?: string;
  ownerName?: string;
}): string {
  const { receipt, allocations = [], societyName, ownerName } = params;
  const socName = String(societyName || 'Housing Society').trim();
  const recipient = String(ownerName || receipt.Owner_Name || 'Resident').trim();
  const receiptNo = String(receipt.Receipt_Number || receipt.Transaction_ID || '—').trim();
  const receivedDate = formatDateDisplay(receipt.Date_Of_Received, '—');
  const flatNo = String(receipt.Flat_No || receipt.PropertyID || '—').trim();
  const amount = Math.max(0, roundMoney(toInvoiceAmount(receipt.Received_Amount)));
  const unallocated = Math.max(0, roundMoney(toInvoiceAmount(receipt.Unallocated_Amount)));
  const mode = String(receipt.Received_Mode || '—').trim();
  const rawRef = String(receipt.Received_Reference ?? '').trim();
  const cleanRef =
    rawRef && rawRef.toLowerCase() !== 'undefined' && rawRef.toLowerCase() !== 'null' && rawRef !== '-'
      ? rawRef
      : '';

  const lines = [
    `*${socName}*`,
    `*Money Receipt / Payment Confirmation*`,
    '',
    `Dear ${recipient},`,
    `We acknowledge with thanks receipt of your payment:`,
    '',
    `• Receipt No: *${receiptNo}*`,
    `• Date Received: ${receivedDate}`,
    `• Flat No: *${flatNo}*`,
    `• Amount Received: *${fmtINR(amount)}*`,
    `• Payment Mode: ${cleanRef ? `${mode} (Ref: ${cleanRef})` : mode}`,
  ];

  if (allocations.length > 0) {
    lines.push('', '*Bill-wise Settlement:*');
    allocations.forEach((a) => {
      const invRef = String(a.Invoice_Number || a.InvoiceID || '—').trim();
      lines.push(
        `  - ${invRef}: Paid ${fmtINR(a.Allocated_Amount)} (Bal: ${fmtINR(a.Outstanding_After)})`
      );
    });
  }

  if (unallocated > 0) {
    lines.push(`• Unallocated Advance Balance: ${fmtINR(unallocated)}`);
  }

  lines.push('', `Thank you,`, socName);
  return lines.join('\n');
}

export function buildWhatsAppShareUrl(phone: unknown, message: string): string {
  const normalizedPhone = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(String(message || ''));
  return normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}
