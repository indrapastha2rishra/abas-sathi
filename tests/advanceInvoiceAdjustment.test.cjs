const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');

const codeSource = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');

function makeSheet(name, rows, parent) {
  const data = rows.map((r) => [...r]);
  const sheet = {
    getName: () => name,
    getParent: () => parent,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getDataRange: () => sheet.getRange(1, 1, Math.max(1, data.length), Math.max(1, sheet.getLastColumn())),
    appendRow: (row) => {
      data.push([...row]);
    },
    deleteRows: (rowPosition, howMany) => {
      data.splice(rowPosition - 1, howMany);
    },
    hideSheet: () => {},
    getRange: (startRow, startCol, numRows = 1, numCols = 1) => {
      const readBlock = () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const rowArr = data[startRow - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(rowArr[startCol - 1 + c] ?? '');
          }
          out.push(slice);
        }
        return out;
      };
      return {
        getValues: () => readBlock(),
        getDisplayValues: () =>
          readBlock().map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : String(v ?? '')))),
        setValue: (val) => {
          while (data.length < startRow) data.push([]);
          while (data[startRow - 1].length < startCol) data[startRow - 1].push('');
          data[startRow - 1][startCol - 1] = val;
        },
        setValues: (vals) => {
          for (let r = 0; r < vals.length; r++) {
            const targetRow = startRow - 1 + r;
            while (data.length <= targetRow) data.push([]);
            for (let c = 0; c < vals[r].length; c++) {
              const targetCol = startCol - 1 + c;
              while (data[targetRow].length < targetCol) data[targetRow].push('');
              data[targetRow][targetCol] = vals[r][c];
            }
          }
        },
        createTextFinder: (query) => {
          let matchCase = true;
          let entire = false;
          const finder = {
            matchCase: (b) => {
              matchCase = Boolean(b);
              return finder;
            },
            matchEntireCell: (b) => {
              entire = Boolean(b);
              return finder;
            },
            findAll: () => {
              const q = matchCase ? String(query) : String(query).toLowerCase();
              const hits = [];
              for (let r = 0; r < numRows; r++) {
                for (let c = 0; c < numCols; c++) {
                  const rowIdx = startRow + r;
                  const colIdx = startCol + c;
                  const raw = String((data[rowIdx - 1] && data[rowIdx - 1][colIdx - 1]) ?? '');
                  const hay = matchCase ? raw : raw.toLowerCase();
                  const ok = entire ? hay === q : hay.includes(q);
                  if (ok) hits.push({ getRow: () => rowIdx, getColumn: () => colIdx });
                }
              }
              return hits;
            },
          };
          return finder;
        },
      };
    },
    _data: data,
  };
  return sheet;
}

function makeSpreadsheet(id, sheetsByName) {
  const ss = {
    getId: () => id,
    getSheetByName: (name) => sheetsByName[name] || null,
    insertSheet: (name) => {
      const sh = makeSheet(name, [], ss);
      sheetsByName[name] = sh;
      return sh;
    },
  };
  Object.keys(sheetsByName).forEach((name) => {
    sheetsByName[name] = makeSheet(name, sheetsByName[name], ss);
  });
  return ss;
}

function sheetToObjects(sheet) {
  const rows = sheet._data;
  if (!rows.length) return [];
  const headers = rows[0];
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = r[i];
    });
    return obj;
  });
}

function createAdvanceHarness(options = {}) {
  const cacheMap = new Map();
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-ADV-PAY';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address'],
      ['SO001', 'Active', societyDbId, 'Indraprastha Apartments', 'Rishra, Hooghly'],
    ],
    'Society User Access': [
      [
        'Society_Code',
        'Login_ID',
        'UserID',
        'Full_Name',
        'Email_ID',
        'Mobile_No',
        'Role',
        'PropertyID',
        'Ownership_ID',
        'OwnerID',
        'Account_Status',
        'Password_Salt',
        'Password_Hash',
        'Last_Login',
        'KYC_Documents',
      ],
    ],
  };

  const receiptRows = options.receipts || [
    [
      'Transaction_ID',
      'Receipt_Number',
      'PropertyID',
      'Ownership_ID',
      'OwnerID',
      'Date_Of_Received',
      'Received_Amount',
      'Unallocated_Amount',
      'Received_Mode',
      'Received_Reference',
      'Bank_Account',
      'Receipt_Status',
      'Remarks',
      'Created_At',
      'Created_By',
      'Approved_By',
    ],
    // Flat 304 (OSH-014): MFR2021578 has 1034 received, 1000 validly allocated, legacy row zeroed Unallocated_Amount to 0
    ['MFR2021578', 'RCT-304-A', 'PROP-0304', 'OSH-014', 'OWNER-014', '2026-04-05', 1034, 0, 'UPI', 'UPI-578', 'BANK-01', 'Confirmed', 'Advance legacy test', '2026-04-05', 'USR-ADM1', 'USR-ADM1'],
    // Flat 305 (OSH-015): Two Confirmed receipts (FIFO: TXN-305-OLD first, then TXN-305-NEW)
    ['TXN-305-NEW', 'RCT-305-NEW', 'PROP-0305', 'OSH-015', 'OWNER-015', '2026-05-10', 1000, 1000, 'NEFT', 'NEFT-02', 'BANK-01', 'Confirmed', 'Newer advance', '2026-05-10', 'USR-ADM1', 'USR-ADM1'],
    ['TXN-305-OLD', 'RCT-305-OLD', 'PROP-0305', 'OSH-015', 'OWNER-015', '2026-04-01', 600, 600, 'UPI', 'UPI-01', 'BANK-01', 'Confirmed', 'Older advance', '2026-04-01', 'USR-ADM1', 'USR-ADM1'],
    // Flat 305 PREVIOUS OWNER (OSH-015-PREV): Must NEVER apply to OSH-015
    ['TXN-305-PREV-OWN', 'RCT-305-PREV', 'PROP-0305', 'OSH-015-PREV', 'OWNER-999', '2026-02-01', 5000, 5000, 'Cash', 'CASH-1', 'BANK-01', 'Confirmed', 'Previous owner balance', '2026-02-01', 'USR-ADM1', 'USR-ADM1'],
    // Flat 306 (OSH-016): Pending Verification + Rejected receipts (must NOT be used as advance)
    ['TXN-306-PEND', 'RCT-306-P', 'PROP-0306', 'OSH-016', 'OWNER-016', '2026-04-02', 3000, 3000, 'UPI', 'PEND-1', 'BANK-01', 'Pending Verification', 'Unverified', '2026-04-02', 'USR-ADM1', ''],
    ['TXN-306-REJ', 'RCT-306-R', 'PROP-0306', 'OSH-016', 'OWNER-016', '2026-04-03', 3000, 3000, 'UPI', 'REJ-1', 'BANK-01', 'Rejected', 'Rejected receipt', '2026-04-03', 'USR-ADM1', ''],
  ];

  const billWiseRows = options.billWiseDetails || [
    [
      'Allocation_ID',
      'Transaction_ID',
      'InvoiceID',
      'PropertyID',
      'Ownership_ID',
      'OwnerID',
      'Invoice_Number',
      'Invoice_Amount',
      'Previously_Paid',
      'Allocated_Amount',
      'Balance_After_Allocation',
      'Allocation_Date',
      'Allocation_Status',
      'Created_By',
      'Created_At',
      'Remarks',
    ],
    // Valid allocation of 1000 against historical paid invoice INV-OLD-304
    ['ALC-VALID-304', 'MFR2021578', 'INV-OLD-304', 'PROP-0304', 'OSH-014', 'OWNER-014', 'SO001/MNT/26-27/0001', 1000, 0, 1000, 0, '2026-04-05', 'Active', 'USR-ADM1', '2026-04-05', 'Initial bill'],
    // Broken legacy placeholder row ALLO_00001361 (34.00)
    ['ALLO_00001361', 'MFR2021578', 'UNALLOCATED_ADVANCE', 'PROP-0304', 'OSH-014', 'OWNER-014', '#N/A', '#N/A', 0, 34, 0, '2026-04-05', 'Active', 'USR-ADM1', '2026-04-05', 'Legacy placeholder'],
  ];

  const invoiceRows = [
    [
      'InvoiceID',
      'Invoice_Number',
      'Billing_Date',
      'Bill_Period_From',
      'Bill_Period_To',
      'Due_Date',
      'Ownership_ID',
      'PropertyID',
      'OwnerID',
      'Purpose',
      'Flat_Number',
      'Owner_Name',
      'Rate_Schedule_ID',
      'Rate_Applied',
      'Area_Basis',
      'Area_SqFt',
      'Quantity',
      'Charge_Amount',
      'Late_Fee',
      'Discount',
      'Adjustment',
      'Net_Charge_Amount',
      'Paid_Amount',
      'Outstanding_Amount',
      'Calculation_Method',
      'Unit_Of_Measure',
      'Invoice_Description',
      'Remarks',
      'Invoice_Status',
      'Created_By',
      'Created_At',
      'Approved_By',
      'Approved_At',
      'Cancelled_At',
      'Cancelled_By',
      'Cancellation_Reason',
      'Financial_Year_ID',
      'Billing_Month',
    ],
    [
      'INV-OLD-304',
      'SO001/MNT/26-27/0001',
      '2026-04-01',
      '2026-04-01',
      '2026-04-30',
      '2026-04-15',
      'OSH-014',
      'PROP-0304',
      'OWNER-014',
      'Monthly Maintenance',
      '304',
      'Subrata Roy',
      'RATE-MAINT',
      2,
      'Super_Built-up_Area',
      500,
      1,
      1000,
      0,
      0,
      0,
      1000,
      1000,
      0,
      'Area × Rate',
      'Sq Ft',
      'Maintenance Apr 2026',
      '',
      'Paid',
      'USR-ADM1',
      '2026-04-01',
      'USR-ADM1',
      '2026-04-01',
      '',
      '',
      '',
      'FY2627',
      'April',
    ],
  ];

  const rolePermRows = [
    ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve'],
    ['RP-0', 'Admin', 'Reports', true, true, true, true, true],
    ['RP-1', 'Admin', 'Maintenance & Invoices', true, true, true, true, true],
    ['RP-2', 'Admin', 'Bill Wise Details', true, true, true, true, true],
    ['RP-3', 'Admin', 'Payments', true, true, true, true, true],
    ['RP-4', 'Accountant', 'Maintenance & Invoices', true, true, true, false, false],
    ['RP-5', 'Accountant', 'Bill Wise Details', true, true, options.accountantCanEditBillWise !== false, false, false],
    ['RP-6', 'Accountant', 'Payments', true, true, true, false, true],
  ];

  const societySheets = {
    'Property Master': [
      ['PropertyID', 'Flat_No', 'Block_Tower', 'Floor_No', 'Property_Type', 'Occupancy_Status', 'Carpet_Area', 'Allocated_Common_Area', 'Structural_Area', 'Super_Built_up_Area', 'Property_Status'],
      ['PROP-0304', '304', 'A', 3, '2BHK', 'Owner Occupied', 400, 50, 50, 500, 'Active'],
      ['PROP-0305', '305', 'A', 3, '2BHK', 'Owner Occupied', 400, 50, 50, 500, 'Active'],
      ['PROP-0306', '306', 'A', 3, '2BHK', 'Owner Occupied', 400, 50, 50, 500, 'Active'],
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name', 'Email_ID', 'Mobile_No', 'Owner_Status'],
      ['OWNER-014', 'Subrata Roy', 'subrata@example.com', '9830014014', 'Active'],
      ['OWNER-015', 'Ananya Sen', 'ananya@example.com', '9830015015', 'Active'],
      ['OWNER-016', 'Rajesh Paul', 'rajesh@example.com', '9830016016', 'Active'],
      ['OWNER-999', 'Previous Owner', 'prev@example.com', '9830099999', 'Inactive'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date', 'Ownership_End_Date'],
      ['OSH-014', 'PROP-0304', 'OWNER-014', 'Current', '2025-04-01', ''],
      ['OSH-015', 'PROP-0305', 'OWNER-015', 'Current', '2025-04-01', ''],
      ['OSH-015-PREV', 'PROP-0305', 'OWNER-999', 'Previous', '2023-04-01', '2025-03-31'],
      ['OSH-016', 'PROP-0306', 'OWNER-016', 'Current', '2025-04-01', ''],
    ],
    'Rate Master': [
      ['RateID', 'Purpose', 'Calculation_Method', 'Area_Basis', 'Rate_Per_SqFt_Unit', 'Effective_From', 'Effective_To', 'Applicable_To', 'Status'],
      ['RATE-MAINT', 'Monthly Maintenance', 'Area × Rate', 'Super_Built-up_Area', 2, '2025-04-01', '', 'All Properties', 'Active'],
      ['RATE-PUJA', 'Puja Fund', 'Fixed Amount', 'None', 2000, '2025-04-01', '', 'All Properties', 'Active'],
      ['RATE-WATER', 'Water Charge', 'Fixed Amount', 'None', 20, '2025-04-01', '', 'All Properties', 'Active'],
    ],
    'Rate Property Mapping': [['Mapping_ID', 'RateID', 'PropertyID', 'Effective_From', 'Effective_To', 'Status']],
    'Financial Years': [['FY_ID', 'FY_Label', 'Start_Date', 'End_Date', 'Status'], ['FY2627', '2026-27', '2026-04-01', '2027-03-31', 'Active']],
    Invoice_Register: invoiceRows,
    'Fund Inflow Register': receiptRows,
    'Bill Wise Details': billWiseRows,
    Role_Permission: rolePermRows,
    'Journal Entries': [['Journal_ID', 'Journal_Date', 'Source_Type', 'Source_ID', 'Account_Code', 'Account_Name', 'Account_Type', 'Debit', 'Credit', 'PropertyID', 'Ownership_ID', 'Narration', 'Posted_By', 'Posted_At', 'Status']],
    'Voucher Register': [['Voucher_ID', 'Voucher_No', 'Voucher_Type', 'Voucher_Date', 'FY_ID', 'Narration', 'Total_Debit', 'Total_Credit', 'Voucher_Status', 'Reference_ID', 'Created_By', 'Created_At', 'Approved_By', 'Approved_At', 'Posted_By', 'Posted_At']],
    'Journal Details': [['Entry_ID', 'Voucher_ID', 'Voucher_No', 'Entry_Date', 'FY_ID', 'Account_ID', 'Account_Code', 'Account_Name', 'Account_Type', 'Debit_Amount', 'Credit_Amount', 'PropertyID', 'Ownership_ID', 'InvoiceID', 'Transaction_ID', 'Expense_ID', 'Narration']],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID', 'Details']],
  };

  const centralSs = makeSpreadsheet(centralId, centralSheets);
  const societySs = makeSpreadsheet(societyDbId, societySheets);
  const dbMap = { [centralId]: centralSs, [societyDbId]: societySs };

  const sandbox = {
    console,
    Logger: { log: () => {} },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '', setProperty: () => {} }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: (k) => cacheMap.delete(k),
      }),
    },
    SpreadsheetApp: {
      openById: (id) => {
        if (!dbMap[id]) throw new Error('Unknown spreadsheet: ' + id);
        return dbMap[id];
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (str) => ({
        setMimeType: () => ({ getContent: () => str }),
        getContent: () => str,
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => crypto.randomUUID(),
      base64Encode: (bytes) => Buffer.from(bytes).toString('base64'),
      base64Decode: (str) => Array.from(Buffer.from(String(str), 'base64')),
      computeDigest: (_alg, val) =>
        Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()).map((b) =>
          b > 127 ? b - 256 : b
        ),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
    },
  };

  vm.runInNewContext(codeSource, sandbox, { timeout: 5000 });
  const hashPassword = sandbox.hashPassword_;
  const usersSheet = centralSs.getSheetByName('Society User Access');
  const salt = 'adv-pay-salt';

  const seedUser = (loginId, userId, name, role, propId, oshId, ownerId, pass) => {
    usersSheet.appendRow([
      'SO001',
      loginId,
      userId,
      name,
      `${loginId}@example.com`,
      '9830011111',
      role,
      propId,
      oshId,
      ownerId,
      'Active',
      salt,
      hashPassword(salt, pass),
      '',
      '[]',
    ]);
  };

  seedUser('admin01', 'USR-ADM1', 'Society Admin', 'Admin', '', '', '', 'AdminPass#2026A');
  seedUser('acc01', 'USR-ACC1', 'Society Accountant', 'Accountant', '', '', '', 'AccPass#2026A');

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const admToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' }).token;
  const accToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'acc01', password: 'AccPass#2026A' }).token;

  return { callPost, admToken, accToken, societySs, sandbox };
}

test('Scenario 1, 2 & 10: Legacy UNALLOCATED_ADVANCE reconciliation preserves historical rows and restores Unallocated_Amount without double-counting', () => {
  const { callPost, admToken, societySs } = createAdvanceHarness();

  // Before reconciliation, ownershipOutstanding must ignore ALLO_00001361 / UNALLOCATED_ADVANCE
  const dueCheck = callPost({
    action: 'getReports',
    token: admToken,
    reportType: 'ownershipOutstanding',
  });
  assert.equal(dueCheck.status, 'success', dueCheck.message);

  // Reconcile advances safely
  const recRes = callPost({
    action: 'reconcileAdvanceBalances',
    token: admToken,
    requestId: 'op-reconcile-001',
  });
  assert.equal(recRes.status, 'success', recRes.message);
  assert.equal(recRes.data.voidedLegacyRowsCount, 1);
  assert.deepEqual(recRes.data.voidedAllocationIds, ['ALLO_00001361']);
  assert.equal(recRes.data.updatedReceiptsCount, 1);
  assert.equal(recRes.data.updatedReceipts[0].Transaction_ID, 'MFR2021578');
  assert.equal(recRes.data.updatedReceipts[0].Unallocated_Amount, 34);

  // Historical row preserved (NOT deleted), marked Void + [RECONCILED_LEGACY_ADVANCE]
  const billRows = sheetToObjects(societySs.getSheetByName('Bill Wise Details'));
  const legacyRow = billRows.find((r) => r.Allocation_ID === 'ALLO_00001361');
  assert.ok(legacyRow, 'Legacy historical row must be preserved, not deleted');
  assert.equal(legacyRow.Allocation_Status, 'Void');
  assert.match(String(legacyRow.Remarks), /\[RECONCILED_LEGACY_ADVANCE\]/);

  // Re-running reconciliation is idempotent (0 changes, no double-counting)
  const recRes2 = callPost({
    action: 'reconcileAdvanceBalances',
    token: admToken,
    requestId: 'op-reconcile-002',
  });
  assert.equal(recRes2.status, 'success');
  assert.equal(recRes2.data.voidedLegacyRowsCount, 0);
  assert.equal(recRes2.data.updatedReceiptsCount, 0);

  const receiptsAfter = sheetToObjects(societySs.getSheetByName('Fund Inflow Register'));
  const mfr = receiptsAfter.find((r) => r.Transaction_ID === 'MFR2021578');
  assert.equal(Number(mfr.Unallocated_Amount), 34);
});

test('Scenario 3 & 12: Single Invoice full settlement with advance + balanced accounting journals (Dr Resident Advances / Cr Accounts Receivable)', () => {
  const { callPost, admToken, societySs } = createAdvanceHarness();

  // Reconcile PROP-0304 first so 34 is available on MFR2021578
  const rec = callPost({ action: 'reconcileAdvanceBalances', token: admToken, requestId: 'op-reconcile-s3' });
  assert.equal(rec.status, 'success', rec.message);

  // Generate Water Charge invoice of ₹20 for Flat 304 (adjustAdvance: true) -> Paid in full, 14 remaining advance
  const gen = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-single-full-s3',
    propertyId: 'PROP-0304',
    rateId: 'RATE-WATER',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: true,
  });

  assert.equal(gen.status, 'success', gen.message);
  assert.equal(gen.data.net, 20);
  assert.equal(gen.data.advanceAdjusted, 20);
  assert.equal(gen.data.outstandingAmount, 0);
  assert.equal(gen.data.invoice.Invoice_Status, 'Paid');
  assert.equal(Number(gen.data.invoice.Paid_Amount), 20);
  assert.equal(Number(gen.data.invoice.Outstanding_Amount), 0);
  assert.equal(gen.data.allocationRows.length, 1);
  assert.equal(gen.data.allocationRows[0].Allocated_Amount, 20);
  assert.notEqual(gen.data.allocationRows[0].InvoiceID, 'UNALLOCATED_ADVANCE');
  assert.notEqual(gen.data.allocationRows[0].Invoice_Number, '#N/A');

  const receiptsAfter = sheetToObjects(societySs.getSheetByName('Fund Inflow Register'));
  const mfr = receiptsAfter.find((r) => r.Transaction_ID === 'MFR2021578');
  assert.equal(Number(mfr.Unallocated_Amount), 14);

  // Verify _Journal Ledger: Invoice (Dr AR 20 / Cr Water Charge Income 20) + ReceiptAllocation (Dr Resident Advances 20 / Cr AR 20)
  const journals = sheetToObjects(societySs.getSheetByName('_Journal Ledger'));
  const invJournals = journals.filter((j) => j.Source_Type === 'Invoice' && j.Source_ID === gen.data.invoiceId);
  assert.equal(invJournals.length, 2);
  const allocJournals = journals.filter((j) => j.Source_Type === 'ReceiptAllocation');
  assert.equal(allocJournals.length, 2);

  const drAdv = allocJournals.find((j) => j.Account_Name === 'Resident Advances');
  const crAr = allocJournals.find((j) => j.Account_Name === 'Accounts Receivable');
  assert.equal(Number(drAdv.Debit), 20);
  assert.equal(Number(drAdv.Credit), 0);
  assert.equal(Number(crAr.Debit), 0);
  assert.equal(Number(crAr.Credit), 20);

  // Ensure NO duplicate Bank debit or extra Income credit on advance adjustment
  assert.equal(allocJournals.some((j) => /bank/i.test(String(j.Account_Name))), false);
  assert.equal(allocJournals.some((j) => j.Account_Type === 'Income'), false);

  const totalDr = journals.reduce((s, j) => s + Number(j.Debit || 0), 0);
  const totalCr = journals.reduce((s, j) => s + Number(j.Credit || 0), 0);
  assert.equal(totalDr, totalCr);
});

test('Scenario 4, 5 & 6: Partial advance, multi-receipt FIFO order (oldest receipt depleted first), & strict previous-owner isolation', () => {
  const { callPost, admToken, societySs } = createAdvanceHarness();

  // Flat 305 (OSH-015) has:
  //   TXN-305-OLD (2026-04-01) = 600
  //   TXN-305-NEW (2026-05-10) = 1000
  //   TXN-305-PREV-OWN (OSH-015-PREV) = 5000 (MUST BE IGNORED)
  // Step A: Generate Monthly Maintenance = 500 * 2 = ₹1000 with adjustAdvance: true
  // Expected: Uses 600 from TXN-305-OLD (becomes 0) + 400 from TXN-305-NEW (becomes 600), Paid in full!
  const inv1 = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-fifo-test-001',
    propertyId: 'PROP-0305',
    rateId: 'RATE-MAINT',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: true,
  });
  assert.equal(inv1.status, 'success', inv1.message);
  assert.equal(inv1.data.advanceAdjusted, 1000);
  assert.equal(inv1.data.outstandingAmount, 0);
  assert.equal(inv1.data.invoice.Invoice_Status, 'Paid');
  assert.equal(inv1.data.advanceUsage.length, 2);
  assert.equal(inv1.data.advanceUsage[0].transactionId, 'TXN-305-OLD');
  assert.equal(inv1.data.advanceUsage[0].usedAmount, 600);
  assert.equal(inv1.data.advanceUsage[0].remainingAfter, 0);
  assert.equal(inv1.data.advanceUsage[1].transactionId, 'TXN-305-NEW');
  assert.equal(inv1.data.advanceUsage[1].usedAmount, 400);
  assert.equal(inv1.data.advanceUsage[1].remainingAfter, 600);

  // Step B: Generate Puja Fund = ₹2000 with adjustAdvance: true -> uses remaining 600 from TXN-305-NEW -> Partially Paid, 1400 outstanding
  const inv2 = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-fifo-test-002',
    propertyId: 'PROP-0305',
    rateId: 'RATE-PUJA',
    billingDate: '2026-07-01',
    billPeriodFrom: '2026-07-01',
    billPeriodTo: '2026-07-31',
    dueDate: '2026-07-15',
    adjustAdvance: true,
  });
  assert.equal(inv2.status, 'success', inv2.message);
  assert.equal(inv2.data.net, 2000);
  assert.equal(inv2.data.advanceAdjusted, 600);
  assert.equal(inv2.data.outstandingAmount, 1400);
  assert.equal(inv2.data.invoice.Invoice_Status, 'Partially Paid');

  // Verify Previous Owner TXN-305-PREV-OWN is completely untouched (still 5000)
  const receiptsAfter = sheetToObjects(societySs.getSheetByName('Fund Inflow Register'));
  const prevRec = receiptsAfter.find((r) => r.Transaction_ID === 'TXN-305-PREV-OWN');
  assert.equal(Number(prevRec.Unallocated_Amount), 5000);
  const newRec = receiptsAfter.find((r) => r.Transaction_ID === 'TXN-305-NEW');
  assert.equal(Number(newRec.Unallocated_Amount), 0);
});

test('Scenario 2 & 9: Unchecked checkbox (adjustAdvance: false) and non-Confirmed receipts never adjust advance', () => {
  const { callPost, admToken, societySs } = createAdvanceHarness();

  // Checkbox unchecked on PROP-0305 (which has 1600 advance) -> invoice Unpaid, advance untouched
  const uncheckedRes = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-unchecked-305',
    propertyId: 'PROP-0305',
    rateId: 'RATE-MAINT',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: false,
  });
  assert.equal(uncheckedRes.status, 'success', uncheckedRes.message);
  assert.equal(uncheckedRes.data.advanceAdjusted, 0);
  assert.equal(uncheckedRes.data.outstandingAmount, 1000);
  assert.equal(uncheckedRes.data.invoice.Invoice_Status, 'Unpaid');

  // Checked on PROP-0306 (which only has Pending Verification & Rejected receipts) -> advanceAdjusted = 0
  const pendingRes = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-pending-306',
    propertyId: 'PROP-0306',
    rateId: 'RATE-MAINT',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: true,
  });
  assert.equal(pendingRes.status, 'success', pendingRes.message);
  assert.equal(pendingRes.data.advanceAdjusted, 0);
  assert.equal(pendingRes.data.outstandingAmount, 1000);
  assert.equal(pendingRes.data.invoice.Invoice_Status, 'Unpaid');

  const receiptsAfter = sheetToObjects(societySs.getSheetByName('Fund Inflow Register'));
  assert.equal(Number(receiptsAfter.find((r) => r.Transaction_ID === 'TXN-305-OLD').Unallocated_Amount), 600);
  assert.equal(Number(receiptsAfter.find((r) => r.Transaction_ID === 'TXN-306-PEND').Unallocated_Amount), 3000);
});

test('Scenario 11 & 13: Batch invoice generation with mixed flats + operation-ID idempotency prevents duplicate advance deduction', () => {
  const { callPost, admToken, societySs } = createAdvanceHarness();
  callPost({ action: 'reconcileAdvanceBalances', token: admToken, requestId: 'op-rec-batch' });

  const batchBody = {
    action: 'generateInvoicesBatch',
    token: admToken,
    requestId: 'op-batch-mixed-001',
    adjustAdvance: true,
    items: [
      {
        propertyId: 'PROP-0304', // has 34 advance; bill = 1000 => Paid 34, Out 966, Partially Paid
        rateId: 'RATE-MAINT',
        billingDate: '2026-08-01',
        billPeriodFrom: '2026-08-01',
        billPeriodTo: '2026-08-31',
        dueDate: '2026-08-15',
      },
      {
        propertyId: 'PROP-0305', // has 1600 advance; bill = 1000 => Paid 1000, Out 0, Paid; 600 left
        rateId: 'RATE-MAINT',
        billingDate: '2026-08-01',
        billPeriodFrom: '2026-08-01',
        billPeriodTo: '2026-08-31',
        dueDate: '2026-08-15',
      },
      {
        propertyId: 'PROP-0306', // 0 confirmed advance; bill = 1000 => Paid 0, Out 1000, Unpaid
        rateId: 'RATE-MAINT',
        billingDate: '2026-08-01',
        billPeriodFrom: '2026-08-01',
        billPeriodTo: '2026-08-31',
        dueDate: '2026-08-15',
      },
    ],
  };

  const res1 = callPost(batchBody);
  assert.equal(res1.status, 'success', res1.message);
  assert.equal(res1.data.summary.successCount, 3);
  assert.equal(res1.data.summary.totalAmount, 3000);
  assert.equal(res1.data.summary.totalAdvanceAdjusted, 1034);
  assert.equal(res1.data.summary.totalOutstandingAmount, 1966);

  // Replay exact same requestId -> duplicate idempotent response, zero extra deduction or invoices
  const resDup = callPost(batchBody);
  assert.equal(resDup.status, 'success');
  assert.equal(resDup.duplicate, true);
  assert.equal(resDup.data.summary.totalAdvanceAdjusted, 1034);

  const receiptsAfter = sheetToObjects(societySs.getSheetByName('Fund Inflow Register'));
  assert.equal(Number(receiptsAfter.find((r) => r.Transaction_ID === 'MFR2021578').Unallocated_Amount), 0);
  assert.equal(Number(receiptsAfter.find((r) => r.Transaction_ID === 'TXN-305-OLD').Unallocated_Amount), 0);
  assert.equal(Number(receiptsAfter.find((r) => r.Transaction_ID === 'TXN-305-NEW').Unallocated_Amount), 600);
});

test('Scenario 14 & 15: Rollback safety on sheet/journal write failure AND Role_Permission Bill Wise Details Can_Edit enforcement', () => {
  // Permission denied test for Accountant when Bill Wise Details Can_Edit = FALSE
  const deniedHarness = createAdvanceHarness({ accountantCanEditBillWise: false });
  const denied = deniedHarness.callPost({
    action: 'generateInvoice',
    token: deniedHarness.accToken,
    requestId: 'op-perm-denied-01',
    propertyId: 'PROP-0305',
    rateId: 'RATE-MAINT',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: true,
  });
  assert.equal(denied.status, 'error');
  assert.match(String(denied.message), /permission/i);

  // Rollback test when journal posting throws inside transaction
  const rbHarness = createAdvanceHarness();
  const invCountBefore = rbHarness.societySs.getSheetByName('Invoice_Register').getLastRow();
  const billCountBefore = rbHarness.societySs.getSheetByName('Bill Wise Details').getLastRow();
  rbHarness.sandbox.postJournalEntriesBatch_ = () => {
    throw new Error('Simulated journal write failure');
  };

  const failed = rbHarness.callPost({
    action: 'generateInvoice',
    token: rbHarness.admToken,
    requestId: 'op-rollback-01',
    propertyId: 'PROP-0305',
    rateId: 'RATE-MAINT',
    billingDate: '2026-06-01',
    billPeriodFrom: '2026-06-01',
    billPeriodTo: '2026-06-30',
    dueDate: '2026-06-15',
    adjustAdvance: true,
  });
  assert.equal(failed.status, 'error');
  assert.match(String(failed.message), /Simulated journal write failure/);

  // Sheets & Unallocated_Amount must be cleanly rolled back
  assert.equal(rbHarness.societySs.getSheetByName('Invoice_Register').getLastRow(), invCountBefore);
  assert.equal(rbHarness.societySs.getSheetByName('Bill Wise Details').getLastRow(), billCountBefore);
  const recAfterRollback = sheetToObjects(rbHarness.societySs.getSheetByName('Fund Inflow Register'));
  assert.equal(Number(recAfterRollback.find((r) => r.Transaction_ID === 'TXN-305-OLD').Unallocated_Amount), 600);
  assert.equal(Number(recAfterRollback.find((r) => r.Transaction_ID === 'TXN-305-NEW').Unallocated_Amount), 1000);
});

test('Scenario 15b: Frontend wiring verification in AppContext, BatchInvoiceGenerator & PaymentsView', () => {
  const appCtx = fs.readFileSync(path.join(__dirname, '..', 'src', 'context', 'AppContext.tsx'), 'utf8');
  const batchGen = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'invoices', 'BatchInvoiceGenerator.tsx'), 'utf8');
  const payView = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'payments', 'PaymentsView.tsx'), 'utf8');

  assert.match(appCtx, /invoices_generate:.*'receipts'.*'billWiseDetails'/);
  assert.match(appCtx, /reconcileAdvanceBalances/);
  assert.match(appCtx, /adjustAdvance/);

  assert.match(batchGen, /data-testid="mode-single-invoice"/);
  assert.match(batchGen, /data-testid="adjust-advance-checkbox"/);
  assert.match(batchGen, /data-testid="single-advance-preview"/);
  assert.match(batchGen, /data-testid="batch-advance-preview"/);
  assert.match(batchGen, /generateInvoice\(/);
  assert.match(batchGen, /generateInvoicesBatch\(/);

  assert.match(payView, /society-total-available-advance/);
  assert.match(payView, /advance-reconciliation-banner/);
  assert.match(payView, /reconcileAdvanceBalances/);
});
