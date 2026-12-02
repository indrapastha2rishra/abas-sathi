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
import { isElectricityPurpose } from './calculations';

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

export function validateIndianMobileNumber(rawPhone: unknown): {
  valid: boolean;
  normalized: string;
  display: string;
  error?: string;
} {
  const raw = String(rawPhone ?? '').trim();
  if (!raw) {
    return {
      valid: false,
      normalized: '',
      display: '',
      error: 'Mobile number is missing.',
    };
  }
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      valid: false,
      normalized: '',
      display: raw,
      error: 'Enter a valid 10-digit Indian mobile number.',
    };
  }
  const normalized = `91${digits}`;
  return {
    valid: true,
    normalized,
    display: `+91 ${digits}`,
  };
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
  previousMeterReading?: number | null;
  unitsConsumed?: number | null;
}): string {
  const {
    invoice,
    societyName,
    ownerName,
    paidAmount,
    outstandingAmount,
    totalOutstandingAsOnBillingDate,
    previousMeterReading,
    unitsConsumed,
  } = params;
  const socName = String(societyName || 'Housing Society').trim();
  const recipient = String(ownerName || invoice.Owner_Name || 'Resident').trim();
  const invNo = String(invoice.Invoice_Number || invoice.InvoiceID || '—').trim();
  const flatNo = String(invoice.Flat_Number || invoice.PropertyID || '—').trim();
  const purpose = String(invoice.Purpose || 'Maintenance').trim();
  const billingDate = formatDateDisplay(invoice.Billing_Date, '—');
  const periodFrom = formatDateDisplay(invoice.Bill_Period_From, '—');
  const periodTo = formatDateDisplay(invoice.Bill_Period_To, '—');
  const dueDate = formatDateDisplay(invoice.Due_Date, '—');

  const chargeAmount = Math.max(0, roundMoney(toInvoiceAmount(invoice.Charge_Amount)));
  const lateFee = Math.max(0, roundMoney(toInvoiceAmount(invoice.Late_Fee)));
  const discount = roundMoney(toInvoiceAmount(invoice.Discount_Amount));
  const adjustment = roundMoney(toInvoiceAmount(invoice.Adjustment_Amount));
  const netCharge = Math.max(0, roundMoney(toInvoiceAmount(invoice.Net_Charge_Amount)));
  const paid =
    typeof paidAmount === 'number' && Number.isFinite(paidAmount)
      ? Math.max(0, roundMoney(paidAmount))
      : Math.max(0, roundMoney(toInvoiceAmount(invoice.Paid_Amount)));
  const due =
    typeof outstandingAmount === 'number' && Number.isFinite(outstandingAmount)
      ? Math.max(0, roundMoney(outstandingAmount))
      : Math.max(0, roundMoney(netCharge - paid));

  const isElectric = isElectricityPurpose(purpose);
  const rawCurrentReading = invoice.Electricity_Meter_Reading;
  const currentReading =
    rawCurrentReading !== '' && rawCurrentReading !== null && rawCurrentReading !== undefined && Number.isFinite(Number(rawCurrentReading))
      ? roundMoney(Number(rawCurrentReading))
      : null;
  const resolvedUnits =
    typeof unitsConsumed === 'number' && Number.isFinite(unitsConsumed)
      ? roundMoney(unitsConsumed)
      : Number.isFinite(Number(invoice.Quantity)) && Number(invoice.Quantity) > 0
        ? roundMoney(Number(invoice.Quantity))
        : null;
  const resolvedPrevReading =
    typeof previousMeterReading === 'number' && Number.isFinite(previousMeterReading)
      ? roundMoney(previousMeterReading)
      : currentReading !== null && resolvedUnits !== null && currentReading >= resolvedUnits
        ? roundMoney(currentReading - resolvedUnits)
        : null;
  const readingDate = invoice.Electricity_Meter_Reading_Date
    ? formatDateDisplay(invoice.Electricity_Meter_Reading_Date, '—')
    : '';
  const unitRate = roundMoney(toInvoiceAmount(invoice.Rate_Per_SqFt_Unit));

  if (isElectric) {
    const lines = [
      `*${socName}*`,
      `*Electricity Invoice Notification*`,
      '',
      `Dear ${recipient},`,
      `Your Electricity invoice has been issued with the following meter & billing details:`,
      '',
      `• Invoice No: *${invNo}*`,
      `• Flat No: *${flatNo}*`,
      `• Purpose: ${purpose}`,
      `• Billing Date: ${billingDate}`,
      `• Billing Period: ${periodFrom} to ${periodTo}`,
    ];
    if (resolvedPrevReading !== null) {
      lines.push(`• Previous Meter Reading: ${resolvedPrevReading}`);
    }
    if (currentReading !== null) {
      lines.push(`• Current Meter Reading: *${currentReading}*`);
    }
    if (readingDate && readingDate !== '—') {
      lines.push(`• Meter Reading Date: ${readingDate}`);
    }
    if (resolvedUnits !== null) {
      lines.push(`• Units Consumed: *${resolvedUnits} Units*`);
    }
    if (unitRate > 0) {
      lines.push(`• Rate per Unit: ₹${unitRate.toFixed(2)} / Unit`);
    }
    lines.push(`• Basic Electricity Charge: ${fmtINR(chargeAmount)}`);
    lines.push(`• Late Fee: ${fmtINR(lateFee)}`);
    lines.push(`• Discount: ${discount < 0 ? `-${fmtINR(Math.abs(discount))}` : fmtINR(discount)}`);
    lines.push(`• Adjustment: ${adjustment > 0 ? `+${fmtINR(adjustment)}` : adjustment < 0 ? `-${fmtINR(Math.abs(adjustment))}` : fmtINR(0)}`);
    lines.push(`• Total Net Amount: *${fmtINR(netCharge)}*`);
    lines.push(`• Paid Amount: ${fmtINR(paid)}`);
    lines.push(`• Balance Due: *${fmtINR(due)}*`);
    lines.push(`• Due Date: *${dueDate}*`);
    lines.push(`• Status: ${String(invoice.Invoice_Status || (due <= 0 ? 'Paid' : 'Unpaid'))}`);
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

  const lines = [
    `*${socName}*`,
    `*${purpose} Invoice Notification*`,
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
    `• Basic Charge: ${fmtINR(chargeAmount)}`,
  ];
  if (lateFee > 0) lines.push(`• Late Fee: +${fmtINR(lateFee)}`);
  if (discount !== 0) lines.push(`• Discount: ${discount > 0 ? `-${fmtINR(discount)}` : `+${fmtINR(Math.abs(discount))}`}`);
  if (adjustment !== 0) {
    lines.push(`• Adjustment: ${adjustment > 0 ? `+${fmtINR(adjustment)}` : `-${fmtINR(Math.abs(adjustment))}`}`);
  }
  lines.push(
    `• Net Invoice Amount: *${fmtINR(netCharge)}*`,
    `• Paid Amount: ${fmtINR(paid)}`,
    `• Balance Due: *${fmtINR(due)}*`,
    `• Status: ${String(invoice.Invoice_Status || (due <= 0 ? 'Paid' : 'Unpaid'))}`
  );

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

export type BulkWhatsAppSendStatus = 'Pending' | 'Opened / Shared' | 'Manually Confirmed';

export interface BulkWhatsAppRecipientInput {
  id: string;
  invoice: Partial<InvoiceRegister>;
  recipientName: string;
  flatNo: string;
  initialPhone: string;
  initialMessage: string;
  previousMeterReading?: number | null;
}

export interface BulkWhatsAppRecipientState extends BulkWhatsAppRecipientInput {
  selected: boolean;
  phone: string;
  message: string;
  phoneValid: boolean;
  phoneError?: string;
  status: BulkWhatsAppSendStatus;
}

export function prepareBulkWhatsAppRecipients(
  items: BulkWhatsAppRecipientInput[]
): BulkWhatsAppRecipientState[] {
  return (items || []).map((item) => {
    const check = validateIndianMobileNumber(item.initialPhone);
    return {
      ...item,
      selected: check.valid,
      phone: item.initialPhone,
      message: item.initialMessage,
      phoneValid: check.valid,
      phoneError: check.error,
      status: 'Pending',
    };
  });
}
