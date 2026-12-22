import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOwnerOutstandingStatementPrintData,
  calculateInvoiceDueMonths,
  computeFloorSummaryFromPurposeGroups,
  computeOwnerOutstandingRows,
  computeOwnershipOutstandingClient,
  computeOwnershipStatementClient,
  computePropertyOutstandingRows,
  extractBillPeriodMonthKey,
  formatDueMonthsLabel,
  groupOwnershipOutstandingByFloor,
  groupOwnershipOutstandingByPurpose,
  isInvoiceDueMonthEligible,
  resolveFYRangeForMonth,
  resolveReportKey,
  tabForReportKey,
  toReportAmount,
  toReportDateKey,
  validateOwnershipBalanceEquations,
} from './reportHelpers';
import { computeInvoiceOutstandingBills } from './invoiceOutstanding';

test('resolveReportKey and tabForReportKey map all sidebar and internal report tabs', () => {
  const pairs: Array<[string, ReturnType<typeof resolveReportKey>]> = [
    ['reports_monthly', 'monthly'],
    ['reports_fy', 'fy'],
    ['reports_expense_summary', 'expense_summary'],
    ['reports_property_due', 'property_due'],
    ['reports_owner_due', 'owner_due'],
    ['reports_ownership_due', 'ownership_due'],
    ['reports_balancesheet', 'balancesheet'],
    ['reports_year_end', 'year_end'],
  ];
  for (const [tab, key] of pairs) {
    assert.equal(resolveReportKey(tab), key);
    assert.equal(tabForReportKey(key), tab);
  }
  assert.equal(resolveReportKey('unknown'), 'monthly');
});

test('toReportDateKey normalizes date strings and ISO timestamps accurately', () => {
  assert.equal(toReportDateKey('2026-05-01'), '2026-05-01');
  assert.equal(toReportDateKey('01-05-2026'), '2026-05-01');
  assert.equal(toReportDateKey('2026/05/01'), '2026-05-01');
  assert.equal(toReportDateKey(''), '');
  assert.equal(toReportAmount('₹1,250.50'), 1250.5);
  assert.equal(toReportAmount(undefined), 0);
});

test('computePropertyOutstandingRows uses confirmed receipts + bill allocations and ownership fallback', () => {
  const rows = computePropertyOutstandingRows({
    properties: [
      { PropertyID: 'P1', Flat_No: 'A-101', Block_Tower: 'A' } as any,
      { PropertyID: 'P2', Flat_No: 'A-102', Block_Tower: 'A' } as any,
    ],
    owners: [
      { OwnerID: 'O1', Owner_Name: 'Anirban Sen' } as any,
      { OwnerID: 'O2', Owner_Name: 'Riya Das' } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' } as any,
    ],
    invoices: [
      {
        InvoiceID: 'INV-1',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Owner_Name: '',
        Net_Charge_Amount: 3000,
        Paid_Amount: 0,
        Outstanding_Amount: 3000,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'INV-2',
        PropertyID: 'P2',
        Ownership_ID: 'OSH-2',
        OwnerID: 'O2',
        Owner_Name: 'Riya Das',
        Net_Charge_Amount: 2500,
        Paid_Amount: 2500,
        Outstanding_Amount: 0,
        Invoice_Status: 'Paid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-2', Receipt_Status: 'Confirmed' } as any,
    ],
    billAllocations: [
      { Transaction_ID: 'TXN-1', InvoiceID: 'INV-1', Allocated_Amount: 1000 } as any,
      { Transaction_ID: 'TXN-2', InvoiceID: 'INV-2', Allocated_Amount: 2500 } as any,
    ],
  });

  const p1 = rows.find((r) => r.propertyId === 'P1')!;
  const p2 = rows.find((r) => r.propertyId === 'P2')!;
  assert.equal(p1.ownerName, 'Anirban Sen');
  assert.equal(p1.totalPaid, 1000);
  assert.equal(p1.totalDue, 2000);
  assert.equal(p1.status, 'Pending');
  assert.equal(p2.totalDue, 0);
  assert.equal(p2.status, 'Clear');
});

test('computeOwnerOutstandingRows and computeOwnershipOutstandingClient aggregate properly and treat unallocated as 0 paid', () => {
  const invoices = [
    {
      InvoiceID: 'I1',
      PropertyID: 'P1',
      Ownership_ID: 'OSH-1',
      OwnerID: 'O1',
      Owner_Name: 'Owner One',
      Flat_Number: '101',
      Net_Charge_Amount: 2000,
      Paid_Amount: 500,
      Outstanding_Amount: 1500,
      Invoice_Status: 'Partially Paid',
    } as any,
    {
      InvoiceID: 'I2',
      PropertyID: 'P2',
      Ownership_ID: '',
      OwnerID: 'O1',
      Owner_Name: 'Owner One',
      Flat_Number: '102',
      Net_Charge_Amount: 1000,
      Paid_Amount: 0,
      Outstanding_Amount: 1000,
      Invoice_Status: 'Unpaid',
    } as any,
  ];
  const ownerRows = computeOwnerOutstandingRows({
    invoices,
    receipts: [{ Transaction_ID: 'TXN-A', Receipt_Status: 'Confirmed' } as any],
    billAllocations: [{ Transaction_ID: 'TXN-A', InvoiceID: 'I1', Ownership_ID: 'OSH-1', Allocated_Amount: 500 } as any],
    owners: [{ OwnerID: 'O1', Owner_Name: 'Owner One' } as any],
    properties: [],
  });
  assert.equal(ownerRows.length, 1);
  assert.equal(ownerRows[0].Property_Count, 2);
  assert.equal(ownerRows[0].Outstanding, 2500);

  // When Bill Wise Details has no allocations, Paid is strictly 0 (ignores Fund Inflow / legacy Paid_Amount)
  const ownershipRes = computeOwnershipOutstandingClient({
    invoices,
    receipts: [{ Transaction_ID: 'TXN-UNALLOC', Receipt_Status: 'Confirmed', Received_Amount: 900 } as any],
    billAllocations: [],
    ownerships: [{ Ownership_ID: 'OSH-1', Ownership_Status: 'Current', Ownership_Start_Date: '2025-04-01' } as any],
    properties: [],
    owners: [],
  });
  assert.equal(ownershipRes.summary.ownershipCount, 2);
  assert.equal(ownershipRes.summary.unlinkedInvoiceCount, 1);
  assert.equal(ownershipRes.data.find((d) => d.Ownership_ID === 'OSH-1')?.Total_Paid, 0);
  assert.equal(ownershipRes.summary.totalOutstanding, 3000);
});

test('resolveFYRangeForMonth matches Financial Year Master or Indian FY fallback', () => {
  const fy = resolveFYRangeForMonth('2026-05', [
    { FY_ID: 'FY26', FY_Name: 'FY 2026-2027', Start_Date: '2026-04-01', End_Date: '2027-03-31' } as any,
  ]);
  assert.equal(fy.fyId, 'FY26');
  assert.equal(fy.startDate, '2026-04-01');
  assert.equal(fy.endDate, '2027-03-31');

  const fallback = resolveFYRangeForMonth('2025-02', []);
  assert.equal(fallback.fyName, 'FY 2024-2025');
  assert.equal(fallback.startDate, '2024-04-01');
  assert.equal(fallback.endDate, '2025-03-31');
});

test('computeOwnershipOutstandingClient links Paid to Confirmed Fund Inflow Register and Bill Wise Details', () => {
  const res = computeOwnershipOutstandingClient({
    invoices: [
      {
        InvoiceID: 'I1',
        Invoice_Number: 'INV-101',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Owner_Name: 'Owner One',
        Flat_Number: '101',
        Net_Charge_Amount: 3700,
        Paid_Amount: 0,
        Outstanding_Amount: 3700,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'I2',
        Invoice_Number: 'INV-102',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Owner_Name: 'Owner One',
        Flat_Number: '101',
        Net_Charge_Amount: 3700,
        Paid_Amount: 0,
        Outstanding_Amount: 3700,
        Invoice_Status: 'Unpaid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed', Received_Amount: 3700 } as any,
      { Transaction_ID: 'TXN-2', Receipt_Status: 'Pending Verification', Received_Amount: 1500 } as any,
    ],
    billAllocations: [
      { Allocation_ID: 'ALL-1', Transaction_ID: 'TXN-1', InvoiceID: 'I1', Allocated_Amount: 3700 } as any,
      { Allocation_ID: 'ALL-2', Transaction_ID: 'TXN-2', InvoiceID: 'I2', Allocated_Amount: 1500 } as any,
    ],
    ownerships: [{ Ownership_ID: 'OSH-1', Ownership_Status: 'Current', Ownership_Start_Date: '2025-04-01' } as any],
    properties: [],
    owners: [],
  });
  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].Total_Billed, 7400);
  assert.equal(res.data[0].Total_Paid, 3700);
  assert.equal(res.data[0].Outstanding, 3700);
  assert.equal(res.summary.totalOutstanding, 3700);
});

test('computeOwnershipOutstandingClient sums Allocated_Amount from Bill Wise Details grouped by Ownership_ID and groups by Floor_No', () => {
  const res = computeOwnershipOutstandingClient({
    invoices: [
      {
        InvoiceID: 'INV-1',
        Invoice_Number: 'INV-001',
        PropertyID: 'P-G1',
        Ownership_ID: 'OSH-G1',
        OwnerID: 'O1',
        Owner_Name: 'Ground Owner',
        Flat_Number: 'G-01',
        Net_Charge_Amount: 3000,
        Paid_Amount: 0,
        Outstanding_Amount: 3000,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'INV-2',
        Invoice_Number: 'INV-002',
        PropertyID: 'P-201',
        Ownership_ID: 'OSH-201',
        OwnerID: 'O2',
        Owner_Name: 'Second Floor Owner',
        Flat_Number: '201',
        Net_Charge_Amount: 5000,
        Paid_Amount: 0,
        Outstanding_Amount: 5000,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'INV-3',
        Invoice_Number: 'INV-003',
        PropertyID: 'P-101',
        Ownership_ID: 'OSH-101',
        OwnerID: 'O3',
        Owner_Name: 'First Floor Owner',
        Flat_Number: '101',
        Net_Charge_Amount: 4000,
        Paid_Amount: 0,
        Outstanding_Amount: 4000,
        Invoice_Status: 'Unpaid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-A', Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-B', Receipt_Status: 'Confirmed' } as any,
      { Transaction_ID: 'TXN-PEND', Receipt_Status: 'Pending Verification' } as any,
    ],
    billAllocations: [
      // Multiple allocations for OSH-201 including one without InvoiceID (grouped strictly by Ownership_ID)
      { Allocation_ID: 'A1', Transaction_ID: 'TXN-A', InvoiceID: 'INV-2', Ownership_ID: 'OSH-201', Allocated_Amount: 1500 } as any,
      { Allocation_ID: 'A2', Transaction_ID: 'TXN-B', InvoiceID: '', Ownership_ID: 'OSH-201', Allocated_Amount: 1000 } as any,
      { Allocation_ID: 'A3', Transaction_ID: 'TXN-PEND', InvoiceID: 'INV-2', Ownership_ID: 'OSH-201', Allocated_Amount: 900 } as any,
      // Allocation for OSH-101 without Transaction_ID in receipts (direct Bill Wise Details entry)
      { Allocation_ID: 'A4', Transaction_ID: '', InvoiceID: 'INV-3', Ownership_ID: 'OSH-101', Allocated_Amount: 1200 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-G1', PropertyID: 'P-G1', OwnerID: 'O1', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-201', PropertyID: 'P-201', OwnerID: 'O2', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-101', PropertyID: 'P-101', OwnerID: 'O3', Ownership_Status: 'Current' } as any,
    ],
    properties: [
      { PropertyID: 'P-G1', Flat_No: 'G-01', Floor_No: 0 } as any,
      { PropertyID: 'P-101', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P-201', Flat_No: '201', Floor_No: 2 } as any,
    ],
    owners: [],
  });

  assert.equal(res.data.length, 3);
  const g1 = res.data.find((r: any) => r.Ownership_ID === 'OSH-G1')!;
  const f1 = res.data.find((r: any) => r.Ownership_ID === 'OSH-101')!;
  const f2 = res.data.find((r: any) => r.Ownership_ID === 'OSH-201')!;
  assert.equal(g1.Floor_No, 0);
  assert.equal(g1.Total_Paid, 0);
  assert.equal(g1.Outstanding, 3000);
  assert.equal(f1.Total_Paid, 1200);
  assert.equal(f1.Outstanding, 2800);
  assert.equal(f2.Total_Paid, 2500); // 1500 + 1000, pending 900 excluded
  assert.equal(f2.Outstanding, 2500);

  const floorGroups = groupOwnershipOutstandingByFloor(res.data);
  assert.equal(floorGroups.length, 3);
  assert.deepEqual(
    floorGroups.map((g) => g.floorLabel),
    ['Floor 0', 'Floor 1', 'Floor 2']
  );
  assert.equal(floorGroups[0].totalOutstanding, 3000);
  assert.equal(floorGroups[1].totalOutstanding, 2800);
  assert.equal(floorGroups[2].totalOutstanding, 2500);
});

test('computeOwnershipOutstandingClient checks Paid from Bill Wise Details against mentioned Invoice and Owner wise', () => {
  const res = computeOwnershipOutstandingClient({
    invoices: [
      {
        InvoiceID: 'INV-10',
        Invoice_Number: 'INV-2026-0010',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-10',
        OwnerID: 'OWN-1',
        Owner_Name: 'Amit Roy',
        Flat_Number: '101',
        Net_Charge_Amount: 5000,
        Paid_Amount: 0,
        Outstanding_Amount: 5000,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'INV-CANCEL',
        Invoice_Number: 'INV-2026-0011',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-10',
        OwnerID: 'OWN-1',
        Owner_Name: 'Amit Roy',
        Flat_Number: '101',
        Net_Charge_Amount: 2000,
        Paid_Amount: 0,
        Outstanding_Amount: 0,
        Invoice_Status: 'Cancelled',
      } as any,
      {
        InvoiceID: 'INV-20',
        Invoice_Number: 'INV-2026-0020',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-20',
        OwnerID: 'OWN-2',
        Owner_Name: 'Neha Sen',
        Flat_Number: '101',
        Net_Charge_Amount: 4000,
        Paid_Amount: 0,
        Outstanding_Amount: 4000,
        Invoice_Status: 'Unpaid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-10', Receipt_Status: 'Confirmed', OwnerID: 'OWN-1' } as any,
      { Transaction_ID: 'TXN-20', Receipt_Status: 'Confirmed', OwnerID: 'OWN-2' } as any,
    ],
    billAllocations: [
      // Valid case-insensitive match on InvoiceID, Ownership_ID, and OwnerID
      { Allocation_ID: 'AL-1', Transaction_ID: 'txn-10', InvoiceID: 'inv-10', Ownership_ID: 'osh-10', OwnerID: 'own-1', Allocated_Amount: 1500 } as any,
      // Valid match by Invoice_Number + OwnerID even when Ownership_ID is omitted
      { Allocation_ID: 'AL-2', Transaction_ID: 'TXN-10', InvoiceID: '', Invoice_Number: 'inv-2026-0010', Ownership_ID: '', OwnerID: 'OWN-1', Allocated_Amount: 500 } as any,
      // Excluded: references a Cancelled invoice even though Ownership_ID matches OSH-10
      { Allocation_ID: 'AL-3', Transaction_ID: 'TXN-10', InvoiceID: 'INV-CANCEL', Ownership_ID: 'OSH-10', OwnerID: 'OWN-1', Allocated_Amount: 2000 } as any,
      // Excluded: OwnerID mismatch against the mentioned invoice's owner (OWN-2 vs OWN-1)
      { Allocation_ID: 'AL-4', Transaction_ID: 'TXN-20', InvoiceID: 'INV-10', Ownership_ID: 'OSH-10', OwnerID: 'OWN-2', Allocated_Amount: 1000 } as any,
      // Excluded: Ownership_ID mismatch against the mentioned invoice (OSH-20 vs OSH-10)
      { Allocation_ID: 'AL-5', Transaction_ID: 'TXN-20', InvoiceID: 'INV-20', Ownership_ID: 'OSH-10', OwnerID: 'OWN-2', Allocated_Amount: 800 } as any,
      // Valid match for OSH-20 / OWN-2
      { Allocation_ID: 'AL-6', Transaction_ID: 'TXN-20', InvoiceID: 'INV-20', Ownership_ID: 'OSH-20', OwnerID: 'OWN-2', Allocated_Amount: 1200 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-10', PropertyID: 'P1', OwnerID: 'OWN-1', Ownership_Status: 'Past' } as any,
      { Ownership_ID: 'OSH-20', PropertyID: 'P1', OwnerID: 'OWN-2', Ownership_Status: 'Current' } as any,
    ],
    properties: [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any],
    owners: [
      { OwnerID: 'OWN-1', Owner_Name: 'Amit Roy' } as any,
      { OwnerID: 'OWN-2', Owner_Name: 'Neha Sen' } as any,
    ],
  });

  const osh10 = res.data.find((r: any) => r.Ownership_ID === 'OSH-10')!;
  const osh20 = res.data.find((r: any) => r.Ownership_ID === 'OSH-20')!;
  assert.equal(osh10.Total_Billed, 5000);
  assert.equal(osh10.Total_Paid, 2000); // 1500 + 500 only
  assert.equal(osh10.Outstanding, 3000);
  assert.equal(osh20.Total_Billed, 4000);
  assert.equal(osh20.Total_Paid, 1200);
  assert.equal(osh20.Outstanding, 2800);
});

test('computeOwnershipOutstandingClient matches Owner_Name via Owner Master when OwnerID is present on only one side', () => {
  const res = computeOwnershipOutstandingClient({
    invoices: [
      {
        InvoiceID: 'INV-30',
        Invoice_Number: 'INV-2026-0030',
        PropertyID: 'P3',
        Ownership_ID: 'OSH-30',
        OwnerID: '',
        Owner_Name: 'Suman Dutta',
        Flat_Number: '301',
        Net_Charge_Amount: 3500,
        Paid_Amount: 0,
        Outstanding_Amount: 3500,
        Invoice_Status: 'Unpaid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-30', Receipt_Status: 'Confirmed' } as any,
    ],
    billAllocations: [
      // OwnerID OWN-3 resolves to Suman Dutta via Owner Master -> matches!
      { Allocation_ID: 'AL-30', Transaction_ID: 'TXN-30', InvoiceID: 'INV-30', OwnerID: 'OWN-3', Allocated_Amount: 1500 } as any,
      // OwnerID OWN-4 resolves to Priya Sen -> mismatch -> excluded!
      { Allocation_ID: 'AL-31', Transaction_ID: 'TXN-30', InvoiceID: 'INV-30', OwnerID: 'OWN-4', Allocated_Amount: 1000 } as any,
    ],
    ownerships: [{ Ownership_ID: 'OSH-30', PropertyID: 'P3', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P3', Flat_No: '301', Floor_No: 3 } as any],
    owners: [
      { OwnerID: 'OWN-3', Owner_Name: 'Suman Dutta' } as any,
      { OwnerID: 'OWN-4', Owner_Name: 'Priya Sen' } as any,
    ],
  });

  assert.equal(res.data.length, 1);
  assert.equal(res.data[0].Total_Paid, 1500);
  assert.equal(res.data[0].Outstanding, 2000);
});

test('computeOwnershipOutstandingClient calculates Pending_Invoice_Count and eligible Due_Months using Bill_Period_From and Bill_Period_To', () => {
  const res = computeOwnershipOutstandingClient({
    asOfDate: '2026-11-28',
    invoices: [
      // Fully paid invoice from May 2026 -> should NOT count in Pending_Invoice_Count or Due_Months
      {
        InvoiceID: 'INV-MAY',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Billing_Date: '2026-05-01',
        Bill_Period_From: '2026-05-01',
        Bill_Period_To: '2026-05-31',
        Net_Charge_Amount: 3000,
        Invoice_Status: 'Paid',
      } as any,
      // Partially paid invoice from August 2026 (2000/3000 = 66.67% >= 50%) -> counts as 1 due month
      {
        InvoiceID: 'INV-AUG',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Billing_Date: '2026-08-01',
        Bill_Period_From: '2026-08-01',
        Bill_Period_To: '2026-08-31',
        Net_Charge_Amount: 3000,
        Invoice_Status: 'Partially Paid',
      } as any,
      // Unpaid invoice from November 2026 (100% >= 50%) -> counts as 1 due month
      {
        InvoiceID: 'INV-NOV',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Billing_Date: '2026-11-05',
        Bill_Period_From: '2026-11-01',
        Bill_Period_To: '2026-11-30',
        Net_Charge_Amount: 3000,
        Invoice_Status: 'Unpaid',
      } as any,
      // Another ownership with only a current-month unpaid invoice -> 1 due month
      {
        InvoiceID: 'INV-CUR',
        PropertyID: 'P2',
        Ownership_ID: 'OSH-2',
        OwnerID: 'O2',
        Billing_Date: '2026-11-10',
        Bill_Period_From: '2026-11-01',
        Bill_Period_To: '2026-11-30',
        Net_Charge_Amount: 2500,
        Invoice_Status: 'Unpaid',
      } as any,
    ],
    receipts: [{ Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed' } as any],
    billAllocations: [
      { Allocation_ID: 'A-1', Transaction_ID: 'TXN-1', InvoiceID: 'INV-MAY', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 3000 } as any,
      { Allocation_ID: 'A-2', Transaction_ID: 'TXN-1', InvoiceID: 'INV-AUG', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 1000 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' } as any,
    ],
    properties: [
      { PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 } as any,
    ],
    owners: [],
  });

  const osh1 = res.data.find((r: any) => r.Ownership_ID === 'OSH-1')!;
  const osh2 = res.data.find((r: any) => r.Ownership_ID === 'OSH-2')!;
  assert.equal(osh1.Invoice_Count, 3);
  assert.equal(osh1.Pending_Invoice_Count, 2); // INV-AUG + INV-NOV
  assert.equal(osh1.Oldest_Pending_Date, '2026-08-01');
  assert.equal(osh1.Due_Months, 2); // 1 (Aug) + 1 (Nov)
  assert.equal(osh1.Outstanding, 5000);

  assert.equal(osh2.Pending_Invoice_Count, 1);
  assert.equal(osh2.Oldest_Pending_Date, '2026-11-10');
  assert.equal(osh2.Due_Months, 1); // 1 (Nov)
});

test('computeOwnershipOutstandingClient segregates Ownership-wise Outstanding by Purpose with Rate Master fallback and reconciles totals', () => {
  const res = computeOwnershipOutstandingClient({
    asOfDate: '2026-11-28',
    invoices: [
      {
        InvoiceID: 'INV-M1',
        Invoice_Number: 'INV-001',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Owner_Name: 'Rina Sen',
        Flat_Number: '101',
        Purpose: 'Monthly Maintenance',
        Billing_Date: '2026-08-01',
        Bill_Period_From: '2026-08-01',
        Bill_Period_To: '2026-08-31',
        Net_Charge_Amount: 3000,
        Invoice_Status: 'Partially Paid',
      } as any,
      {
        InvoiceID: 'INV-SF1',
        Invoice_Number: 'INV-002',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Owner_Name: 'Rina Sen',
        Flat_Number: '101',
        Purpose: 'Sinking Fund',
        Billing_Date: '2026-10-01',
        Bill_Period_From: '2026-10-01',
        Bill_Period_To: '2026-10-31',
        Net_Charge_Amount: 5000,
        Invoice_Status: 'Unpaid',
      } as any,
      {
        InvoiceID: 'INV-CP1',
        Invoice_Number: 'INV-003',
        PropertyID: 'P2',
        Ownership_ID: 'OSH-2',
        OwnerID: 'O2',
        Owner_Name: 'Amit Das',
        Flat_Number: '201',
        Purpose: '',
        RateID: 'RATE-CP',
        Billing_Date: '2026-09-01',
        Bill_Period_From: '2026-09-01',
        Bill_Period_To: '2026-09-30',
        Net_Charge_Amount: 1500,
        Invoice_Status: 'Unpaid',
      } as any,
      // Fully paid Sinking Fund invoice for OSH-2 -> should NOT appear in Sinking Fund pending rows
      {
        InvoiceID: 'INV-SF2',
        Invoice_Number: 'INV-004',
        PropertyID: 'P2',
        Ownership_ID: 'OSH-2',
        OwnerID: 'O2',
        Owner_Name: 'Amit Das',
        Flat_Number: '201',
        Purpose: 'Sinking Fund',
        Billing_Date: '2026-09-01',
        Bill_Period_From: '2026-09-01',
        Bill_Period_To: '2026-09-30',
        Net_Charge_Amount: 4000,
        Invoice_Status: 'Paid',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-08-18' } as any,
      { Transaction_ID: 'TXN-2', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-09-22' } as any,
    ],
    billAllocations: [
      { Allocation_ID: 'A1', Transaction_ID: 'TXN-1', InvoiceID: 'INV-M1', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 1000 } as any,
      { Allocation_ID: 'A2', Transaction_ID: 'TXN-2', InvoiceID: 'INV-SF2', Ownership_ID: 'OSH-2', OwnerID: 'O2', Allocated_Amount: 4000 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' } as any,
    ],
    properties: [
      { PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P2', Flat_No: '201', Floor_No: 2 } as any,
    ],
    owners: [],
    rates: [{ RateID: 'RATE-CP', Purpose: 'Covered Car Parking' } as any],
  });

  // Combined ownership total: OSH-1 = 2000 + 5000 = 7000; OSH-2 = 1500; Total = 8500
  assert.equal(res.summary.ownershipCount, 2);
  assert.equal(res.summary.purposeCount, 3);
  assert.equal(res.summary.totalOutstanding, 8500);

  // Purpose-segregated rows: 3 rows total (OSH-1 Maint, OSH-1 Sinking Fund, OSH-2 Car Parking)
  assert.equal(res.purposeRows.length, 3);
  const byPurpose = groupOwnershipOutstandingByPurpose(res.purposeRows);
  assert.deepEqual(
    byPurpose.map((g) => [g.purposeLabel, g.totalOutstanding, g.ownershipCount]),
    [
      ['Sinking Fund', 5000, 1],
      ['Monthly Maintenance', 2000, 1],
      ['Covered Car Parking', 1500, 1],
    ]
  );

  // Sum across all Purpose groups equals overall summary.totalOutstanding
  const purposeSum = byPurpose.reduce((s, g) => s + g.totalOutstanding, 0);
  assert.equal(purposeSum, res.summary.totalOutstanding);

  // Per-purpose Due_Months and Last_Payment_Date computed accurately per Purpose
  const osh1Maint = res.purposeRows.find((r: any) => r.Ownership_ID === 'OSH-1' && r.Purpose === 'Monthly Maintenance')!;
  const osh1Sinking = res.purposeRows.find((r: any) => r.Ownership_ID === 'OSH-1' && r.Purpose === 'Sinking Fund')!;
  const osh2Parking = res.purposeRows.find((r: any) => r.Ownership_ID === 'OSH-2' && r.Purpose === 'Covered Car Parking')!;
  const osh1Combined = res.data.find((r: any) => r.Ownership_ID === 'OSH-1')!;
  assert.equal(osh1Maint.Due_Months, 1); // 2026-08
  assert.equal(osh1Maint.Last_Payment_Date, '2026-08-18');
  assert.equal(osh1Sinking.Due_Months, 1); // 2026-10
  assert.equal(osh1Sinking.Last_Payment_Date, ''); // Never paid any Sinking Fund bill
  assert.equal(osh2Parking.Last_Payment_Date, ''); // Never paid Covered Car Parking
  assert.equal(osh1Combined.Last_Payment_Date, '2026-08-18');
});

test('computeFloorSummaryFromPurposeGroups aggregates floor totals and deduplicates ownerships across purposes', () => {
  const summary = computeFloorSummaryFromPurposeGroups([
    {
      floorGroups: [
        {
          floorKey: '1',
          floorLabel: 'Floor 1',
          floorRank: 1,
          rows: [
            { Ownership_ID: 'OSH-1', PropertyID: 'P1', Total_Billed: 3000, Total_Paid: 1000, Outstanding: 2000 },
            { Ownership_ID: 'OSH-2', PropertyID: 'P2', Total_Billed: 2500, Total_Paid: 0, Outstanding: 2500 },
          ],
        },
        {
          floorKey: '2',
          floorLabel: 'Floor 2',
          floorRank: 2,
          rows: [
            { Ownership_ID: 'OSH-3', PropertyID: 'P3', Total_Billed: 4000, Total_Paid: 1000, Outstanding: 3000 },
          ],
        },
      ],
    },
    {
      floorGroups: [
        {
          floorKey: '1',
          floorLabel: 'Floor 1',
          floorRank: 1,
          rows: [
            { Ownership_ID: 'OSH-1', PropertyID: 'P1', Total_Billed: 5000, Total_Paid: 0, Outstanding: 5000 },
          ],
        },
      ],
    },
  ]);

  assert.equal(summary.length, 2);
  assert.equal(summary[0].floorLabel, 'Floor 1');
  assert.equal(summary[0].ownershipCount, 2); // OSH-1 deduplicated across 2 purposes + OSH-2
  assert.equal(summary[0].totalBilled, 10500);
  assert.equal(summary[0].totalPaid, 1000);
  assert.equal(summary[0].totalOutstanding, 9500);

  assert.equal(summary[1].floorLabel, 'Floor 2');
  assert.equal(summary[1].ownershipCount, 1);
  assert.equal(summary[1].totalOutstanding, 3000);
});

test('extractBillPeriodMonthKey and formatDueMonthsLabel handle DD-MMM-YYYY dates and format labels cleanly', () => {
  assert.equal(toReportDateKey('01-Aug-2026'), '2026-08-01');
  assert.equal(extractBillPeriodMonthKey('01-Aug-2026'), '2026-08');
  assert.equal(extractBillPeriodMonthKey('01-Sep-2026'), '2026-09');
  assert.equal(extractBillPeriodMonthKey('2026-10-01'), '2026-10');
  assert.equal(extractBillPeriodMonthKey('15/11/2026'), '2026-11');
  assert.equal(extractBillPeriodMonthKey(''), '');

  assert.equal(formatDueMonthsLabel(0), '0 Months');
  assert.equal(formatDueMonthsLabel(1), '1 Month');
  assert.equal(formatDueMonthsLabel(2), '2 Months');
  assert.equal(formatDueMonthsLabel(3), '3 Months');
  assert.equal(formatDueMonthsLabel(4), '4 Months');
  assert.equal(formatDueMonthsLabel(undefined), '0 Months');
  assert.equal(formatDueMonthsLabel(4, 'bn'), '4 মাস');
});

test('Ownership-wise Due Month uses calendar month/year diff between Bill_Period_From and Bill_Period_To with 50% eligibility threshold', () => {
  // Scenario 1: Four same-month outstanding invoices Aug-Nov 2026 (DD-MMM-YYYY) = 4 Months
  // Billing_Date / Due_Date are deliberately in Dec 2026 to prove they are NOT used.
  const s1 = computeOwnershipOutstandingClient({
    asOfDate: '2026-12-12',
    invoices: [
      { InvoiceID: 'S1-1', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Billing_Date: '2026-12-01', Due_Date: '2026-12-15', Bill_Period_From: '01-Aug-2026', Bill_Period_To: '31-Aug-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-2', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Billing_Date: '2026-12-01', Due_Date: '2026-12-15', Bill_Period_From: '01-Sep-2026', Bill_Period_To: '30-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-3', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Billing_Date: '2026-12-01', Due_Date: '2026-12-15', Bill_Period_From: '01-Oct-2026', Bill_Period_To: '31-Oct-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-4', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Billing_Date: '2026-12-01', Due_Date: '2026-12-15', Bill_Period_From: '01-Nov-2026', Bill_Period_To: '30-Nov-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [],
    billAllocations: [],
    ownerships: [{ Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any],
    owners: [{ OwnerID: 'O1', Owner_Name: 'Owner 1' } as any],
  });
  assert.equal(s1.data[0].Due_Months, 4);
  assert.equal(formatDueMonthsLabel(s1.data[0].Due_Months), '4 Months');

  // Also verify Owner-wise and Property-wise reports remain unaffected and produce 4 Months for Scenario 1
  const s1Prop = computePropertyOutstandingRows({
    properties: [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any],
    invoices: [
      { InvoiceID: 'S1-1', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Aug-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-2', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-3', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Oct-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-4', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Nov-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [],
    billAllocations: [],
    owners: [{ OwnerID: 'O1', Owner_Name: 'Owner 1' } as any],
    ownerships: [{ Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any],
  });
  assert.equal(s1Prop[0].dueMonths, 4);

  const s1Owner = computeOwnerOutstandingRows({
    invoices: [
      { InvoiceID: 'S1-1', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Aug-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-2', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-3', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Oct-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S1-4', PropertyID: 'P1', Ownership_ID: 'OWN-001', OwnerID: 'O1', Bill_Period_From: '01-Nov-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [],
    billAllocations: [],
    owners: [{ OwnerID: 'O1', Owner_Name: 'Owner 1' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any],
  });
  assert.equal(s1Owner[0].Due_Months, 4);

  // Scenario 2: Two distinct eligible invoices in August 2026 aggregate separately = 2 Months
  const s2 = computeOwnershipOutstandingClient({
    invoices: [
      { InvoiceID: 'S2-1', PropertyID: 'P1', Ownership_ID: 'OWN-002', OwnerID: 'O2', Purpose: 'Monthly Maintenance', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S2-2', PropertyID: 'P1', Ownership_ID: 'OWN-002', OwnerID: 'O2', Purpose: 'Sinking Fund', Bill_Period_From: '2026-08-15', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 800, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [],
    billAllocations: [],
    ownerships: [{ Ownership_ID: 'OWN-002', PropertyID: 'P1', OwnerID: 'O2', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '102', Floor_No: 1 } as any],
    owners: [],
  });
  assert.equal(s2.data[0].Due_Months, 2);
  assert.equal(formatDueMonthsLabel(s2.data[0].Due_Months), '2 Months');

  // Scenario 3: August and September outstanding, October fully paid = 2 Months
  const s3 = computeOwnershipOutstandingClient({
    invoices: [
      { InvoiceID: 'S3-AUG', PropertyID: 'P1', Ownership_ID: 'OWN-003', OwnerID: 'O3', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S3-SEP', PropertyID: 'P1', Ownership_ID: 'OWN-003', OwnerID: 'O3', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S3-OCT', PropertyID: 'P1', Ownership_ID: 'OWN-003', OwnerID: 'O3', Bill_Period_From: '2026-10-01', Bill_Period_To: '2026-10-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [{ Transaction_ID: 'TXN-OCT', Receipt_Status: 'Confirmed' } as any],
    billAllocations: [{ Allocation_ID: 'A-OCT', Transaction_ID: 'TXN-OCT', InvoiceID: 'S3-OCT', Ownership_ID: 'OWN-003', OwnerID: 'O3', Allocated_Amount: 500 } as any],
    ownerships: [{ Ownership_ID: 'OWN-003', PropertyID: 'P1', OwnerID: 'O3', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '103', Floor_No: 1 } as any],
    owners: [],
  });
  assert.equal(s3.data[0].Due_Months, 2);

  // Scenario 4: August 60% due (300/500 >= 50%) and September 100% unpaid = 2 Months
  const s4 = computeOwnershipOutstandingClient({
    invoices: [
      { InvoiceID: 'S4-AUG', PropertyID: 'P1', Ownership_ID: 'OWN-004', OwnerID: 'O4', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S4-SEP', PropertyID: 'P1', Ownership_ID: 'OWN-004', OwnerID: 'O4', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [{ Transaction_ID: 'TXN-PART', Receipt_Status: 'Confirmed' } as any],
    billAllocations: [{ Allocation_ID: 'A-PART', Transaction_ID: 'TXN-PART', InvoiceID: 'S4-AUG', Ownership_ID: 'OWN-004', OwnerID: 'O4', Allocated_Amount: 200 } as any],
    ownerships: [{ Ownership_ID: 'OWN-004', PropertyID: 'P1', OwnerID: 'O4', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '104', Floor_No: 1 } as any],
    owners: [],
  });
  assert.equal(s4.data[0].Due_Months, 2);
  assert.equal(s4.data[0].Outstanding, 800);

  // Scenario 5: All invoices fully paid -> 0 rows with outstanding, and Property-wise shows 0 Months
  const s5Invoices = [
    { InvoiceID: 'S5-AUG', PropertyID: 'P5', Ownership_ID: 'OWN-005', OwnerID: 'O5', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
  ];
  const s5Receipts = [{ Transaction_ID: 'TXN-5', Receipt_Status: 'Confirmed' } as any];
  const s5Allocs = [{ Allocation_ID: 'A-5', Transaction_ID: 'TXN-5', InvoiceID: 'S5-AUG', Ownership_ID: 'OWN-005', OwnerID: 'O5', Allocated_Amount: 500 } as any];
  const s5 = computeOwnershipOutstandingClient({
    invoices: s5Invoices,
    receipts: s5Receipts,
    billAllocations: s5Allocs,
    ownerships: [{ Ownership_ID: 'OWN-005', PropertyID: 'P5', OwnerID: 'O5', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P5', Flat_No: '105', Floor_No: 1 } as any],
    owners: [],
  });
  assert.equal(s5.data.length, 0);
  const s5Prop = computePropertyOutstandingRows({
    properties: [{ PropertyID: 'P5', Flat_No: '105', Floor_No: 1 } as any],
    invoices: s5Invoices,
    receipts: s5Receipts,
    billAllocations: s5Allocs,
    owners: [],
    ownerships: [{ Ownership_ID: 'OWN-005', PropertyID: 'P5', OwnerID: 'O5', Ownership_Status: 'Current' } as any],
  });
  assert.equal(s5Prop[0].dueMonths, 0);
  assert.equal(formatDueMonthsLabel(s5Prop[0].dueMonths), '0 Months');

  // Scenario 6: Cancelled, Draft, and Pending_Approval invoices must not contribute to the count
  const s6 = computeOwnershipOutstandingClient({
    invoices: [
      { InvoiceID: 'S6-ISS', PropertyID: 'P6', Ownership_ID: 'OWN-006', OwnerID: 'O6', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S6-CAN', PropertyID: 'P6', Ownership_ID: 'OWN-006', OwnerID: 'O6', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Cancelled' } as any,
      { InvoiceID: 'S6-DRF', PropertyID: 'P6', Ownership_ID: 'OWN-006', OwnerID: 'O6', Bill_Period_From: '2026-10-01', Bill_Period_To: '2026-10-31', Net_Charge_Amount: 500, Invoice_Status: 'Draft' } as any,
      { InvoiceID: 'S6-PND', PropertyID: 'P6', Ownership_ID: 'OWN-006', OwnerID: 'O6', Bill_Period_From: '2026-11-01', Bill_Period_To: '2026-11-30', Net_Charge_Amount: 500, Invoice_Status: 'Pending_Approval' } as any,
    ],
    receipts: [],
    billAllocations: [],
    ownerships: [{ Ownership_ID: 'OWN-006', PropertyID: 'P6', OwnerID: 'O6', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P6', Flat_No: '106', Floor_No: 1 } as any],
    owners: [],
  });
  assert.equal(s6.data[0].Due_Months, 1);
  assert.equal(s6.data[0].Outstanding, 500);

  // Scenario 7: Two different Ownership_ID records for the same PropertyID must be calculated separately
  const s7 = computeOwnershipOutstandingClient({
    invoices: [
      { InvoiceID: 'S7-OLD-1', PropertyID: 'P7', Ownership_ID: 'OWN-OLD', OwnerID: 'O-OLD', Bill_Period_From: '2026-06-01', Bill_Period_To: '2026-06-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S7-OLD-2', PropertyID: 'P7', Ownership_ID: 'OWN-OLD', OwnerID: 'O-OLD', Bill_Period_From: '2026-07-01', Bill_Period_To: '2026-07-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
      { InvoiceID: 'S7-NEW-1', PropertyID: 'P7', Ownership_ID: 'OWN-NEW', OwnerID: 'O-NEW', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 600, Invoice_Status: 'Issued' } as any,
    ],
    receipts: [],
    billAllocations: [],
    ownerships: [
      { Ownership_ID: 'OWN-OLD', PropertyID: 'P7', OwnerID: 'O-OLD', Ownership_Status: 'Previous' } as any,
      { Ownership_ID: 'OWN-NEW', PropertyID: 'P7', OwnerID: 'O-NEW', Ownership_Status: 'Current' } as any,
    ],
    properties: [{ PropertyID: 'P7', Flat_No: '107', Floor_No: 1 } as any],
    owners: [
      { OwnerID: 'O-OLD', Owner_Name: 'Old Owner' } as any,
      { OwnerID: 'O-NEW', Owner_Name: 'New Owner' } as any,
    ],
  });
  assert.equal(s7.data.length, 2);
  const oldRow = s7.data.find((r: any) => r.Ownership_ID === 'OWN-OLD')!;
  const newRow = s7.data.find((r: any) => r.Ownership_ID === 'OWN-NEW')!;
  assert.equal(oldRow.Due_Months, 2);
  assert.equal(newRow.Due_Months, 1);
});

test('Due Month formula & 50% threshold helpers validate all required examples and edge cases', () => {
  // Prompt examples: calendar month & year diff only (not day count)
  assert.equal(calculateInvoiceDueMonths('01-Sep-2021', '30-Sep-2021'), 1);
  assert.equal(calculateInvoiceDueMonths('27-Jun-2025', '25-Sep-2025'), 3);
  assert.equal(calculateInvoiceDueMonths('27-Jun-2025', '25-Sep-2026'), 15);
  assert.equal(calculateInvoiceDueMonths('31-Jan-2026', '01-Feb-2026'), 1);
  assert.equal(calculateInvoiceDueMonths('2025-06-27', '2025-09-25'), 3);
  assert.equal(calculateInvoiceDueMonths('2025-06-27', '2026-09-25'), 15);

  // Missing or invalid dates handled safely
  assert.equal(calculateInvoiceDueMonths('', '25-Sep-2025'), 0);
  assert.equal(calculateInvoiceDueMonths('27-Jun-2025', ''), 0);
  assert.equal(calculateInvoiceDueMonths('invalid-date', '25-Sep-2025'), 0);
  assert.equal(calculateInvoiceDueMonths('27-Jun-2025', 'bad-date'), 0);
  assert.equal(calculateInvoiceDueMonths(null, undefined), 0);

  // 50% eligibility threshold rules (per explicit prompt override)
  assert.equal(isInvoiceDueMonthEligible(200, 60), false); // 30% -> exclude
  assert.equal(isInvoiceDueMonthEligible(200, 99.98), false); // 49.99% -> exclude
  assert.equal(isInvoiceDueMonthEligible(200, 100), true); // 50% -> include
  assert.equal(isInvoiceDueMonthEligible(200, 140), true); // 70% -> include
  assert.equal(isInvoiceDueMonthEligible(200, 200), true); // 100% -> include
  assert.equal(isInvoiceDueMonthEligible(0, 100), false); // zero invoice amount -> exclude
  assert.equal(isInvoiceDueMonthEligible(-200, 100), false); // negative invoice amount -> exclude
  assert.equal(isInvoiceDueMonthEligible(200, 0), false); // zero outstanding -> exclude

  // Full Ownership-wise aggregation test matching prompt examples and InvoiceID deduplication
  const res = computeOwnershipOutstandingClient({
    invoices: [
      // Same-month invoice (1 month), 100% unpaid -> include (1)
      {
        InvoiceID: 'INV-SEP-2021',
        Invoice_Number: 'SO001/MNT/2021-22/0001',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '01-Sep-2021',
        Bill_Period_To: '30-Sep-2021',
        Net_Charge_Amount: 100,
        Invoice_Status: 'Issued',
      } as any,
      // Prompt Example 1: SO001/ELC/2025-26/0002 -> 200 invoice, 60 outstanding (30%) -> EXCLUDE
      {
        InvoiceID: 'INV-ELC-0002',
        Invoice_Number: 'SO001/ELC/2025-26/0002',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2025',
        Net_Charge_Amount: 200,
        Invoice_Status: 'Partially Paid',
      } as any,
      // Prompt Example 2: SO001/ELC/2025-26/0003 -> 200 invoice, 100 outstanding (50%) -> INCLUDE (3 months)
      {
        InvoiceID: 'INV-ELC-0003',
        Invoice_Number: 'SO001/ELC/2025-26/0003',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2025',
        Net_Charge_Amount: 200,
        Invoice_Status: 'Partially Paid',
      } as any,
      // Cross-year invoice: 27-Jun-2025 to 25-Sep-2026 = 15 months, 100% unpaid -> INCLUDE (15)
      {
        InvoiceID: 'INV-ELC-0004',
        Invoice_Number: 'SO001/ELC/2025-26/0004',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2026',
        Net_Charge_Amount: 500,
        Invoice_Status: 'Issued',
      } as any,
      // Duplicate InvoiceID row -> must NOT be counted twice
      {
        InvoiceID: 'INV-ELC-0004',
        Invoice_Number: 'SO001/ELC/2025-26/0004',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2026',
        Net_Charge_Amount: 500,
        Invoice_Status: 'Issued',
      } as any,
      // Invalid date invoice -> safely contributes 0 months
      {
        InvoiceID: 'INV-BAD-DATE',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: 'invalid',
        Bill_Period_To: '25-Sep-2026',
        Net_Charge_Amount: 100,
        Invoice_Status: 'Issued',
      } as any,
      // Zero amount invoice -> excluded
      {
        InvoiceID: 'INV-ZERO',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2026',
        Net_Charge_Amount: 0,
        Invoice_Status: 'Issued',
      } as any,
      // Cancelled invoice -> excluded
      {
        InvoiceID: 'INV-CANCELLED',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-ELIG',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2026',
        Net_Charge_Amount: 300,
        Invoice_Status: 'Cancelled',
      } as any,
    ],
    receipts: [
      { Transaction_ID: 'TXN-ELC-1', Receipt_Status: 'Confirmed', Date_Of_Received: '2025-10-01' } as any,
      { Transaction_ID: 'TXN-ELC-2', Receipt_Status: 'Confirmed', Date_Of_Received: '2025-10-05' } as any,
    ],
    billAllocations: [
      // Paid 140 on INV-ELC-0002 (200 invoice) -> Outstanding_After = 60 (30%) -> EXCLUDED
      { Allocation_ID: 'AE-1', Transaction_ID: 'TXN-ELC-1', InvoiceID: 'INV-ELC-0002', Ownership_ID: 'OSH-ELIG', OwnerID: 'O1', Invoice_Amount: 200, Allocated_Amount: 140, Outstanding_After: 60 } as any,
      // Paid 40 + 60 = 100 on INV-ELC-0003 (200 invoice) -> Outstanding_After = 100 (50%) -> INCLUDED
      { Allocation_ID: 'AE-2', Transaction_ID: 'TXN-ELC-1', InvoiceID: 'INV-ELC-0003', Ownership_ID: 'OSH-ELIG', OwnerID: 'O1', Invoice_Amount: 200, Allocated_Amount: 40, Outstanding_After: 160 } as any,
      { Allocation_ID: 'AE-3', Transaction_ID: 'TXN-ELC-2', InvoiceID: 'INV-ELC-0003', Ownership_ID: 'OSH-ELIG', OwnerID: 'O1', Invoice_Amount: 200, Allocated_Amount: 60, Outstanding_After: 100 } as any,
    ],
    ownerships: [{ Ownership_ID: 'OSH-ELIG', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any],
    properties: [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any],
    owners: [{ OwnerID: 'O1', Owner_Name: 'Test Owner' } as any],
  });

  // Total eligible Due Months: 1 (Sep 2021) + 0 (30% excluded) + 3 (50% included) + 15 (deduped) = 19
  assert.equal(res.data[0].Due_Months, 19);
  assert.equal(res.purposeRows[0].Due_Months, 19);
});

test('Flat 304 (OSH-014) regression: reconciles all 115 Bill Wise Details allocations across edge cases and validates equation', () => {
  // 64 valid Issued invoices summing to ₹15,558.00 (63 * 243 + 1 * 249 = 15309 + 249 = 15558)
  const invoices: any[] = [];
  for (let i = 1; i <= 64; i++) {
    const net = i === 64 ? 249 : 243;
    const yr = 2021 + Math.floor((i - 1) / 12);
    const mo = String(((i - 1) % 12) + 1).padStart(2, '0');
    invoices.push({
      InvoiceID: `INV-304-${String(i).padStart(3, '0')}`,
      Invoice_Number: `BILL/304/${String(i).padStart(3, '0')}`,
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Owner_Name: 'Santosh Banik',
      Flat_Number: '304',
      Purpose: 'Maintenance',
      Billing_Date: `${yr}-${mo}-01`,
      Bill_Period_From: `${yr}-${mo}-01`,
      Net_Charge_Amount: net,
      Paid_Amount: 0,
      Previously_Paid: 9999, // Must never be double-counted
      Invoice_Status: i === 64 ? 'Unpaid' : 'Paid',
    });
  }
  // Extra Draft, Pending_Approval, Cancelled invoices must be excluded
  invoices.push(
    { InvoiceID: 'INV-304-DRF', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Net_Charge_Amount: 500, Invoice_Status: 'Draft' },
    { InvoiceID: 'INV-304-PND', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Net_Charge_Amount: 500, Invoice_Status: 'Pending_Approval' },
    { InvoiceID: 'INV-304-CAN', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Net_Charge_Amount: 500, Invoice_Status: 'Cancelled' }
  );

  // 58 Confirmed receipts totaling ₹15,347.00 + Cancelled/Draft receipts + duplicate TXN edge case
  const receipts: any[] = [];
  for (let i = 1; i <= 58; i++) {
    // 57 * 260 = 14820; 58th = 527 => total = 15347
    const recAmt = i === 58 ? 527 : 260;
    receipts.push({
      Transaction_ID: `TXN-304-${String(i).padStart(3, '0')}`,
      Receipt_Number: `REC-304-${String(i).padStart(3, '0')}`,
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Owner_Name: 'Santosh Banik',
      Receipt_Status: 'Confirmed',
      Date_Of_Received: '2026-06-15',
      Received_Amount: recAmt,
    });
  }
  // Duplicate TXN-304-058 row with Pending Verification after Confirmed must not downgrade Confirmed status
  receipts.push(
    { Transaction_ID: 'TXN-304-058', Receipt_Status: 'Pending Verification', Received_Amount: 0 },
    { Transaction_ID: 'TXN-304-CAN', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Receipt_Status: 'Cancelled', Received_Amount: 1000 },
    { Transaction_ID: 'TXN-304-DRF', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Receipt_Status: 'Draft', Received_Amount: 1000 }
  );

  // 115 valid allocations summing to ₹15,347.00:
  // Invoices 1..51 (51 invoices * 243 = 12,393) -> 2 split allocations each = 102 allocations (143 + 100)
  // Invoices 52..62 (11 invoices * 243 = 2,673) -> 1 allocation each = 11 allocations (243 each)
  // Invoice 63 (243): ₹243 allocation with Invoice_Number '#N/A' and minor Owner_Name diff = 1 allocation
  // Invoice 64 (249): ₹38 partial allocation via swapped Invoice_Number + Flat No as PropertyID + blank Allocation_Date = 1 allocation
  // Total = 102 + 11 + 1 + 1 = 115 allocations; Amount = 12393 + 2673 + 243 + 38 = 15,347.00
  const billAllocations: any[] = [];
  let allocCounter = 1;
  for (let i = 1; i <= 51; i++) {
    const txnId = `TXN-304-${String(i).padStart(3, '0')}`;
    const invId = `INV-304-${String(i).padStart(3, '0')}`;
    billAllocations.push(
      {
        Allocation_ID: `AL-304-${allocCounter++}`,
        Transaction_ID: txnId,
        InvoiceID: invId,
        Ownership_ID: 'OSH-014',
        PropertyID: 'PROP-0304',
        OwnerID: 'OWNER-014',
        Allocated_Amount: 143,
        Previously_Paid: 500,
        Outstanding_Before: 243,
        Outstanding_After: 100,
      },
      {
        Allocation_ID: `AL-304-${allocCounter++}`,
        Transaction_ID: txnId,
        InvoiceID: invId,
        Ownership_ID: 'OSH-014',
        PropertyID: 'PROP-0304',
        OwnerID: '', // Blank optional OwnerID
        Allocated_Amount: 100,
        Allocation_Date: '',
      }
    );
  }
  for (let i = 52; i <= 62; i++) {
    billAllocations.push({
      Allocation_ID: `AL-304-${allocCounter++}`,
      Transaction_ID: `TXN-304-${String(i - 1).padStart(3, '0')}`,
      InvoiceID: `INV-304-${String(i).padStart(3, '0')}`,
      Ownership_ID: 'OSH-014',
      PropertyID: 'PROP-0304',
      OwnerID: 'OWNER-014',
      Allocated_Amount: 243,
    });
  }
  // 114th allocation: valid InvoiceID with '#N/A' Invoice_Number + short Owner_Name + blank OwnerID (₹243)
  billAllocations.push({
    Allocation_ID: `AL-304-${allocCounter++}`,
    Transaction_ID: 'REC-304-057', // Receipt number fallback
    InvoiceID: 'INV-304-063',
    Invoice_Number: '#N/A',
    Ownership_ID: 'OSH-014',
    PropertyID: 'PROP-0304',
    OwnerID: '',
    Owner_Name: 'S. Banik',
    Allocated_Amount: 243,
    Allocation_Date: '2020-01-01', // Historical date must not be excluded
  });
  // 115th allocation: swapped InvoiceID/Invoice_Number, Flat_No '304' as PropertyID, missing Ownership_ID (₹38 -> ₹249 - ₹38 = ₹211 due)
  billAllocations.push({
    Allocation_ID: `AL-304-${allocCounter++}`,
    Transaction_ID: 'TXN-304-058',
    InvoiceID: 'BILL/304/064',
    Invoice_Number: '',
    Ownership_ID: '',
    PropertyID: '304',
    OwnerID: 'OWNER-014',
    Allocated_Amount: 38,
    Allocation_Date: '',
  });
  // Excluded rows that must NOT be added
  billAllocations.push(
    { Allocation_ID: 'AL-CAN', Transaction_ID: 'TXN-304-CAN', InvoiceID: 'INV-304-064', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 211 },
    { Allocation_ID: 'AL-DRF', Transaction_ID: 'TXN-304-DRF', InvoiceID: 'INV-304-064', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 211 },
    { Allocation_ID: 'AL-UNALLOC', Transaction_ID: 'TXN-304-058', InvoiceID: 'UNALLOCATED_ADVANCE', Invoice_Number: '#N/A', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 500 },
    { Allocation_ID: 'AL-VOID', Transaction_ID: 'TXN-304-058', InvoiceID: 'INV-304-064', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 100, Allocation_Status: 'Void' }
  );

  const ownerships = [{ Ownership_ID: 'OSH-014', PropertyID: 'PROP-0304', OwnerID: 'OWNER-014', Ownership_Status: 'Current' } as any];
  const properties = [{ PropertyID: 'PROP-0304', Flat_No: '304', Floor_No: 3 } as any];
  const owners = [{ OwnerID: 'OWNER-014', Owner_Name: 'Santosh Banik' } as any];

  const outRes = computeOwnershipOutstandingClient({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
  });

  assert.equal(outRes.data.length, 1);
  assert.equal(outRes.data[0].Ownership_ID, 'OSH-014');
  assert.equal(outRes.data[0].Invoice_Count, 64);
  assert.equal(outRes.data[0].Total_Billed, 15558);
  assert.equal(outRes.data[0].Total_Paid, 15347);
  assert.equal(outRes.data[0].Outstanding, 211);
  assert.equal(outRes.validation.valid, true);
  assert.equal(outRes.validation.discrepancyCount, 0);
  assert.equal(outRes.summary.validationValid, true);
  assert.equal(outRes.purposeRows[0].Total_Billed, 15558);
  assert.equal(outRes.purposeRows[0].Total_Paid, 15347);
  assert.equal(outRes.purposeRows[0].Outstanding, 211);

  const stmtRes = computeOwnershipStatementClient({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
  });
  assert.equal(stmtRes.data.length, 1);
  assert.equal(stmtRes.data[0].Total_Billed, 15558);
  assert.equal(stmtRes.data[0].Total_Received, 15347);
  assert.equal(stmtRes.data[0].Total_Paid, 15347);
  assert.equal(stmtRes.data[0].Outstanding, 211);
  assert.equal(stmtRes.validation.valid, true);
  assert.equal(stmtRes.summary.validationValid, true);

  const invBills = computeInvoiceOutstandingBills(invoices, billAllocations, receipts);
  const validBills = invBills.filter((b) => !['Draft', 'Pending_Approval', 'Cancelled'].includes(String(b.Invoice_Status)));
  const totalInvOutstanding = validBills.reduce((s, b) => s + b.Calculated_Outstanding, 0);
  assert.equal(totalInvOutstanding, 211);

  const badValidation = validateOwnershipBalanceEquations([
    { Ownership_ID: 'OSH-014', PropertyID: 'PROP-0304', Total_Billed: 15558, Total_Paid: 15068, Outstanding: 211 },
  ]);
  assert.equal(badValidation.valid, false);
  assert.equal(badValidation.discrepancyCount, 1);
  assert.equal(badValidation.discrepancies[0].Expected_Outstanding, 490);
});

test('buildOwnerOutstandingStatementPrintData isolates Ownership_ID periods, excludes cancelled records, matches owner dues, and filters by FY & Owner', () => {
  const properties = [
    { PropertyID: 'PROP-101', Flat_No: '101', Floor_No: 1 } as any,
    { PropertyID: 'PROP-202', Flat_No: '202', Floor_No: 2 } as any,
  ];
  const owners = [
    { OwnerID: 'OWN-OLD', Owner_Name: 'Ramesh Sen' } as any,
    { OwnerID: 'OWN-NEW', Owner_Name: 'Sujata Roy' } as any,
  ];
  const ownerships = [
    {
      Ownership_ID: 'OSH-101-OLD',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-OLD',
      Ownership_Start_Date: '2020-04-01',
      Ownership_End_Date: '2026-06-30',
      Ownership_Status: 'Previous',
    } as any,
    {
      Ownership_ID: 'OSH-101-NEW',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-NEW',
      Ownership_Start_Date: '2026-07-01',
      Ownership_End_Date: '',
      Ownership_Status: 'Current',
    } as any,
    {
      Ownership_ID: 'OSH-202',
      PropertyID: 'PROP-202',
      OwnerID: 'OWN-NEW',
      Ownership_Start_Date: '2025-04-01',
      Ownership_End_Date: '',
      Ownership_Status: 'Current',
    } as any,
  ];
  const rates = [{ RateID: 'RATE-SF', Purpose: 'Sinking Fund' } as any];

  const invoices = [
    // Historical ownership period on Flat 101 (unpaid 1200)
    {
      InvoiceID: 'INV-1',
      Invoice_Number: 'BILL-001',
      Ownership_ID: 'OSH-101-OLD',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-OLD',
      Billing_Date: '2026-05-01',
      Bill_Period_From: '2026-05-01',
      Bill_Period_To: '2026-05-31',
      Purpose: 'Maintenance',
      Net_Charge_Amount: 2000,
      Invoice_Status: 'Partially Paid',
    } as any,
    // New ownership period on Flat 101 (unpaid 1500)
    {
      InvoiceID: 'INV-2',
      Invoice_Number: 'BILL-002',
      Ownership_ID: 'OSH-101-NEW',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-NEW',
      Billing_Date: '2026-08-01',
      Bill_Period_From: '2026-08-01',
      Bill_Period_To: '2026-08-31',
      RateID: 'RATE-SF',
      Net_Charge_Amount: 1500,
      Invoice_Status: 'Issued',
    } as any,
    // Fully paid invoice for OSH-202 -> should NOT appear in outstanding invoice details
    {
      InvoiceID: 'INV-3',
      Invoice_Number: 'BILL-003',
      Ownership_ID: 'OSH-202',
      PropertyID: 'PROP-202',
      OwnerID: 'OWN-NEW',
      Billing_Date: '2026-08-01',
      Bill_Period_From: '2026-08-01',
      Purpose: 'Maintenance',
      Net_Charge_Amount: 1000,
      Invoice_Status: 'Paid',
    } as any,
    // Prior FY unpaid invoice for OSH-202 -> excluded when FY 2026-27 is active, included when ALL FY
    {
      InvoiceID: 'INV-4',
      Invoice_Number: 'BILL-004',
      Ownership_ID: 'OSH-202',
      PropertyID: 'PROP-202',
      OwnerID: 'OWN-NEW',
      Billing_Date: '2026-02-01',
      Bill_Period_From: '2026-02-01',
      Purpose: 'Maintenance',
      Net_Charge_Amount: 900,
      Invoice_Status: 'Issued',
    } as any,
    // Cancelled & Draft invoices must always be excluded
    {
      InvoiceID: 'INV-CAN',
      Invoice_Number: 'BILL-CAN',
      Ownership_ID: 'OSH-101-NEW',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-NEW',
      Billing_Date: '2026-09-01',
      Net_Charge_Amount: 5000,
      Invoice_Status: 'Cancelled',
    } as any,
    {
      InvoiceID: 'INV-DRF',
      Invoice_Number: 'BILL-DRF',
      Ownership_ID: 'OSH-101-NEW',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-NEW',
      Billing_Date: '2026-09-01',
      Net_Charge_Amount: 5000,
      Invoice_Status: 'Draft',
    } as any,
  ];

  const receipts = [
    { Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed', Ownership_ID: 'OSH-101-OLD', OwnerID: 'OWN-OLD' } as any,
    { Transaction_ID: 'TXN-2', Receipt_Status: 'Confirmed', Ownership_ID: 'OSH-202', OwnerID: 'OWN-NEW' } as any,
    { Transaction_ID: 'TXN-CAN', Receipt_Status: 'Cancelled', Ownership_ID: 'OSH-101-NEW', OwnerID: 'OWN-NEW' } as any,
  ];

  const billAllocations = [
    { Allocation_ID: 'AL-1', Transaction_ID: 'TXN-1', InvoiceID: 'INV-1', Ownership_ID: 'OSH-101-OLD', OwnerID: 'OWN-OLD', Allocated_Amount: 800 } as any,
    { Allocation_ID: 'AL-2', Transaction_ID: 'TXN-2', InvoiceID: 'INV-3', Ownership_ID: 'OSH-202', OwnerID: 'OWN-NEW', Allocated_Amount: 1000 } as any,
    // Cancelled receipt allocation must NOT count
    { Allocation_ID: 'AL-CAN', Transaction_ID: 'TXN-CAN', InvoiceID: 'INV-2', Ownership_ID: 'OSH-101-NEW', OwnerID: 'OWN-NEW', Allocated_Amount: 500 } as any,
  ];

  // 1. Cumulative check matches computeOwnerOutstandingRows exactly
  const allData = buildOwnerOutstandingStatementPrintData({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
    rates,
  });
  const ownerDuesAll = computeOwnerOutstandingRows({
    invoices,
    receipts,
    billAllocations,
    owners,
    properties,
  });
  const totalFromOwnerRows = ownerDuesAll.reduce((s: number, r: any) => s + r.Outstanding, 0);

  assert.equal(allData.selectedOwnerName, '');
  assert.equal(allData.blocks.length, 3);
  assert.equal(allData.totals.ownerCount, 2);
  assert.equal(allData.totals.ownershipCount, 3);
  assert.equal(allData.totals.invoiceCount, 3);
  assert.equal(allData.totals.totalInvoiceAmount, 4400); // 2000 + 1500 + 900
  assert.equal(allData.totals.totalPaidAmount, 800);
  assert.equal(allData.totals.totalOutstandingAmount, 3600);
  assert.equal(allData.totals.totalOutstandingAmount, totalFromOwnerRows);

  // Separate Ownership_ID blocks for Flat 101 preserve historical dates without mixing liabilities
  const oldBlock = allData.blocks.find((b) => b.Ownership_ID === 'OSH-101-OLD')!;
  const newBlock = allData.blocks.find((b) => b.Ownership_ID === 'OSH-101-NEW')!;
  assert.equal(oldBlock.Owner_Name, 'Ramesh Sen');
  assert.equal(oldBlock.Ownership_Start_Date, '2020-04-01');
  assert.equal(oldBlock.Ownership_End_Date, '2026-06-30');
  assert.equal(oldBlock.Total_Outstanding_Amount, 1200);
  assert.equal(newBlock.Owner_Name, 'Sujata Roy');
  assert.equal(newBlock.Ownership_Start_Date, '2026-07-01');
  assert.equal(newBlock.Ownership_End_Date, '');
  assert.equal(newBlock.Total_Outstanding_Amount, 1500);
  assert.equal(newBlock.invoices[0].Purpose, 'Sinking Fund');

  // 2. FY + Owner filter check
  const filtered = buildOwnerOutstandingStatementPrintData({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
    rates,
    fyStartDate: '2026-04-01',
    fyEndDate: '2027-03-31',
    selectedOwnerKey: 'OWN-NEW',
  });
  const filteredOwnerDues = computeOwnerOutstandingRows({
    invoices,
    receipts,
    billAllocations,
    owners,
    properties,
    fyStartDate: '2026-04-01',
    fyEndDate: '2027-03-31',
    selectedOwnerKey: 'OWN-NEW',
  });
  assert.equal(filtered.selectedOwnerName, 'Sujata Roy');
  assert.equal(filtered.blocks.length, 1);
  assert.equal(filtered.blocks[0].Ownership_ID, 'OSH-101-NEW');
  assert.equal(filtered.totals.totalOutstandingAmount, 1500);
  assert.equal(filteredOwnerDues.length, 1);
  assert.equal(filteredOwnerDues[0].Outstanding, 1500);
});

test('computeOwnershipOutstandingClient resolves Last_Payment_Date for timestamped receipt dates and blank-Ownership_ID receipts', () => {
  const properties = [{ PropertyID: 'PROP-501', Flat_No: '501', Floor_No: 5 }] as any[];
  const owners = [{ OwnerID: 'OWN-501', Owner_Name: 'Ramesh Sen' }] as any[];
  const ownerships = [
    {
      Ownership_ID: 'OSH-501',
      PropertyID: 'PROP-501',
      OwnerID: 'OWN-501',
      Ownership_Start_Date: '2025-01-01',
      Ownership_Status: 'Current',
    },
  ] as any[];
  const invoices = [
    {
      InvoiceID: 'INV-501-1',
      Ownership_ID: 'OSH-501',
      PropertyID: 'PROP-501',
      OwnerID: 'OWN-501',
      Purpose: 'Maintenance',
      Billing_Date: '2026-08-01',
      Bill_Period_From: '2026-08-01',
      Net_Charge_Amount: 1000,
      Invoice_Status: 'Issued',
    },
    {
      InvoiceID: 'INV-501-2',
      Ownership_ID: 'OSH-501',
      PropertyID: 'PROP-501',
      OwnerID: 'OWN-501',
      Purpose: 'Maintenance',
      Billing_Date: '2026-09-01',
      Bill_Period_From: '2026-09-01',
      Net_Charge_Amount: 1000,
      Invoice_Status: 'Issued',
    },
  ] as any[];
  const receipts = [
    {
      Transaction_ID: 'TXN-501',
      Receipt_Status: 'Confirmed',
      PropertyID: 'PROP-501',
      OwnerID: 'OWN-501',
      Ownership_ID: '',
      Date_Of_Received: '14-Sep-2026 16:45:00',
      Received_Amount: 1000,
    },
  ] as any[];
  const billAllocations = [
    {
      Allocation_ID: 'AL-501',
      Transaction_ID: 'TXN-501',
      InvoiceID: 'INV-501-1',
      Ownership_ID: 'OSH-501',
      PropertyID: 'PROP-501',
      OwnerID: 'OWN-501',
      Allocated_Amount: 1000,
    },
  ] as any[];

  const res = computeOwnershipOutstandingClient({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
  });

  assert.equal(res.purposeRows.length, 1);
  assert.equal(res.purposeRows[0].Last_Payment_Date, '2026-09-14');
  assert.equal(res.data[0].Last_Payment_Date, '2026-09-14');
});
