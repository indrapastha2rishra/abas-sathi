/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import QRCode from 'qrcode';
import type {
  BankAccountMaster,
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
} from '../types/database';
import { formatDateDisplay } from './dateFormat';
import { roundMoney, toInvoiceAmount } from './invoiceOutstanding';

function cleanStr(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';
  return s;
}

function normId(value: unknown): string {
  return cleanStr(value).toUpperCase();
}

export interface StrictOwnerDetails {
  ownerId: string;
  ownerName: string;
  ownerAddress: string;
  emailId: string;
  mobileNo: string;
}

export function resolveStrictOwnerDetails(
  record:
    | {
        OwnerID?: unknown;
        Owner_Name?: unknown;
        Ownership_ID?: unknown;
        PropertyID?: unknown;
      }
    | null
    | undefined,
  owners: OwnerMaster[] = [],
  ownerships: OwnershipHistory[] = []
): StrictOwnerDetails {
  if (!record) {
    return { ownerId: '', ownerName: 'Resident', ownerAddress: '', emailId: '', mobileNo: '' };
  }

  const recordOwnerId = normId(record.OwnerID);
  const recordOwnershipId = normId(record.Ownership_ID);
  const recordPropertyId = normId(record.PropertyID);

  let matchedOwner: OwnerMaster | undefined;

  // 1. Strict match by OwnerID
  if (recordOwnerId) {
    matchedOwner = (owners || []).find((o) => normId(o.OwnerID) === recordOwnerId);
  }

  // 2. Fallback strictly via Ownership_ID -> Ownership History -> OwnerID
  if (!matchedOwner && recordOwnershipId) {
    const matchedOwnership = (ownerships || []).find(
      (o) => normId(o.Ownership_ID) === recordOwnershipId
    );
    const resolvedOwnerId = normId(matchedOwnership?.OwnerID);
    if (resolvedOwnerId) {
      matchedOwner = (owners || []).find((o) => normId(o.OwnerID) === resolvedOwnerId);
    }
  }

  // 3. Only if both OwnerID and Ownership_ID are missing on the record, resolve an unambiguous single Current ownership on PropertyID
  if (!matchedOwner && !recordOwnerId && !recordOwnershipId && recordPropertyId) {
    const currentForProp = (ownerships || []).filter((o) => {
      const st = cleanStr(o.Ownership_Status).toLowerCase();
      return normId(o.PropertyID) === recordPropertyId && (st === 'current' || st === 'active');
    });
    if (currentForProp.length === 1) {
      const singleOwnerId = normId(currentForProp[0].OwnerID);
      if (singleOwnerId) {
        matchedOwner = (owners || []).find((o) => normId(o.OwnerID) === singleOwnerId);
      }
    }
  }

  return {
    ownerId: cleanStr(matchedOwner?.OwnerID || record.OwnerID),
    ownerName: cleanStr(record.Owner_Name) || cleanStr(matchedOwner?.Owner_Name) || 'Resident',
    ownerAddress: cleanStr(matchedOwner?.Owner_Address),
    emailId: cleanStr(matchedOwner?.Email_ID),
    mobileNo: cleanStr(matchedOwner?.Mobile_No),
  };
}

export interface EnrichedReceiptAllocationRow {
  allocationId: string;
  invoiceId: string;
  invoiceNumber: string;
  billingPeriod: string;
  purpose: string;
  outstandingBefore: number;
  invoiceAmount: number;
  allocatedAmount: number;
  outstandingAmount: number;
}

export function enrichReceiptAllocationRows(
  allocations: BillWiseDetails[] = [],
  invoices: InvoiceRegister[] = []
): EnrichedReceiptAllocationRow[] {
  const byInvoiceId = new Map<string, InvoiceRegister>();
  const byInvoiceNum = new Map<string, InvoiceRegister>();

  (invoices || []).forEach((inv) => {
    const idKey = normId(inv.InvoiceID);
    const numKey = normId(inv.Invoice_Number);
    if (idKey && !byInvoiceId.has(idKey)) byInvoiceId.set(idKey, inv);
    if (numKey && !byInvoiceNum.has(numKey)) byInvoiceNum.set(numKey, inv);
  });

  return (allocations || []).map((alloc) => {
    const allocInvId = normId(alloc.InvoiceID);
    const allocInvNum = normId(alloc.Invoice_Number);
    const matchedInv =
      (allocInvId ? byInvoiceId.get(allocInvId) : undefined) ||
      (allocInvNum ? byInvoiceNum.get(allocInvNum) : undefined);

    const rawPeriodFrom =
      cleanStr(matchedInv?.Bill_Period_From) ||
      cleanStr((alloc as any)?.Bill_Period_From) ||
      cleanStr((alloc as any)?.Billing_Period_From);
    const rawPeriodTo =
      cleanStr(matchedInv?.Bill_Period_To) ||
      cleanStr((alloc as any)?.Bill_Period_To) ||
      cleanStr((alloc as any)?.Billing_Period_To);
    const periodFrom = rawPeriodFrom ? formatDateDisplay(rawPeriodFrom, '') : '';
    const periodTo = rawPeriodTo ? formatDateDisplay(rawPeriodTo, '') : '';
    const billingPeriod =
      periodFrom && periodTo
        ? `${periodFrom} to ${periodTo}`
        : periodFrom || periodTo || 'N/A';

    const purpose =
      cleanStr(matchedInv?.Purpose) ||
      cleanStr((alloc as any)?.Purpose) ||
      cleanStr((alloc as any)?.Invoice_Purpose) ||
      'N/A';

    return {
      allocationId: cleanStr(alloc.Allocation_ID) || `${cleanStr(alloc.Invoice_Number || alloc.InvoiceID)}`,
      invoiceId: cleanStr(alloc.InvoiceID),
      invoiceNumber: cleanStr(alloc.Invoice_Number || matchedInv?.Invoice_Number || alloc.InvoiceID) || 'N/A',
      billingPeriod,
      purpose,
      outstandingBefore: toInvoiceAmount(alloc.Outstanding_Before),
      invoiceAmount: toInvoiceAmount(alloc.Invoice_Amount),
      allocatedAmount: toInvoiceAmount(alloc.Allocated_Amount),
      outstandingAmount: toInvoiceAmount(alloc.Outstanding_After),
    };
  });
}

export function formatPaymentModeWithRef(mode: unknown, reference: unknown): string {
  const cleanMode = cleanStr(mode) || 'Payment';
  const rawRef = cleanStr(reference);
  const cleanRef = rawRef === '-' ? '' : rawRef;
  return cleanRef ? `via ${cleanMode} (Ref: ${cleanRef})` : `via ${cleanMode}`;
}

export function formatModeOnlyWithOptionalRef(mode: unknown, reference: unknown): string {
  const cleanMode = cleanStr(mode) || 'Payment';
  const rawRef = cleanStr(reference);
  const cleanRef = rawRef === '-' ? '' : rawRef;
  return cleanRef ? `${cleanMode} (Ref: ${cleanRef})` : cleanMode;
}

export function resolveReceiptCreatorName(
  receipt: Partial<FundInflowRegister> | null | undefined,
  options?: {
    users?: Array<{ UserID?: unknown; Full_Name?: unknown }>;
    currentUser?: { UserID?: unknown; Full_Name?: unknown } | null;
  }
): string {
  if (!receipt) return 'Authorized Staff';
  const directName = cleanStr(receipt.Created_By_Name);
  if (directName) return directName;

  const creatorId = normId(receipt.Created_By);
  if (creatorId) {
    const matchedInUsers = (options?.users || []).find((u) => normId(u.UserID) === creatorId);
    const userFullName = cleanStr(matchedInUsers?.Full_Name);
    if (userFullName) return userFullName;

    if (options?.currentUser && normId(options.currentUser.UserID) === creatorId) {
      const curName = cleanStr(options.currentUser.Full_Name);
      if (curName) return curName;
    }

    return cleanStr(receipt.Created_By);
  }

  return 'Authorized Staff';
}

export function resolveApprovedByName(
  record:
    | {
        Approved_By_Name?: unknown;
        Approved_By?: unknown;
        Created_By_Name?: unknown;
        Created_By?: unknown;
        Transaction_ID?: unknown;
      }
    | null
    | undefined,
  options?: {
    users?: Array<{ UserID?: unknown; Full_Name?: unknown }>;
    currentUser?: { UserID?: unknown; Full_Name?: unknown } | null;
    auditLogs?: Array<{
      Record_ID?: unknown;
      Module_Name?: unknown;
      Action_Type?: unknown;
      UserID?: unknown;
      User_Name?: unknown;
    }>;
    fallback?: string;
  }
): string {
  const fallback = options?.fallback ?? '';
  if (!record) return fallback;

  const lookupUserName = (rawIdOrName: string): string => {
    const clean = cleanStr(rawIdOrName);
    if (!clean) return '';
    const targetNorm = normId(clean);
    const matchedInUsers = (options?.users || []).find((u) => normId(u.UserID) === targetNorm);
    const userFullName = cleanStr(matchedInUsers?.Full_Name);
    if (userFullName) return userFullName;

    if (options?.currentUser && normId(options.currentUser.UserID) === targetNorm) {
      const curName = cleanStr(options.currentUser.Full_Name);
      if (curName) return curName;
    }
    return clean;
  };

  const directApprovedName = cleanStr(record.Approved_By_Name);
  if (directApprovedName) return directApprovedName;

  const approvedRaw = cleanStr(record.Approved_By);
  if (approvedRaw) {
    return lookupUserName(approvedRaw);
  }

  const txnId = normId(record.Transaction_ID);
  if (txnId && Array.isArray(options?.auditLogs) && options.auditLogs.length > 0) {
    const matchedLog = options.auditLogs.find((log) => {
      if (normId(log.Record_ID) !== txnId) return false;
      const mod = cleanStr(log.Module_Name).toLowerCase();
      const act = cleanStr(log.Action_Type).toUpperCase();
      return (
        (mod === 'fund inflow register' || mod === 'payments' || mod === 'receipts') &&
        (act === 'ALLOCATE' || act === 'CONFIRM' || act === 'APPROVE')
      );
    });
    if (matchedLog) {
      const fromLogId = lookupUserName(cleanStr(matchedLog.UserID));
      const logUserName = cleanStr(matchedLog.User_Name);
      if (fromLogId && normId(fromLogId) !== normId(matchedLog.UserID)) return fromLogId;
      if (logUserName) return logUserName;
      if (fromLogId) return fromLogId;
    }
  }

  const directCreatedName = cleanStr(record.Created_By_Name);
  if (directCreatedName) return directCreatedName;

  const createdRaw = cleanStr(record.Created_By);
  if (createdRaw) {
    return lookupUserName(createdRaw);
  }

  return fallback;
}

export function resolveBankNameForReceipt(
  receipt:
    | {
        Bank_Name?: unknown;
        Bank_Account?: unknown;
      }
    | null
    | undefined,
  bankAccounts: BankAccountMaster[] = []
): string {
  if (!receipt) return '';
  const directBankName = cleanStr(receipt.Bank_Name);
  if (directBankName) return directBankName;

  const rawBankAccount = cleanStr(receipt.Bank_Account);
  if (!rawBankAccount) return '';

  const targetId = normId(rawBankAccount);
  const compactNorm = (v: unknown) => normId(v).replace(/[^A-Z0-9]/g, '');
  const targetCompact = compactNorm(rawBankAccount);
  const list = bankAccounts || [];

  const matched =
    list.find((b) => normId(b.BankAccount_ID) === targetId) ||
    list.find((b) => normId(b.Account_Number) === targetId) ||
    list.find((b) => normId(b.Account_Name) === targetId) ||
    list.find((b) => normId(b.Bank_Name) === targetId) ||
    (targetCompact
      ? list.find(
          (b) =>
            compactNorm(b.BankAccount_ID) === targetCompact ||
            compactNorm(b.Account_Number) === targetCompact
        )
      : undefined);

  const matchedBankName = cleanStr(matched?.Bank_Name) || cleanStr(matched?.Account_Name);
  if (matchedBankName) return matchedBankName;

  return rawBankAccount;
}

export interface ReceiptVerificationFields {
  societyName: string;
  receiptNumber: string;
  receiptDate: string;
  receiptStatus: string;
  receivedFrom: string;
  flatNumber: string;
  amountReceived: string;
}

export function computeReceiptVerificationDigest(fields: ReceiptVerificationFields): string {
  const canonical = [
    cleanStr(fields.societyName).toUpperCase(),
    cleanStr(fields.receiptNumber).toUpperCase(),
    cleanStr(fields.receiptDate).toUpperCase(),
    cleanStr(fields.receiptStatus).toUpperCase(),
    cleanStr(fields.receivedFrom).toUpperCase(),
    cleanStr(fields.flatNumber).toUpperCase(),
    roundMoney(toInvoiceAmount(fields.amountReceived)).toFixed(2),
  ].join('|');

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const ch = canonical.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i * 17);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export interface ReceiptQrVerificationResult {
  url: string;
  digest: string;
  summary: ReceiptVerificationFields;
  size: number;
  modules: boolean[][];
}

export function buildReceiptVerificationData(params: {
  receipt: Partial<FundInflowRegister>;
  societyName: string;
  receivedFrom?: string;
  verificationBaseUrl?: string;
}): ReceiptQrVerificationResult {
  const receiptNo = cleanStr(params.receipt.Receipt_Number || params.receipt.Transaction_ID) || 'RECEIPT';
  const receiptDate = formatDateDisplay(params.receipt.Date_Of_Received, 'N/A');
  const receiptStatus = cleanStr(params.receipt.Receipt_Status) || 'Confirmed';
  const receivedFrom = cleanStr(params.receivedFrom || params.receipt.Owner_Name) || 'Resident';
  const flatNumber = cleanStr(params.receipt.Flat_No || params.receipt.PropertyID) || 'N/A';
  const amountReceived = Math.max(0, roundMoney(toInvoiceAmount(params.receipt.Received_Amount))).toFixed(2);
  const societyName = cleanStr(params.societyName) || 'Housing Society';

  const summary: ReceiptVerificationFields = {
    societyName,
    receiptNumber: receiptNo,
    receiptDate,
    receiptStatus,
    receivedFrom,
    flatNumber,
    amountReceived,
  };

  const digest = computeReceiptVerificationDigest(summary);

  let baseUrl = cleanStr(params.verificationBaseUrl);
  if (!baseUrl) {
    baseUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${window.location.pathname || '/'}`
        : 'https://abassathi.app/';
  }

  const query = new URLSearchParams({
    verifyReceipt: '1',
    soc: societyName,
    rno: receiptNo,
    dt: receiptDate,
    st: receiptStatus,
    from: receivedFrom,
    flat: flatNumber,
    amt: amountReceived,
    v: digest,
  });

  const separator = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${separator}${query.toString()}`;

  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const modules: boolean[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c += 1) {
      row.push(Boolean(qr.modules.get(r, c)));
    }
    modules.push(row);
  }

  return { url, digest, summary, size, modules };
}

export function parseReceiptVerificationParams(search: string): {
  isVerificationRequest: boolean;
  isValidDigest: boolean;
  digest: string;
  fields: ReceiptVerificationFields;
} {
  const qs = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const isVerificationRequest = qs.get('verifyReceipt') === '1';
  const fields: ReceiptVerificationFields = {
    societyName: cleanStr(qs.get('soc')),
    receiptNumber: cleanStr(qs.get('rno')),
    receiptDate: cleanStr(qs.get('dt')),
    receiptStatus: cleanStr(qs.get('st')),
    receivedFrom: cleanStr(qs.get('from')),
    flatNumber: cleanStr(qs.get('flat')),
    amountReceived: cleanStr(qs.get('amt')),
  };
  const digest = cleanStr(qs.get('v'));
  const expected = computeReceiptVerificationDigest(fields);
  const isValidDigest =
    isVerificationRequest &&
    Boolean(fields.receiptNumber) &&
    Boolean(digest) &&
    digest.toLowerCase() === expected.toLowerCase();

  return { isVerificationRequest, isValidDigest, digest, fields };
}
