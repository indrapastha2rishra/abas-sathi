const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
const context = {};
vm.runInNewContext(source, context, { timeout: 5000 });
const build = vm.runInContext('buildOwnershipOutstandingRows_', context);

test('ownership outstanding keeps liability separated by Ownership_ID for a transferred flat', () => {
  const invoices = [
    { InvoiceID:'I1', Ownership_ID:'OWN-OLD', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Old Owner', Flat_Number:'A-101', Net_Charge_Amount:1000, Paid_Amount:400, Outstanding_Amount:600, Invoice_Status:'Unpaid' },
    { InvoiceID:'I2', Ownership_ID:'OWN-NEW', PropertyID:'P1', OwnerID:'O2', Owner_Name:'New Owner', Flat_Number:'A-101', Net_Charge_Amount:500, Paid_Amount:100, Outstanding_Amount:400, Invoice_Status:'Partially Paid' }
  ];
  const history = [
    { Ownership_ID:'OWN-OLD', PropertyID:'P1', OwnerID:'O1', Ownership_Start_Date:'2024-01-01', Ownership_End_Date:'2025-06-30', Ownership_Status:'Previous' },
    { Ownership_ID:'OWN-NEW', PropertyID:'P1', OwnerID:'O2', Ownership_Start_Date:'2025-07-01', Ownership_End_Date:'', Ownership_Status:'Current' }
  ];
  const result = build(invoices, history, [{PropertyID:'P1',Flat_No:'A-101'}], [
    {OwnerID:'O1',Owner_Name:'Old Owner'}, {OwnerID:'O2',Owner_Name:'New Owner'}
  ]);
  assert.equal(result.data.length, 2);
  assert.equal(result.data.find(x => x.Ownership_ID === 'OWN-OLD').Outstanding, 600);
  assert.equal(result.data.find(x => x.Ownership_ID === 'OWN-NEW').Outstanding, 400);
  assert.equal(result.summary.totalOutstanding, 1000);
});

test('ownership outstanding excludes cancelled and settled invoices and reports unlinked legacy rows', () => {
  const invoices = [
    {InvoiceID:'I1',Ownership_ID:'OWN-1',PropertyID:'P1',OwnerID:'O1',Net_Charge_Amount:100, Paid_Amount:100, Outstanding_Amount:0, Invoice_Status:'Paid'},
    {InvoiceID:'I2',Ownership_ID:'OWN-2',PropertyID:'P1',OwnerID:'O2',Net_Charge_Amount:500, Paid_Amount:0, Outstanding_Amount:500, Invoice_Status:'Cancelled'},
    {InvoiceID:'I3',Ownership_ID:'',PropertyID:'P2',OwnerID:'O3',Owner_Name:'Legacy Owner',Net_Charge_Amount:250, Paid_Amount:0, Outstanding_Amount:250, Invoice_Status:'Unpaid'}
  ];
  const result = build(invoices, [], [{PropertyID:'P2',Flat_No:'B-202'}], []);
  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].Ownership_ID, 'Not linked');
  assert.equal(result.data[0].Outstanding, 250);
  assert.equal(result.summary.unlinkedInvoiceCount, 1);
});

test('ownership outstanding derives Paid from Confirmed Fund Inflow Register receipts and Bill Wise Details allocations', () => {
  const invoices = [
    { InvoiceID:'I1', Invoice_Number:'INV-001', Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Owner 1', Flat_Number:'101', Net_Charge_Amount:3700, Paid_Amount:0, Outstanding_Amount:3700, Invoice_Status:'Unpaid' },
    { InvoiceID:'I2', Invoice_Number:'INV-002', Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Owner 1', Flat_Number:'101', Net_Charge_Amount:3700, Paid_Amount:0, Outstanding_Amount:3700, Invoice_Status:'Unpaid' },
    { InvoiceID:'I3', Invoice_Number:'INV-003', Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Owner_Name:'Owner 2', Flat_Number:'102', Net_Charge_Amount:3000, Paid_Amount:0, Outstanding_Amount:3000, Invoice_Status:'Unpaid' },
  ];
  const history = [
    { Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Ownership_Start_Date:'2025-04-01', Ownership_Status:'Current' },
    { Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Ownership_Start_Date:'2025-04-01', Ownership_Status:'Current' },
  ];
  const receipts = [
    { Transaction_ID:'TXN-1', Ownership_ID:'OWN-1', Receipt_Status:'Confirmed', Received_Amount:3700 },
    { Transaction_ID:'TXN-2', Ownership_ID:'OWN-1', Receipt_Status:'Pending Verification', Received_Amount:1000 },
    { Transaction_ID:'TXN-3', Ownership_ID:'OWN-2', Receipt_Status:'Confirmed', Received_Amount:3000 },
  ];
  const billAllocations = [
    { Allocation_ID:'ALL-1', Transaction_ID:'TXN-1', InvoiceID:'I1', Ownership_ID:'OWN-1', Allocated_Amount:3700 },
    { Allocation_ID:'ALL-2', Transaction_ID:'TXN-2', InvoiceID:'I2', Ownership_ID:'OWN-1', Allocated_Amount:1000 },
    { Allocation_ID:'ALL-3', Transaction_ID:'TXN-3', InvoiceID:'', Invoice_Number:'INV-003', Ownership_ID:'OWN-2', Allocated_Amount:3000 },
  ];
  const result = build(invoices, history, [{PropertyID:'P1',Flat_No:'101'},{PropertyID:'P2',Flat_No:'102'}], [{OwnerID:'O1',Owner_Name:'Owner 1'},{OwnerID:'O2',Owner_Name:'Owner 2'}], receipts, billAllocations);
  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].Ownership_ID, 'OWN-1');
  assert.equal(result.data[0].Invoice_Count, 2);
  assert.equal(result.data[0].Total_Billed, 7400);
  assert.equal(result.data[0].Total_Paid, 3700);
  assert.equal(result.data[0].Outstanding, 3700);
  assert.equal(result.summary.totalOutstanding, 3700);
});

test('ownership outstanding sums Allocated_Amount grouped by Ownership_ID and outputs Floor_No and byFloor totals', () => {
  const invoices = [
    { InvoiceID:'I1', Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Owner 1', Flat_Number:'101', Net_Charge_Amount:4000, Paid_Amount:0, Invoice_Status:'Unpaid' },
    { InvoiceID:'I2', Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Owner_Name:'Owner 2', Flat_Number:'201', Net_Charge_Amount:5000, Paid_Amount:0, Invoice_Status:'Unpaid' },
  ];
  const history = [
    { Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Ownership_Status:'Current' },
    { Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Ownership_Status:'Current' },
  ];
  const properties = [
    { PropertyID:'P1', Flat_No:'101', Floor_No: 1 },
    { PropertyID:'P2', Flat_No:'201', Floor_No: 2 },
  ];
  const receipts = [
    { Transaction_ID:'TXN-1', Receipt_Status:'Confirmed' },
    { Transaction_ID:'TXN-2', Receipt_Status:'Confirmed' },
  ];
  const billAllocations = [
    { Allocation_ID:'A1', Transaction_ID:'TXN-1', InvoiceID:'I1', Ownership_ID:'OWN-1', Allocated_Amount:1000 },
    { Allocation_ID:'A2', Transaction_ID:'TXN-2', InvoiceID:'', Ownership_ID:'OWN-1', Allocated_Amount:500 },
    { Allocation_ID:'A3', Transaction_ID:'', InvoiceID:'I2', Ownership_ID:'OWN-2', Allocated_Amount:2000 },
  ];
  const result = build(invoices, history, properties, [], receipts, billAllocations);
  assert.equal(result.data.length, 2);
  assert.equal(result.data[0].Ownership_ID, 'OWN-1');
  assert.equal(result.data[0].Floor_No, 1);
  assert.equal(result.data[0].Total_Paid, 1500);
  assert.equal(result.data[0].Outstanding, 2500);
  assert.equal(result.data[1].Ownership_ID, 'OWN-2');
  assert.equal(result.data[1].Floor_No, 2);
  assert.equal(result.data[1].Total_Paid, 2000);
  assert.equal(result.data[1].Outstanding, 3000);
  assert.equal(result.byFloor.length, 2);
  assert.equal(result.byFloor[0].Floor_No, 1);
  assert.equal(result.byFloor[0].Outstanding, 2500);
  assert.equal(result.byFloor[1].Floor_No, 2);
  assert.equal(result.byFloor[1].Outstanding, 3000);
});

test('ownership outstanding segregates dues by Purpose and reconciles with overall totalOutstanding', () => {
  const invoices = [
    { InvoiceID:'I1', Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Owner 1', Flat_Number:'101', Purpose:'Monthly Maintenance', Net_Charge_Amount:3000, Paid_Amount:0, Invoice_Status:'Unpaid' },
    { InvoiceID:'I2', Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Owner_Name:'Owner 1', Flat_Number:'101', Purpose:'Sinking Fund', Net_Charge_Amount:5000, Paid_Amount:0, Invoice_Status:'Unpaid' },
    { InvoiceID:'I3', Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Owner_Name:'Owner 2', Flat_Number:'201', Purpose:'', RateID:'RATE-1', Net_Charge_Amount:1200, Paid_Amount:0, Invoice_Status:'Unpaid' },
  ];
  const history = [
    { Ownership_ID:'OWN-1', PropertyID:'P1', OwnerID:'O1', Ownership_Status:'Current' },
    { Ownership_ID:'OWN-2', PropertyID:'P2', OwnerID:'O2', Ownership_Status:'Current' },
  ];
  const properties = [
    { PropertyID:'P1', Flat_No:'101', Floor_No: 1 },
    { PropertyID:'P2', Flat_No:'201', Floor_No: 2 },
  ];
  const receipts = [{ Transaction_ID:'TXN-1', Receipt_Status:'Confirmed' }];
  const billAllocations = [{ Allocation_ID:'A1', Transaction_ID:'TXN-1', InvoiceID:'I1', Ownership_ID:'OWN-1', OwnerID:'O1', Allocated_Amount:1000 }];
  const rates = [{ RateID:'RATE-1', Purpose:'Covered Car Parking' }];

  const result = build(invoices, history, properties, [], receipts, billAllocations, rates);
  assert.equal(result.summary.totalOutstanding, 8200);
  assert.equal(result.summary.purposeCount, 3);
  assert.equal(result.purposeRows.length, 3);
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.byPurpose.map(p => [p.purposeLabel, p.totalOutstanding]))),
    [
      ['Sinking Fund', 5000],
      ['Monthly Maintenance', 2000],
      ['Covered Car Parking', 1200],
    ]
  );
});

test('apps script buildOwnershipOutstandingRows_ calculates Due_Months using Bill_Period_From/Bill_Period_To calendar diff and 50% threshold', () => {
  // Scenario 1: Four same-month outstanding invoices Aug-Nov 2026 (DD-MMM-YYYY) with Billing_Date in Dec 2026 = 4 Months
  const s1 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Billing_Date: '2026-12-01', Bill_Period_From: '01-Aug-2026', Bill_Period_To: '31-Aug-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Billing_Date: '2026-12-01', Bill_Period_From: '01-Sep-2026', Bill_Period_To: '30-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I3', Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Billing_Date: '2026-12-01', Bill_Period_From: '01-Oct-2026', Bill_Period_To: '31-Oct-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I4', Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Billing_Date: '2026-12-01', Bill_Period_From: '01-Nov-2026', Bill_Period_To: '30-Nov-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
    ],
    [{ Ownership_ID: 'OWN-001', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [{ OwnerID: 'O1', Owner_Name: 'Owner 1' }],
    [],
    []
  );
  assert.equal(s1.data[0].Due_Months, 4);

  // Scenario 2: Two distinct eligible invoices in Aug 2026 aggregate separately = 2 Months
  const s2 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-002', PropertyID: 'P1', OwnerID: 'O2', Purpose: 'Monthly Maintenance', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-002', PropertyID: 'P1', OwnerID: 'O2', Purpose: 'Sinking Fund', Bill_Period_From: '2026-08-20', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
    ],
    [{ Ownership_ID: 'OWN-002', PropertyID: 'P1', OwnerID: 'O2', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [],
    [],
    []
  );
  assert.equal(s2.data[0].Due_Months, 2);

  // Scenario 3: Aug + Sep outstanding, Oct fully paid = 2 Months
  const s3 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-003', PropertyID: 'P1', OwnerID: 'O3', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-003', PropertyID: 'P1', OwnerID: 'O3', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I3', Ownership_ID: 'OWN-003', PropertyID: 'P1', OwnerID: 'O3', Bill_Period_From: '2026-10-01', Bill_Period_To: '2026-10-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
    ],
    [{ Ownership_ID: 'OWN-003', PropertyID: 'P1', OwnerID: 'O3', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [],
    [{ Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed' }],
    [{ Allocation_ID: 'A1', Transaction_ID: 'TXN-1', InvoiceID: 'I3', Ownership_ID: 'OWN-003', OwnerID: 'O3', Allocated_Amount: 500 }]
  );
  assert.equal(s3.data[0].Due_Months, 2);

  // Scenario 4: Aug 60% due (300/500 >= 50%) + Sep unpaid = 2 Months
  const s4 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-004', PropertyID: 'P1', OwnerID: 'O4', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-004', PropertyID: 'P1', OwnerID: 'O4', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
    ],
    [{ Ownership_ID: 'OWN-004', PropertyID: 'P1', OwnerID: 'O4', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [],
    [{ Transaction_ID: 'TXN-2', Receipt_Status: 'Confirmed' }],
    [{ Allocation_ID: 'A2', Transaction_ID: 'TXN-2', InvoiceID: 'I1', Ownership_ID: 'OWN-004', OwnerID: 'O4', Allocated_Amount: 200 }]
  );
  assert.equal(s4.data[0].Due_Months, 2);

  // Scenario 5: All paid -> 0 rows with outstanding
  const s5 = build(
    [{ InvoiceID: 'I1', Ownership_ID: 'OWN-005', PropertyID: 'P1', OwnerID: 'O5', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' }],
    [{ Ownership_ID: 'OWN-005', PropertyID: 'P1', OwnerID: 'O5', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [],
    [{ Transaction_ID: 'TXN-5', Receipt_Status: 'Confirmed' }],
    [{ Allocation_ID: 'A5', Transaction_ID: 'TXN-5', InvoiceID: 'I1', Ownership_ID: 'OWN-005', OwnerID: 'O5', Allocated_Amount: 500 }]
  );
  assert.equal(s5.data.length, 0);

  // Scenario 6: Cancelled / Draft / Pending_Approval excluded
  const s6 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-006', PropertyID: 'P1', OwnerID: 'O6', Bill_Period_From: '2026-08-01', Bill_Period_To: '2026-08-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-006', PropertyID: 'P1', OwnerID: 'O6', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Cancelled' },
      { InvoiceID: 'I3', Ownership_ID: 'OWN-006', PropertyID: 'P1', OwnerID: 'O6', Bill_Period_From: '2026-10-01', Bill_Period_To: '2026-10-31', Net_Charge_Amount: 500, Invoice_Status: 'Draft' },
      { InvoiceID: 'I4', Ownership_ID: 'OWN-006', PropertyID: 'P1', OwnerID: 'O6', Bill_Period_From: '2026-11-01', Bill_Period_To: '2026-11-30', Net_Charge_Amount: 500, Invoice_Status: 'Pending_Approval' },
    ],
    [{ Ownership_ID: 'OWN-006', PropertyID: 'P1', OwnerID: 'O6', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [],
    [],
    []
  );
  assert.equal(s6.data[0].Due_Months, 1);

  // Scenario 7: Two different Ownership_ID records for the same PropertyID calculated separately
  const s7 = build(
    [
      { InvoiceID: 'I1', Ownership_ID: 'OWN-OLD', PropertyID: 'P7', OwnerID: 'O1', Bill_Period_From: '2026-06-01', Bill_Period_To: '2026-06-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I2', Ownership_ID: 'OWN-OLD', PropertyID: 'P7', OwnerID: 'O1', Bill_Period_From: '2026-07-01', Bill_Period_To: '2026-07-31', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'I3', Ownership_ID: 'OWN-NEW', PropertyID: 'P7', OwnerID: 'O2', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 600, Invoice_Status: 'Issued' },
    ],
    [
      { Ownership_ID: 'OWN-OLD', PropertyID: 'P7', OwnerID: 'O1', Ownership_Status: 'Previous' },
      { Ownership_ID: 'OWN-NEW', PropertyID: 'P7', OwnerID: 'O2', Ownership_Status: 'Current' },
    ],
    [{ PropertyID: 'P7', Flat_No: '107', Floor_No: 1 }],
    [],
    [],
    []
  );
  assert.equal(s7.data.find(x => x.Ownership_ID === 'OWN-OLD').Due_Months, 2);
  assert.equal(s7.data.find(x => x.Ownership_ID === 'OWN-NEW').Due_Months, 1);
});

test('apps script buildOwnershipOutstandingRows_ enforces prompt examples, 50% threshold, and InvoiceID deduplication', () => {
  const result = build(
    [
      { InvoiceID: 'INV-1', Invoice_Number: 'SO001/MNT/2021-22/0001', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '01-Sep-2021', Bill_Period_To: '30-Sep-2021', Net_Charge_Amount: 100, Invoice_Status: 'Issued' },
      // 200 invoice, 60 due (30%) -> EXCLUDE
      { InvoiceID: 'INV-2', Invoice_Number: 'SO001/ELC/2025-26/0002', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2025', Net_Charge_Amount: 200, Invoice_Status: 'Partially Paid' },
      // 200 invoice, 100 due (50%) -> INCLUDE (3 months)
      { InvoiceID: 'INV-3', Invoice_Number: 'SO001/ELC/2025-26/0003', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2025', Net_Charge_Amount: 200, Invoice_Status: 'Partially Paid' },
      // 15 months (27-Jun-2025 to 25-Sep-2026), duplicated InvoiceID -> count once (15 months)
      { InvoiceID: 'INV-4', Invoice_Number: 'SO001/ELC/2025-26/0004', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'INV-4', Invoice_Number: 'SO001/ELC/2025-26/0004', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2026', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      // Missing / invalid date -> safely 0
      { InvoiceID: 'INV-5', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '', Bill_Period_To: '25-Sep-2026', Net_Charge_Amount: 100, Invoice_Status: 'Issued' },
      // Zero amount -> excluded
      { InvoiceID: 'INV-6', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2026', Net_Charge_Amount: 0, Invoice_Status: 'Issued' },
      // Cancelled -> excluded
      { InvoiceID: 'INV-7', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2026', Net_Charge_Amount: 300, Invoice_Status: 'Cancelled' },
    ],
    [{ Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' }],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }],
    [{ OwnerID: 'O1', Owner_Name: 'Owner 1' }],
    [
      { Transaction_ID: 'T1', Receipt_Status: 'Confirmed' },
      { Transaction_ID: 'T2', Receipt_Status: 'Confirmed' },
    ],
    [
      { Allocation_ID: 'A1', Transaction_ID: 'T1', InvoiceID: 'INV-2', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 140 },
      { Allocation_ID: 'A2', Transaction_ID: 'T1', InvoiceID: 'INV-3', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 40 },
      { Allocation_ID: 'A3', Transaction_ID: 'T2', InvoiceID: 'INV-3', Ownership_ID: 'OSH-1', OwnerID: 'O1', Allocated_Amount: 60 },
    ]
  );
  // 1 (Sep 2021) + 0 (30% excluded) + 3 (50% included) + 15 (deduped) = 19
  assert.equal(result.data[0].Due_Months, 19);
  assert.equal(result.purposeRows[0].Due_Months, 19);
  assert.equal(result.purposeRows[0].Last_Invoice_Period, '2026-09');
  assert.equal(result.purposeRows[0].Last_Invoice_Period_From, '2025-06');
  assert.equal(result.purposeRows[0].Last_Invoice_Period_To, '2026-09');
  assert.equal(result.byPurpose[0].lastInvoicePeriod, '2026-09');
  assert.equal(result.byPurpose[0].lastInvoicePeriodFrom, '2025-06');
  assert.equal(result.byPurpose[0].lastInvoicePeriodTo, '2026-09');
});

test('apps script buildOwnershipOutstandingRows_ computes purpose-wise lastInvoicePeriod from latest non-cancelled invoice', () => {
  const result = build(
    [
      { InvoiceID: 'M1', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Purpose: 'Maintenance', Bill_Period_From: '2026-09-01', Bill_Period_To: '2026-09-30', Net_Charge_Amount: 500, Invoice_Status: 'Issued' },
      { InvoiceID: 'M2', Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Purpose: 'Maintenance', Bill_Period_From: '2026-11-01', Bill_Period_To: '2026-11-30', Net_Charge_Amount: 500, Invoice_Status: 'Paid' },
      { InvoiceID: 'M3', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Purpose: 'Maintenance', Bill_Period_From: '2026-12-01', Bill_Period_To: '2026-12-31', Net_Charge_Amount: 500, Invoice_Status: 'Cancelled' },
      { InvoiceID: 'E1', Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Purpose: 'Electricity', Bill_Period_From: '27-Jun-2025', Bill_Period_To: '25-Sep-2025', Net_Charge_Amount: 200, Invoice_Status: 'Issued' },
    ],
    [
      { Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' },
      { Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' },
    ],
    [{ PropertyID: 'P1', Flat_No: '101', Floor_No: 1 }, { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 }],
    [],
    [{ Transaction_ID: 'T1', Receipt_Status: 'Confirmed' }],
    [{ Allocation_ID: 'A1', Transaction_ID: 'T1', InvoiceID: 'M2', Ownership_ID: 'OSH-2', OwnerID: 'O2', Allocated_Amount: 500 }]
  );
  const maint = result.byPurpose.find(p => p.purposeKey === 'maintenance');
  const elec = result.byPurpose.find(p => p.purposeKey === 'electricity');
  assert.equal(maint.lastInvoicePeriodFrom, '2026-11');
  assert.equal(maint.lastInvoicePeriodTo, '2026-11');
  assert.equal(elec.lastInvoicePeriodFrom, '2025-06');
  assert.equal(elec.lastInvoicePeriodTo, '2025-09');
});
