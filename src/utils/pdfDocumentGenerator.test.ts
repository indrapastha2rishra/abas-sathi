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

test('generateInvoicePdfFile produces a valid single-page A4 binary PDF File with strict Owner Address, Email, and Mobile below Owner_Name', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-1',
      Invoice_Number: 'INV-2026-0001',
      Flat_Number: '101',
      OwnerID: 'OWNR-1',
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
    owners: [
      {
        OwnerID: 'OWNR-1',
        Owner_Name: 'Anirban Sen',
        Owner_Address: '14 Ballygunge Circular Road, Kolkata 700019',
        Email_ID: 'anirban@example.com',
        Mobile_No: '9830011223',
      } as any,
    ],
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
  assert.ok(text.includes('14 Ballygunge Circular Road'));
  assert.ok(text.includes('anirban@example.com'));
  assert.ok(text.includes('9830011223'));
  assert.ok(text.includes('Calculation Basis'));
  assert.ok(text.includes('Last Payment Date'));
  assert.ok(text.includes('Mode of Payment'));
  assert.ok(text.includes('Received Reference'));
  assert.ok(text.includes('No Outstanding Bills'));
  assert.ok(text.includes('Verified on:'));
  assert.ok(!text.includes('Meter Reading:'));
});

test('generateInvoicePdfFile includes Electricity meter reading, date, and units consumed for Electricity invoices', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-E1',
      Invoice_Number: 'INV-2026-0099',
      Flat_Number: 'A-101',
      Owner_Name: 'Kartick Das',
      Purpose: 'Electricity',
      Calculation_Method: 'Quantity × Rate',
      Invoice_Description: 'Electricity charges for May 2026',
      Billing_Date: '2026-05-31',
      Bill_Period_From: '2026-05-01',
      Bill_Period_To: '2026-05-31',
      Due_Date: '2026-06-30',
      Area_SqFt: 150,
      Quantity: 150,
      Unit_Of_Measure: 'Unit',
      Rate_Per_SqFt_Unit: 8.5,
      Charge_Amount: 1275,
      Net_Charge_Amount: 1275,
      Paid_Amount: 0,
      Outstanding_Amount: 1275,
      Invoice_Status: 'Unpaid',
      Electricity_Meter_Reading: 1400,
      Electricity_Meter_Reading_Date: '2026-05-31',
    },
    societyName: 'Greenwood Residency',
    previousMeterReading: 1250,
  });

  assert.ok(hasPdfHeader(result.bytes));
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Prev Reading: 1250'));
  assert.ok(text.includes('Meter Reading: 1400'));
  assert.ok(text.includes('Reading Date: 31-May-2026'));
  assert.ok(text.includes('Units Consumed: 150 Unit'));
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

test('generateReceiptPdfFile produces an A5 landscape PDF with 6-column allocations, QR code, creator sign-off, owner contact, and zero Property ID', () => {
  const result = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-100',
      Receipt_Number: 'RCT-2026-0100',
      Date_Of_Received: '2026-11-18',
      Flat_No: '202',
      PropertyID: 'PROP-202',
      Ownership_ID: 'OSH-202',
      OwnerID: 'OWN-202',
      Owner_Name: 'Suman Dutta',
      Received_Amount: 4250,
      Unallocated_Amount: 250,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI/998877',
      Receipt_Status: 'Confirmed',
      Created_By: 'USR-ACC1',
      Created_By_Name: 'Subrata Mukherjee',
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
        Created_By: 'USR-ACC1',
        Created_At: '2026-11-18',
      },
    ],
    invoices: [
      {
        InvoiceID: 'INV-10',
        Invoice_Number: 'INV-2026-0010',
        Bill_Period_From: '2026-10-01',
        Bill_Period_To: '2026-10-31',
        Purpose: 'Sinking Fund',
      } as any,
    ],
    owners: [
      {
        OwnerID: 'OWN-202',
        Owner_Name: 'Suman Dutta',
        Email_ID: 'suman@example.com',
        Mobile_No: '9831098310',
      } as any,
    ],
    societyName: 'Greenwood Residency',
    societyAddress: 'Kolkata 700001',
    societyRegistrationNo: 'S/REG/9988',
  });

  assert.equal(result.fileName, 'Money_Receipt_RCT-2026-0100.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.bytes.length > 500);
  assert.ok(hasPdfHeader(result.bytes));
  assert.equal(getPdfPageCount(result.bytes), 1);
  const text = decodePdfText(result.bytes);
  assert.ok(/\/MediaBox \[0 0 595\.2\d* 419\.5\d*\]/.test(text));
  // Task B.1: Billing Period & Purpose from matched Invoice_Register
  assert.ok(text.includes('Billing Period'));
  assert.ok(text.includes('01-Oct-2026 to 31-Oct-2026'));
  assert.ok(text.includes('Sinking Fund'));
  // Task C: Property ID completely absent
  assert.ok(!text.includes('Property ID'));
  assert.ok(!text.includes('PROP-202'));
  // Task E: Dynamic Society Registration No
  assert.ok(text.includes('Society Registration No.: S/REG/9988'));
  // Task G: Vector QR verification label
  assert.ok(text.includes('Scan to Verify'));
  // Task H: Received / Recorded By + creator name, never Authorized Signatory
  assert.ok(text.includes('Received / Recorded By'));
  assert.ok(text.includes('Subrata Mukherjee'));
  assert.ok(!text.includes('Authorized Signatory'));
  // Task I & J: Receipt Date, Received From, Owner Email, Mobile in statement box
  assert.ok(text.includes('Receipt Date: 18-Nov-2026'));
  assert.ok(text.includes('Received From: Suman Dutta'));
  assert.ok(text.includes('suman@example.com'));
  assert.ok(text.includes('9831098310'));
});

test('generateReceiptPdfFile omits (Ref: ...) and Society Registration No. line when blank', () => {
  const result = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-101',
      Receipt_Number: 'RCT-2026-0101',
      Date_Of_Received: '2026-11-19',
      Flat_No: '203',
      Owner_Name: 'Amit Das',
      Received_Amount: 1500,
      Received_Mode: 'Cash',
      Received_Reference: '',
      Receipt_Status: 'Confirmed',
    },
    societyName: 'Greenwood Residency',
    societyRegistrationNo: '',
  });

  const text = decodePdfText(result.bytes);
  assert.ok(!text.includes('Ref:'));
  assert.ok(!text.includes('Society Registration No.:'));
  assert.ok(text.includes('via Cash.'));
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
