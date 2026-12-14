/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
} from '../types/database';
import {
  filterLinkedBillAllocations,
  filterLinkedPaymentHistory,
  linkBillAllocationsWithReceipts,
  linkPaymentHistoryWithAllocations,
} from './paymentHistoryLinker';

const properties: PropertyMaster[] = [
  {
    PropertyID: 'PROP-101',
    Flat_No: '101',
    Block_Tower: 'Tower A',
    Floor_No: 1,
    Property_Type: '3BHK',
    Carpet_Area: 1000,
    Allocated_Common_Area: 100,
    Structural_Area: 1100,
    Super_Built_up_Area: 1250,
    Occupancy_Status: 'Self Occupied',
    Property_Status: 'Active',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-01-01',
  },
];

const owners: OwnerMaster[] = [
  {
    OwnerID: 'OWNR-1',
    Owner_Name: 'Kartick Das',
    Mobile_No: '9876543210',
    Email_ID: 'kartick@example.com',
    Emergency_Contact: '',
    Owner_Address: '',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-01-01',
  },
];

const ownerships: OwnershipHistory[] = [
  {
    Ownership_ID: 'OSH-001',
    PropertyID: 'PROP-101',
    OwnerID: 'OWNR-1',
    Ownership_Start_Date: '2025-04-01',
    Ownership_End_Date: null,
    Ownership_Type: 'Sole',
    Ownership_Share: 100,
    Deed_No: 'DEED-101',
    Municipality_Assessee_No: '',
    Municipality_Holding_No: '',
    Khatian: '',
    JL_No: '',
    Owner_Document: '',
    Ownership_Status: 'Current',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2025-04-01',
  },
];

const invoices: InvoiceRegister[] = [
  {
    InvoiceID: 'INV-1',
    Invoice_Number: 'INV-2026-001',
    Billing_Date: '2026-04-01',
    Bill_Period_From: '2026-04-01',
    Bill_Period_To: '2026-04-30',
    Due_Date: '2026-04-15',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_Number: '101',
    Owner_Name: 'Kartick Das',
    RateID: 'RATE-1',
    Rate_Per_SqFt_Unit: 1500,
    Area_Basis: 'None',
    Area_SqFt: 0,
    Purpose: 'Monthly Maintenance',
    Quantity: 1,
    Unit_Of_Measure: 'Month',
    Charge_Amount: 1500,
    Late_Fee: 0,
    Discount_Amount: 0,
    Adjustment_Amount: 0,
    Net_Charge_Amount: 1500,
    Paid_Amount: 1500,
    Outstanding_Amount: 0,
    Calculation_Method: 'Fixed Amount',
    Invoice_Description: 'Apr 2026 Maintenance',
    Remarks: '',
    File_Reference: '',
    Invoice_Status: 'Paid',
    Created_By: 'USR001',
    Created_At: '2026-04-01',
    Approved_By: 'USR001',
    Approved_At: '2026-04-01',
    Cancelled_At: null,
    Cancelled_By: null,
    Cancellation_Reason: null,
    Rate_Effective_Date: '2026-04-01',
  },
  {
    InvoiceID: 'INV-2',
    Invoice_Number: 'INV-2026-002',
    Billing_Date: '2026-05-01',
    Bill_Period_From: '2026-05-01',
    Bill_Period_To: '2026-05-31',
    Due_Date: '2026-05-15',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_Number: '101',
    Owner_Name: 'Kartick Das',
    RateID: 'RATE-1',
    Rate_Per_SqFt_Unit: 500,
    Area_Basis: 'None',
    Area_SqFt: 0,
    Purpose: 'Water Charges',
    Quantity: 1,
    Unit_Of_Measure: 'Month',
    Charge_Amount: 500,
    Late_Fee: 0,
    Discount_Amount: 0,
    Adjustment_Amount: 0,
    Net_Charge_Amount: 500,
    Paid_Amount: 500,
    Outstanding_Amount: 0,
    Calculation_Method: 'Fixed Amount',
    Invoice_Description: 'May 2026 Water',
    Remarks: '',
    File_Reference: '',
    Invoice_Status: 'Paid',
    Created_By: 'USR001',
    Created_At: '2026-05-01',
    Approved_By: 'USR001',
    Approved_At: '2026-05-01',
    Cancelled_At: null,
    Cancelled_By: null,
    Cancellation_Reason: null,
    Rate_Effective_Date: '2026-05-01',
  },
];

const receipts: FundInflowRegister[] = [
  {
    Transaction_ID: 'TXN-001',
    Receipt_Number: 'RCT-2026-000001',
    Date_Of_Received: '2026-05-05',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_No: '',
    Owner_Name: '',
    Received_Amount: 2500,
    Received_Mode: 'UPI',
    Received_Reference: 'UTR111222',
    Bank_Account: 'BA-1',
    Unallocated_Amount: 999, // Stale in sheet vs Bill Wise Details (2500 - 2000 = 500)
    Remarks: '',
    File_Reference: '',
    Created_By: 'USR001',
    Created_At: '2026-05-05',
    Receipt_Status: 'Confirmed',
  },
  {
    Transaction_ID: 'TXN-002',
    Receipt_Number: '',
    Date_Of_Received: '2026-06-02',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_No: '101',
    Owner_Name: 'Kartick Das',
    Received_Amount: 1500,
    Received_Mode: 'NEFT',
    Received_Reference: 'NEFT333',
    Bank_Account: 'BA-1',
    Unallocated_Amount: 1500,
    Remarks: '',
    File_Reference: '',
    Created_By: 'USR-RES1',
    Created_At: '2026-06-02',
    Receipt_Status: 'Pending Verification',
  },
  {
    Transaction_ID: 'TXN-003',
    Receipt_Number: '',
    Date_Of_Received: '2026-04-20',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_No: '101',
    Owner_Name: 'Kartick Das',
    Received_Amount: 800,
    Received_Mode: 'Cheque',
    Received_Reference: 'CHQ444',
    Bank_Account: 'BA-1',
    Unallocated_Amount: 0,
    Remarks: 'Bounced cheque',
    File_Reference: '',
    Created_By: 'USR-RES1',
    Created_At: '2026-04-20',
    Receipt_Status: 'Rejected',
  },
];

const billAllocations: BillWiseDetails[] = [
  {
    Allocation_ID: 'ALC-1',
    Transaction_ID: ' txn-001 ',
    InvoiceID: 'INV-1',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Invoice_Number: 'INV-2026-001',
    Invoice_Amount: 1500,
    Previously_Paid: 0,
    Outstanding_Before: 1500,
    Allocated_Amount: 1500,
    Outstanding_After: 0,
    Allocation_Date: '2026-05-05',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-05-05',
  },
  {
    Allocation_ID: 'ALC-2',
    Transaction_ID: 'RCT-2026-000001', // Fallback match via Receipt_Number
    InvoiceID: 'INV-2',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Invoice_Number: 'INV-2026-002',
    Invoice_Amount: 500,
    Previously_Paid: 0,
    Outstanding_Before: 500,
    Allocated_Amount: 500,
    Outstanding_After: 0,
    Allocation_Date: '2026-05-06',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-05-06',
  },
  {
    Allocation_ID: 'ALC-VOID',
    Transaction_ID: 'TXN-001',
    InvoiceID: 'INV-2',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Invoice_Number: 'INV-2026-002',
    Invoice_Amount: 500,
    Previously_Paid: 0,
    Outstanding_Before: 500,
    Allocated_Amount: 500,
    Outstanding_After: 0,
    Allocation_Date: '2026-05-06',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-05-06',
    ...( { Allocation_Status: 'Cancelled' } as any ),
  },
  {
    Allocation_ID: 'ALC-PENDING-IGN',
    Transaction_ID: 'TXN-002',
    InvoiceID: 'INV-1',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Invoice_Number: 'INV-2026-001',
    Invoice_Amount: 1500,
    Previously_Paid: 0,
    Outstanding_Before: 1500,
    Allocated_Amount: 1500,
    Outstanding_After: 0,
    Allocation_Date: '2026-06-02',
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-06-02',
  },
];

test('linkPaymentHistoryWithAllocations joins Fund Inflow Register and Bill Wise Details cleanly', () => {
  const { entries, summary } = linkPaymentHistoryWithAllocations({
    receipts,
    billAllocations,
    invoices,
    properties,
    owners,
    ownerships,
  });

  assert.equal(entries.length, 3);
  // Sorted newest first: TXN-002 (2026-06-02), TXN-001 (2026-05-05), TXN-003 (2026-04-20)
  assert.deepEqual(
    entries.map((e) => e.transactionId),
    ['TXN-002', 'TXN-001', 'TXN-003']
  );

  const confirmed = entries[1];
  assert.equal(confirmed.flatNo, '101');
  assert.equal(confirmed.ownerName, 'Kartick Das');
  assert.equal(confirmed.linkedAllocations.length, 2);
  assert.equal(confirmed.allocatedAmount, 2000);
  assert.equal(confirmed.unallocatedAmount, 500);
  assert.equal(confirmed.hasAllocationMismatch, true);
  assert.equal(confirmed.linkedAllocations[0].invoicePurpose, 'Monthly Maintenance');
  assert.equal(confirmed.linkedAllocations[1].invoicePurpose, 'Water Charges');

  const pending = entries[0];
  assert.equal(pending.isPending, true);
  assert.equal(pending.linkedAllocations.length, 0);
  assert.equal(pending.allocatedAmount, 0);
  assert.equal(pending.unallocatedAmount, 1500);

  const rejected = entries[2];
  assert.equal(rejected.isRejected, true);
  assert.equal(rejected.allocatedAmount, 0);
  assert.equal(rejected.unallocatedAmount, 0);

  assert.equal(summary.totalReceiptsCount, 3);
  assert.equal(summary.confirmedCount, 1);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.rejectedCount, 1);
  assert.equal(summary.confirmedReceivedTotal, 2500);
  assert.equal(summary.allocatedTotal, 2000);
  assert.equal(summary.unallocatedTotal, 500);
  assert.equal(summary.pendingVerificationAmount, 1500);
  assert.equal(summary.linkedAllocationsCount, 2);
});

test('filterLinkedPaymentHistory searches linked Invoice_Number, status, and FY/Month period', () => {
  const { entries } = linkPaymentHistoryWithAllocations({
    receipts,
    billAllocations,
    invoices,
    properties,
    owners,
    ownerships,
  });

  const byInvoice = filterLinkedPaymentHistory(entries, { search: 'INV-2026-002' });
  assert.equal(byInvoice.length, 1);
  assert.equal(byInvoice[0].transactionId, 'TXN-001');

  const byAdvance = filterLinkedPaymentHistory(entries, { status: 'Unallocated Advance' });
  assert.equal(byAdvance.length, 1);
  assert.equal(byAdvance[0].transactionId, 'TXN-001');

  const byMonth = filterLinkedPaymentHistory(entries, {
    fyFromDate: '2026-04-01',
    fyToDate: '2027-03-31',
    month: 6,
  });
  assert.equal(byMonth.length, 1);
  assert.equal(byMonth[0].transactionId, 'TXN-002');
});

test('linkBillAllocationsWithReceipts enriches Bill Wise Details rows with Fund Inflow Register metadata and filters cleanly', () => {
  const linkedAllocs = linkBillAllocationsWithReceipts({
    receipts,
    billAllocations,
    invoices,
    properties,
    owners,
    ownerships,
  });

  // Excluded ALC-VOID is omitted, remaining 3 allocations are sorted newest allocation date first
  assert.equal(linkedAllocs.length, 3);
  assert.equal(linkedAllocs[0].allocationId, 'ALC-PENDING-IGN');
  assert.equal(linkedAllocs[1].allocationId, 'ALC-2');
  assert.equal(linkedAllocs[1].receiptNumber, 'RCT-2026-000001');
  assert.equal(linkedAllocs[1].receiptMode, 'UPI');
  assert.equal(linkedAllocs[1].flatNo, '101');
  assert.equal(linkedAllocs[1].ownerName, 'Kartick Das');

  const searchedByReceipt = filterLinkedBillAllocations(linkedAllocs, { search: 'RCT-2026-000001' });
  assert.equal(searchedByReceipt.length, 2);
});

test('linkPaymentHistoryWithAllocations supports multi-payment on same invoice, Cancelled, Draft, mismatch guards, and deduplication', () => {
  const partialInv: InvoiceRegister = {
    ...invoices[0],
    InvoiceID: 'INV-MULTI',
    Invoice_Number: 'INV-2026-0999',
    Net_Charge_Amount: 3000,
    Paid_Amount: 3000,
    Outstanding_Amount: 0,
    Invoice_Status: 'Paid',
  };

  const scenarioReceipts: FundInflowRegister[] = [
    {
      Transaction_ID: 'TXN-M1',
      Receipt_Number: 'RCT-2026-0101',
      Date_Of_Received: '2026-07-01',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 1200,
      Received_Mode: 'Cash',
      Received_Reference: 'CASH-1',
      Bank_Account: '',
      Unallocated_Amount: 0,
      Remarks: 'First installment',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-01',
      Receipt_Status: 'Confirmed',
    },
    {
      // Duplicate Transaction_ID row should be deduplicated
      Transaction_ID: 'TXN-M1',
      Receipt_Number: 'RCT-2026-0101',
      Date_Of_Received: '2026-07-01',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 1200,
      Received_Mode: 'Cash',
      Received_Reference: 'CASH-1',
      Bank_Account: '',
      Unallocated_Amount: 0,
      Remarks: 'Duplicate row',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-01',
      Receipt_Status: 'Confirmed',
    },
    {
      Transaction_ID: 'TXN-M2',
      Receipt_Number: 'RCT-2026-0102',
      Date_Of_Received: '2026-07-10',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 1800,
      Received_Mode: 'IMPS',
      Received_Reference: 'IMPS-999',
      Bank_Account: 'BA-1',
      Unallocated_Amount: 0,
      Remarks: 'Final installment',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-10',
      Receipt_Status: 'Confirmed',
    },
    {
      Transaction_ID: 'TXN-CANCEL',
      Receipt_Number: 'RCT-2026-0103',
      Date_Of_Received: '2026-07-12',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 2000,
      Received_Mode: 'Cheque',
      Received_Reference: 'CHQ-999',
      Bank_Account: 'BA-1',
      Unallocated_Amount: 0,
      Remarks: 'Cancelled by admin',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-12',
      Receipt_Status: 'Cancelled',
    },
    {
      Transaction_ID: 'TXN-DRAFT',
      Receipt_Number: '',
      Date_Of_Received: '2026-07-14',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 500,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI-DRAFT',
      Bank_Account: '',
      Unallocated_Amount: 500,
      Remarks: 'Draft entry',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-14',
      Receipt_Status: 'Draft',
    },
    {
      Transaction_ID: 'TXN-OVER',
      Receipt_Number: 'RCT-2026-0104',
      Date_Of_Received: '2026-07-15',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Flat_No: '101',
      Owner_Name: 'Kartick Das',
      Received_Amount: 1000,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI-OVER',
      Bank_Account: 'BA-1',
      Unallocated_Amount: 0,
      Remarks: '',
      File_Reference: '',
      Created_By: 'USR001',
      Created_At: '2026-07-15',
      Receipt_Status: 'Confirmed',
    },
  ];

  const scenarioAllocs: BillWiseDetails[] = [
    {
      Allocation_ID: 'ALC-M1',
      Transaction_ID: 'TXN-M1',
      InvoiceID: 'INV-MULTI',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Invoice_Number: 'INV-2026-0999',
      Invoice_Amount: 3000,
      Previously_Paid: 0,
      Outstanding_Before: 3000,
      Allocated_Amount: 1200,
      Outstanding_After: 1800,
      Allocation_Date: '2026-07-01',
      Remarks: '',
      Created_By: 'USR001',
      Created_At: '2026-07-01',
    },
    {
      Allocation_ID: 'ALC-M2',
      Transaction_ID: 'TXN-M2',
      InvoiceID: 'INV-MULTI',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Invoice_Number: 'INV-2026-0999',
      Invoice_Amount: 3000,
      Previously_Paid: 1200,
      Outstanding_Before: 1800,
      Allocated_Amount: 1800,
      Outstanding_After: 0,
      Allocation_Date: '2026-07-10',
      Remarks: '',
      Created_By: 'USR001',
      Created_At: '2026-07-10',
    },
    {
      // Mismatched PropertyID / OwnerID must NOT link to TXN-M1
      Allocation_ID: 'ALC-WRONG-OWNER',
      Transaction_ID: 'TXN-M1',
      InvoiceID: 'INV-MULTI',
      PropertyID: 'PROP-999',
      Ownership_ID: 'OSH-999',
      OwnerID: 'OWNR-999',
      Invoice_Number: 'INV-2026-0999',
      Invoice_Amount: 3000,
      Previously_Paid: 0,
      Outstanding_Before: 3000,
      Allocated_Amount: 500,
      Outstanding_After: 2500,
      Allocation_Date: '2026-07-01',
      Remarks: '',
      Created_By: 'USR001',
      Created_At: '2026-07-01',
    },
    {
      // Allocation on Cancelled receipt must be ignored
      Allocation_ID: 'ALC-ON-CANCELLED',
      Transaction_ID: 'TXN-CANCEL',
      InvoiceID: 'INV-MULTI',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Invoice_Number: 'INV-2026-0999',
      Invoice_Amount: 3000,
      Previously_Paid: 0,
      Outstanding_Before: 3000,
      Allocated_Amount: 2000,
      Outstanding_After: 1000,
      Allocation_Date: '2026-07-12',
      Remarks: '',
      Created_By: 'USR001',
      Created_At: '2026-07-12',
    },
    {
      // Over-allocation (> Received_Amount 1000) should clamp & flag mismatch
      Allocation_ID: 'ALC-OVER',
      Transaction_ID: 'TXN-OVER',
      InvoiceID: 'INV-MULTI',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWNR-1',
      Invoice_Number: 'INV-2026-0999',
      Invoice_Amount: 3000,
      Previously_Paid: 0,
      Outstanding_Before: 3000,
      Allocated_Amount: 1400,
      Outstanding_After: 1600,
      Allocation_Date: '2026-07-15',
      Remarks: '',
      Created_By: 'USR001',
      Created_At: '2026-07-15',
    },
  ];

  const { entries, summary } = linkPaymentHistoryWithAllocations({
    receipts: scenarioReceipts,
    billAllocations: scenarioAllocs,
    invoices: [partialInv],
    properties,
    owners,
    ownerships,
  });

  // Duplicate TXN-M1 collapsed -> 5 unique transactions
  assert.equal(entries.length, 5);
  const m1 = entries.find((e) => e.transactionId === 'TXN-M1')!;
  const m2 = entries.find((e) => e.transactionId === 'TXN-M2')!;
  const cancelled = entries.find((e) => e.transactionId === 'TXN-CANCEL')!;
  const draft = entries.find((e) => e.transactionId === 'TXN-DRAFT')!;
  const over = entries.find((e) => e.transactionId === 'TXN-OVER')!;

  // Multi-payment partial then full settlement on same invoice
  assert.equal(m1.allocatedAmount, 1200);
  assert.equal(m1.linkedAllocations.length, 1); // ALC-WRONG-OWNER excluded
  assert.equal(m1.linkedAllocations[0].outstandingAfter, 1800);
  assert.equal(m2.allocatedAmount, 1800);
  assert.equal(m2.linkedAllocations[0].previouslyPaid, 1200);
  assert.equal(m2.linkedAllocations[0].outstandingAfter, 0);

  // Cancelled & Draft excluded from confirmed totals and allocations
  assert.equal(cancelled.isRejected, true);
  assert.equal(cancelled.allocatedAmount, 0);
  assert.equal(cancelled.unallocatedAmount, 0);
  assert.equal(draft.isConfirmed, false);
  assert.equal(draft.isRejected, false);
  assert.equal(draft.allocatedAmount, 0);

  // Over-allocation clamped to receivedAmount and flagged
  assert.equal(over.hasAllocationMismatch, true);
  assert.equal(over.allocatedAmount, 1000);
  assert.equal(over.unallocatedAmount, 0);

  // Summary excludes Cancelled & Draft from confirmed totals
  assert.equal(summary.confirmedCount, 3);
  assert.equal(summary.confirmedReceivedTotal, 4000);
  assert.equal(summary.allocatedTotal, 4000);
  assert.equal(summary.unallocatedTotal, 0);

  // Search & new filters (date range, paymentMode, receiptNumber, status, Transaction_ID)
  assert.equal(filterLinkedPaymentHistory(entries, { fromDate: '2026-07-05', toDate: '2026-07-12' }).length, 2);
  assert.equal(filterLinkedPaymentHistory(entries, { paymentMode: 'Cash' }).length, 1);
  assert.equal(filterLinkedPaymentHistory(entries, { receiptNumber: 'RCT-2026-0102' }).length, 1);
  assert.equal(filterLinkedPaymentHistory(entries, { status: 'Cancelled' }).length, 1);
  assert.equal(filterLinkedPaymentHistory(entries, { status: 'Draft' }).length, 1);
  assert.equal(filterLinkedPaymentHistory(entries, { search: 'TXN-M2' }).length, 1);
});

test('linkPaymentHistoryWithAllocations reports non-PII diagnostics for linked, unmatched, and unallocated records', () => {
  const res = linkPaymentHistoryWithAllocations({
    receipts,
    billAllocations: [
      ...billAllocations,
      {
        Allocation_ID: 'ALC-ORPHAN',
        Transaction_ID: 'TXN-NON-EXISTENT',
        InvoiceID: 'INV-1',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OSH-001',
        OwnerID: 'OWNR-1',
        Invoice_Number: 'INV-2026-001',
        Invoice_Amount: 1500,
        Previously_Paid: 0,
        Outstanding_Before: 1500,
        Allocated_Amount: 300,
        Outstanding_After: 1200,
        Allocation_Date: '2026-05-06',
        Remarks: '',
        Created_By: 'USR001',
        Created_At: '2026-05-06',
      },
    ],
    invoices,
    properties,
    owners,
    ownerships,
  });

  assert.equal(res.diagnostics.rawReceiptsCount, 3);
  assert.equal(res.diagnostics.confirmedCount, 1);
  assert.equal(res.diagnostics.pendingCount, 1);
  assert.equal(res.diagnostics.rejectedOrCancelledCount, 1);
  assert.equal(res.diagnostics.unallocatedReceiptsCount, 1);
  assert.equal(res.diagnostics.unmatchedAllocationsCount, 1);
  assert.deepEqual(res.diagnostics.unmatchedAllocationTransactionIds, ['TXN-NON-EXISTENT']);
});

test('linkPaymentHistoryWithAllocations preserves Confirmed receipts that have zero Bill Wise Details rows', () => {
  const advanceOnlyReceipt: FundInflowRegister = {
    Transaction_ID: 'TXN-ADV-ONLY',
    Receipt_Number: 'RCT-2026-0555',
    Date_Of_Received: '2026-08-01',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_No: '101',
    Owner_Name: 'Kartick Das',
    Received_Amount: 4000,
    Received_Mode: 'NEFT',
    Received_Reference: 'NEFT-ADV-555',
    Bank_Account: '',
    Unallocated_Amount: 4000,
    Remarks: 'Pure advance credit',
    File_Reference: '',
    Created_By: 'USR001',
    Created_At: '2026-08-01',
    Receipt_Status: 'Confirmed',
  };

  const res = linkPaymentHistoryWithAllocations({
    receipts: [advanceOnlyReceipt],
    billAllocations: [],
    invoices: [],
    properties,
    owners,
    ownerships,
  });

  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].isConfirmed, true);
  assert.equal(res.entries[0].allocatedAmount, 0);
  assert.equal(res.entries[0].unallocatedAmount, 4000);
  assert.equal(res.entries[0].linkedAllocations.length, 0);
  assert.equal(res.summary.confirmedReceivedTotal, 4000);
  assert.equal(res.summary.unallocatedTotal, 4000);
});

test('linkPaymentHistoryWithAllocations uses enriched BillWiseDetails period & purpose when prior-FY invoice is excluded from active-FY invoices', () => {
  const activeFyReceipt: FundInflowRegister = {
    Transaction_ID: 'TXN-FY26-PREV',
    Receipt_Number: 'RCT-2026-0777',
    Date_Of_Received: '2026-07-10',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Flat_No: '101',
    Owner_Name: 'Kartick Das',
    Received_Amount: 1500,
    Received_Mode: 'UPI',
    Received_Reference: 'UPI-777',
    Bank_Account: '',
    Unallocated_Amount: 0,
    Remarks: '',
    File_Reference: '',
    Created_By: 'USR001',
    Created_At: '2026-07-10',
    Receipt_Status: 'Confirmed',
  };

  const enrichedAlloc = {
    Allocation_ID: 'AL-FY26-1',
    Transaction_ID: 'TXN-FY26-PREV',
    InvoiceID: 'INV-2025-OLD',
    Invoice_Number: 'INV-2025-099',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-001',
    OwnerID: 'OWNR-1',
    Allocation_Date: '2026-07-10',
    Bill_Period_From: '2025-12-01',
    Bill_Period_To: '2025-12-31',
    Purpose: 'Monthly Maintenance',
    Invoice_Amount: 1500,
    Previously_Paid: 0,
    Outstanding_Before: 1500,
    Allocated_Amount: 1500,
    Outstanding_After: 0,
    Remarks: '',
    Created_By: 'USR001',
    Created_At: '2026-07-10',
  } as BillWiseDetails;

  const res = linkPaymentHistoryWithAllocations({
    receipts: [activeFyReceipt],
    billAllocations: [enrichedAlloc],
    invoices: [],
    properties,
    owners,
    ownerships,
  });

  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].linkedAllocations.length, 1);
  assert.equal(res.entries[0].linkedAllocations[0].invoicePurpose, 'Monthly Maintenance');
  assert.equal(res.entries[0].linkedAllocations[0].billPeriodFrom, '2025-12-01');
  assert.equal(res.entries[0].linkedAllocations[0].billPeriodTo, '2025-12-31');
});




