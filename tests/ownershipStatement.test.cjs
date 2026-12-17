const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const codeGsSource = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const context = {};
vm.runInNewContext(codeGsSource, context, { timeout: 5000 });
const buildStatement = vm.runInContext('buildOwnershipStatementRows_', context);
const buildOutstanding = vm.runInContext('buildOwnershipOutstandingRows_', context);

test('apps script buildOwnershipStatementRows_ includes all owners (outstanding, zero, advance, no invoices, transfer) and ignores invalid records', () => {
  const result = buildStatement(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OSH-DUE', PropertyID: 'P1', OwnerID: 'O1', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 3000, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OSH-PAID', PropertyID: 'P2', OwnerID: 'O2', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' },
      { InvoiceID: 'I3', Ownership_ID: 'OSH-ADV', PropertyID: 'P3', OwnerID: 'O3', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' },
      { InvoiceID: 'I4', Ownership_ID: 'OSH-PART', PropertyID: 'P5', OwnerID: 'O5', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I4C', Ownership_ID: 'OSH-PART', PropertyID: 'P5', OwnerID: 'O5', Billing_Date: '2026-09-01', Bill_Period_From: '2026-09-01', Net_Charge_Amount: 900, Invoice_Status: 'Cancelled' },
      { InvoiceID: 'I4D', Ownership_ID: 'OSH-PART', PropertyID: 'P5', OwnerID: 'O5', Billing_Date: '2026-10-01', Bill_Period_From: '2026-10-01', Net_Charge_Amount: 900, Invoice_Status: 'Draft' },
      { InvoiceID: 'I4P', Ownership_ID: 'OSH-PART', PropertyID: 'P5', OwnerID: 'O5', Billing_Date: '2026-11-01', Bill_Period_From: '2026-11-01', Net_Charge_Amount: 900, Invoice_Status: 'Pending_Approval' },
      { InvoiceID: 'I5', Ownership_ID: 'OSH-OLD', PropertyID: 'P6', OwnerID: 'O6', Billing_Date: '2026-05-01', Bill_Period_From: '2026-05-01', Net_Charge_Amount: 4000, Invoice_Status: 'Issued' },
      { InvoiceID: 'I6', Ownership_ID: 'OSH-NEW', PropertyID: 'P6', OwnerID: 'O7', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1200, Invoice_Status: 'Issued' },
    ],
    [
      { Ownership_ID: 'OSH-DUE', PropertyID: 'P1', OwnerID: 'O1', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-PAID', PropertyID: 'P2', OwnerID: 'O2', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-ADV', PropertyID: 'P3', OwnerID: 'O3', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-EMPTY', PropertyID: 'P4', OwnerID: 'O4', Ownership_Start_Date: '2026-01-01', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-PART', PropertyID: 'P5', OwnerID: 'O5', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-OLD', PropertyID: 'P6', OwnerID: 'O6', Ownership_Start_Date: '2024-04-01', Ownership_End_Date: '2026-05-31', Ownership_Status: 'Transferred' },
      { Ownership_ID: 'OSH-NEW', PropertyID: 'P6', OwnerID: 'O7', Ownership_Start_Date: '2026-06-01', Ownership_Status: 'Current' },
    ],
    [
      { PropertyID: 'P1', Flat_No: '101', Floor_No: 1 },
      { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 },
      { PropertyID: 'P3', Flat_No: '103', Floor_No: 1 },
      { PropertyID: 'P4', Flat_No: '201', Floor_No: 2 },
      { PropertyID: 'P5', Flat_No: '202', Floor_No: 2 },
      { PropertyID: 'P6', Flat_No: '301', Floor_No: 3 },
    ],
    [
      { OwnerID: 'O1', Owner_Name: 'Aarav Sen' },
      { OwnerID: 'O2', Owner_Name: 'Bina Roy' },
      { OwnerID: 'O3', Owner_Name: 'Chandan Das' },
      { OwnerID: 'O4', Owner_Name: 'Debika Pal' },
      { OwnerID: 'O5', Owner_Name: 'Eshan Bose' },
      { OwnerID: 'O6', Owner_Name: 'Farah Khan' },
      { OwnerID: 'O7', Owner_Name: 'Gaurav Mitra' },
    ],
    [
      { Transaction_ID: 'TXN-PEND', Ownership_ID: 'OSH-DUE', Receipt_Status: 'Pending Verification', Date_Of_Received: '2026-09-01', Received_Amount: 1000 },
      { Transaction_ID: 'TXN-PAID', Ownership_ID: 'OSH-PAID', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-08-10', Received_Amount: 2000 },
      { Transaction_ID: 'TXN-ADV', Ownership_ID: 'OSH-ADV', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-08-12', Received_Amount: 5000 },
      { Transaction_ID: 'TXN-PART', Ownership_ID: 'OSH-PART', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-08-15', Received_Amount: 1000 },
      { Transaction_ID: 'TXN-NEW', Ownership_ID: 'OSH-NEW', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-08-16', Received_Amount: 2000 },
    ],
    [
      { Allocation_ID: 'AL-0', Transaction_ID: 'TXN-PEND', InvoiceID: 'I1', Ownership_ID: 'OSH-DUE', OwnerID: 'O1', Allocation_Date: '2026-09-01', Allocated_Amount: 1000 },
      { Allocation_ID: 'AL-1', Transaction_ID: 'TXN-PAID', InvoiceID: 'I2', Ownership_ID: 'OSH-PAID', OwnerID: 'O2', Allocation_Date: '2026-08-10', Allocated_Amount: 2000 },
      { Allocation_ID: 'AL-2', Transaction_ID: 'TXN-ADV', InvoiceID: 'I3', Ownership_ID: 'OSH-ADV', OwnerID: 'O3', Allocation_Date: '2026-08-12', Allocated_Amount: 2000 },
      { Allocation_ID: 'AL-LEGACY', Transaction_ID: 'TXN-ADV', InvoiceID: 'UNALLOCATED_ADVANCE', Invoice_Number: '#N/A', Ownership_ID: 'OSH-ADV', OwnerID: 'O3', Allocation_Date: '2026-08-12', Allocated_Amount: 3000 },
      { Allocation_ID: 'AL-3', Transaction_ID: 'TXN-PART', InvoiceID: 'I4', Ownership_ID: 'OSH-PART', OwnerID: 'O5', Allocation_Date: '2026-08-15', Allocated_Amount: 1000 },
      { Allocation_ID: 'AL-4', Transaction_ID: 'TXN-NEW', InvoiceID: 'I6', Ownership_ID: 'OSH-NEW', OwnerID: 'O7', Allocation_Date: '2026-08-16', Allocated_Amount: 1200 },
    ],
    [],
    { fyStartDate: '2026-04-01', fyEndDate: '2027-03-31', asOfDate: '2026-12-14' }
  );

  assert.equal(result.data.length, 7);
  const byId = id => result.data.find(r => r.Ownership_ID === id);

  assert.equal(byId('OSH-DUE').Outstanding, 3000);
  assert.equal(byId('OSH-DUE').Balance_Status, 'Outstanding');

  assert.equal(byId('OSH-PAID').Outstanding, 0);
  assert.equal(byId('OSH-PAID').Advance_Balance, 0);
  assert.equal(byId('OSH-PAID').Balance_Status, 'Zero Balance');

  assert.equal(byId('OSH-ADV').Outstanding, 0);
  assert.equal(byId('OSH-ADV').Advance_Balance, 3000);
  assert.equal(byId('OSH-ADV').Balance_Status, 'Advance');

  assert.equal(byId('OSH-EMPTY').Invoice_Count, 0);
  assert.equal(byId('OSH-EMPTY').Balance_Status, 'Zero Balance');

  assert.equal(byId('OSH-PART').Invoice_Count, 1);
  assert.equal(byId('OSH-PART').Outstanding, 1500);

  assert.equal(byId('OSH-OLD').Outstanding, 4000);
  assert.equal(byId('OSH-NEW').Outstanding, 0);
  assert.equal(byId('OSH-NEW').Advance_Balance, 800);

  // Verify chronological tie-break puts OSH-OLD before OSH-NEW
  const oldIdx = result.data.findIndex(r => r.Ownership_ID === 'OSH-OLD');
  const newIdx = result.data.findIndex(r => r.Ownership_ID === 'OSH-NEW');
  assert.ok(oldIdx < newIdx);

  assert.equal(result.summary.ownershipCount, 7);
  assert.equal(result.summary.outstandingOwnersCount, 3);
  assert.equal(result.summary.zeroBalanceOwnersCount, 2);
  assert.equal(result.summary.advanceBalanceOwnersCount, 2);
  assert.equal(result.summary.totalOutstanding, 8500);
  assert.equal(result.summary.totalAdvanceBalance, 3800);

  // Zero regression on existing buildOwnershipOutstandingRows_: still returns ONLY Outstanding > 0 rows
  const outOnly = buildOutstanding(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OSH-DUE', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 3000, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OSH-PAID', PropertyID: 'P2', OwnerID: 'O2', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2000, Invoice_Status: 'Issued' },
    ],
    [
      { Ownership_ID: 'OSH-DUE', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-PAID', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' },
    ],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }, { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 }],
    [{ OwnerID: 'O1', Owner_Name: 'Aarav Sen' }, { OwnerID: 'O2', Owner_Name: 'Bina Roy' }],
    [{ Transaction_ID: 'TXN-PAID', Receipt_Status: 'Confirmed' }],
    [{ Allocation_ID: 'AL-1', Transaction_ID: 'TXN-PAID', InvoiceID: 'I2', Ownership_ID: 'OSH-PAID', OwnerID: 'O2', Allocated_Amount: 2000 }]
  );
  assert.equal(outOnly.data.length, 1);
  assert.equal(outOnly.data[0].Ownership_ID, 'OSH-DUE');
});

test('Ownership-wise Statement navigation, permissions, UI, and multi-page print modal markup are wired', () => {
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'common', 'Sidebar.tsx'), 'utf8');
  const permSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'utils', 'permissions.ts'), 'utf8');
  const reportsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'reports', 'ReportsView.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'modals', 'OwnershipStatementPrintModal.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.css'), 'utf8');

  assert.match(sidebarSrc, /reports_ownership_statement/);
  assert.match(permSrc, /reports_ownership_statement:\s*'Reports'/);
  assert.match(reportsSrc, /activeReport === 'ownership_statement'/);
  assert.match(reportsSrc, /OWNERSHIP-WISE STATEMENT/);
  assert.match(reportsSrc, /Total Zero Balance Owners/);
  assert.match(reportsSrc, /Total Advance Balance Owners/);
  assert.match(reportsSrc, /<OwnershipStatementPrintModal/);

  assert.match(modalSrc, /OWNERSHIP-WISE STATEMENT/);
  assert.match(modalSrc, /hidden print:table-row/);
  assert.match(modalSrc, /Zero Balance/);
  assert.match(modalSrc, /Advance/);

  assert.match(cssSrc, /ownership-statement-print-table thead/);
  assert.match(cssSrc, /display:\s*table-header-group/);
});

test('apps script reconciles Flat 304 (OSH-014) 115 Bill Wise Details allocations across edge cases and validates equations', () => {
  const invoiceDueDetails = vm.runInContext('invoiceDueDetails_', context);
  const isInvalidLegacy = vm.runInContext('isInvalidLegacyAllocationRow_', context);

  assert.equal(isInvalidLegacy({ InvoiceID: 'UNALLOCATED_ADVANCE', Invoice_Number: '#N/A' }), true);
  assert.equal(isInvalidLegacy({ InvoiceID: 'INV-304-063', Invoice_Number: '#N/A' }), false);

  const invoices = [];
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
      Previously_Paid: 9999,
      Invoice_Status: i === 64 ? 'Unpaid' : 'Paid',
    });
  }
  invoices.push(
    { InvoiceID: 'INV-304-CAN', PropertyID: 'PROP-0304', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Net_Charge_Amount: 500, Invoice_Status: 'Cancelled' }
  );

  const receipts = [];
  for (let i = 1; i <= 58; i++) {
    receipts.push({
      Transaction_ID: `TXN-304-${String(i).padStart(3, '0')}`,
      Receipt_Number: `REC-304-${String(i).padStart(3, '0')}`,
      PropertyID: 'PROP-0304',
      Ownership_ID: 'OSH-014',
      OwnerID: 'OWNER-014',
      Owner_Name: 'Santosh Banik',
      Receipt_Status: 'Confirmed',
      Date_Of_Received: '2026-06-15',
      Received_Amount: i === 58 ? 527 : 260,
    });
  }
  receipts.push({ Transaction_ID: 'TXN-304-058', Receipt_Status: 'Pending Verification', Received_Amount: 0 });
  receipts.push({ Transaction_ID: 'TXN-304-CAN', Receipt_Status: 'Cancelled', Received_Amount: 500 });

  const billAllocations = [];
  let allocCounter = 1;
  for (let i = 1; i <= 51; i++) {
    const txnId = `TXN-304-${String(i).padStart(3, '0')}`;
    const invId = `INV-304-${String(i).padStart(3, '0')}`;
    billAllocations.push(
      { Allocation_ID: `AL-304-${allocCounter++}`, Transaction_ID: txnId, InvoiceID: invId, Ownership_ID: 'OSH-014', PropertyID: 'PROP-0304', OwnerID: 'OWNER-014', Allocated_Amount: 143 },
      { Allocation_ID: `AL-304-${allocCounter++}`, Transaction_ID: txnId, InvoiceID: invId, Ownership_ID: 'OSH-014', PropertyID: 'PROP-0304', OwnerID: '', Allocated_Amount: 100 }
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
  billAllocations.push({
    Allocation_ID: `AL-304-${allocCounter++}`,
    Transaction_ID: 'REC-304-057',
    InvoiceID: 'INV-304-063',
    Invoice_Number: '#N/A',
    Ownership_ID: 'OSH-014',
    PropertyID: 'PROP-0304',
    OwnerID: '',
    Owner_Name: 'S. Banik',
    Allocated_Amount: 243,
  });
  billAllocations.push({
    Allocation_ID: `AL-304-${allocCounter++}`,
    Transaction_ID: 'TXN-304-058',
    InvoiceID: 'BILL/304/064',
    Invoice_Number: '',
    Ownership_ID: '',
    PropertyID: '304',
    OwnerID: 'OWNER-014',
    Allocated_Amount: 38,
  });
  billAllocations.push(
    { Allocation_ID: 'AL-CAN', Transaction_ID: 'TXN-304-CAN', InvoiceID: 'INV-304-064', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 211 },
    { Allocation_ID: 'AL-UNALLOC', Transaction_ID: 'TXN-304-058', InvoiceID: 'UNALLOCATED_ADVANCE', Invoice_Number: '#N/A', Ownership_ID: 'OSH-014', OwnerID: 'OWNER-014', Allocated_Amount: 500 }
  );

  const ownerships = [{ Ownership_ID: 'OSH-014', PropertyID: 'PROP-0304', OwnerID: 'OWNER-014', Ownership_Status: 'Current' }];
  const properties = [{ PropertyID: 'PROP-0304', Flat_No: '304', Floor_No: 3 }];
  const owners = [{ OwnerID: 'OWNER-014', Owner_Name: 'Santosh Banik' }];

  const outRes = buildOutstanding(invoices, ownerships, properties, owners, receipts, billAllocations, []);
  assert.equal(outRes.data.length, 1);
  assert.equal(outRes.data[0].Total_Billed, 15558);
  assert.equal(outRes.data[0].Total_Paid, 15347);
  assert.equal(outRes.data[0].Outstanding, 211);
  assert.equal(outRes.validation.valid, true);
  assert.equal(outRes.summary.validationValid, true);

  const stmtRes = buildStatement(invoices, ownerships, properties, owners, receipts, billAllocations, [], {});
  assert.equal(stmtRes.data.length, 1);
  assert.equal(stmtRes.data[0].Total_Billed, 15558);
  assert.equal(stmtRes.data[0].Total_Paid, 15347);
  assert.equal(stmtRes.data[0].Outstanding, 211);
  assert.equal(stmtRes.validation.valid, true);
  assert.equal(stmtRes.summary.validationValid, true);

  const dueRows = invoiceDueDetails(invoices, receipts, billAllocations);
  const totalDue = dueRows.filter(d => !d.excluded).reduce((s, d) => s + d.due, 0);
  assert.equal(totalDue, 211);
});

