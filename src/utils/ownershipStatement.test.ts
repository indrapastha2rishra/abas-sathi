import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOwnershipStatementClient,
  groupOwnershipOutstandingByFloor,
  summarizeOwnershipStatementRows,
} from './reportHelpers';

test('computeOwnershipStatementClient covers all 10 owner/balance/lifecycle scenarios without excluding zero or advance owners', () => {
  const res = computeOwnershipStatementClient({
    properties: [
      { PropertyID: 'P-101', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P-102', Flat_No: '102', Floor_No: 1 } as any,
      { PropertyID: 'P-103', Flat_No: '103', Floor_No: 1 } as any,
      { PropertyID: 'P-201', Flat_No: '201', Floor_No: 2 } as any,
      { PropertyID: 'P-202', Flat_No: '202', Floor_No: 2 } as any,
      { PropertyID: 'P-203', Flat_No: '203', Floor_No: 2 } as any,
      { PropertyID: 'P-301', Flat_No: '301', Floor_No: 3 } as any,
    ],
    owners: [
      { OwnerID: 'O-1', Owner_Name: 'Aarav Sen', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-2', Owner_Name: 'Bina Roy', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-3', Owner_Name: 'Chandan Das', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-4', Owner_Name: 'Debika Pal', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-5', Owner_Name: 'Eshan Bose', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-6', Owner_Name: 'Farah Khan', Owner_Status: 'Previous' } as any,
      { OwnerID: 'O-7', Owner_Name: 'Gaurav Mitra', Owner_Status: 'Active' } as any,
      { OwnerID: 'O-UNLINKED', Owner_Name: 'Harish Unlinked', Owner_Status: 'Active' } as any,
    ],
    ownerships: [
      // Scenario 1: Outstanding dues owner
      { Ownership_ID: 'OSH-DUE', PropertyID: 'P-101', OwnerID: 'O-1', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
      // Scenario 2: Fully paid owner (0.00 balance)
      { Ownership_ID: 'OSH-PAID', PropertyID: 'P-102', OwnerID: 'O-2', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
      // Scenario 3: Advance payment owner (paid 5000, allocated 2000 -> 3000 advance, 0 outstanding)
      { Ownership_ID: 'OSH-ADV', PropertyID: 'P-103', OwnerID: 'O-3', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
      // Scenario 4: Owner with NO invoices and NO receipts (appears as 0.00 Zero Balance)
      { Ownership_ID: 'OSH-EMPTY', PropertyID: 'P-201', OwnerID: 'O-4', Ownership_Start_Date: '2026-01-01', Ownership_Status: 'Current' } as any,
      // Scenario 5: Partial payment owner + Scenario 9: Cancelled/Draft/Pending invoices ignored
      { Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
      // Scenario 6: Owner with multiple properties (O-1 owns P-101 and P-203)
      { Ownership_ID: 'OSH-MULTI-2', PropertyID: 'P-203', OwnerID: 'O-1', Ownership_Start_Date: '2025-06-01', Ownership_Status: 'Current' } as any,
      // Scenario 7: Ownership transfer on P-301 (O-6 Transferred/Previous, O-7 Current)
      { Ownership_ID: 'OSH-OLD', PropertyID: 'P-301', OwnerID: 'O-6', Ownership_Start_Date: '2024-04-01', Ownership_End_Date: '2026-05-31', Ownership_Status: 'Transferred' } as any,
      { Ownership_ID: 'OSH-NEW', PropertyID: 'P-301', OwnerID: 'O-7', Ownership_Start_Date: '2026-06-01', Ownership_Status: 'Current' } as any,
    ],
    invoices: [
      // OSH-DUE: 2 months unpaid (Aug + Sep 2026) = 3000
      { InvoiceID: 'INV-1', Ownership_ID: 'OSH-DUE', PropertyID: 'P-101', OwnerID: 'O-1', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'INV-2', Ownership_ID: 'OSH-DUE', PropertyID: 'P-101', OwnerID: 'O-1', Billing_Date: '2026-09-01', Bill_Period_From: '2026-09-01', Net_Charge_Amount: 1500, Invoice_Status: 'Issued' } as any,
      // OSH-PAID: 2000 billed, 2000 allocated
      { InvoiceID: 'INV-3', Ownership_ID: 'OSH-PAID', PropertyID: 'P-102', OwnerID: 'O-2', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' } as any,
      // OSH-ADV: 2000 billed, 2000 allocated, plus 3000 unallocated advance
      { InvoiceID: 'INV-4', Ownership_ID: 'OSH-ADV', PropertyID: 'P-103', OwnerID: 'O-3', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' } as any,
      // OSH-PART: 2500 Issued + Cancelled + Draft + Pending_Approval (all 3 excluded)
      { InvoiceID: 'INV-5', Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'INV-5C', Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Billing_Date: '2026-09-01', Bill_Period_From: '2026-09-01', Net_Charge_Amount: 900, Invoice_Status: 'Cancelled' } as any,
      { InvoiceID: 'INV-5D', Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Billing_Date: '2026-10-01', Bill_Period_From: '2026-10-01', Net_Charge_Amount: 900, Invoice_Status: 'Draft' } as any,
      { InvoiceID: 'INV-5P', Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Billing_Date: '2026-11-01', Bill_Period_From: '2026-11-01', Net_Charge_Amount: 900, Invoice_Status: 'Pending_Approval' } as any,
      // OSH-MULTI-2: 1000 fully paid (so same owner O-1 has one due flat + one zero-balance flat)
      { InvoiceID: 'INV-6', Ownership_ID: 'OSH-MULTI-2', PropertyID: 'P-203', OwnerID: 'O-1', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1000, Invoice_Status: 'Issued' } as any,
      // OSH-OLD: 4000 unpaid historical liability; OSH-NEW: 1200 fully paid + 800 advance
      { InvoiceID: 'INV-7', Ownership_ID: 'OSH-OLD', PropertyID: 'P-301', OwnerID: 'O-6', Billing_Date: '2026-05-01', Bill_Period_From: '2026-05-01', Net_Charge_Amount: 4000, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'INV-8', Ownership_ID: 'OSH-NEW', PropertyID: 'P-301', OwnerID: 'O-7', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1200, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [
      // Scenario 8: Pending Verification receipt on OSH-DUE must NOT reduce outstanding or create advance
      { Transaction_ID: 'TXN-DUE-PEND', Ownership_ID: 'OSH-DUE', PropertyID: 'P-101', OwnerID: 'O-1', Date_Of_Received: '2026-09-10', Received_Amount: 1500, Receipt_Status: 'Pending Verification' } as any,
      { Transaction_ID: 'TXN-PAID', Ownership_ID: 'OSH-PAID', PropertyID: 'P-102', OwnerID: 'O-2', Date_Of_Received: '2026-08-10', Received_Amount: 2000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-ADV', Ownership_ID: 'OSH-ADV', PropertyID: 'P-103', OwnerID: 'O-3', Date_Of_Received: '2026-08-12', Received_Amount: 5000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-PART', Ownership_ID: 'OSH-PART', PropertyID: 'P-202', OwnerID: 'O-5', Date_Of_Received: '2026-08-15', Received_Amount: 1000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-MULTI-2', Ownership_ID: 'OSH-MULTI-2', PropertyID: 'P-203', OwnerID: 'O-1', Date_Of_Received: '2026-08-15', Received_Amount: 1000, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-NEW', Ownership_ID: 'OSH-NEW', PropertyID: 'P-301', OwnerID: 'O-7', Date_Of_Received: '2026-08-16', Received_Amount: 2000, Receipt_Status: 'Confirmed' } as any,
      // Scenario 8: Rejected receipt on OSH-EMPTY must be ignored
      { Transaction_ID: 'TXN-REJ', Ownership_ID: 'OSH-EMPTY', PropertyID: 'P-201', OwnerID: 'O-4', Date_Of_Received: '2026-08-16', Received_Amount: 3000, Receipt_Status: 'Rejected' } as any,
    ],
    billAllocations: [
      // Pending receipt allocation -> excluded
      { Allocation_ID: 'AL-0', Transaction_ID: 'TXN-DUE-PEND', InvoiceID: 'INV-1', Ownership_ID: 'OSH-DUE', OwnerID: 'O-1', Allocation_Date: '2026-09-10', Allocated_Amount: 1500 } as any,
      { Allocation_ID: 'AL-1', Transaction_ID: 'TXN-PAID', InvoiceID: 'INV-3', Ownership_ID: 'OSH-PAID', OwnerID: 'O-2', Allocation_Date: '2026-08-10', Allocated_Amount: 2000 } as any,
      { Allocation_ID: 'AL-2', Transaction_ID: 'TXN-ADV', InvoiceID: 'INV-4', Ownership_ID: 'OSH-ADV', OwnerID: 'O-3', Allocation_Date: '2026-08-12', Allocated_Amount: 2000 } as any,
      // Legacy invalid UNALLOCATED_ADVANCE / #N/A / Void rows -> MUST be ignored
      { Allocation_ID: 'AL-LEGACY', Transaction_ID: 'TXN-ADV', InvoiceID: 'UNALLOCATED_ADVANCE', Invoice_Number: '#N/A', Ownership_ID: 'OSH-ADV', OwnerID: 'O-3', Allocation_Date: '2026-08-12', Allocated_Amount: 3000 } as any,
      { Allocation_ID: 'AL-VOID', Transaction_ID: 'TXN-PART', InvoiceID: 'INV-5', Ownership_ID: 'OSH-PART', OwnerID: 'O-5', Allocation_Date: '2026-08-15', Allocated_Amount: 1500, Allocation_Status: 'Void' } as any,
      { Allocation_ID: 'AL-3', Transaction_ID: 'TXN-PART', InvoiceID: 'INV-5', Ownership_ID: 'OSH-PART', OwnerID: 'O-5', Allocation_Date: '2026-08-15', Allocated_Amount: 1000 } as any,
      { Allocation_ID: 'AL-4', Transaction_ID: 'TXN-MULTI-2', InvoiceID: 'INV-6', Ownership_ID: 'OSH-MULTI-2', OwnerID: 'O-1', Allocation_Date: '2026-08-15', Allocated_Amount: 1000 } as any,
      { Allocation_ID: 'AL-5', Transaction_ID: 'TXN-NEW', InvoiceID: 'INV-8', Ownership_ID: 'OSH-NEW', OwnerID: 'O-7', Allocation_Date: '2026-08-16', Allocated_Amount: 1200 } as any,
    ],
  });

  // 8 ownership records + 1 unlinked Owner Master record = 9 unique rows (never duplicated)
  assert.equal(res.data.length, 9);
  assert.equal(new Set(res.data.map((r) => `${r.Ownership_ID}::${r.OwnerID}::${r.PropertyID}`)).size, 9);

  const byId = (id: string) => res.data.find((r) => r.Ownership_ID === id)!;

  // Scenario 1: Outstanding dues + Scenario 8: Pending receipt ignored
  assert.equal(byId('OSH-DUE').Total_Billed, 3000);
  assert.equal(byId('OSH-DUE').Total_Received, 0);
  assert.equal(byId('OSH-DUE').Total_Paid, 0);
  assert.equal(byId('OSH-DUE').Outstanding, 3000);
  assert.equal(byId('OSH-DUE').Advance_Balance, 0);
  assert.equal(byId('OSH-DUE').Due_Months, 2);
  assert.equal(byId('OSH-DUE').Balance_Status, 'Outstanding');

  // Scenario 2: Fully paid owner
  assert.equal(byId('OSH-PAID').Total_Billed, 2000);
  assert.equal(byId('OSH-PAID').Total_Paid, 2000);
  assert.equal(byId('OSH-PAID').Outstanding, 0);
  assert.equal(byId('OSH-PAID').Advance_Balance, 0);
  assert.equal(byId('OSH-PAID').Due_Months, 0);
  assert.equal(byId('OSH-PAID').Balance_Status, 'Zero Balance');

  // Scenario 3: Advance payment owner (legacy UNALLOCATED_ADVANCE ignored, confirmed 5000 - valid alloc 2000 = 3000 advance)
  assert.equal(byId('OSH-ADV').Total_Billed, 2000);
  assert.equal(byId('OSH-ADV').Total_Received, 5000);
  assert.equal(byId('OSH-ADV').Total_Paid, 2000);
  assert.equal(byId('OSH-ADV').Outstanding, 0);
  assert.equal(byId('OSH-ADV').Advance_Balance, 3000);
  assert.equal(byId('OSH-ADV').Balance_Status, 'Advance');

  // Scenario 4: Owner with NO invoices & rejected receipt ignored
  assert.equal(byId('OSH-EMPTY').Invoice_Count, 0);
  assert.equal(byId('OSH-EMPTY').Total_Billed, 0);
  assert.equal(byId('OSH-EMPTY').Total_Received, 0);
  assert.equal(byId('OSH-EMPTY').Outstanding, 0);
  assert.equal(byId('OSH-EMPTY').Advance_Balance, 0);
  assert.equal(byId('OSH-EMPTY').Balance_Status, 'Zero Balance');

  // Scenario 5 & 9: Partial payment + Cancelled/Draft/Pending excluded
  assert.equal(byId('OSH-PART').Invoice_Count, 1);
  assert.equal(byId('OSH-PART').Total_Billed, 2500);
  assert.equal(byId('OSH-PART').Total_Paid, 1000);
  assert.equal(byId('OSH-PART').Outstanding, 1500);
  assert.equal(byId('OSH-PART').Due_Months, 1);
  assert.equal(byId('OSH-PART').Balance_Status, 'Outstanding');

  // Scenario 6: Multiple properties under same owner O-1 kept separate
  assert.equal(byId('OSH-MULTI-2').OwnerID, 'O-1');
  assert.equal(byId('OSH-MULTI-2').PropertyID, 'P-203');
  assert.equal(byId('OSH-MULTI-2').Balance_Status, 'Zero Balance');

  // Scenario 7: Ownership transfer isolated (OSH-OLD keeps 4000 due, OSH-NEW has 0 due and 800 advance)
  assert.equal(byId('OSH-OLD').Ownership_Status, 'Transferred');
  assert.equal(byId('OSH-OLD').Outstanding, 4000);
  assert.equal(byId('OSH-NEW').Ownership_Status, 'Current');
  assert.equal(byId('OSH-NEW').Outstanding, 0);
  assert.equal(byId('OSH-NEW').Advance_Balance, 800);
  assert.equal(byId('OSH-NEW').Balance_Status, 'Advance');

  // Unlinked Owner Master record included with Zero Balance
  const unlinkedOwner = res.data.find((r) => r.OwnerID === 'O-UNLINKED')!;
  assert.equal(unlinkedOwner.Balance_Status, 'Zero Balance');
  assert.equal(unlinkedOwner.Data_Link_Status, 'No ownership record');

  // Summary reconciliation across all 9 records
  assert.equal(res.summary.ownershipCount, 9);
  assert.equal(res.summary.outstandingOwnersCount, 3); // OSH-DUE, OSH-PART, OSH-OLD
  assert.equal(res.summary.advanceBalanceOwnersCount, 2); // OSH-ADV (3000), OSH-NEW (800)
  assert.equal(res.summary.zeroBalanceOwnersCount, 4); // OSH-PAID, OSH-EMPTY, OSH-MULTI-2, O-UNLINKED
  assert.equal(res.summary.totalOutstanding, 8500); // 3000 + 1500 + 4000
  assert.equal(res.summary.totalAdvanceBalance, 3800); // 3000 + 800
  assert.equal(res.summary.totalBilled, 15700);
  assert.equal(res.summary.totalReceived, 11000);
  assert.equal(res.summary.totalAllocatedPaid, 7200);

  // Floor grouping retains zero-balance and advance-balance owners and sums Advance & Received
  const floorGroups = groupOwnershipOutstandingByFloor(res.data);
  const f1 = floorGroups.find((g) => g.floorLabel === 'Floor 1')!;
  assert.equal(f1.ownershipCount, 3); // 101, 102, 103
  assert.equal(f1.totalOutstanding, 3000);
  assert.equal(f1.totalAdvance, 3000);
  assert.equal(f1.totalReceived, 7000);
});

test('computeOwnershipStatementClient filters cleanly by Financial Year and As on Date (Scenario 10)', () => {
  const input = {
    ownerships: [{ Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P-1', Flat_No: '101', Floor_No: 1 } as any],
    owners: [{ OwnerID: 'O-1', Owner_Name: 'Test Owner' } as any],
    invoices: [
      // Prior FY 2025-26 invoice
      { InvoiceID: 'INV-PREV', Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Billing_Date: '2026-03-01', Bill_Period_From: '2026-03-01', Net_Charge_Amount: 1000, Invoice_Status: 'Issued' } as any,
      // FY 2026-27 invoice before As On Date
      { InvoiceID: 'INV-CUR1', Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Billing_Date: '2026-05-01', Bill_Period_From: '2026-05-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' } as any,
      // FY 2026-27 invoice after As On Date 2026-06-30
      { InvoiceID: 'INV-CUR2', Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-CUR1', Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Date_Of_Received: '2026-05-10', Received_Amount: 3500, Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-LATE', Ownership_ID: 'OSH-1', PropertyID: 'P-1', OwnerID: 'O-1', Date_Of_Received: '2026-08-10', Received_Amount: 500, Receipt_Status: 'Confirmed' } as any,
    ],
    billAllocations: [
      { Allocation_ID: 'A-1', Transaction_ID: 'TXN-CUR1', InvoiceID: 'INV-CUR1', Ownership_ID: 'OSH-1', OwnerID: 'O-1', Allocation_Date: '2026-05-10', Allocated_Amount: 2000 } as any,
      { Allocation_ID: 'A-2', Transaction_ID: 'TXN-CUR1', InvoiceID: 'INV-CUR2', Ownership_ID: 'OSH-1', OwnerID: 'O-1', Allocation_Date: '2026-08-01', Allocated_Amount: 1500 } as any,
    ],
  };

  // FY 2026-27 As on 2026-06-30: INV-PREV & INV-CUR2 excluded; TXN-LATE & A-2 (dated Aug 2026) excluded!
  const midYear = computeOwnershipStatementClient({
    ...input,
    fyStartDate: '2026-04-01',
    fyEndDate: '2027-03-31',
    asOfDate: '2026-06-30',
  });
  assert.equal(midYear.data.length, 1);
  assert.equal(midYear.data[0].Total_Billed, 2000);
  assert.equal(midYear.data[0].Total_Received, 3500);
  assert.equal(midYear.data[0].Total_Paid, 2000);
  assert.equal(midYear.data[0].Outstanding, 0);
  // As on 2026-06-30, A-2 hadn't happened yet -> 1500 remains as Advance Balance!
  assert.equal(midYear.data[0].Advance_Balance, 1500);
  assert.equal(midYear.data[0].Balance_Status, 'Advance');

  // Re-summarizing filtered rows produces exact matching totals
  const customSummary = summarizeOwnershipStatementRows(midYear.data);
  assert.equal(customSummary.totalAdvanceBalance, 1500);
  assert.equal(customSummary.advanceBalanceOwnersCount, 1);
});
