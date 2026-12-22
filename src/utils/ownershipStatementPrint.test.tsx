import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildOwnerOutstandingStatementPrintData,
  computeOwnershipOutstandingClient,
  computeOwnershipStatementClient,
  groupOwnershipOutstandingByFloor,
  groupOwnershipOutstandingByPurpose,
} from './reportHelpers';
import {
  formatStatementBillingPeriod,
  paginateOwnerStatementBlocks,
} from './ownerStatementImageExport';
import { OwnershipStatementPrintModal } from '../components/modals/OwnershipStatementPrintModal';
import { OwnershipOutstandingPrintModal } from '../components/modals/OwnershipOutstandingPrintModal';
import { OwnerOutstandingStatementPrintModal } from '../components/modals/OwnerOutstandingStatementPrintModal';
import { formatFullMonthYearQuoteDisplay } from './dateFormat';

test('OwnershipStatementPrintModal renders all 5 owners (Outstanding, Zero, Advance) while OwnershipOutstandingPrintModal remains dues-only', () => {
  const properties = [
    { PropertyID: 'P-101', Flat_No: '101', Floor_No: 1 } as any,
    { PropertyID: 'P-102', Flat_No: '102', Floor_No: 1 } as any,
    { PropertyID: 'P-103', Flat_No: '103', Floor_No: 1 } as any,
    { PropertyID: 'P-201', Flat_No: '201', Floor_No: 2 } as any,
    { PropertyID: 'P-202', Flat_No: '202', Floor_No: 2 } as any,
  ];
  const owners = [
    { OwnerID: 'O-A', Owner_Name: 'Owner A', Owner_Status: 'Active' } as any,
    { OwnerID: 'O-B', Owner_Name: 'Owner B', Owner_Status: 'Active' } as any,
    { OwnerID: 'O-C', Owner_Name: 'Owner C', Owner_Status: 'Active' } as any,
    { OwnerID: 'O-D', Owner_Name: 'Owner D', Owner_Status: 'Active' } as any,
    { OwnerID: 'O-E', Owner_Name: 'Owner E', Owner_Status: 'Active' } as any,
  ];
  const ownerships = [
    { Ownership_ID: 'OSH-A', PropertyID: 'P-101', OwnerID: 'O-A', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
    { Ownership_ID: 'OSH-B', PropertyID: 'P-102', OwnerID: 'O-B', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
    { Ownership_ID: 'OSH-C', PropertyID: 'P-103', OwnerID: 'O-C', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
    { Ownership_ID: 'OSH-D', PropertyID: 'P-201', OwnerID: 'O-D', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
    { Ownership_ID: 'OSH-E', PropertyID: 'P-202', OwnerID: 'O-E', Ownership_Start_Date: '2025-04-01', Ownership_Status: 'Current' } as any,
  ];
  const invoices = [
    // Owner A: 2500 Outstanding, 0 Advance
    { InvoiceID: 'INV-A', Ownership_ID: 'OSH-A', PropertyID: 'P-101', OwnerID: 'O-A', Purpose: 'Monthly Maintenance', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 2500, Invoice_Status: 'Issued' } as any,
    // Owner B: 1000 billed, 1000 paid -> 0 Outstanding, 0 Advance
    { InvoiceID: 'INV-B', Ownership_ID: 'OSH-B', PropertyID: 'P-102', OwnerID: 'O-B', Purpose: 'Monthly Maintenance', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1000, Invoice_Status: 'Issued' } as any,
    // Owner C: 1000 billed, 2500 confirmed received (1000 allocated, 1500 advance)
    { InvoiceID: 'INV-C', Ownership_ID: 'OSH-C', PropertyID: 'P-103', OwnerID: 'O-C', Purpose: 'Monthly Maintenance', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 1000, Invoice_Status: 'Issued' } as any,
    // Owner D: 500 Outstanding, 0 Advance
    { InvoiceID: 'INV-D', Ownership_ID: 'OSH-D', PropertyID: 'P-201', OwnerID: 'O-D', Purpose: 'Monthly Maintenance', Billing_Date: '2026-08-01', Bill_Period_From: '2026-08-01', Net_Charge_Amount: 500, Invoice_Status: 'Issued' } as any,
    // Owner E: 0 invoices, 0 receipts -> 0 Outstanding, 0 Advance
  ];
  const receipts = [
    { Transaction_ID: 'TXN-B', Ownership_ID: 'OSH-B', PropertyID: 'P-102', OwnerID: 'O-B', Date_Of_Received: '2026-08-10', Received_Amount: 1000, Receipt_Status: 'Confirmed' } as any,
    { Transaction_ID: 'TXN-C', Ownership_ID: 'OSH-C', PropertyID: 'P-103', OwnerID: 'O-C', Date_Of_Received: '2026-08-12', Received_Amount: 2500, Receipt_Status: 'Confirmed' } as any,
  ];
  const billAllocations = [
    { Allocation_ID: 'AL-B', Transaction_ID: 'TXN-B', InvoiceID: 'INV-B', Ownership_ID: 'OSH-B', OwnerID: 'O-B', Allocation_Date: '2026-08-10', Allocated_Amount: 1000 } as any,
    { Allocation_ID: 'AL-C', Transaction_ID: 'TXN-C', InvoiceID: 'INV-C', Ownership_ID: 'OSH-C', OwnerID: 'O-C', Allocation_Date: '2026-08-12', Allocated_Amount: 1000 } as any,
  ];

  // 1. Ownership-wise Statement calculation & Print View render
  const stmt = computeOwnershipStatementClient({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
    fyStartDate: '2026-04-01',
    fyEndDate: '2027-03-31',
    asOfDate: '2026-12-15',
  });

  assert.equal(stmt.summary.ownershipCount, 5);
  assert.equal(stmt.summary.totalOutstanding, 3000);
  assert.equal(stmt.summary.zeroBalanceOwnersCount, 2);
  assert.equal(stmt.summary.totalAdvanceBalance, 1500);
  assert.equal(stmt.summary.advanceBalanceOwnersCount, 1);

  const stmtFloorGroups = groupOwnershipOutstandingByFloor(stmt.data, properties);
  const stmtHtml = renderToStaticMarkup(
    React.createElement(OwnershipStatementPrintModal, {
      isOpen: true,
      onClose: () => {},
      floorGroups: stmtFloorGroups,
      summary: stmt.summary,
      fyLabel: 'FY 2026-27',
      asOfDate: '2026-12-15',
      printedDate: '2026-12-15',
      selectedFilters: [
        { label: 'Financial Year', value: 'FY 2026-27' },
        { label: 'Balance', value: 'All (Due, Zero & Advance)' },
      ],
      societyName: 'Abas Sathi Residency',
      societyAddress: 'Kolkata',
      societyRegistrationNo: 'REG-100',
    })
  );

  // Title, Filters, Multi-page repeating thead, All 5 owners, Balance formats, and Summary checks
  assert.match(stmtHtml, /OWNERSHIP-WISE STATEMENT/);
  assert.match(stmtHtml, /Selected Filters:/);
  assert.match(stmtHtml, /hidden print:table-row/);
  assert.match(stmtHtml, /Owner A/);
  assert.match(stmtHtml, /Owner B/);
  assert.match(stmtHtml, /Owner C/);
  assert.match(stmtHtml, /Owner D/);
  assert.match(stmtHtml, /Owner E/);
  assert.match(stmtHtml, /₹2,500\.00/);
  assert.match(stmtHtml, /₹1,500\.00/);
  assert.match(stmtHtml, /₹500\.00/);
  assert.match(stmtHtml, /₹0\.00/);
  assert.match(stmtHtml, /Zero Balance/);
  assert.match(stmtHtml, /Advance Balance/);
  assert.match(stmtHtml, /Total Ownership Records.*5/);
  assert.match(stmtHtml, /Total Outstanding Amount.*₹3,000\.00/);
  assert.match(stmtHtml, /Total Zero Balance Owners.*2/);
  assert.match(stmtHtml, /Total Advance Balance.*₹1,500\.00/);
  assert.match(stmtHtml, /Total Advance Balance Owners.*1/);

  // 2. Original Ownership-wise Outstanding Maintenance Print View remains untouched (only Owner A & Owner D)
  const out = computeOwnershipOutstandingClient({
    invoices,
    receipts,
    billAllocations,
    ownerships,
    properties,
    owners,
  });
  const purposeGroups = groupOwnershipOutstandingByPurpose(out.purposeRows).map((pg) => ({
    purposeKey: pg.purposeKey,
    purposeLabel: pg.purposeLabel,
    ownershipCount: pg.ownershipCount,
    pendingInvoiceCount: pg.pendingInvoiceCount,
    totalOutstanding: pg.totalOutstanding,
    floorGroups: groupOwnershipOutstandingByFloor(pg.rows, properties),
  }));
  const outHtml = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups,
      totalOutstanding: out.summary.totalOutstanding,
      ownershipCount: out.summary.ownershipCount,
      printedDate: '2026-12-15',
      societyName: 'Abas Sathi Residency',
    })
  );

  assert.match(outHtml, /OWNERSHIP-WISE[\s\S]*OUTSTANDING REPORT/);
  assert.match(outHtml, /Owner A/);
  assert.match(outHtml, /Owner D/);
  assert.doesNotMatch(outHtml, /Owner B/);
  assert.doesNotMatch(outHtml, /Owner C/);
  assert.doesNotMatch(outHtml, /Owner E/);
});

test('OwnershipOutstandingPrintModal renders Page 2 Traditional Accounting A4 Landscape layout with 19 Maintenance + 1 Electricity records', () => {
  const properties = [
    { PropertyID: 'P-101', Flat_No: '101', Floor_No: 1 },
    { PropertyID: 'P-102', Flat_No: '102', Floor_No: 1 },
    { PropertyID: 'P-103', Flat_No: '103', Floor_No: 1 },
    { PropertyID: 'P-104', Flat_No: '104', Floor_No: 1 },
    { PropertyID: 'P-105', Flat_No: '105', Floor_No: 1 },
    { PropertyID: 'P-201', Flat_No: '201', Floor_No: 2 },
    { PropertyID: 'P-202', Flat_No: '202', Floor_No: 2 },
    { PropertyID: 'P-203', Flat_No: '203', Floor_No: 2 },
    { PropertyID: 'P-204', Flat_No: '204', Floor_No: 2 },
    { PropertyID: 'P-205', Flat_No: '205', Floor_No: 2 },
    { PropertyID: 'P-301', Flat_No: '301', Floor_No: 3 },
    { PropertyID: 'P-302', Flat_No: '302', Floor_No: 3 },
    { PropertyID: 'P-303', Flat_No: '303', Floor_No: 3 },
    { PropertyID: 'P-304', Flat_No: '304', Floor_No: 3 },
    { PropertyID: 'P-305', Flat_No: '305', Floor_No: 3 },
    { PropertyID: 'P-401', Flat_No: '401', Floor_No: 4 },
    { PropertyID: 'P-403', Flat_No: '403', Floor_No: 4 },
    { PropertyID: 'P-405', Flat_No: '405', Floor_No: 4 },
  ] as any[];

  const maintSpecs = [
    ['OSH-001', 'P-101', '101', 1, 'Kartick Das', '', '', 4188, 17],
    ['OSH-002', 'P-102', '102', 1, 'Mintu Kar', '', '', 1200, 4],
    ['OSH-003', 'P-103', '103', 1, 'Rajnish Kumar Upadhyay', '', '', 6152, 13],
    ['OSH-004', 'P-104', '104', 1, 'Santosh Banik', '', '', 1028, 5],
    ['OSH-005', 'P-105', '105', 1, 'Montu Mallick', '', '', 3840, 15],
    ['OSH-006', 'P-201', '201', 2, 'Tarak Mallick', '', '', 13517, 56],
    ['OSH-007', 'P-202', '202', 2, 'Meghnath Subuddhi & Kakali Subuddhi', '', '', 612, 2],
    ['OSH-008', 'P-203', '203', 2, 'Bivash Das', '', '2026-10-06', 5423, 29],
    ['OSH-022', 'P-203', '203', 2, 'Sanju Kumar Mallik & Sovona Ghatak Mallik', '2026-10-06', '', 324, 2],
    ['OSH-009', 'P-204', '204', 2, 'Anup Kr. Mondal', '', '', 2066, 5],
    ['OSH-010', 'P-205', '205', 2, 'Biswajit Dey & Joyeeta Biswas Dey', '', '', 2810, 7],
    ['OSH-011', 'P-301', '301', 3, 'Ram Naresh Jha & Meera Jha', '', '', 1922, 8],
    ['OSH-012', 'P-302', '302', 3, 'Shibnath Chatterjee & Shampa Charterjee', '', '', 675, 3],
    ['OSH-013', 'P-303', '303', 3, 'Ram Prosad Mallik', '2019-05-08', '', 2986, 7],
    ['OSH-014', 'P-304', '304', 3, 'Santosh Banik', '', '', 490, 2],
    ['OSH-015', 'P-305', '305', 3, 'Ashok Kumar Singh & Reena Singh', '', '', 556, 2],
    ['OSH-021', 'P-401', '401', 4, 'Ravi Prasad & Anamika Prasad', '2024-02-29', '', 494, 2],
    ['OSH-018', 'P-403', '403', 4, 'Bivash Das', '', '', 5797, 31],
    ['OSH-020', 'P-405', '405', 4, 'Mahua Bhattacharyya', '', '', 11410, 26],
  ] as const;

  const ownerships = maintSpecs.map(([Ownership_ID, PropertyID, , , Owner_Name, Ownership_Start_Date, Ownership_End_Date]) => ({
    Ownership_ID,
    PropertyID,
    OwnerID: `O-${Ownership_ID}`,
    Owner_Name,
    Ownership_Start_Date,
    Ownership_End_Date,
    Ownership_Status: Ownership_End_Date ? 'Previous' : 'Current',
  })) as any[];

  const owners = ownerships.map((o) => ({ OwnerID: o.OwnerID, Owner_Name: o.Owner_Name })) as any[];

  const invoices: any[] = [];
  maintSpecs.forEach(([Ownership_ID, PropertyID, Flat_Number, Floor_No, Owner_Name, , , amount, months]) => {
    for (let m = 0; m < months; m++) {
      const part = m === 0 ? amount - (months - 1) * Math.floor(amount / months) : Math.floor(amount / months);
      const yr = 2022 + Math.floor(m / 12);
      const mo = String((m % 12) + 1).padStart(2, '0');
      invoices.push({
        InvoiceID: `INV-M-${Ownership_ID}-${m}`,
        Ownership_ID,
        PropertyID,
        Flat_Number,
        Floor_No,
        OwnerID: `O-${Ownership_ID}`,
        Owner_Name,
        Purpose: 'Maintenance',
        Billing_Date: `${yr}-${mo}-01`,
        Bill_Period_From: `${yr}-${mo}-01`,
        Net_Charge_Amount: part,
        Invoice_Status: 'Issued',
      });
    }
  });
  for (let m = 0; m < 5; m++) {
    const part = m === 0 ? 8780 - 4 * 1756 : 1756;
    invoices.push({
      InvoiceID: `INV-E-005-${m}`,
      Ownership_ID: 'OSH-005',
      PropertyID: 'P-105',
      Flat_Number: '105',
      Floor_No: 1,
      OwnerID: 'O-OSH-005',
      Owner_Name: 'Montu Mallick',
      Purpose: 'Electricity',
      Billing_Date: `2026-0${m + 1}-01`,
      Bill_Period_From: `2026-0${m + 1}-01`,
      Net_Charge_Amount: part,
      Invoice_Status: 'Issued',
    });
  }

  const out = computeOwnershipOutstandingClient({
    invoices: [
      ...invoices,
      {
        InvoiceID: 'INV-M-OSH-001-PAID',
        Ownership_ID: 'OSH-001',
        PropertyID: 'P-101',
        Flat_Number: '101',
        Floor_No: 1,
        OwnerID: 'O-OSH-001',
        Owner_Name: 'Kartick Das',
        Purpose: 'Maintenance',
        Billing_Date: '2021-12-01',
        Bill_Period_From: '2021-12-01',
        Net_Charge_Amount: 250,
        Invoice_Status: 'Paid',
      },
    ],
    receipts: [{ Transaction_ID: 'TXN-001', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-11-25', Ownership_ID: 'OSH-001' } as any],
    billAllocations: [
      { Allocation_ID: 'AL-001', Transaction_ID: 'TXN-001', InvoiceID: 'INV-M-OSH-001-PAID', Ownership_ID: 'OSH-001', Allocated_Amount: 250 } as any,
    ],
    ownerships,
    properties,
    owners,
  });

  assert.equal(out.summary.ownershipCount, 19);
  assert.equal(out.summary.purposeCount, 2);
  assert.equal(out.summary.totalOutstanding, 74270);

  const purposeGroups = groupOwnershipOutstandingByPurpose(out.purposeRows).map((pg) => ({
    purposeKey: pg.purposeKey,
    purposeLabel: pg.purposeLabel,
    ownershipCount: pg.ownershipCount,
    pendingInvoiceCount: pg.pendingInvoiceCount,
    totalOutstanding: pg.totalOutstanding,
    floorGroups: groupOwnershipOutstandingByFloor(pg.rows, properties),
  }));

  const html = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups,
      totalOutstanding: out.summary.totalOutstanding,
      ownershipCount: out.summary.ownershipCount,
      printedDate: '2026-12-15',
      societyName: 'Indra Prastha-II',
      societyAddress: '3/246/9, Dr. Bidhan Chandra Roy Sarani, City - Rishra (M), West Bengal, India',
    })
  );

  // Page configuration (Portrait by default), header, summary cards, purpose & floor summaries, sections, subtotals, grand total, bold Flat No. & Owner, reduced row height, Date of Last Payment column & Download in Image
  assert.match(html, /ownership-outstanding-portrait-sheet max-w-\[740px\] font-accounting-print\s+w-full bg-white/);
  assert.match(html, /data-orientation="portrait"/);
  assert.match(html, /max-w-\[740px\]/);
  assert.match(html, /A4 Portrait · One-Page Print View/);
  assert.match(html, /aria-label="Print Orientation"/);
  assert.match(html, />Portrait<\/button>/);
  assert.match(html, />Landscape<\/button>/);
  assert.match(html, />Download in Image<\/span>/);
  assert.match(html, /font-accounting-print/);
  assert.match(html, /Indra Prastha-II/);
  assert.match(html, /OWNERSHIP-WISE[\s\S]*OUTSTANDING REPORT/);
  assert.match(html, /Report Date: 15-Dec-2026/);
  assert.match(html, /Ownership Period<\/th>\s*<th[^>]*>Last Payment Date<\/th>\s*<th[^>]*>Outstanding<\/th>/);
  assert.match(html, />— to Oct&#x27;2026<\/td>/);
  assert.match(html, />Oct&#x27;2026 to Current<\/td>/);
  assert.match(html, />May&#x27;2019 to Current<\/td>/);
  assert.match(html, />Feb&#x27;2024 to Current<\/td>/);
  assert.match(html, />25-Nov-2026<\/td>/);
  assert.match(html, /PURPOSES.*2/);
  assert.match(html, /FLOORS.*4/);
  assert.match(html, /OWNERSHIPS.*19/);
  assert.match(html, /TOTAL DUE.*₹74,270\.00/);
  assert.match(html, /PURPOSE SUMMARY[\s\S]*Maintenance:[\s\S]*₹65,490\.00[\s\S]*\(19\)[\s\S]*Electricity:[\s\S]*₹8,780\.00[\s\S]*\(1\)/);
  assert.match(html, /FLOOR-WISE SUMMARY[\s\S]*Floor 1:[\s\S]*₹25,188\.00[\s\S]*Floor 2:[\s\S]*₹24,752\.00[\s\S]*Floor 3:[\s\S]*₹6,629\.00[\s\S]*Floor 4:[\s\S]*₹17,701\.00/);
  assert.match(html, /PURPOSE MAINTENANCE — Below details are for Maintenance dues only \(19 ownerships\)/);
  assert.match(html, /Maintenance Subtotal \(19 ownerships\)[\s\S]*₹65,490\.00/);
  assert.match(html, /PURPOSE ELECTRICITY — Below details are for Electricity dues only \(1 ownership\)/);
  assert.match(html, /Electricity Subtotal \(1 ownership\)[\s\S]*₹8,780\.00/);
  assert.match(html, /GRAND TOTAL \(2 PURPOSES · 19 OWNERSHIPS\)[\s\S]*₹74,270\.00/);
  assert.doesNotMatch(html, /Calculation Basis/);
  assert.match(html, /bg-\[#2D5F5D\]/);
  assert.match(html, /bg-\[#162D4C\]/);
  assert.match(html, /py-\[3px\] text-center font-bold text-\[#0F172A\][^>]*>101<\/td>/);
  assert.match(html, /py-\[3px\] text-left font-bold text-\[#0F172A\][^>]*>Kartick Das<\/td>/);

  // Landscape orientation mode switches sheet class, target width, and header label cleanly
  const landscapeHtml = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups,
      totalOutstanding: out.summary.totalOutstanding,
      ownershipCount: out.summary.ownershipCount,
      printedDate: '2026-12-15',
      societyName: 'Indra Prastha-II',
      defaultOrientation: 'landscape',
    })
  );
  assert.match(landscapeHtml, /ownership-outstanding-landscape-sheet/);
  assert.match(landscapeHtml, /data-orientation="landscape"/);
  assert.match(landscapeHtml, /max-w-\[1060px\]/);
  assert.match(landscapeHtml, /A4 Landscape · One-Page Print View/);
});

test('paginateOwnerStatementBlocks and OwnerOutstandingStatementPrintModal render complete multi-page report and action controls', () => {
  assert.equal(
    formatStatementBillingPeriod('2026-05-01', '2026-05-31'),
    '01-May-2026 to 31-May-2026'
  );
  assert.equal(formatStatementBillingPeriod('2026-06-01', ''), 'Jun-2026');

  // Build enough invoices across 2 ownership periods on the same flat to force multi-page pagination
  const invoices: any[] = [];
  for (let i = 1; i <= 30; i++) {
    const mo = String(((i - 1) % 12) + 1).padStart(2, '0');
    const yr = 2024 + Math.floor((i - 1) / 12);
    invoices.push({
      InvoiceID: `INV-M-${i}`,
      Invoice_Number: `BILL/101/${String(i).padStart(3, '0')}`,
      Ownership_ID: i <= 6 ? 'OSH-101-PREV' : 'OSH-101-CURR',
      PropertyID: 'PROP-101',
      Flat_Number: '101',
      OwnerID: i <= 6 ? 'OWN-PREV' : 'OWN-CURR',
      Owner_Name: i <= 6 ? 'Arjun Das' : 'Meera Sen',
      Billing_Date: `${yr}-${mo}-05`,
      Bill_Period_From: `${yr}-${mo}-01`,
      Bill_Period_To: `${yr}-${mo}-28`,
      Purpose: 'Monthly Maintenance',
      Net_Charge_Amount: 1200,
      Invoice_Status: 'Issued',
    });
  }
  const statementData = buildOwnerOutstandingStatementPrintData({
    invoices,
    receipts: [{ Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed', Ownership_ID: 'OSH-101-PREV', OwnerID: 'OWN-PREV' } as any],
    billAllocations: [
      { Allocation_ID: 'AL-1', Transaction_ID: 'TXN-1', InvoiceID: 'INV-M-1', Ownership_ID: 'OSH-101-PREV', OwnerID: 'OWN-PREV', Allocated_Amount: 400 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-101-PREV', PropertyID: 'PROP-101', OwnerID: 'OWN-PREV', Ownership_Start_Date: '2022-04-01', Ownership_End_Date: '2024-09-30', Ownership_Status: 'Previous' } as any,
      { Ownership_ID: 'OSH-101-CURR', PropertyID: 'PROP-101', OwnerID: 'OWN-CURR', Ownership_Start_Date: '2024-10-01', Ownership_End_Date: '', Ownership_Status: 'Current' } as any,
    ],
    properties: [{ PropertyID: 'PROP-101', Flat_No: '101', Floor_No: 1 } as any],
    owners: [
      { OwnerID: 'OWN-PREV', Owner_Name: 'Arjun Das' } as any,
      { OwnerID: 'OWN-CURR', Owner_Name: 'Meera Sen' } as any,
    ],
    selectedOwnerKey: 'OWN-CURR',
  });

  // Filtered to Meera Sen (OSH-101-CURR = 24 invoices)
  assert.equal(statementData.selectedOwnerName, 'Meera Sen');
  assert.equal(statementData.blocks.length, 1);

  const pages = paginateOwnerStatementBlocks(statementData.blocks);
  assert.ok(pages.length > 1, 'Expected 24 invoices to span multiple A4 pages');
  assert.equal(pages[0].chunks[0].isContinuation, false);
  assert.equal(pages[pages.length - 1].showGrandTotal, true);

  // Unfiltered multi-ownership render checks both ownership blocks & continuation headers
  const allOwnersData = buildOwnerOutstandingStatementPrintData({
    invoices,
    receipts: [{ Transaction_ID: 'TXN-1', Receipt_Status: 'Confirmed', Ownership_ID: 'OSH-101-PREV', OwnerID: 'OWN-PREV' } as any],
    billAllocations: [
      { Allocation_ID: 'AL-1', Transaction_ID: 'TXN-1', InvoiceID: 'INV-M-1', Ownership_ID: 'OSH-101-PREV', OwnerID: 'OWN-PREV', Allocated_Amount: 400 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-101-PREV', PropertyID: 'PROP-101', OwnerID: 'OWN-PREV', Ownership_Start_Date: '2022-04-01', Ownership_End_Date: '2024-09-30', Ownership_Status: 'Previous' } as any,
      { Ownership_ID: 'OSH-101-CURR', PropertyID: 'PROP-101', OwnerID: 'OWN-CURR', Ownership_Start_Date: '2024-10-01', Ownership_End_Date: '', Ownership_Status: 'Current' } as any,
    ],
    properties: [{ PropertyID: 'PROP-101', Flat_No: '101', Floor_No: 1 } as any],
    owners: [
      { OwnerID: 'OWN-PREV', Owner_Name: 'Arjun Das' } as any,
      { OwnerID: 'OWN-CURR', Owner_Name: 'Meera Sen' } as any,
    ],
  });

  const modalHtml = renderToStaticMarkup(
    React.createElement(OwnerOutstandingStatementPrintModal, {
      isOpen: true,
      onClose: () => {},
      statementData: allOwnersData,
      fyLabel: 'FY 2026-2027',
      printedDate: '2026-12-15',
      societyName: 'Indra Prastha-II',
      societyAddress: 'Rishra, Hooghly',
    })
  );

  // Required Header, Controls, Ownership Metadata, Invoice Table Headers, Totals & Page Numbers
  assert.match(modalHtml, /ABAS SATHI \(আবাসসাথী\)/);
  assert.match(modalHtml, /Indra Prastha-II/);
  assert.match(modalHtml, /OWNERSHIP-WISE OUTSTANDING STATEMENT/);
  assert.match(modalHtml, /FY 2026-2027/);
  assert.match(modalHtml, /15-Dec-2026/);
  assert.match(modalHtml, />Preview Report</);
  assert.match(modalHtml, />Save as Image \(PNG\)</);
  assert.match(modalHtml, />Print Report</);
  assert.match(modalHtml, />Close</);
  assert.match(modalHtml, /Combined PNG/);
  assert.match(modalHtml, /Per Page PNG/);
  assert.match(modalHtml, /OSH-101-PREV/);
  assert.match(modalHtml, /OSH-101-CURR/);
  assert.match(modalHtml, /Arjun Das/);
  assert.match(modalHtml, /Meera Sen/);
  assert.match(modalHtml, /01-Apr-2022/);
  assert.match(modalHtml, /30-Sep-2024/);
  assert.match(modalHtml, /01-Oct-2024/);
  assert.match(modalHtml, /Current \/ Active/);
  assert.match(modalHtml, /Invoice Number/);
  assert.match(modalHtml, /Billing Date/);
  assert.match(modalHtml, /Billing Period/);
  assert.match(modalHtml, /Purpose/);
  assert.match(modalHtml, /Invoice Amt/);
  assert.match(modalHtml, /Paid Amt/);
  assert.match(modalHtml, /Outstanding/);
  assert.match(modalHtml, /BILL\/101\/001/);
  assert.match(modalHtml, /\(Cont\.\)/);
  assert.match(modalHtml, /GRAND TOTAL/);
  assert.match(modalHtml, /Page 1 of /);

  // Filtered view displays Selected Owner Name in header
  const filteredHtml = renderToStaticMarkup(
    React.createElement(OwnerOutstandingStatementPrintModal, {
      isOpen: true,
      onClose: () => {},
      statementData,
      fyLabel: 'FY 2026-2027',
      printedDate: '2026-12-15',
      societyName: 'Indra Prastha-II',
    })
  );
  assert.match(filteredHtml, /Selected Owner Name:/);
  assert.match(filteredHtml, /Meera Sen/);
});

test('OwnershipOutstandingPrintModal renders camelCase lastPaymentDate inside Date of Last Payment cell', () => {
  const html = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups: [
        {
          purposeKey: 'maintenance',
          purposeLabel: 'Maintenance',
          ownershipCount: 1,
          pendingInvoiceCount: 1,
          totalOutstanding: 500,
          floorGroups: [
            {
              floorKey: '1',
              floorLabel: 'Floor 1',
              floorRank: 1,
              ownershipCount: 1,
              invoiceCount: 1,
              totalBilled: 1000,
              totalPaid: 500,
              totalOutstanding: 500,
              rows: [
                {
                  Ownership_ID: 'OSH-901',
                  PropertyID: 'PROP-101',
                  Flat_No: '101',
                  Owner_Name: 'Asha Roy',
                  Ownership_Start_Date: '2024-04-01',
                  Ownership_End_Date: '',
                  lastPaymentDate: '2026-10-18',
                  Outstanding: 500,
                  Due_Months: 1,
                },
              ],
            },
          ],
        },
      ],
      totalOutstanding: 500,
      ownershipCount: 1,
      printedDate: '2026-12-18',
      societyName: 'Indra Prastha-II',
    })
  );
  assert.match(html, />18-Oct-2026<\/td>/);
});

test('OwnershipOutstandingPrintModal renders Last Invoice Period in Mmmm\'yyyy format inside Purpose-wise header only', () => {
  assert.equal(formatFullMonthYearQuoteDisplay('2026-10-31'), "October'2026");
  assert.equal(formatFullMonthYearQuoteDisplay('30-Sep-2025'), "September'2025");
  assert.equal(formatFullMonthYearQuoteDisplay('2026-06'), "June'2026");
  assert.equal(formatFullMonthYearQuoteDisplay('May 2026'), "May'2026");
  assert.equal(formatFullMonthYearQuoteDisplay('', ''), '');
  assert.equal(formatFullMonthYearQuoteDisplay('invalid', ''), '');

  const out = computeOwnershipOutstandingClient({
    invoices: [
      {
        InvoiceID: 'M-1',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Purpose: 'Maintenance',
        Bill_Period_From: '2026-09-01',
        Bill_Period_To: '2026-09-30',
        Net_Charge_Amount: 500,
        Invoice_Status: 'Issued',
      } as any,
      // Fully paid newer Maintenance invoice -> still defines the latest issued Maintenance invoice period!
      {
        InvoiceID: 'M-2',
        PropertyID: 'P2',
        Ownership_ID: 'OSH-2',
        OwnerID: 'O2',
        Purpose: 'Maintenance',
        Bill_Period_From: '2026-11-01',
        Bill_Period_To: '2026-11-30',
        Net_Charge_Amount: 500,
        Invoice_Status: 'Paid',
      } as any,
      // Cancelled newer Maintenance invoice -> must NOT affect Last Invoice Period
      {
        InvoiceID: 'M-3',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Purpose: 'Maintenance',
        Bill_Period_From: '2026-12-01',
        Bill_Period_To: '2026-12-31',
        Net_Charge_Amount: 500,
        Invoice_Status: 'Cancelled',
      } as any,
      // Electricity invoice with Bill_Period_To in Sep 2025
      {
        InvoiceID: 'E-1',
        PropertyID: 'P1',
        Ownership_ID: 'OSH-1',
        OwnerID: 'O1',
        Purpose: 'Electricity',
        Bill_Period_From: '27-Jun-2025',
        Bill_Period_To: '25-Sep-2025',
        Net_Charge_Amount: 200,
        Invoice_Status: 'Issued',
      } as any,
    ],
    receipts: [{ Transaction_ID: 'TXN-M2', Receipt_Status: 'Confirmed', Date_Of_Received: '2026-11-10' } as any],
    billAllocations: [
      { Allocation_ID: 'A-M2', Transaction_ID: 'TXN-M2', InvoiceID: 'M-2', Ownership_ID: 'OSH-2', OwnerID: 'O2', Allocated_Amount: 500 } as any,
    ],
    ownerships: [
      { Ownership_ID: 'OSH-1', PropertyID: 'P1', OwnerID: 'O1', Ownership_Status: 'Current' } as any,
      { Ownership_ID: 'OSH-2', PropertyID: 'P2', OwnerID: 'O2', Ownership_Status: 'Current' } as any,
    ],
    properties: [
      { PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 } as any,
    ],
    owners: [
      { OwnerID: 'O1', Owner_Name: 'Asha Roy' } as any,
      { OwnerID: 'O2', Owner_Name: 'Bimal Sen' } as any,
    ],
  });

  const maintByPurpose = out.byPurpose.find((g) => g.purposeKey === 'maintenance')!;
  const elecByPurpose = out.byPurpose.find((g) => g.purposeKey === 'electricity')!;
  assert.equal(maintByPurpose.lastInvoicePeriodFrom, '2026-11');
  assert.equal(maintByPurpose.lastInvoicePeriodTo, '2026-11');
  assert.equal(elecByPurpose.lastInvoicePeriodFrom, '2025-06');
  assert.equal(elecByPurpose.lastInvoicePeriodTo, '2025-09');

  const purposeGroups = out.byPurpose.map((pg) => ({
    purposeKey: pg.purposeKey,
    purposeLabel: pg.purposeLabel,
    ownershipCount: pg.ownershipCount,
    pendingInvoiceCount: pg.pendingInvoiceCount,
    totalOutstanding: pg.totalOutstanding,
    lastInvoicePeriod: pg.lastInvoicePeriod,
    lastInvoicePeriodFrom: pg.lastInvoicePeriodFrom,
    lastInvoicePeriodTo: pg.lastInvoicePeriodTo,
    floorGroups: groupOwnershipOutstandingByFloor(pg.rows, [
      { PropertyID: 'P1', Flat_No: '101', Floor_No: 1 } as any,
      { PropertyID: 'P2', Flat_No: '102', Floor_No: 1 } as any,
    ]),
  }));

  const html = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups,
      totalOutstanding: out.summary.totalOutstanding,
      ownershipCount: out.summary.ownershipCount,
      printedDate: '2026-12-21',
      societyName: 'Indra Prastha-II',
    })
  );

  // Appears inside each Purpose header only in mmm'yyyy to mmm'yyyy format
  assert.match(html, /data-testid="ownership-purpose-header-maintenance"[\s\S]*Last Invoice Period: Nov&#x27;2026 to Nov&#x27;2026/);
  assert.match(html, /data-testid="ownership-purpose-header-electricity"[\s\S]*Last Invoice Period: Jun&#x27;2025 to Sep&#x27;2025/);
  assert.equal((html.match(/Last Invoice Period:/g) || []).length, 2);
});

