/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CalculationMethod,
  UserRole,
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
} from '../types/database';
import {
  isConfirmedReceipt,
  isExcludedInvoiceStatus,
  isPaidExpense,
  roundMoney,
  toInvoiceAmount,
} from './invoiceOutstanding';
import { toReportDateKey } from './reportHelpers';

/**
 * Calculates the base Charge_Amount based on calculation method.
 */
export function calculateChargeAmount(
  method: CalculationMethod,
  rate: number,
  area: number,
  quantity: number = 1
): number {
  switch (method) {
    case 'Area × Rate':
      return Math.round(area * rate * 100) / 100;
    case 'Quantity × Rate':
      return Math.round(quantity * rate * 100) / 100;
    case 'Fixed Amount':
      return Math.round(rate * 100) / 100;
    default:
      return 0;
  }
}

/**
 * Calculates the Net Charge Amount:
 * Net = Charge_Amount + Late_Fee - Discount_Amount + Adjustment_Amount
 * Note: Positive Adjustment means debit (increases charge); negative means credit (decreases charge).
 */
export function calculateNetChargeAmount(
  chargeAmount: number,
  lateFee: number = 0,
  discountAmount: number = 0,
  adjustmentAmount: number = 0
): number {
  const net = chargeAmount + lateFee - discountAmount + adjustmentAmount;
  return Math.max(0, Math.round(net * 100) / 100);
}

export function isElectricityPurpose(purpose: unknown): boolean {
  return /electric/i.test(String(purpose ?? '').trim());
}

export function calculateElectricityConsumption(
  currentReading: number,
  previousReading: number
): number {
  if (!Number.isFinite(currentReading) || !Number.isFinite(previousReading)) return 0;
  return roundMoney(currentReading - previousReading);
}

export function calculateRawNetChargeAmount(
  chargeAmount: number,
  lateFee: number = 0,
  discountAmount: number = 0,
  adjustmentAmount: number = 0
): number {
  const base = Number.isFinite(chargeAmount) ? chargeAmount : 0;
  const late = Number.isFinite(lateFee) ? lateFee : 0;
  const disc = Number.isFinite(discountAmount) ? discountAmount : 0;
  const adj = Number.isFinite(adjustmentAmount) ? adjustmentAmount : 0;
  return roundMoney(base + late - disc + adj);
}

export function validateInvoiceFinancialInputs(params: {
  chargeAmount: number;
  lateFee: number;
  discountAmount: number;
  adjustmentAmount: number;
}): { valid: boolean; error?: string; netChargeAmount: number } {
  const { chargeAmount, lateFee, discountAmount, adjustmentAmount } = params;
  if (!Number.isFinite(chargeAmount) || chargeAmount < 0) {
    return { valid: false, error: 'Charge amount must be a valid non-negative number.', netChargeAmount: 0 };
  }
  if (!Number.isFinite(lateFee) || lateFee < 0) {
    return { valid: false, error: 'Late Fee cannot be negative.', netChargeAmount: 0 };
  }
  if (!Number.isFinite(discountAmount) || discountAmount < 0) {
    return { valid: false, error: 'Discount cannot be negative.', netChargeAmount: 0 };
  }
  if (!Number.isFinite(adjustmentAmount)) {
    return { valid: false, error: 'Adjustment amount must be a valid number.', netChargeAmount: 0 };
  }
  const rawNet = calculateRawNetChargeAmount(chargeAmount, lateFee, discountAmount, adjustmentAmount);
  if (rawNet < 0) {
    return { valid: false, error: 'Net invoice amount cannot be negative.', netChargeAmount: rawNet };
  }
  return { valid: true, netChargeAmount: rawNet };
}

/**
 * Allocates an incoming payment to an invoice safely.
 * Returns the allocated bill detail record, and updated invoice and receipt amounts.
 */
export function allocatePaymentToInvoice(params: {
  receipt: FundInflowRegister;
  invoice: InvoiceRegister;
  requestedAmount?: number;
  userId: string;
  allocationDate?: string;
  remarks?: string;
}): {
  success: boolean;
  errorMessage?: string;
  allocatedAmount: number;
  billDetail?: BillWiseDetails;
  updatedReceipt?: FundInflowRegister;
  updatedInvoice?: InvoiceRegister;
} {
  const { receipt, invoice, requestedAmount, userId, allocationDate, remarks } = params;

  if (receipt.Unallocated_Amount <= 0) {
    return {
      success: false,
      errorMessage: 'Receipt has zero unallocated balance remaining.',
      allocatedAmount: 0,
    };
  }

  const outstanding = invoice.Outstanding_Amount ?? (invoice.Net_Charge_Amount - (invoice.Paid_Amount || 0));

  if (outstanding <= 0) {
    return {
      success: false,
      errorMessage: 'Invoice is already fully paid.',
      allocatedAmount: 0,
    };
  }

  // Desired allocation is minimum of unallocated amount, invoice outstanding, or requested amount
  const desired = requestedAmount !== undefined && requestedAmount > 0 ? requestedAmount : outstanding;
  const allocatedAmount = Math.min(receipt.Unallocated_Amount, outstanding, desired);

  if (allocatedAmount <= 0) {
    return {
      success: false,
      errorMessage: 'Invalid allocation amount.',
      allocatedAmount: 0,
    };
  }

  const previouslyPaid = invoice.Paid_Amount || 0;
  const outstandingBefore = outstanding;
  const outstandingAfter = Math.max(0, Math.round((outstandingBefore - allocatedAmount) * 100) / 100);
  const newPaidAmount = Math.round((previouslyPaid + allocatedAmount) * 100) / 100;

  const now = allocationDate || new Date().toISOString().split('T')[0];

  const billDetail: BillWiseDetails = {
    Allocation_ID: `ALL-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    Transaction_ID: receipt.Transaction_ID,
    InvoiceID: invoice.InvoiceID,
    PropertyID: invoice.PropertyID,
    Ownership_ID: invoice.Ownership_ID,
    OwnerID: invoice.OwnerID,
    Invoice_Number: invoice.Invoice_Number,
    Invoice_Amount: invoice.Net_Charge_Amount,
    Previously_Paid: previouslyPaid,
    Outstanding_Before: outstandingBefore,
    Allocated_Amount: allocatedAmount,
    Outstanding_After: outstandingAfter,
    Allocation_Date: now,
    Remarks: remarks || `Allocated against ${receipt.Receipt_Number}`,
    Created_By: userId,
    Created_At: new Date().toISOString(),
  };

  const newUnallocated = Math.max(0, Math.round((receipt.Unallocated_Amount - allocatedAmount) * 100) / 100);

  const updatedReceipt: FundInflowRegister = {
    ...receipt,
    Unallocated_Amount: newUnallocated,
  };

  let newInvoiceStatus = invoice.Invoice_Status;
  if (outstandingAfter === 0) {
    newInvoiceStatus = 'Paid';
  } else if (newPaidAmount > 0) {
    newInvoiceStatus = 'Partially Paid';
  }

  const updatedInvoice: InvoiceRegister = {
    ...invoice,
    Paid_Amount: newPaidAmount,
    Outstanding_Amount: outstandingAfter,
    Invoice_Status: newInvoiceStatus,
  };

  return {
    success: true,
    allocatedAmount,
    billDetail,
    updatedReceipt,
    updatedInvoice,
  };
}

/**
 * Checks role permissions for a module/action.
 */
export function hasPermission(
  role: UserRole,
  module:
    | 'properties_view'
    | 'properties_manage'
    | 'invoices_view_all'
    | 'invoices_manage'
    | 'payments_view_all'
    | 'payments_manage'
    | 'expenses_manage'
    | 'expenses_approve'
    | 'reports_financial'
    | 'activity_requests_all'
    | 'activity_requests_assign'
    | 'settings_admin'
    | 'resident_portal'
): boolean {
  switch (role) {
    case 'Admin':
      return true;
    case 'Committee':
      return [
        'properties_view',
        'invoices_view_all',
        'payments_view_all',
        'reports_financial',
        'activity_requests_all',
        'activity_requests_assign',
      ].includes(module);
    case 'Accountant':
      return [
        'properties_view',
        'invoices_view_all',
        'invoices_manage',
        'payments_view_all',
        'payments_manage',
        'expenses_manage',
        'expenses_approve',
        'reports_financial',
      ].includes(module);
    case 'Resident':
      return ['resident_portal'].includes(module);
    default:
      return false;
  }
}

/**
 * Generates an incremental formatted ID (e.g. INV-2026-0001, REC-2026-0001).
 */
export function generateNextCode(prefix: 'INV' | 'REC' | 'VOU' | 'REQ', count: number): string {
  const year = 2026;
  const numStr = String(count + 1).padStart(4, '0');
  return `${prefix}-${year}-${numStr}`;
}

export interface FundSummaryData {
  openingFundBalance: number;
  totalFundReceived: number;
  totalFundUtilized: number;
  availableFund: number;
  outstandingCollection: number;
}

export function summarizePaidExpenses(
  expenses: Array<{ Expense_Status?: unknown; Status?: unknown; Payment_Amount?: unknown; Payment_Date?: unknown }>,
  startDate?: string,
  endDate?: string
): { paidExpenses: typeof expenses; count: number; total: number } {
  const start = startDate ? toReportDateKey(startDate) : '';
  const end = endDate ? toReportDateKey(endDate) : '';
  const paidExpenses = (expenses || []).filter((e) => {
    if (!isPaidExpense(e)) return false;
    if (!start && !end) return true;
    const paymentDate = toReportDateKey(e.Payment_Date);
    if (!paymentDate) return false;
    if (start && paymentDate < start) return false;
    if (end && paymentDate > end) return false;
    return true;
  });
  const total = roundMoney(paidExpenses.reduce((sum, e) => sum + Math.max(0, toInvoiceAmount(e.Payment_Amount)), 0));
  return { paidExpenses, count: paidExpenses.length, total };
}

/**
 * Calculates Financial Year-wise Fund Summary:
 * 5. Opening Fund Balance (At beginning of FY)
 * 6. Total Fund Received (Financial Year wise - Confirmed receipts)
 * 7. Total Fund Utilized (Financial Year wise - Paid expenses)
 * 8. Available Fund (Financial Year wise: Opening + Received − Paid)
 * 9. Outstanding Collection (Financial Year wise)
 */
export function calculateFundSummary(params: {
  openingBalance: number;
  receipts: FundInflowRegister[];
  expenses: { Expense_Status: string; Status?: string; Payment_Amount: number | string; Payment_Date: string }[];
  invoices: { Outstanding_Amount: number | string; Billing_Date: string; Invoice_Status?: string }[];
  startDate?: string;
  endDate?: string;
}): FundSummaryData {
  const { openingBalance, receipts, expenses, invoices, startDate, endDate } = params;
  const start = startDate ? toReportDateKey(startDate) : '';
  const end = endDate ? toReportDateKey(endDate) : '';
  const normalizedOpening = roundMoney(toInvoiceAmount(openingBalance));

  // Filter confirmed receipts within FY if dates provided
  const fyReceipts = (receipts || []).filter((r) => {
    if (!isConfirmedReceipt(r as any)) return false;
    if (!start && !end) return true;
    const receivedDate = toReportDateKey(r.Date_Of_Received);
    if (!receivedDate) return false;
    if (start && receivedDate < start) return false;
    if (end && receivedDate > end) return false;
    return true;
  });
  const totalFundReceived = roundMoney(
    fyReceipts.reduce((sum, r) => sum + Math.max(0, toInvoiceAmount(r.Received_Amount)), 0)
  );

  // Filter paid expenses within FY
  const { total: totalFundUtilized } = summarizePaidExpenses(expenses, start, end);

  // Available Fund = Opening + Received - Paid
  const availableFund = roundMoney(normalizedOpening + totalFundReceived - totalFundUtilized);

  // Outstanding Collection within FY
  const fyInvoices = (invoices || []).filter((i) => {
    if (i.Invoice_Status && isExcludedInvoiceStatus(i.Invoice_Status)) return false;
    if (!start && !end) return true;
    const billingDate = toReportDateKey(i.Billing_Date);
    if (!billingDate) return false;
    if (start && billingDate < start) return false;
    if (end && billingDate > end) return false;
    return true;
  });
  const outstandingCollection = roundMoney(
    fyInvoices.reduce((sum, i) => sum + Math.max(0, toInvoiceAmount(i.Outstanding_Amount)), 0)
  );

  return {
    openingFundBalance: normalizedOpening,
    totalFundReceived,
    totalFundUtilized,
    availableFund,
    outstandingCollection,
  };
}
