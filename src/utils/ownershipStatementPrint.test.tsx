import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeOwnershipOutstandingClient,
  computeOwnershipStatementClient,
  groupOwnershipOutstandingByFloor,
  groupOwnershipOutstandingByPurpose,
} from './reportHelpers';
import { OwnershipStatementPrintModal } from '../components/modals/OwnershipStatementPrintModal';
import { OwnershipOutstandingPrintModal } from '../components/modals/OwnershipOutstandingPrintModal';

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
    invoices,
    receipts: [],
    billAllocations: [],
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

  // Page configuration, header, summary cards, purpose & floor summaries, sections, subtotals, grand total, bold Flat No. & Owner, taller rows
  assert.match(html, /ownership-outstanding-landscape-sheet/);
  assert.match(html, /data-orientation="landscape"/);
  assert.match(html, /aria-label="Print Orientation"/);
  assert.match(html, />Portrait<\/button>/);
  assert.match(html, />Landscape<\/button>/);
  assert.match(html, /font-accounting-print/);
  assert.match(html, /Indra Prastha-II/);
  assert.match(html, /OWNERSHIP-WISE[\s\S]*OUTSTANDING REPORT/);
  assert.match(html, /Report Date: 15-Dec-2026/);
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
  assert.match(html, /py-2 text-center font-bold text-\[#0F172A\][^>]*>101<\/td>/);
  assert.match(html, /py-2 text-left font-bold text-\[#0F172A\][^>]*>Kartick Das<\/td>/);

  // Portrait orientation mode switches sheet class, target width, and header label cleanly
  const portraitHtml = renderToStaticMarkup(
    React.createElement(OwnershipOutstandingPrintModal, {
      isOpen: true,
      onClose: () => {},
      purposeGroups,
      totalOutstanding: out.summary.totalOutstanding,
      ownershipCount: out.summary.ownershipCount,
      printedDate: '2026-12-15',
      societyName: 'Indra Prastha-II',
      defaultOrientation: 'portrait',
    })
  );
  assert.match(portraitHtml, /ownership-outstanding-portrait-sheet/);
  assert.match(portraitHtml, /data-orientation="portrait"/);
  assert.match(portraitHtml, /max-w-\[740px\]/);
  assert.match(portraitHtml, /A4 Portrait · One-Page Print View/);
});
