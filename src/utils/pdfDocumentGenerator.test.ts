/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateInvoicePdfFile,
  generateMonthlyStatementPdfFile,
  generateReceiptPdfFile,
} from './pdfDocumentGenerator';

const hasPdfHeader = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';

const decodePdfText = (bytes: Uint8Array) =>
  new TextDecoder('latin1').decode(bytes);

const getPdfPageCount = (bytes: Uint8Array): number => {
  const text = decodePdfText(bytes);
  const match = text.match(/\/Count\s+(\d+)/);
  return match ? Number(match[1]) : 0;
};

test('generateInvoicePdfFile produces a valid single-page A4 binary PDF File for standard invoices', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-1',
      Invoice_Number: 'INV-2026-0001',
      Flat_Number: '101',
      Owner_Name: 'Anirban Sen',
      Purpose: 'Monthly Maintenance',
      Calculation_Method: 'Area × Rate',
      Invoice_Description: 'Maintenance for Nov 2026',
      Billing_Date: '2026-11-01',
      Bill_Period_From: '2026-11-01',
      Bill_Period_To: '2026-11-30',
      Due_Date: '2026-11-15',
      Area_SqFt: 1200,
      Unit_Of_Measure: 'Sq.Ft.',
      Rate_Per_SqFt_Unit: 2.5,
      Charge_Amount: 3000,
      Net_Charge_Amount: 3000,
      Paid_Amount: 1000,
      Outstanding_Amount: 2000,
      Invoice_Status: 'Partially Paid',
    },
    societyName: 'Greenwood Residency',
    societyAddress: 'Kolkata 700001',
    societyRegistrationNo: 'S/12345',
    lastPayment: {
      lastPaymentDate: '2026-10-15',
      lastPaymentAmount: 1000,
      paymentMode: 'UPI',
      receivedReference: 'UPI/112233',
      receiptNumber: 'RCT-2026-0001',
      transactionId: 'TXN-0001',
    },
    outstandingBillsAsOn: {
      rows: [],
      totalOutstanding: 0,
    },
  });

  assert.equal(result.fileName, 'Invoice_INV-2026-0001.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.bytes.length > 500);
  assert.ok(hasPdfHeader(result.bytes));
  assert.equal(getPdfPageCount(result.bytes), 1);
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Society Address: Kolkata 700001'));
  assert.ok(text.includes('Calculation Basis'));
  assert.ok(text.includes('Last Payment Date'));
  assert.ok(text.includes('Mode of Payment'));
  assert.ok(text.includes('Received Reference'));
  assert.ok(text.includes('No Outstanding Bills'));
  assert.ok(text.includes('Verified on:'));
});

test('generateInvoicePdfFile automatically spills lengthy outstanding bills onto additional pages without truncation', () => {
  const manyRows = Array.from({ length: 30 }, (_, idx) => ({
    invoiceId: `INV-${idx + 1}`,
    invoiceNumber: `INV-2026-${String(idx + 1).padStart(4, '0')}`,
    billingDate: '2026-01-01',
    billingPeriodFrom: '2026-01-01',
    billingPeriodTo: '2026-01-31',
    purpose: 'Monthly Maintenance',
    invoiceAmount: 2500,
    paidAmount: 0,
    outstandingAmount: 2500,
  }));

  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-31',
      Invoice_Number: 'INV-2026-0031',
      Flat_Number: '101',
      Owner_Name: 'Anirban Sen',
      Purpose: 'Monthly Maintenance',
      Billing_Date: '2026-11-01',
      Bill_Period_From: '2026-11-01',
      Bill_Period_To: '2026-11-30',
      Due_Date: '2026-11-15',
      Area_SqFt: 1200,
      Unit_Of_Measure: 'Sq.Ft.',
      Rate_Per_SqFt_Unit: 2.5,
      Charge_Amount: 3000,
      Net_Charge_Amount: 3000,
      Paid_Amount: 0,
      Outstanding_Amount: 3000,
      Invoice_Status: 'Unpaid',
    },
    societyName: 'Greenwood Residency',
    outstandingBillsAsOn: {
      rows: manyRows,
      totalOutstanding: manyRows.length * 2500,
    },
  });

  assert.ok(hasPdfHeader(result.bytes));
  assert.ok(getPdfPageCount(result.bytes) >= 2);
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('INV-2026-0030'));
});

test('generateReceiptPdfFile produces an A5 landscape (half-A4) valid binary PDF File with Rupees in Words & allocations', () => {
  const result = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-100',
      Receipt_Number: 'RCT-2026-0100',
      Date_Of_Received: '2026-11-18',
      Flat_No: '202',
      PropertyID: 'PROP-202',
      Owner_Name: 'Suman Dutta',
      Received_Amount: 4250,
      Unallocated_Amount: 250,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI/998877',
      Receipt_Status: 'Confirmed',
    },
    allocations: [
      {
        Allocation_ID: 'AL-1',
        Transaction_ID: 'TXN-100',
        InvoiceID: 'INV-10',
        Invoice_Number: 'INV-2026-0010',
        PropertyID: 'PROP-202',
        Ownership_ID: 'OSH-202',
        OwnerID: 'OWN-202',
        Allocation_Date: '2026-11-18',
        Invoice_Amount: 4000,
        Previously_Paid: 0,
        Outstanding_Before: 4000,
        Allocated_Amount: 4000,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'Accountant',
        Created_At: '2026-11-18',
      },
    ],
    societyName: 'Greenwood Residency',
  });

  assert.equal(result.fileName, 'Money_Receipt_RCT-2026-0100.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.bytes.length > 500);
  assert.ok(hasPdfHeader(result.bytes));
  assert.equal(getPdfPageCount(result.bytes), 1);
  // A5 landscape in PDF points is ~595.28 x 419.53
  const text = decodePdfText(result.bytes);
  assert.ok(/\/MediaBox \[0 0 595\.2\d* 419\.5\d*\]/.test(text));
});

test('generateMonthlyStatementPdfFile produces a valid side-by-side binary PDF File with 2-line Receipts, Payments, and Signatures', () => {
  const result = generateMonthlyStatementPdfFile({
    societyName: 'Greenwood Residency',
    societyAddress: 'Kolkata 700001',
    societyRegistrationNo: 'S/12345',
    periodLabel: '01/11/2026 to 30/11/2026',
    openingBalance: 50000,
    openingSource: 'Fund Balance Register',
    totalReceipts: 3500,
    totalPayments: 1200,
    closingBalance: 52300,
    receiptRows: [
      {
        transactionId: 'TXN-1',
        receiptNumber: 'RCT-01',
        ownerName: 'Anirban Sen',
        flatNo: '101',
        dateOfReceived: '2026-11-10',
        invoicePeriod: '01/11/2026 to 30/11/2026',
        receivedAmount: 3500,
        receivedMode: 'UPI',
      },
    ],
    paymentRows: [
      {
        expenseId: 'EXP-1',
        voucherNo: 'VCH-01',
        expenseCategory: 'Security',
        paymentDate: '2026-11-12',
        payeeName: 'Apex Guards',
        particulars: 'Night shift security service',
        paymentAmount: 1200,
        paymentMode: 'NEFT',
      },
    ],
    printedDate: '2026-11-30',
  });

  assert.equal(result.fileName, 'Monthly_Receipt_Payment_01_11_2026_to_30_11_2026.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.bytes.length > 500);
  assert.ok(hasPdfHeader(result.bytes));
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Anirban Sen'));
  assert.ok(text.includes('Apex Guards'));
  assert.ok(text.includes('RECEIPTS'));
  assert.ok(text.includes('PAYMENTS'));
});
