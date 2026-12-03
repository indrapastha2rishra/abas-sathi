import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyPaymentStatementRows,
  buildMonthlyReceiptStatementRows,
  formatMonthlyPaymentDescription,
  formatMonthlyReceiptDescription,
  formatMonthlyReceiptOwnerFlat,
} from './monthlyReceiptPaymentHelpers';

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
