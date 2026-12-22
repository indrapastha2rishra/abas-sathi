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

test('generateInvoicePdfFile prints approver name above Honorary Treasurer without "Approved by:" label', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-APR-1',
      Invoice_Number: 'INV-2026-0777',
      Flat_Number: '101',
      Owner_Name: 'Anirban Sen',
      Purpose: 'Monthly Maintenance',
      Billing_Date: '2026-11-01',
      Bill_Period_From: '2026-11-01',
      Bill_Period_To: '2026-11-30',
      Due_Date: '2026-11-15',
      Net_Charge_Amount: 3000,
      Approved_By: 'USR-TR1',
      Approved_By_Name: 'Debashis Chatterjee',
    },
    societyName: 'Greenwood Residency',
  });
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Debashis Chatterjee'));
  assert.ok(!text.includes('Approved by:'));
  assert.ok(text.includes('Honorary Treasurer'));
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

test('generateReceiptPdfFile produces an A5 landscape PDF with Outstanding Before column, Honorary Treasurer sign-off, zero QR, owner contact, and zero Property ID', () => {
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
        Invoice_Number: 'SO001/MNT/26-27/0010',
        PropertyID: 'PROP-202',
        Ownership_ID: 'OSH-202',
        OwnerID: 'OWN-202',
        Allocation_Date: '2026-11-18',
        Invoice_Amount: 4000,
        Previously_Paid: 0,
        Outstanding_Before: 3500,
        Allocated_Amount: 3500,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-ACC1',
        Created_At: '2026-11-18',
      },
    ],
    invoices: [
      {
        InvoiceID: 'INV-10',
        Invoice_Number: 'SO001/MNT/26-27/0010',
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
  // Billing Period, Purpose, and Outstanding Before column
  assert.ok(text.includes('Billing Period'));
  assert.ok(text.includes('01-Oct-2026 to 31-Oct-2026'));
  assert.ok(text.includes('Sinking Fund'));
  assert.ok(text.includes('Outstanding Before'));
  assert.ok(text.includes('3,500.00'));
  assert.ok(!text.includes('4,000.00'));
  // Property ID completely absent
  assert.ok(!text.includes('Property ID'));
  assert.ok(!text.includes('PROP-202'));
  // Dynamic Society Registration No
  assert.ok(text.includes('Society Registration No.: S/REG/9988'));
  // QR verification removed from Money Receipt
  assert.ok(!text.includes('Scan to Verify'));
  assert.ok(!text.includes('verifyReceipt=1'));
  // Honorary Treasurer + Society Name footer (never creator name)
  assert.ok(text.includes('Honorary Treasurer'));
  assert.ok(text.includes('Greenwood Residency'));
  assert.ok(!text.includes('Subrata Mukherjee'));
  assert.ok(!text.includes('Received / Recorded By'));
  assert.ok(!text.includes('Authorized Signatory'));
  // Receipt Date, Received From, Owner Email, Mobile in statement box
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

test('generateReceiptPdfFile prints approver name above Honorary Treasurer without "Approved by:" label and resolves Bank_Name', () => {
  const result = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-APR-1',
      Receipt_Number: 'RCT-2026-0888',
      Date_Of_Received: '2026-11-20',
      Flat_No: '204',
      Owner_Name: 'Rina Sen',
      Received_Amount: 2500,
      Received_Mode: 'NEFT',
      Received_Reference: 'NEFT/7788',
      Bank_Account: 'BANK-SBI-01',
      Receipt_Status: 'Confirmed',
      Approved_By: 'USR-ADM1',
      Approved_By_Name: 'Pradip Kumar Das',
    },
    bankAccounts: [
      {
        BankAccount_ID: 'BANK-SBI-01',
        Bank_Name: 'State Bank of India',
      } as any,
    ],
    societyName: 'Greenwood Residency',
  });
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Pradip Kumar Das'));
  assert.ok(!text.includes('Approved by:'));
  assert.ok(text.includes('Honorary Treasurer'));
  assert.ok(text.includes('Bank: State Bank of India'));
  assert.ok(!text.includes('BANK-SBI-01'));
});

test('generateMonthlyStatementPdfFile produces a valid side-by-side binary PDF File with 2-line Receipts using Purpose, Payments, and Signatures', () => {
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
        purpose: 'Maintenance',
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

  assert.equal(result.fileName, 'Monthly_Receipt_Payment_Statement_01_11_2026_to_30_11_2026.pdf');
  assert.equal(result.blob.type, 'application/pdf');
  assert.ok(result.bytes.length > 500);
  assert.ok(hasPdfHeader(result.bytes));
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('MONTHLY RECEIPT AND PAYMENT STATEMENT'));
  assert.ok(text.includes('Anirban Sen - Flat 101'));
  assert.ok(text.includes('10-Nov-2026 | Maintenance | UPI'));
  assert.ok(text.includes('Apex Guards'));
  assert.ok(text.includes('RECEIPTS'));
  assert.ok(text.includes('PAYMENTS'));
});

test('generateMonthlyStatementPdfFile supports Yearly Receipt and Payment Statement overrides', () => {
  const result = generateMonthlyStatementPdfFile({
    societyName: 'Greenwood Residency',
    periodLabel: '01-Apr-2026 to 31-Mar-2027',
    openingBalance: 100000,
    openingSource: 'Fund Balance Register',
    totalReceipts: 6500,
    totalPayments: 3500,
    closingBalance: 103000,
    receiptRows: [
      {
        transactionId: 'TXN-Y1',
        receiptNumber: 'RCT-Y01',
        ownerName: 'Anirban Sen',
        flatNo: '101',
        dateOfReceived: '2026-04-01',
        purpose: 'Maintenance',
        receivedAmount: 6500,
        receivedMode: 'UPI',
      },
    ],
    paymentRows: [
      {
        expenseId: 'EXP-Y1',
        voucherNo: 'VCH-Y01',
        expenseCategory: 'Security',
        paymentDate: '2026-04-01',
        payeeName: 'Apex Guards',
        particulars: 'Annual security contract',
        paymentAmount: 3500,
        paymentMode: 'NEFT',
      },
    ],
    printedDate: '2027-03-31',
    statementTitle: 'YEARLY RECEIPT AND PAYMENT STATEMENT',
    verificationTitle: 'END-OF-YEAR VERIFICATION & AUTHORISATION',
    fileNamePrefix: 'Yearly_Receipt_Payment_Statement_FY_2026-27',
  });

  assert.equal(
    result.fileName,
    'Yearly_Receipt_Payment_Statement_FY_2026-27_01-Apr-2026_to_31-Mar-2027.pdf'
  );
  assert.ok(hasPdfHeader(result.bytes));
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('YEARLY RECEIPT AND PAYMENT STATEMENT'));
  assert.ok(text.includes('END-OF-YEAR VERIFICATION & AUTHORISATION'));
  assert.ok(!text.includes('MONTHLY RECEIPT AND PAYMENT STATEMENT'));
  assert.ok(!text.includes('END-OF-MONTH VERIFICATION'));
});

test('generateInvoicePdfFile handles negative round-off Discount_Amount cleanly', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-RO-1',
      Invoice_Number: 'SO001/MNT/26-27/0055',
      Flat_Number: '302',
      Owner_Name: 'Rina Sen',
      Purpose: 'Maintenance',
      Billing_Date: '2026-05-01',
      Bill_Period_From: '2026-05-01',
      Bill_Period_To: '2026-05-31',
      Due_Date: '2026-05-15',
      Area_SqFt: 1250.75,
      Unit_Of_Measure: 'Sq.Ft.',
      Rate_Per_SqFt_Unit: 1,
      Charge_Amount: 1250.75,
      Discount_Amount: -0.25,
      Net_Charge_Amount: 1251,
      Paid_Amount: 0,
      Outstanding_Amount: 1251,
      Invoice_Status: 'Unpaid',
    },
    societyName: 'Greenwood Residency',
  });
  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Discount / Round-Off Adj.'));
  assert.ok(text.includes('+Rs. 0.25'));
});

test('generateInvoicePdfFile renders full Outstanding Bills Invoice Numbers on a single line without wrapping trailing digits', () => {
  const result = generateInvoicePdfFile({
    invoice: {
      InvoiceID: 'INV-17',
      Invoice_Number: 'SO001/MNT/2026-27/0141',
      Flat_Number: '101',
      Owner_Name: 'Kartick Das',
      Purpose: 'Maintenance',
      Billing_Date: '2026-11-30',
      Bill_Period_From: '2026-11-01',
      Bill_Period_To: '2026-11-30',
      Due_Date: '2026-12-10',
      Area_SqFt: 494,
      Unit_Of_Measure: 'Sq.Ft.',
      Rate_Per_SqFt_Unit: 0.5,
      Charge_Amount: 247,
      Net_Charge_Amount: 247,
      Paid_Amount: 0,
      Outstanding_Amount: 247,
      Invoice_Status: 'Unpaid',
    },
    societyName: 'Indra Prastha-II',
    outstandingBillsAsOn: {
      rows: [
        {
          invoiceId: 'INV-1',
          invoiceNumber: 'SO001/MNT/2025-26/0061',
          billingDate: '2025-07-31',
          billingPeriodFrom: '2025-07-01',
          billingPeriodTo: '2025-07-31',
          purpose: 'Maintenance',
          invoiceAmount: 247,
          paidAmount: 11,
          outstandingAmount: 236,
        },
        {
          invoiceId: 'INV-2',
          invoiceNumber: 'SO001/MNT/2025-26/0081',
          billingDate: '2025-08-31',
          billingPeriodFrom: '2025-08-01',
          billingPeriodTo: '2025-08-31',
          purpose: 'Maintenance',
          invoiceAmount: 247,
          paidAmount: 0,
          outstandingAmount: 247,
        },
        {
          invoiceId: 'INV-17',
          invoiceNumber: 'SO001/MNT/2026-27/0141',
          billingDate: '2026-11-30',
          billingPeriodFrom: '2026-11-01',
          billingPeriodTo: '2026-11-30',
          purpose: 'Maintenance',
          invoiceAmount: 247,
          paidAmount: 0,
          outstandingAmount: 247,
        },
        {
          invoiceId: 'INV-18',
          invoiceNumber: 'SO001/MAINT/2026-27/00001',
          billingDate: '2026-12-31',
          billingPeriodFrom: '2026-12-01',
          billingPeriodTo: '2026-12-31',
          purpose: 'Special Maintenance',
          invoiceAmount: 500,
          paidAmount: 0,
          outstandingAmount: 500,
        },
      ],
      totalOutstanding: 1230,
    },
  });

  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('(SO001/MNT/2025-26/0061) Tj'));
  assert.ok(text.includes('(SO001/MNT/2025-26/0081) Tj'));
  assert.ok(text.includes('(SO001/MAINT/2026-27/00001) Tj'));
  // Header + Outstanding Bills table should both contain the full unbroken string
  const matches0141 = text.match(/\(SO001\/MNT\/2026-27\/0141\) Tj/g) || [];
  assert.equal(matches0141.length, 2);
  assert.ok(!text.includes('(SO001/MNT/2025-26/006) Tj'));
  assert.ok(!text.includes('(SO001/MNT/2025-26/008) Tj'));
  assert.ok(!text.includes('(SO001/MNT/2026-27/014) Tj'));
});

test('generateReceiptPdfFile prints Transaction ID, Total Allocated Amount, hides Bank for Resident/Committee, and blocks non-Confirmed receipts', () => {
  const result = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-901',
      Receipt_Number: 'RCT-2026-0901',
      Date_Of_Received: '2026-11-22',
      Flat_No: '301',
      Owner_Name: 'Ananya Roy',
      Received_Amount: 3000,
      Received_Mode: 'NEFT',
      Received_Reference: 'NEFT-901',
      Bank_Account: 'BANK-SBI-01',
      Receipt_Status: 'Confirmed',
    },
    allocations: [
      {
        Allocation_ID: 'AL-901A',
        Transaction_ID: 'TXN-901',
        InvoiceID: 'INV-901A',
        Invoice_Number: 'INV-2026-0901',
        PropertyID: 'PROP-301',
        Ownership_ID: 'OSH-301',
        OwnerID: 'OWN-301',
        Allocation_Date: '2026-11-22',
        Invoice_Amount: 2000,
        Previously_Paid: 0,
        Outstanding_Before: 2000,
        Allocated_Amount: 2000,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-11-22',
      },
    ],
    bankAccounts: [
      {
        BankAccount_ID: 'BANK-SBI-01',
        Bank_Name: 'State Bank of India',
      } as any,
    ],
    includeBankDetails: false,
    societyName: 'Greenwood Residency',
  });

  const text = decodePdfText(result.bytes);
  assert.ok(text.includes('Transaction ID: TXN-901'));
  assert.ok(text.includes('Total Allocated Amount'));
  assert.ok(text.includes('2,000.00'));
  assert.ok(text.includes('Unallocated Advance Balance'));
  assert.ok(text.includes('Rs. 1,000.00'));
  assert.ok(!text.includes('Bank: State Bank of India'));

  for (const blockedStatus of ['Pending Verification', 'Draft', 'Cancelled', 'Rejected'] as const) {
    assert.throws(() =>
      generateReceiptPdfFile({
        receipt: {
          Transaction_ID: 'TXN-BLK',
          Receipt_Number: 'RCT-2026-0999',
          Date_Of_Received: '2026-11-22',
          Flat_No: '301',
          Owner_Name: 'Ananya Roy',
          Received_Amount: 1000,
          Received_Mode: 'UPI',
          Receipt_Status: blockedStatus,
        },
        societyName: 'Greenwood Residency',
      })
    );
  }

  assert.throws(() =>
    generateReceiptPdfFile({
      receipt: {
        Transaction_ID: 'TXN-NO-RCT',
        Receipt_Number: '',
        Date_Of_Received: '2026-11-22',
        Flat_No: '301',
        Owner_Name: 'Ananya Roy',
        Received_Amount: 1000,
        Received_Mode: 'UPI',
        Receipt_Status: 'Confirmed',
      },
      societyName: 'Greenwood Residency',
    })
  );
});

test('generateReceiptPdfFile renders society contact details, Rs. 0.00 unallocated bar when fully allocated, zero-allocation advance text, and multi-page overflow', () => {
  const fullyAllocated = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-FULL',
      Receipt_Number: 'RCT-2026-0777',
      Date_Of_Received: '2026-11-25',
      Flat_No: '401',
      Owner_Name: 'Ramesh Sen',
      Received_Amount: 2000,
      Unallocated_Amount: 0,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI-777',
      Receipt_Status: 'Confirmed',
    },
    allocations: [
      {
        Allocation_ID: 'AL-F1',
        Transaction_ID: 'TXN-FULL',
        InvoiceID: 'INV-F1',
        Invoice_Number: 'INV-2026-0777',
        PropertyID: 'PROP-401',
        Ownership_ID: 'OSH-401',
        OwnerID: 'OWN-401',
        Allocation_Date: '2026-11-25',
        Invoice_Amount: 2000,
        Previously_Paid: 0,
        Outstanding_Before: 2000,
        Allocated_Amount: 2000,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-11-25',
      },
    ],
    societyName: 'Greenwood Residency',
    societyAddress: '12 Park Street, Kolkata',
    societyPhone: '+91-9830000000',
    societyEmail: 'office@greenwood.org',
  });
  const fullText = decodePdfText(fullyAllocated.bytes);
  assert.ok(fullText.includes('Tel: +91-9830000000'));
  assert.ok(fullText.includes('Email: office@greenwood.org'));
  assert.ok(fullText.includes('Unallocated Advance Balance:'));
  assert.ok(fullText.includes('Rs. 0.00'));
  assert.equal(getPdfPageCount(fullyAllocated.bytes), 1);

  const advanceOnly = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-ADV0',
      Receipt_Number: 'RCT-2026-0778',
      Date_Of_Received: '2026-11-26',
      Flat_No: '401',
      Owner_Name: 'Ramesh Sen',
      Received_Amount: 5000,
      Unallocated_Amount: 5000,
      Received_Mode: 'IMPS',
      Receipt_Status: 'Confirmed',
    },
    allocations: [],
    societyName: 'Greenwood Residency',
  });
  const advText = decodePdfText(advanceOnly.bytes);
  assert.ok(advText.includes('No invoices allocated yet.'));
  assert.ok(advText.includes('Rs. 5,000.00'));

  const manyAllocations = Array.from({ length: 22 }, (_, i) => ({
    Allocation_ID: `AL-M-${i + 1}`,
    Transaction_ID: 'TXN-MULTI',
    InvoiceID: `INV-M-${i + 1}`,
    Invoice_Number: `INV-2026-${String(i + 1).padStart(4, '0')}`,
    PropertyID: 'PROP-401',
    Ownership_ID: 'OSH-401',
    OwnerID: 'OWN-401',
    Allocation_Date: '2026-11-27',
    Invoice_Amount: 500,
    Previously_Paid: 0,
    Outstanding_Before: 500,
    Allocated_Amount: 500,
    Outstanding_After: 0,
    Remarks: '',
    Created_By: 'USR-1',
    Created_At: '2026-11-27',
  }));
  const multiPage = generateReceiptPdfFile({
    receipt: {
      Transaction_ID: 'TXN-MULTI',
      Receipt_Number: 'RCT-2026-0779',
      Date_Of_Received: '2026-11-27',
      Flat_No: '401',
      Owner_Name: 'Ramesh Sen',
      Received_Amount: 11000,
      Unallocated_Amount: 0,
      Received_Mode: 'NEFT',
      Receipt_Status: 'Confirmed',
    },
    allocations: manyAllocations,
    societyName: 'Greenwood Residency',
  });
  assert.ok(getPdfPageCount(multiPage.bytes) >= 2);
  assert.ok(decodePdfText(multiPage.bytes).includes('INV-2026-0022'));
});




