/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoAllocateAmountAcrossInvoices,
  buildRecordPaymentPreviewDraft,
  computePreviouslyPaidByInvoiceId,
} from './recordPaymentHelpers.ts';
import type { ComputedInvoiceOutstanding } from './invoiceOutstanding.ts';
import type { BankAccountMaster, BillWiseDetails, FundInflowRegister, OwnerMaster, OwnershipHistory, PropertyMaster } from '../types/database.ts';

const makeComputedInvoice = (overrides: Partial<ComputedInvoiceOutstanding>): ComputedInvoiceOutstanding => ({
  InvoiceID: 'INV-1',
  Invoice_Number: 'SO001/MNT/26-27/0001',
  PropertyID: 'PROP-101',
  Ownership_ID: 'OWN-101',
  OwnerID: 'OWNR-101',
  RateID: 'RATE-1',
  Purpose: 'Maintenance',
  Bill_Period_From: '2026-04-01',
  Bill_Period_To: '2026-04-30',
  Due_Date: '2026-05-10',
  Rate_Per_SqFt: 3,
  Charge_Amount: 3000,
  Late_Fee: 0,
  Discount_Amount: 0,
  Adjustment_Amount: 0,
  Net_Charge_Amount: 3000,
  Paid_Amount: 0,
  Outstanding_Amount: 3000,
  Invoice_Status: 'Unpaid',
  Created_By: 'ADM-1',
  Created_At: '2026-04-01T00:00:00Z',
  Approved_By: 'ADM-1',
  Approved_At: '2026-04-01T00:00:00Z',
  Cancelled_At: null,
  Cancelled_By: null,
  Cancellation_Reason: null,
  Rate_Effective_Date: '2026-04-01',
  Allocated_Amount_Total: 0,
  Calculated_Outstanding: 3000,
  ...overrides,
} as ComputedInvoiceOutstanding);

test('computePreviouslyPaidByInvoiceId sums only confirmed non-cancelled allocations excluding current transaction', () => {
  const receipts: FundInflowRegister[] = [
    {
      Transaction_ID: 'TXN-CONF-1',
      Receipt_Number: 'RCT-2026-000001',
      Date_Of_Received: '2026-04-05',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OWN-101',
      OwnerID: 'OWNR-101',
      Flat_No: 'A-101',
      Owner_Name: 'Alice',
      Received_Amount: 1000,
      Received_Mode: 'UPI',
      Received_Reference: 'UTR1',
      Bank_Account: 'BANK-1',
      Unallocated_Amount: 0,
      Remarks: '',
      File_Reference: '',
      Created_By: 'ADM-1',
      Created_At: '2026-04-05',
      Receipt_Status: 'Confirmed',
    },
    {
      Transaction_ID: 'TXN-PEND-2',
      Receipt_Number: '',
      Date_Of_Received: '2026-04-06',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OWN-101',
      OwnerID: 'OWNR-101',
      Flat_No: 'A-101',
      Owner_Name: 'Alice',
      Received_Amount: 500,
      Received_Mode: 'UPI',
      Received_Reference: 'UTR2',
      Bank_Account: 'BANK-1',
      Unallocated_Amount: 500,
      Remarks: '',
      File_Reference: '',
      Created_By: 'RES-1',
      Created_At: '2026-04-06',
      Receipt_Status: 'Pending Verification',
    },
  ];
  const allocs: BillWiseDetails[] = [
    {
      Allocation_ID: 'ALC-1',
      Transaction_ID: 'TXN-CONF-1',
      InvoiceID: 'INV-1',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OWN-101',
      OwnerID: 'OWNR-101',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Invoice_Amount: 3000,
      Previously_Paid: 0,
      Outstanding_Before: 3000,
      Allocated_Amount: 1000,
      Outstanding_After: 2000,
      Allocation_Date: '2026-04-05',
      Remarks: '',
      Created_By: 'ADM-1',
      Created_At: '2026-04-05',
    },
    {
      Allocation_ID: 'ALC-2',
      Transaction_ID: 'TXN-PEND-2',
      InvoiceID: 'INV-1',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OWN-101',
      OwnerID: 'OWNR-101',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Invoice_Amount: 3000,
      Previously_Paid: 1000,
      Outstanding_Before: 2000,
      Allocated_Amount: 500,
      Outstanding_After: 1500,
      Allocation_Date: '2026-04-06',
      Remarks: '',
      Created_By: 'ADM-1',
      Created_At: '2026-04-06',
    },
    {
      Allocation_ID: 'ALC-3',
      Transaction_ID: 'TXN-CONF-OTHER',
      InvoiceID: 'INV-1',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OWN-101',
      OwnerID: 'OWNR-101',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Invoice_Amount: 3000,
      Previously_Paid: 1000,
      Outstanding_Before: 2000,
      Allocated_Amount: 250,
      Outstanding_After: 1750,
      Allocation_Date: '2026-04-07',
      Remarks: '',
      Created_By: 'ADM-1',
      Created_At: '2026-04-07',
    },
  ];

  const paid = computePreviouslyPaidByInvoiceId(allocs, receipts, 'TXN-CONF-OTHER');
  assert.equal(paid.get('INV-1'), 1000);
});

test('autoAllocateAmountAcrossInvoices distributes received amount across invoices FIFO up to remaining balances', () => {
  const inv1 = makeComputedInvoice({ InvoiceID: 'INV-1', Net_Charge_Amount: 3000, Allocated_Amount_Total: 1000, Calculated_Outstanding: 2000 });
  const inv2 = makeComputedInvoice({ InvoiceID: 'INV-2', Net_Charge_Amount: 1500, Allocated_Amount_Total: 0, Calculated_Outstanding: 1500 });
  const prevPaid = new Map<string, number>([['INV-1', 1000], ['INV-2', 0]]);

  const map = autoAllocateAmountAcrossInvoices(2500, [inv1, inv2], prevPaid);
  assert.equal(map['INV-1'], 2000);
  assert.equal(map['INV-2'], 500);
});

test('buildRecordPaymentPreviewDraft builds accurate preview rows and unallocated advance balance', () => {
  const property = {
    PropertyID: 'PROP-101',
    Flat_No: 'A-101',
    Block_Tower: 'A',
    Floor_No: 1,
    Property_Type: '3BHK',
    Carpet_Area: 1000,
    Allocated_Common_Area: 100,
    Structural_Area: 1100,
    Super_Built_up_Area: 1200,
    Occupancy_Status: 'Self Occupied',
    Property_Status: 'Active',
  } as PropertyMaster;
  const ownership = {
    Ownership_ID: 'OWN-101',
    PropertyID: 'PROP-101',
    OwnerID: 'OWNR-101',
    Ownership_Start_Date: '2024-01-01',
    Ownership_End_Date: null,
    Ownership_Status: 'Current',
  } as OwnershipHistory;
  const owner = {
    OwnerID: 'OWNR-101',
    Owner_Name: 'Alice Sen',
    Mobile_No: '9876543210',
    Email_ID: 'alice@example.com',
    Owner_Status: 'Active',
  } as OwnerMaster;
  const bank = {
    BankAccount_ID: 'BANK-1',
    Bank_Name: 'SBI Society',
    Account_Name: 'Abas Sathi',
    Account_Number: '1234',
    IFSC_Code: 'SBIN00001',
    Branch_Name: 'Main',
    Account_Type: 'Savings',
    Opening_Balance: 10000,
    Current_Balance: 10000,
    Status: 'Active',
  } as BankAccountMaster;
  const inv1 = makeComputedInvoice({
    InvoiceID: 'INV-1',
    Invoice_Number: 'SO001/MNT/26-27/0001',
    Ownership_ID: 'OWN-INV-1',
    OwnerID: 'OWNR-INV-1',
    Net_Charge_Amount: 3000,
    Allocated_Amount_Total: 1000,
    Calculated_Outstanding: 2000,
  });

  const result = buildRecordPaymentPreviewDraft({
    requestId: 'REC-TEST-123456',
    dateOfReceived: '2026-05-12',
    property,
    ownership,
    owner,
    receivedAmount: 2500,
    mode: 'NEFT',
    reference: 'NEFT998877',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: 'May settlement + advance',
    fileReferenceLabel: 'slip.pdf',
    selectedInvoices: [inv1],
    allocationAmountsByInvoiceId: { 'INV-1': 2000 },
    previouslyPaidByInvoice: new Map([['INV-1', 1000]]),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.draft.totalAllocatedAmount, 2000);
  assert.equal(result.draft.unallocatedAmount, 500);
  assert.equal(result.draft.allocations.length, 1);
  assert.deepEqual(result.draft.allocations[0], {
    invoiceId: 'INV-1',
    invoiceNumber: 'SO001/MNT/26-27/0001',
    purpose: 'Maintenance',
    dueDate: '2026-05-10',
    propertyId: 'PROP-101',
    ownershipId: 'OWN-INV-1',
    ownerId: 'OWNR-INV-1',
    invoiceAmount: 3000,
    previouslyPaid: 1000,
    outstandingBefore: 2000,
    allocatedAmount: 2000,
    outstandingAfter: 0,
    allocationDate: '2026-05-12',
    remarks: 'May settlement + advance',
  });
});

test('buildRecordPaymentPreviewDraft rejects non-cash payment without reference or over-allocation', () => {
  const property = { PropertyID: 'PROP-1', Flat_No: '101' } as PropertyMaster;
  const ownership = { Ownership_ID: 'OWN-1', PropertyID: 'PROP-1', OwnerID: 'O-1' } as OwnershipHistory;
  const owner = { OwnerID: 'O-1', Owner_Name: 'Test Owner' } as OwnerMaster;
  const bank = { BankAccount_ID: 'B-1', Bank_Name: 'SBI' } as BankAccountMaster;

  const missingRef = buildRecordPaymentPreviewDraft({
    requestId: 'REC-1234567890',
    dateOfReceived: '2026-05-12',
    property,
    ownership,
    owner,
    receivedAmount: 1000,
    mode: 'UPI',
    reference: '',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [],
    allocationAmountsByInvoiceId: {},
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(missingRef.ok, false);

  const inv = makeComputedInvoice({ InvoiceID: 'INV-1', Net_Charge_Amount: 1000 });
  const overAllocated = buildRecordPaymentPreviewDraft({
    requestId: 'REC-1234567890',
    dateOfReceived: '2026-05-12',
    property,
    ownership,
    owner,
    receivedAmount: 500,
    mode: 'Cash',
    reference: '',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [inv],
    allocationAmountsByInvoiceId: { 'INV-1': 700 },
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(overAllocated.ok, false);
});

test('buildRecordPaymentPreviewDraft validates independent PropertyID & Ownership_ID pairs and rejects cross-property mismatches', () => {
  const prop1 = { PropertyID: 'PROP-001', Flat_No: 'B-001' } as PropertyMaster;
  const own1 = { Ownership_ID: 'OWN-001', PropertyID: 'PROP-001', OwnerID: 'OWNR-001' } as OwnershipHistory;
  const owner1 = { OwnerID: 'OWNR-001', Owner_Name: 'Rohan Das' } as OwnerMaster;

  const prop2 = { PropertyID: 'PROP-002', Flat_No: 'B-002' } as PropertyMaster;
  const own5 = { Ownership_ID: 'OWN-005', PropertyID: 'PROP-002', OwnerID: 'OWNR-005' } as OwnershipHistory;
  const owner5 = { OwnerID: 'OWNR-005', Owner_Name: 'Priya Sen' } as OwnerMaster;

  const bank = { BankAccount_ID: 'BANK-1', Bank_Name: 'SBI' } as BankAccountMaster;

  // Test 1: PROP-001 + OWN-001
  const res1 = buildRecordPaymentPreviewDraft({
    requestId: 'REC-PROP001-OWN001',
    dateOfReceived: '2026-06-10',
    property: prop1,
    ownership: own1,
    requestedOwnershipId: 'OWN-001',
    owner: owner1,
    receivedAmount: 2500,
    mode: 'NEFT',
    reference: 'NEFT-P1-O1',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [],
    allocationAmountsByInvoiceId: {},
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(res1.ok, true);
  if (res1.ok) {
    assert.equal(res1.draft.propertyId, 'PROP-001');
    assert.equal(res1.draft.ownershipId, 'OWN-001');
  }

  // Test 2: PROP-002 + OWN-005
  const res2 = buildRecordPaymentPreviewDraft({
    requestId: 'REC-PROP002-OWN005',
    dateOfReceived: '2026-06-11',
    property: prop2,
    ownership: own5,
    requestedOwnershipId: 'OWN-005',
    owner: owner5,
    receivedAmount: 3100,
    mode: 'UPI',
    reference: 'UPI-P2-O5',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [],
    allocationAmountsByInvoiceId: {},
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(res2.ok, true);
  if (res2.ok) {
    assert.equal(res2.draft.propertyId, 'PROP-002');
    assert.equal(res2.draft.ownershipId, 'OWN-005');
  }

  // Test 3a: Mismatched Ownership_ID belonging to another PropertyID (PROP-001 + OWN-005)
  const mismatch = buildRecordPaymentPreviewDraft({
    requestId: 'REC-MISMATCH-1',
    dateOfReceived: '2026-06-12',
    property: prop1,
    ownership: own5,
    requestedOwnershipId: 'OWN-005',
    owner: owner5,
    receivedAmount: 1000,
    mode: 'Cash',
    reference: '',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [],
    allocationAmountsByInvoiceId: {},
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.match(mismatch.error, /OWN-005 does not belong to PropertyID PROP-001/);
  }

  // Test 3b: Non-existent Ownership_ID
  const invalidOwn = buildRecordPaymentPreviewDraft({
    requestId: 'REC-INVALID-OWN',
    dateOfReceived: '2026-06-12',
    property: prop1,
    ownership: undefined,
    requestedOwnershipId: 'OWN-999',
    owner: undefined,
    receivedAmount: 1000,
    mode: 'Cash',
    reference: '',
    bankAccount: bank,
    activeBankAccountsCount: 1,
    remarks: '',
    fileReferenceLabel: '',
    selectedInvoices: [],
    allocationAmountsByInvoiceId: {},
    previouslyPaidByInvoice: new Map(),
  });
  assert.equal(invalidOwn.ok, false);
  if (!invalidOwn.ok) {
    assert.match(invalidOwn.error, /OWN-999 does not exist in Ownership History/);
  }
});

