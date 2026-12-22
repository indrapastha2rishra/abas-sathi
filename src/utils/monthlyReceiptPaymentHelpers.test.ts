import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildMonthlyPaymentStatementRows,
  buildMonthlyReceiptStatementRows,
  formatMonthlyPaymentDescription,
  formatMonthlyReceiptDescription,
  formatMonthlyReceiptOwnerFlat,
} from './monthlyReceiptPaymentHelpers';
import { computeYearlyReceiptPaymentSummary } from './dashboardHelpers';
import { MonthlyReceiptPaymentPrintModal } from '../components/modals/MonthlyReceiptPaymentPrintModal';

test('buildMonthlyReceiptStatementRows maps Owner Name, Flat No, Date_Of_Received, Purpose (never Bill Period), Received_Amount, and Received_Mode', () => {
  const rows = buildMonthlyReceiptStatementRows({
    receipts: [
      {
        Transaction_ID: 'TXN-1',
        Receipt_Number: 'RCT-2026-0001',
        Owner_Name: 'Anirban Sen',
        Flat_No: 'A-101',
        Date_Of_Received: '2026-11-12',
        Received_Amount: 3000,
        Received_Mode: 'UPI',
        Unallocated_Amount: 0,
      },
      {
        Transaction_ID: 'TXN-2',
        Receipt_Number: 'RCT-2026-0002',
        Owner_Name: 'Riya Das',
        Flat_No: 'B-202',
        Date_Of_Received: '2026-11-18',
        Received_Amount: 1500,
        Received_Mode: 'NEFT',
        Unallocated_Amount: 1500,
      },
    ],
    billAllocations: [
      {
        Allocation_ID: 'ALC-1',
        Transaction_ID: 'TXN-1',
        InvoiceID: 'INV-1',
        Invoice_Number: 'SO001/MNT/26-27/0001',
        Allocated_Amount: 3000,
      } as any,
    ],
    invoices: [
      {
        InvoiceID: 'INV-1',
        Invoice_Number: 'SO001/MNT/26-27/0001',
        Purpose: 'Maintenance',
        Bill_Period_From: '2026-11-01',
        Bill_Period_To: '2026-11-30',
      } as any,
    ],
  });

  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    transactionId: 'TXN-1',
    receiptNumber: 'RCT-2026-0001',
    ownerName: 'Anirban Sen',
    flatNo: 'A-101',
    dateOfReceived: '2026-11-12',
    purpose: 'Maintenance',
    receivedAmount: 3000,
    receivedMode: 'UPI',
  });
  assert.equal(rows[1].purpose, 'Advance Receipt');
  assert.equal(formatMonthlyReceiptOwnerFlat(rows[0]), 'Anirban Sen – Flat A-101');
  assert.equal(
    formatMonthlyReceiptDescription(rows[0]),
    '12-Nov-2026 | Maintenance | UPI'
  );
  assert.ok(!formatMonthlyReceiptDescription(rows[0]).includes('01-Nov-2026 to 30-Nov-2026'));
});

test('buildMonthlyPaymentStatementRows maps Expense_Category, Payment_Date, Payee_Name, Particulars, Payment_Amount, and Payment_Mode', () => {
  const rows = buildMonthlyPaymentStatementRows([
    {
      Expense_ID: 'EXP-1',
      Voucher_No: 'VOU-2026-0001',
      Expense_Category: 'Security',
      Payment_Date: '2026-11-10',
      Payee_Name: 'Apex Guard Services',
      Particulars: 'November 2026 Guard Wages',
      Payment_Amount: 18500,
      Payment_Mode: 'NEFT',
    },
  ]);

  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    expenseId: 'EXP-1',
    voucherNo: 'VOU-2026-0001',
    expenseCategory: 'Security',
    paymentDate: '2026-11-10',
    payeeName: 'Apex Guard Services',
    particulars: 'November 2026 Guard Wages',
    paymentAmount: 18500,
    paymentMode: 'NEFT',
  });
  assert.equal(
    formatMonthlyPaymentDescription(rows[0]),
    '10-Nov-2026 | Apex Guard Services | November 2026 Guard Wages | NEFT'
  );
});

test('computeYearlyReceiptPaymentSummary enforces FY boundaries, cash-flow statuses, chronological order, and T-account balance', () => {
  const summary = computeYearlyReceiptPaymentSummary({
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    openingFYBalance: 100000,
    receipts: [
      { Transaction_ID: 'R-PREV', Date_Of_Received: '2026-03-31', Received_Amount: 5000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'R-END', Receipt_Number: 'RCT-002', Date_Of_Received: '2027-03-31', Received_Amount: 2500, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'R-START', Receipt_Number: 'RCT-001', Date_Of_Received: '2026-04-01', Received_Amount: 4000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'R-PEND', Date_Of_Received: '2026-08-15', Received_Amount: 9000, Receipt_Status: 'Pending' } as any,
      { Transaction_ID: 'R-NEXT', Date_Of_Received: '2027-04-01', Received_Amount: 3000, Receipt_Status: 'Confirmed' } as any,
    ],
    expenses: [
      { Expense_ID: 'E-PREV', Payment_Date: '2026-03-31', Payment_Amount: 1000, Expense_Status: 'Paid' } as any,
      { Expense_ID: 'E-END', Voucher_No: 'V-002', Payment_Date: '2027-03-31', Payment_Amount: 1500, Expense_Status: 'Paid' } as any,
      { Expense_ID: 'E-START', Voucher_No: 'V-001', Payment_Date: '2026-04-01', Payment_Amount: 2000, Expense_Status: 'Paid' } as any,
      { Expense_ID: 'E-UNPAID', Payment_Date: '2026-09-10', Payment_Amount: 7000, Expense_Status: 'Pending' } as any,
      { Expense_ID: 'E-NEXT', Payment_Date: '2027-04-01', Payment_Amount: 500, Expense_Status: 'Paid' } as any,
    ],
  });

  assert.deepEqual(
    summary.fyReceipts.map((r) => r.Transaction_ID),
    ['R-START', 'R-END']
  );
  assert.deepEqual(
    summary.fyExpenses.map((e) => e.Expense_ID),
    ['E-START', 'E-END']
  );
  assert.equal(summary.openingFYBalance, 100000);
  assert.equal(summary.totalFYInflow, 6500);
  assert.equal(summary.totalFYOutflow, 3500);
  assert.equal(summary.closingFYBalance, 103000);
  assert.equal(
    summary.openingFYBalance + summary.totalFYInflow,
    summary.totalFYOutflow + summary.closingFYBalance
  );
});

test('MonthlyReceiptPaymentPrintModal renders Yearly Receipt and Payment Statement when configured with Yearly props', () => {
  const html = renderToStaticMarkup(
    React.createElement(MonthlyReceiptPaymentPrintModal, {
      isOpen: true,
      onClose: () => undefined,
      societyName: 'Greenwood Residency',
      periodLabel: '01-Apr-2026 to 31-Mar-2027',
      openingBalance: 100000,
      openingSource: 'Fund Balance Register',
      totalReceipts: 6500,
      totalPayments: 3500,
      closingBalance: 103000,
      receiptRows: [
        {
          transactionId: 'R-1',
          receiptNumber: 'RCT-001',
          ownerName: 'Anirban Sen',
          flatNo: 'A-101',
          dateOfReceived: '2026-04-01',
          purpose: 'Maintenance',
          receivedAmount: 6500,
          receivedMode: 'UPI',
        },
      ],
      paymentRows: [
        {
          expenseId: 'E-1',
          voucherNo: 'V-001',
          expenseCategory: 'Security',
          paymentDate: '2026-04-01',
          payeeName: 'Apex Guards',
          particulars: 'Annual retainer',
          paymentAmount: 3500,
          paymentMode: 'NEFT',
        },
      ],
      printedDate: '2027-03-31',
      statementTitle: 'Yearly Receipt and Payment Statement',
      badgeLabel: 'YEARLY RECEIPT AND PAYMENT STATEMENT',
      verificationLabel: 'End-of-Year Verification & Authorisation',
      fileNamePrefix: 'Yearly_Receipt_Payment_Statement_FY_2026-27',
      testIdPrefix: 'yearly-statement',
    })
  );

  assert.ok(html.includes('data-testid="yearly-statement-print-modal"'));
  assert.ok(html.includes('data-testid="yearly-statement-taccount"'));
  assert.ok(html.includes('YEARLY RECEIPT AND PAYMENT STATEMENT'));
  assert.ok(html.includes('End-of-Year Verification &amp; Authorisation'));
  assert.ok(html.includes('01-Apr-2026 to 31-Mar-2027'));
  assert.ok(html.includes('Anirban Sen – Flat A-101'));
  assert.ok(html.includes('Apex Guards'));
});

