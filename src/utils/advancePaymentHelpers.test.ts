/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdvanceRegisterSummary,
  computeBatchFifoAdvancePreview,
  computeFifoAdvancePreviewForProperty,
} from './advancePaymentHelpers';
import {
  computeInvoiceOutstandingBills,
  isLegacyUnallocatedAdvanceRow,
} from './invoiceOutstanding';
import type {
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
} from '../types/database';

const properties: PropertyMaster[] = [
  {
    PropertyID: 'PROP-0304',
    Flat_No: '304',
    Block_Tower: 'A',
    Floor_No: 3,
    Property_Type: '3BHK',
    Occupancy_Status: 'Self Occupied',
    Carpet_Area: 900,
    Allocated_Common_Area: 100,
    Structural_Area: 100,
    Super_Built_up_Area: 1100,
    Property_Status: 'Active',
  } as PropertyMaster,
  {
    PropertyID: 'PROP-0305',
    Flat_No: '305',
    Block_Tower: 'A',
    Floor_No: 3,
    Property_Type: '2BHK',
    Occupancy_Status: 'Self Occupied',
    Carpet_Area: 750,
    Allocated_Common_Area: 80,
    Structural_Area: 70,
    Super_Built_up_Area: 900,
    Property_Status: 'Active',
  } as PropertyMaster,
];

const owners: OwnerMaster[] = [
  {
    OwnerID: 'OWNER-014',
    Owner_Name: 'Subrata Roy',
    Mobile_No: '9830014014',
    Email_ID: 'subrata@example.com',
    Owner_Status: 'Active',
  } as OwnerMaster,
  {
    OwnerID: 'OWNER-015',
    Owner_Name: 'Ananya Sen',
    Mobile_No: '9830015015',
    Email_ID: 'ananya@example.com',
    Owner_Status: 'Active',
  } as OwnerMaster,
];

const ownerships: OwnershipHistory[] = [
  {
    Ownership_ID: 'OSH-014',
    PropertyID: 'PROP-0304',
    OwnerID: 'OWNER-014',
    Ownership_Status: 'Current',
    Ownership_Start_Date: '2024-04-01',
    Ownership_End_Date: '',
  } as OwnershipHistory,
  {
    Ownership_ID: 'OSH-015',
    PropertyID: 'PROP-0305',
    OwnerID: 'OWNER-015',
    Ownership_Status: 'Current',
    Ownership_Start_Date: '2024-04-01',
    Ownership_End_Date: '',
  } as OwnershipHistory,
];

test('isLegacyUnallocatedAdvanceRow detects UNALLOCATED_ADVANCE & #N/A placeholder rows only', () => {
  assert.equal(
    isLegacyUnallocatedAdvanceRow({
      InvoiceID: 'UNALLOCATED_ADVANCE',
      Invoice_Number: '#N/A',
      Invoice_Amount: '#N/A',
    }),
    true
  );

  assert.equal(
    isLegacyUnallocatedAdvanceRow({
      InvoiceID: 'INV-001',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Invoice_Amount: 1000,
    }),
    false
  );
});

test('computeInvoiceOutstandingBills ignores legacy UNALLOCATED_ADVANCE rows', () => {
  const invoices: InvoiceRegister[] = [
    {
      InvoiceID: 'INV-001',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Net_Charge_Amount: 1000,
      Paid_Amount: 0,
      Outstanding_Amount: 1000,
      Invoice_Status: 'Issued',
    } as unknown as InvoiceRegister,
  ];
  const receipts: FundInflowRegister[] = [
    {
      Transaction_ID: 'MFR2021578',
      Receipt_Number: 'RCT-101',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Received_Amount: 1034,
      Unallocated_Amount: 34,
      Receipt_Status: 'Confirmed',
      Date_Of_Received: '2026-04-05',
      Received_Mode: 'UPI',
    } as FundInflowRegister,
  ];
  const billAllocations: BillWiseDetails[] = [
    {
      Allocation_ID: 'ALLO_00001361',
      Transaction_ID: 'MFR2021578',
      InvoiceID: 'UNALLOCATED_ADVANCE',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Invoice_Number: '#N/A',
      Invoice_Amount: '#N/A' as any,
      Allocated_Amount: 34,
      Allocation_Date: '2026-04-05',
    } as unknown as BillWiseDetails,
  ];

  const outstanding = computeInvoiceOutstandingBills(invoices, billAllocations, receipts);
  assert.equal(outstanding.length, 1);
  assert.equal(outstanding[0].Paid_Amount, 0);
  assert.equal(outstanding[0].Allocated_Amount_Total, 0);
  assert.equal(outstanding[0].Calculated_Outstanding, 1000);
});

test('buildAdvanceRegisterSummary computes authoritative advance from Fund Inflow Register and flags legacy MFR2021578 row without double-counting', () => {
  const receipts: FundInflowRegister[] = [
    {
      Transaction_ID: 'MFR2021578',
      Receipt_Number: 'RCT-101',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Date_Of_Received: '2026-04-05',
      Received_Amount: 1034,
      Unallocated_Amount: 0, // Broken legacy Unallocated_Amount caused by fake UNALLOCATED_ADVANCE allocation row
      Receipt_Status: 'Confirmed',
      Received_Mode: 'UPI',
    } as FundInflowRegister,
    {
      Transaction_ID: 'MFR-PENDING',
      Receipt_Number: 'RCT-PENDING',
      PropertyID: 'PROP-0305',
      Ownership_ID: 'OSH-015',
      OwnerID: 'OWNER-015',
      Date_Of_Received: '2026-04-06',
      Received_Amount: 5000,
      Unallocated_Amount: 5000,
      Receipt_Status: 'Pending Verification',
      Received_Mode: 'NEFT',
    } as FundInflowRegister,
    {
      Transaction_ID: 'MFR-REJECTED',
      Receipt_Number: 'RCT-REJ',
      PropertyID: 'PROP-0305',
      Ownership_ID: 'OSH-015',
      OwnerID: 'OWNER-015',
      Date_Of_Received: '2026-04-07',
      Received_Amount: 2000,
      Unallocated_Amount: 2000,
      Receipt_Status: 'Rejected',
      Received_Mode: 'NEFT',
    } as FundInflowRegister,
  ];

  const billAllocations: BillWiseDetails[] = [
    {
      Allocation_ID: 'ALC-VALID-1000',
      Transaction_ID: 'MFR2021578',
      InvoiceID: 'INV-001',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Invoice_Amount: 1000,
      Allocated_Amount: 1000,
      Allocation_Date: '2026-04-05',
    } as BillWiseDetails,
    {
      Allocation_ID: 'ALLO_00001361',
      Transaction_ID: 'MFR2021578',
      InvoiceID: 'UNALLOCATED_ADVANCE',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Invoice_Number: '#N/A',
      Invoice_Amount: '#N/A' as any,
      Allocated_Amount: 34,
      Allocation_Date: '2026-04-05',
    } as unknown as BillWiseDetails,
  ];

  const summary = buildAdvanceRegisterSummary({
    receipts,
    billAllocations,
    properties,
    owners,
    ownerships,
  });

  // Pending & Rejected must NOT appear
  assert.equal(summary.rows.length, 1);
  assert.equal(summary.needsReconciliation, true);
  assert.equal(summary.legacyInvalidRows.length, 1);
  assert.equal(summary.legacyInvalidRows[0].allocationId, 'ALLO_00001361');
  assert.equal(summary.receiptMismatches.length, 1);
  assert.equal(summary.receiptMismatches[0].reconciledUnallocated, 34);

  const row = summary.rows[0];
  assert.equal(row.receiptNumber, 'RCT-101');
  assert.equal(row.transactionId, 'MFR2021578');
  assert.equal(row.flatNo, '304');
  assert.equal(row.ownerName, 'Subrata Roy');
  assert.equal(row.ownershipId, 'OSH-014');
  assert.equal(row.originalReceivedAmount, 1034);
  assert.equal(row.totalAllocatedAmount, 1000);
  assert.equal(row.formulaAvailableAdvance, 34);
  assert.equal(row.paymentMode, 'UPI');
});

test('computeFifoAdvancePreviewForProperty applies FIFO order, isolates PropertyID & Ownership_ID, and prevents cross-property/owner leakage', () => {
  const receipts: FundInflowRegister[] = [
    // Newer receipt for PROP-0304 / OSH-014
    {
      Transaction_ID: 'TXN-NEW',
      Receipt_Number: 'RCT-202',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Date_Of_Received: '2026-05-10',
      Received_Amount: 600,
      Unallocated_Amount: 600,
      Receipt_Status: 'Confirmed',
      Received_Mode: 'NEFT',
    } as FundInflowRegister,
    // Older receipt for PROP-0304 / OSH-014 (must be used FIRST)
    {
      Transaction_ID: 'TXN-OLD',
      Receipt_Number: 'RCT-101',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Date_Of_Received: '2026-04-02',
      Received_Amount: 400,
      Unallocated_Amount: 400,
      Receipt_Status: 'Confirmed',
      Received_Mode: 'UPI',
    } as FundInflowRegister,
    // Same PropertyID but PREVIOUS Ownership_ID -> must NEVER apply
    {
      Transaction_ID: 'TXN-OLD-OWNER',
      Receipt_Number: 'RCT-099',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014-PREV',
      OwnerID: 'OWNER-999',
      Date_Of_Received: '2026-01-01',
      Received_Amount: 5000,
      Unallocated_Amount: 5000,
      Receipt_Status: 'Confirmed',
      Received_Mode: 'Cash',
    } as FundInflowRegister,
    // Different PropertyID -> must NEVER apply
    {
      Transaction_ID: 'TXN-OTHER-PROP',
      Receipt_Number: 'RCT-303',
      PropertyID: 'PROP-0305',
      Ownership_ID: 'OSH-015',
      OwnerID: 'OWNER-015',
      Date_Of_Received: '2026-04-01',
      Received_Amount: 5000,
      Unallocated_Amount: 5000,
      Receipt_Status: 'Confirmed',
      Received_Mode: 'UPI',
    } as FundInflowRegister,
  ];

  // Partial depletion across both PROP-0304/OSH-014 receipts (400 + 350 = 750 out of 1000)
  const preview = computeFifoAdvancePreviewForProperty({
    propertyId: 'PROP-0304',
    ownershipId: 'OSH-014',
    invoiceAmount: 750,
    receipts,
    billAllocations: [],
  });

  assert.equal(preview.availableAdvance, 1000);
  assert.equal(preview.adjustedAmount, 750);
  assert.equal(preview.remainingAdvance, 250);
  assert.equal(preview.outstandingInvoiceAmount, 0);
  assert.equal(preview.receiptUsages.length, 2);
  assert.equal(preview.receiptUsages[0].transactionId, 'TXN-OLD');
  assert.equal(preview.receiptUsages[0].usedAmount, 400);
  assert.equal(preview.receiptUsages[0].remainingAfter, 0);
  assert.equal(preview.receiptUsages[1].transactionId, 'TXN-NEW');
  assert.equal(preview.receiptUsages[1].usedAmount, 350);
  assert.equal(preview.receiptUsages[1].remainingAfter, 250);
});

test('computeBatchFifoAdvancePreview calculates multi-flat batch advances without double-spending any receipt', () => {
  const receipts: FundInflowRegister[] = [
    {
      Transaction_ID: 'TXN-304',
      Receipt_Number: 'RCT-304',
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Date_Of_Received: '2026-04-05',
      Received_Amount: 1200,
      Unallocated_Amount: 1200,
      Receipt_Status: 'Confirmed',
      Received_Mode: 'UPI',
    } as FundInflowRegister,
  ];

  const batchPreview = computeBatchFifoAdvancePreview({
    items: [
      { propertyId: 'PROP-0304', ownershipId: 'OSH-014', invoiceAmount: 1500, valid: true },
      { propertyId: 'PROP-0305', ownershipId: 'OSH-015', invoiceAmount: 1000, valid: true },
    ],
    receipts,
    billAllocations: [],
  });

  assert.equal(batchPreview.totalInvoiceAmount, 2500);
  assert.equal(batchPreview.totalAvailableAdvance, 1200);
  assert.equal(batchPreview.totalAdjustedAmount, 1200);
  assert.equal(batchPreview.totalRemainingAdvance, 0);
  assert.equal(batchPreview.totalOutstandingInvoiceAmount, 1300);
  assert.equal(batchPreview.byPropertyId['PROP-0304'].adjustedAmount, 1200);
  assert.equal(batchPreview.byPropertyId['PROP-0304'].outstandingInvoiceAmount, 300);
  assert.equal(batchPreview.byPropertyId['PROP-0305'].adjustedAmount, 0);
  assert.equal(batchPreview.byPropertyId['PROP-0305'].outstandingInvoiceAmount, 1000);
});
