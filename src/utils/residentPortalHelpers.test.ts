import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildResidentOwnershipDraft,
  buildResidentStatementLedger,
  classifyResidentPaymentHistoryIssue,
  filterResidentNotices,
  filterResidentScopedRecords,
  isResidentVisibleGallery,
  sortResidentInvoicesNewestFirst,
  sortResidentReceiptsNewestFirst,
  summarizeResidentPortalData,
  toResidentStatementCsv,
  validateAndNormalizeResidentOwnershipUpdate,
} from './residentPortalHelpers';
import { normalizeModuleRows } from './moduleRowNormalizer';

test('filterResidentScopedRecords strictly isolates by PropertyID and Ownership_ID', () => {
  const rows = [
    { PropertyID: 'P-101', Ownership_ID: 'OWN-1', Requested_By: 'U1' },
    { PropertyID: 'p-101 ', Ownership_ID: 'own-2', Requested_By: 'U2' },
    { PropertyID: 'P-101', Ownership_ID: '', Requested_By: 'U1' },
    { PropertyID: 'P-102', Ownership_ID: 'OWN-1', Requested_By: 'U1' },
  ];
  const strictFinancial = filterResidentScopedRecords(rows, 'P-101', 'OWN-1');
  assert.equal(strictFinancial.length, 1);
  assert.equal(strictFinancial[0].Ownership_ID, 'OWN-1');

  const tickets = filterResidentScopedRecords(rows, 'P-101', 'OWN-1', {
    allowBlankOwnership: true,
    requestedByUserId: 'U1',
  });
  assert.equal(tickets.length, 2);

  const receiptRows = [
    { Transaction_ID: 'T-CUR', PropertyID: 'P-101', Ownership_ID: 'OWN-1', OwnerID: 'OWNR-1' },
    { Transaction_ID: 'T-LEGACY-VALID', PropertyID: 'P-101', Ownership_ID: '', OwnerID: 'OWNR-1' },
    { Transaction_ID: 'T-LEGACY-PREV-OWNER', PropertyID: 'P-101', Ownership_ID: '', OwnerID: 'OWNR-OLD' },
    { Transaction_ID: 'T-LEGACY-NO-OWNER', PropertyID: 'P-101', Ownership_ID: '', OwnerID: '' },
    { Transaction_ID: 'T-OWN-MISMATCH-OWNER', PropertyID: 'P-101', Ownership_ID: 'OWN-1', OwnerID: 'OWNR-OLD' },
  ];
  const scopedReceipts = filterResidentScopedRecords(receiptRows, 'P-101', 'OWN-1', {
    ownerIds: ['OWNR-1'],
    allowBlankOwnershipIfOwnerMatches: true,
  });
  assert.deepEqual(
    scopedReceipts.map((r) => r.Transaction_ID),
    ['T-CUR', 'T-LEGACY-VALID']
  );
});

test('filterResidentNotices enforces status, date window, and Resident visibility', () => {
  const notices: any[] = [
    { Notice_ID: 'N1', Notice_Title: 'AGM', Visibility: 'All', Notice_Status: 'Published', Publish_Date: '2026-04-01', Expiry_Date: '2026-12-31' },
    { Notice_ID: 'N2', Notice_Title: 'Owners Circular', Visibility: 'Owners Only', Notice_Status: 'Active', Publish_Date: '2026-04-02', Expiry_Date: '' },
    { Notice_ID: 'N3', Notice_Title: 'Board Minutes', Visibility: 'Committee Only', Notice_Status: 'Published', Publish_Date: '2026-04-03', Expiry_Date: '' },
    { Notice_ID: 'N4', Notice_Title: 'Tenant Rules', Visibility: 'Tenants Only', Notice_Status: 'Published', Publish_Date: '2026-04-04', Expiry_Date: '' },
    { Notice_ID: 'N5', Notice_Title: 'Old Notice', Visibility: 'All', Notice_Status: 'Published', Publish_Date: '2026-01-01', Expiry_Date: '2026-02-01' },
    { Notice_ID: 'N6', Notice_Title: 'Tower A Flat 101', Visibility: 'Selected Properties', Selected_Properties: 'PROP-101, PROP-103', Notice_Status: 'Published', Publish_Date: '2026-04-05', Expiry_Date: '' },
    { Notice_ID: 'N7', Notice_Title: 'Tower B Only', Visibility: 'Selected Flats', 'Selected Properties': 'PROP-202', Notice_Status: 'Published', Publish_Date: '2026-04-06', Expiry_Date: '' },
  ];
  const ownerVisible = filterResidentNotices(notices, '2026-05-01', { isOwner: true, isTenant: false, propertyId: 'PROP-101' });
  assert.deepEqual(ownerVisible.map((n) => n.Notice_ID), ['N6', 'N2', 'N1']);

  const tenantVisible = filterResidentNotices(notices, '2026-05-01', { isOwner: false, isTenant: true, propertyId: 'PROP-202' });
  assert.deepEqual(tenantVisible.map((n) => n.Notice_ID), ['N7', 'N4', 'N1']);

  assert.equal(isResidentVisibleGallery({ Visibility: 'Residents Only' }), true);
  assert.equal(isResidentVisibleGallery({ Visibility: 'Committee' }), false);
});

test('sorting puts newest invoices and receipts first', () => {
  const sortedInv = sortResidentInvoicesNewestFirst([
    { InvoiceID: '1', Invoice_Number: 'INV-1', Billing_Date: '2026-03-01' },
    { InvoiceID: '2', Invoice_Number: 'INV-2', Billing_Date: '2026-05-01' },
    { InvoiceID: '3', Invoice_Number: 'INV-3', Billing_Date: '2026-04-01' },
  ] as any);
  assert.deepEqual(sortedInv.map((i) => i.InvoiceID), ['2', '3', '1']);

  const sortedRec = sortResidentReceiptsNewestFirst([
    { Transaction_ID: 'T1', Date_Of_Received: '2026-03-10' },
    { Transaction_ID: 'T2', Date_Of_Received: '2026-05-12' },
  ] as any);
  assert.deepEqual(sortedRec.map((r) => r.Transaction_ID), ['T2', 'T1']);
});

test('summarizeResidentPortalData computes confirmed dues, advance credits, next due date, utilities & tenants', () => {
  const summary = summarizeResidentPortalData({
    property: { PropertyID: 'P-101', Flat_No: 'A-101', Block_Tower: 'Tower A', Floor_No: 1 } as any,
    ownershipId: 'OWN-1',
    userId: 'U-RES-1',
    now: new Date('2026-05-15T10:00:00Z'),
    invoices: [
      { InvoiceID: 'I1', Invoice_Number: 'INV-01', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Billing_Date: '2026-04-01', Due_Date: '2026-04-15', Net_Charge_Amount: 2000, Invoice_Status: 'Unpaid' },
      { InvoiceID: 'I2', Invoice_Number: 'INV-02', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Billing_Date: '2026-05-01', Due_Date: '2026-05-25', Net_Charge_Amount: 2000, Invoice_Status: 'Unpaid' },
      { InvoiceID: 'I3', Invoice_Number: 'INV-OLD', PropertyID: 'P-101', Ownership_ID: 'OWN-OLD', Billing_Date: '2026-01-01', Due_Date: '2026-01-15', Net_Charge_Amount: 5000, Invoice_Status: 'Unpaid' },
    ] as any,
    receipts: [
      { Transaction_ID: 'T1', Receipt_Number: 'RCT-1', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Date_Of_Received: '2026-04-10', Received_Amount: 2500, Unallocated_Amount: 500, Receipt_Status: 'Confirmed' },
      { Transaction_ID: 'T2', Receipt_Number: '', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Date_Of_Received: '2026-05-10', Received_Amount: 1000, Unallocated_Amount: 1000, Receipt_Status: 'Pending Verification' },
    ] as any,
    billAllocations: [
      { Allocation_ID: 'A1', Transaction_ID: 'T1', InvoiceID: 'I1', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Allocated_Amount: 2000 },
      { Allocation_ID: 'A2', Transaction_ID: 'T2', InvoiceID: 'I2', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Allocated_Amount: 1000 },
    ] as any,
    activityRequests: [
      { Request_ID: 'R1', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Request_Date: '2026-05-02', Request_Status: 'Pending' },
      { Request_ID: 'R2', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Request_Date: '2026-04-02', Request_Status: 'Completed' },
    ] as any,
    ownerships: [{ Ownership_ID: 'OWN-1', PropertyID: 'P-101', OwnerID: 'OW-1', Ownership_Status: 'Current' }] as any,
    owners: [{ OwnerID: 'OW-1', Owner_Name: 'Anirban Sen' }] as any,
    tenants: [{ Tenant_ID: 'TEN-1', PropertyID: 'P-101', Ownership_ID: 'OWN-1', Tenant_Name: 'Rohan', Status: 'Active' }] as any,
    propertyUtilities: [{ Utility_ID: 'UT-1', PropertyID: 'P-101', Utility_Type: 'WBSEDCL Electricity', Meter_No: 'M-999', Status: 'Active' }] as any,
    notices: [{ Notice_ID: 'N1', Notice_Title: 'Notice 1', Visibility: 'All', Notice_Status: 'Published', Publish_Date: '2026-05-01' }] as any,
    gallery: [{ Gallery_ID: 'G1', Event_Name: 'Pohela Boishakh', Event_Date: '2026-04-15', Visibility: 'Public', Status: 'Active', Photo_File_Reference: 'https://example.com/p.jpg' }] as any,
    galleryPhotos: [],
  });

  // Unconfirmed T2 allocation must NOT reduce outstanding dues
  assert.equal(summary.totalBilled, 4000);
  assert.equal(summary.totalPaidAgainstBills, 2000);
  assert.equal(summary.totalOutstanding, 2000);
  assert.equal(summary.nextDueDate, '2026-05-25');
  assert.equal(summary.confirmedReceivedTotal, 2500);
  assert.equal(summary.advanceCreditTotal, 500);
  assert.equal(summary.pendingVerificationCount, 1);
  assert.equal(summary.pendingVerificationAmount, 1000);
  assert.equal(summary.currentOwner?.Owner_Name, 'Anirban Sen');
  assert.equal(summary.activeTenants.length, 1);
  assert.equal(summary.activeUtilities.length, 1);
  assert.equal(summary.activeNotices.length, 1);
  assert.equal(summary.activeGalleryEvents.length, 1);
});

test('buildResidentStatementLedger and toResidentStatementCsv neutralize formula injection', () => {
  const ledger = buildResidentStatementLedger(
    [{ InvoiceID: 'I1', Invoice_Number: 'INV-01', Billing_Date: '2026-04-01', Purpose: '=CMD|calc', Net_Charge_Amount: 1500, Invoice_Status: 'Unpaid' }] as any,
    [{ Transaction_ID: 'T1', Receipt_Number: 'RCT-1', Date_Of_Received: '2026-04-10', Received_Mode: 'UPI', Received_Amount: 1000, Receipt_Status: 'Confirmed' }] as any
  );
  assert.equal(ledger.rows.length, 2);
  assert.equal(ledger.closingBalance, 500);
  const csv = toResidentStatementCsv(ledger.rows);
  assert.match(csv, /"'=CMD\|calc"/);
});

test('buildResidentOwnershipDraft and validateAndNormalizeResidentOwnershipUpdate sanitize and validate fields', () => {
  const defaultDraft = buildResidentOwnershipDraft(null);
  assert.deepEqual(defaultDraft, {
    Ownership_Type: 'Sole',
    Deed_No: '',
    Municipality_Assessee_No: '',
    Municipality_Holding_No: '',
    Khatian: '',
    JL_No: '',
    Remarks: '',
  });

  const populatedDraft = buildResidentOwnershipDraft({
    Ownership_Type: 'Joint',
    Deed_No: ' DEED-7788 ',
    Municipality_Assessee_No: ' ASS-901 ',
    Municipality_Holding_No: ' HLD-44 ',
    Khatian: ' KH-12 ',
    JL_No: ' JL-08 ',
    Remarks: ' Updated note ',
  });
  assert.equal(populatedDraft.Ownership_Type, 'Joint');
  assert.equal(populatedDraft.Deed_No, 'DEED-7788');
  assert.equal(populatedDraft.Municipality_Assessee_No, 'ASS-901');
  assert.equal(populatedDraft.Municipality_Holding_No, 'HLD-44');

  const invalid = validateAndNormalizeResidentOwnershipUpdate({ Ownership_Type: 'Leasehold' as any });
  assert.equal(invalid.valid, false);

  const valid = validateAndNormalizeResidentOwnershipUpdate({
    Ownership_Type: 'Inherited',
    Deed_No: `  ${'D'.repeat(120)}  `,
    Municipality_Assessee_No: ' 112233 ',
    Municipality_Holding_No: ' 4455 ',
    Khatian: ' 889 ',
    JL_No: ' 21 ',
    Remarks: `  ${'R'.repeat(350)}  `,
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.payload.Ownership_Type, 'Inherited');
    assert.equal(valid.payload.Deed_No.length, 100);
    assert.equal(valid.payload.Remarks.length, 300);
    assert.equal(valid.payload.Municipality_Assessee_No, '112233');
    assert.equal(valid.payload.Municipality_Holding_No, '4455');
    assert.equal(valid.payload.Khatian, '889');
    assert.equal(valid.payload.JL_No, '21');
  }
});

test('summarizeResidentPortalData includes legacy blank-Ownership_ID receipts for verified ownerIds while blocking previous owners', () => {
  const summary = summarizeResidentPortalData({
    property: { PropertyID: 'P-101', Flat_No: '101', Block_Tower: 'A', Floor_No: 1 } as any,
    ownershipId: 'OWN-CUR',
    ownerIds: ['OW-CUR'],
    userId: 'U-CUR',
    invoices: [],
    receipts: [
      { Transaction_ID: 'T-CUR', Receipt_Number: 'RCT-1', PropertyID: 'P-101', Ownership_ID: 'OWN-CUR', OwnerID: 'OW-CUR', Date_Of_Received: '2026-05-01', Received_Amount: 2000, Unallocated_Amount: 2000, Receipt_Status: 'Confirmed' },
      { Transaction_ID: 'T-LEGACY-VALID', Receipt_Number: 'RCT-2', PropertyID: 'P-101', Ownership_ID: '', OwnerID: 'OW-CUR', Date_Of_Received: '2026-04-01', Received_Amount: 1000, Unallocated_Amount: 1000, Receipt_Status: 'Confirmed' },
      { Transaction_ID: 'T-PREV-OWNER', Receipt_Number: 'RCT-OLD', PropertyID: 'P-101', Ownership_ID: '', OwnerID: 'OW-OLD', Date_Of_Received: '2024-01-01', Received_Amount: 9000, Unallocated_Amount: 0, Receipt_Status: 'Confirmed' },
    ] as any,
    billAllocations: [],
    activityRequests: [],
    ownerships: [{ Ownership_ID: 'OWN-CUR', PropertyID: 'P-101', OwnerID: 'OW-CUR', Ownership_Status: 'Current' }] as any,
    owners: [{ OwnerID: 'OW-CUR', Owner_Name: 'Current Owner' }] as any,
    tenants: [],
    propertyUtilities: [],
    notices: [],
    gallery: [],
    galleryPhotos: [],
  });

  assert.deepEqual(
    summary.sortedReceipts.map((r) => r.Transaction_ID),
    ['T-CUR', 'T-LEGACY-VALID']
  );
  assert.equal(summary.confirmedReceivedTotal, 3000);
});

test('normalizeModuleRows preserves string identifiers, leading-zero flat numbers, and long UTRs while coercing monetary fields', () => {
  const normalized = normalizeModuleRows([
    {
      Transaction_ID: '000123',
      Receipt_Number: '0045',
      PropertyID: '0101',
      Ownership_ID: '001',
      OwnerID: '002',
      'Flat No.': '0101',
      'Owner Name': 'Rina Sen',
      Received_Amount: '2,500.50',
      Unallocated_Amount: '500.00',
      Received_Reference: '987654321012345678',
      Floor_No: '02',
      Receipt_Status: 'Confirmed',
    },
  ]);

  assert.equal(normalized.length, 1);
  const r = normalized[0];
  assert.strictEqual(r.Transaction_ID, '000123');
  assert.strictEqual(r.Receipt_Number, '0045');
  assert.strictEqual(r.PropertyID, '0101');
  assert.strictEqual(r.Ownership_ID, '001');
  assert.strictEqual(r.OwnerID, '002');
  assert.strictEqual(r.Flat_No, '0101');
  assert.strictEqual(r.Owner_Name, 'Rina Sen');
  assert.strictEqual(r.Received_Reference, '987654321012345678');
  assert.strictEqual(r.Received_Amount, 2500.5);
  assert.strictEqual(r.Unallocated_Amount, 500);
  assert.strictEqual(r.Floor_No, 2);

  // Leading-zero PropertyID/Ownership_ID/OwnerID remain cleanly scoped on frontend
  const scoped = filterResidentScopedRecords(normalized as any[], '0101', '001', {
    ownerIds: ['002'],
    allowBlankOwnershipIfOwnerMatches: true,
  });
  assert.equal(scoped.length, 1);
});

test('classifyResidentPaymentHistoryIssue differentiates all empty-state and error categories accurately', () => {
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'Your PropertyID is not assigned.',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'missing_property_id'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'Your Ownership_ID is not assigned.',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'missing_ownership_id'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'Resident ownership mapping not found or inactive for your flat.',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'no_active_ownership'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'Required column(s) missing in Fund Inflow Register: Transaction_ID',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'missing_sheet_or_column'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'Permission denied.',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'auth_failed'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      dataLoadError: 'HTTP 503 Service Unavailable',
      isResident: true,
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'sheets_api_failed'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      isResident: true,
      isLoading: false,
      propertyId: 'PROP-101',
      ownershipId: 'OWN-101',
      ownerships: [{ Ownership_ID: 'OWN-101', PropertyID: 'PROP-101', OwnerID: 'OWNR-1', Ownership_Status: 'Transferred' } as any],
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'no_active_ownership'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      isResident: true,
      isLoading: false,
      propertyId: 'PROP-101',
      ownershipId: 'OWN-101',
      ownerships: [{ Ownership_ID: 'OWN-101', PropertyID: 'PROP-101', OwnerID: 'OWNR-1', Ownership_Status: 'Current' } as any],
      scopedReceiptsCount: 3,
      filteredEntriesCount: 0,
    })?.kind,
    'filters_excluded'
  );
  assert.equal(
    classifyResidentPaymentHistoryIssue({
      isResident: true,
      isLoading: false,
      propertyId: 'PROP-101',
      ownershipId: 'OWN-101',
      ownerships: [{ Ownership_ID: 'OWN-101', PropertyID: 'PROP-101', OwnerID: 'OWNR-1', Ownership_Status: 'Current' } as any],
      scopedReceiptsCount: 0,
      filteredEntriesCount: 0,
    })?.kind,
    'no_records'
  );
});


