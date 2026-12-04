const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const FUND_INFLOW_HEADERS = [
  'Transaction_ID',
  'Receipt_Number',
  'Date_Of_Received',
  'PropertyID',
  'Ownership_ID',
  'OwnerID',
  'Flat No.',
  'Owner Name',
  'Received_Amount',
  'Received_Mode',
  'Received_Reference',
  'Bank_Account',
  'Unallocated_Amount',
  'Remarks',
  'File_Reference',
  'Created_By',
  'Created_At',
  'Receipt_Status',
];

const BILL_WISE_HEADERS = [
  'Allocation_ID',
  'Transaction_ID',
  'InvoiceID',
  'PropertyID',
  'Ownership_ID',
  'OwnerID',
  'Invoice_Number',
  'Invoice_Amount',
  'Previously_Paid',
  'Outstanding_Before',
  'Allocated_Amount',
  'Outstanding_After',
  'Allocation_Date',
  'Remarks',
  'Created_By',
  'Created_At',
];

function createMockSheet(name, headers, initialRows = []) {
  const rows = [headers.slice(), ...initialRows.map((r) => r.slice())];
  const sheet = {
    getName: () => name,
    getLastColumn: () => rows[0].length,
    getLastRow: () => rows.length,
    getDataRange: () => ({
      getValues: () => rows.map((r) => r.slice()),
    }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r += 1) {
          const srcRow = rows[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c += 1) {
            slice.push(srcRow[col - 1 + c] !== undefined ? srcRow[col - 1 + c] : '');
          }
          out.push(slice);
        }
        return out;
      },
      getDisplayValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r += 1) {
          const srcRow = rows[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c += 1) {
            const val = srcRow[col - 1 + c];
            slice.push(val === undefined || val === null ? '' : String(val));
          }
          out.push(slice);
        }
        return out;
      },
      setValues: (newVals) => {
        for (let r = 0; r < numRows; r += 1) {
          while (rows.length < row + r) rows.push(new Array(rows[0].length).fill(''));
          for (let c = 0; c < numCols; c += 1) {
            rows[row - 1 + r][col - 1 + c] = newVals[r][c];
          }
        }
      },
      createTextFinder: (needle) => {
        const api = {
          matchCase: () => api,
          matchEntireCell: () => api,
          findAll: () => {
            const hits = [];
            for (let r = 0; r < numRows; r += 1) {
              const idx = row - 1 + r;
              const cell = rows[idx]?.[col - 1];
              if (String(cell ?? '') === String(needle)) {
                hits.push({ getRow: () => idx + 1 });
              }
            }
            return hits;
          },
        };
        return api;
      },
    }),
    appendRow: (arr) => {
      rows.push(arr.slice());
    },
    hideSheet: () => {},
    _rows: rows,
  };
  return sheet;
}

function createSandbox() {
  const sheets = new Map();
  sheets.set(
    'Property Master',
    createMockSheet('Property Master', ['PropertyID', 'Flat_No', 'Property_Status'], [['PROP-101', 'A-101', 'Active']])
  );
  sheets.set(
    'Owner Master',
    createMockSheet('Owner Master', ['OwnerID', 'Owner_Name', 'Owner_Status'], [['OWNR-101', 'Alice Sen', 'Active']])
  );
  sheets.set(
    'Ownership History',
    createMockSheet(
      'Ownership History',
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Start_Date', 'Ownership_Status'],
      [['OWN-101', 'PROP-101', 'OWNR-101', '2025-04-01', 'Current']]
    )
  );
  sheets.set(
    'Bank Account Master',
    createMockSheet(
      'Bank Account Master',
      ['BankAccount_ID', 'Bank_Name', 'Account_Number', 'Current_Balance', 'Status', 'Is_Default'],
      [['BANK-1', 'SBI Society A/C', '11223344', 50000, 'Active', 'TRUE']]
    )
  );
  sheets.set(
    'Invoice_Register',
    createMockSheet(
      'Invoice_Register',
      ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
      [
        ['INV-1', 'SO001/MNT/26-27/0001', 'PROP-101', 'OWN-101', 'OWNR-101', 3000, 1000, 2000, 'Partially Paid'],
        ['INV-2', 'SO001/WTR/26-27/0001', 'PROP-101', 'OWN-101', 'OWNR-101', 1500, 0, 1500, 'Unpaid'],
      ]
    )
  );
  sheets.set(
    'Fund Inflow Register',
    createMockSheet('Fund Inflow Register', FUND_INFLOW_HEADERS, [
      [
        'TXN-OLD-1',
        'RCT-2026-000001',
        '2026-04-05',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'A-101',
        'Alice Sen',
        1000,
        'UPI',
        'UTR0001',
        'BANK-1',
        0,
        'Previous partial payment',
        '',
        'ADM-1',
        '2026-04-05T10:00:00Z',
        'Confirmed',
      ],
      [
        'TXN-PENDING-2',
        '',
        '2026-04-06',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'A-101',
        'Alice Sen',
        500,
        'UPI',
        'UTR0002',
        'BANK-1',
        500,
        'Unverified resident upload',
        '',
        'RES-1',
        '2026-04-06T10:00:00Z',
        'Pending Verification',
      ],
    ])
  );
  sheets.set(
    'Bill Wise Details',
    createMockSheet('Bill Wise Details', BILL_WISE_HEADERS, [
      [
        'ALC-OLD-1',
        'TXN-OLD-1',
        'INV-1',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'SO001/MNT/26-27/0001',
        3000,
        0,
        3000,
        1000,
        2000,
        '2026-04-05',
        'Initial part payment',
        'ADM-1',
        '2026-04-05T10:00:00Z',
      ],
      [
        'ALC-PEND-2',
        'TXN-PENDING-2',
        'INV-1',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'SO001/MNT/26-27/0001',
        3000,
        1000,
        2000,
        500,
        1500,
        '2026-04-06',
        'Pending receipt allocation should be ignored',
        'ADM-1',
        '2026-04-06T10:00:00Z',
      ],
    ])
  );
  sheets.set(
    'Audit Log',
    createMockSheet('Audit Log', ['Log_ID', 'UserID', 'User_Name', 'Action_Type', 'Module_Name', 'Record_ID', 'Old_Value', 'New_Value', 'Action_DateTime', 'Remarks'])
  );
  sheets.set(
    'General Ledger',
    createMockSheet('General Ledger', ['Entry_ID', 'Source_Module', 'Source_ID', 'Entry_Date', 'Account_Name', 'Account_Type', 'Debit', 'Credit', 'PropertyID', 'Ownership_ID', 'Narration', 'Created_By', 'Created_At'])
  );

  const mockSs = {
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, ['Operation_ID', 'Action', 'Record_ID', 'Status', 'Result_JSON', 'Created_At']);
      sheets.set(name, sh);
      return sh;
    },
  };

  const context = {
    SpreadsheetApp: {
      openById: () => mockSs,
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (txt) => ({
        setMimeType: () => ({
          getContent: () => txt,
        }),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: () => null,
        put: () => {},
        remove: () => {},
      }),
    },
    Utilities: {
      getUuid: () => 'uuid-test-1234',
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
    },
  };

  const source = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
  vm.runInNewContext(source, context, { timeout: 5000 });
  // Stub helpers that touch CacheService/Config/Journal outside our test focus
  context.requirePermission_ = () => {};
  context.clearFundBalanceCache_ = () => {};
  context.bumpDashboardCacheVersion_ = () => {};
  context.postJournalEntry_ = () => {};

  return { context, sheets };
}

test('recordConfirmedPayment_ populates exact 18 Fund Inflow Register columns and 16 Bill Wise Details columns without altering sheet schemas', () => {
  const { context, sheets } = createSandbox();
  const session = {
    userId: 'ADM-001',
    fullName: 'Society Admin',
    role: 'Admin',
    societyCode: 'SO001',
    databaseId: 'DB-TEST',
  };
  const body = {
    requestId: 'REQ-RECORD-PAY-0001',
    propertyId: 'PROP-101',
    ownershipId: 'OWN-101',
    ownerId: 'OWNR-101',
    dateOfReceived: '2026-05-12',
    amount: 3200,
    mode: 'NEFT',
    reference: 'NEFT556677',
    bankAccount: 'BANK-1',
    remarks: 'Cleared May maintenance & part water',
    fileReference: 'drive-file-99',
    allocations: [
      { invoiceId: 'INV-1', amount: 2000 },
      { invoiceId: 'INV-2', amount: 1000 },
    ],
  };

  const out = JSON.parse(context.recordConfirmedPayment_(session, body).getContent());
  assert.equal(out.status, 'success');
  assert.equal(out.data.receiptNo, 'RCT-2026-000002');
  assert.equal(out.data.allocated, 3000);
  assert.equal(out.data.unallocated, 200);

  // Verify sheet headers were NOT modified (exact 18 & 16 columns)
  const inflowRows = sheets.get('Fund Inflow Register')._rows;
  assert.deepEqual(inflowRows[0], FUND_INFLOW_HEADERS);
  assert.equal(inflowRows.length, 4); // header + 2 seed + 1 inserted

  const savedInflow = inflowRows[3];
  const inflowObj = Object.fromEntries(FUND_INFLOW_HEADERS.map((h, i) => [h, savedInflow[i]]));
  assert.equal(inflowObj.Transaction_ID, out.data.transactionId);
  assert.equal(inflowObj.Receipt_Number, 'RCT-2026-000002');
  assert.equal(inflowObj.PropertyID, 'PROP-101');
  assert.equal(inflowObj.Ownership_ID, 'OWN-101');
  assert.equal(inflowObj.OwnerID, 'OWNR-101');
  assert.equal(inflowObj['Flat No.'], 'A-101');
  assert.equal(inflowObj['Owner Name'], 'Alice Sen');
  assert.equal(inflowObj.Received_Amount, 3200);
  assert.equal(inflowObj.Received_Mode, 'NEFT');
  assert.equal(inflowObj.Received_Reference, 'NEFT556677');
  assert.equal(inflowObj.Bank_Account, 'BANK-1');
  assert.equal(inflowObj.Unallocated_Amount, 200);
  assert.equal(inflowObj.Remarks, 'Cleared May maintenance & part water');
  assert.equal(inflowObj.File_Reference, 'drive-file-99');
  assert.equal(inflowObj.Created_By, 'ADM-001');
  assert.equal(inflowObj.Receipt_Status, 'Confirmed');
  assert.equal(Object.prototype.toString.call(inflowObj.Date_Of_Received), '[object Date]');
  assert.equal(inflowObj.Date_Of_Received.getFullYear(), 2026);
  assert.equal(inflowObj.Date_Of_Received.getMonth(), 4);
  assert.equal(inflowObj.Date_Of_Received.getDate(), 12);

  // Verify Bill Wise Details exact 16 columns and Previously_Paid calculation (ignoring Pending receipt!)
  const billRows = sheets.get('Bill Wise Details')._rows;
  assert.deepEqual(billRows[0], BILL_WISE_HEADERS);
  assert.equal(billRows.length, 5); // header + 2 seed + 2 new rows

  const alloc1 = Object.fromEntries(BILL_WISE_HEADERS.map((h, i) => [h, billRows[3][i]]));
  assert.equal(alloc1.Transaction_ID, out.data.transactionId);
  assert.equal(alloc1.InvoiceID, 'INV-1');
  assert.equal(alloc1.Invoice_Number, 'SO001/MNT/26-27/0001');
  assert.equal(alloc1.Invoice_Amount, 3000);
  assert.equal(alloc1.Previously_Paid, 1000); // Pending TXN-PENDING-2 ignored!
  assert.equal(alloc1.Outstanding_Before, 2000);
  assert.equal(alloc1.Allocated_Amount, 2000);
  assert.equal(alloc1.Outstanding_After, 0);
  assert.equal(alloc1.Remarks, 'Cleared May maintenance & part water');

  const alloc2 = Object.fromEntries(BILL_WISE_HEADERS.map((h, i) => [h, billRows[4][i]]));
  assert.equal(alloc2.InvoiceID, 'INV-2');
  assert.equal(alloc2.Previously_Paid, 0);
  assert.equal(alloc2.Outstanding_Before, 1500);
  assert.equal(alloc2.Allocated_Amount, 1000);
  assert.equal(alloc2.Outstanding_After, 500);

  // Verify Invoice_Register and Bank Account Master updated
  const invRows = sheets.get('Invoice_Register')._rows;
  assert.equal(invRows[1][6], 3000); // INV-1 Paid_Amount
  assert.equal(invRows[1][7], 0); // INV-1 Outstanding_Amount
  assert.equal(invRows[1][8], 'Paid');
  assert.equal(invRows[2][6], 1000); // INV-2 Paid_Amount
  assert.equal(invRows[2][7], 500); // INV-2 Outstanding_Amount
  assert.equal(invRows[2][8], 'Partially Paid');

  const bankRows = sheets.get('Bank Account Master')._rows;
  assert.equal(bankRows[1][3], 53200); // 50000 + 3200

  // Verify idempotent retry with same requestId returns duplicate without creating duplicate rows
  const retryOut = JSON.parse(context.recordConfirmedPayment_(session, body).getContent());
  assert.equal(retryOut.status, 'success');
  assert.equal(retryOut.duplicate, true);
  assert.equal(inflowRows.length, 4);
  assert.equal(billRows.length, 5);
});
