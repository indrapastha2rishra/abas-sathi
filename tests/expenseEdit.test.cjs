const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const EXPENSE_HEADERS = [
  'Expense_ID',
  'Voucher_No',
  'Payment_Date',
  'Expense_Category',
  'Expense_Subcategory',
  'Payee_Name',
  'Particulars',
  'Payment_Amount',
  'Payment_Mode',
  'Payment_Reference',
  'Bank_Account',
  'PropertyID',
  'Remarks',
  'File_Reference',
  'Expense_Status',
  'Created_By',
  'Created_At',
  'Approved_By',
  'Approved_At',
  'Cancelled_By',
  'Cancelled_At',
  'Cancellation_Reason',
];

const AUDIT_HEADERS = [
  'Log_ID',
  'UserID',
  'User_Name',
  'Action_Type',
  'Module_Name',
  'Record_ID',
  'Old_Value',
  'New_Value',
  'Action_DateTime',
  'Remarks',
];

function createMockSheet(name, headers, initialRows = []) {
  const rows = [headers.slice(), ...initialRows.map((r) => r.slice())];
  return {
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
      setValue: (val) => {
        while (rows.length < row) rows.push(new Array(rows[0].length).fill(''));
        rows[row - 1][col - 1] = val;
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
}

function createSandbox(rolePermissionRows) {
  const sheets = new Map();
  sheets.set(
    'Expense Register',
    createMockSheet('Expense Register', EXPENSE_HEADERS, [
      [
        'EXP-DRAFT-01',
        'VOU-2026-000001',
        '2026-05-05',
        'Security',
        'Guard Salary',
        'Old Security Co',
        'May shift draft',
        12000,
        'NEFT',
        'NEFT/1001',
        'BANK-SBI-01',
        'Common',
        'Initial draft',
        'file-draft-1',
        'Draft',
        'USR-ADMIN',
        '2026-05-05T09:00:00Z',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'EXP-PEND-02',
        'VOU-2026-000002',
        '',
        'Security',
        'Guard Salary',
        'Metro Guards',
        'Pending approval entry',
        18000,
        'NEFT',
        'NEFT/1002',
        'BANK-SBI-01',
        'Common',
        '',
        '',
        'Pending Approval',
        'USR-ACC',
        '2026-05-06T09:00:00Z',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'EXP-APPR-03',
        'VOU-2026-000003',
        '2026-05-08',
        'Electricity',
        'Common Meter',
        'CESC Ltd',
        'Pump house bill',
        8500,
        'UPI',
        'UPI/3003',
        'BANK-SBI-01',
        'Common',
        'Approved pending payout',
        '',
        'Approved',
        'USR-ACC',
        '2026-05-07T09:00:00Z',
        'USR-COMM',
        '2026-05-08T10:00:00Z',
        '',
        '',
        '',
      ],
      [
        'EXP-PAID-04',
        'VOU-2026-000004',
        '2026-05-09',
        'Electricity',
        'Common Meter',
        'CESC Ltd',
        'Paid lift bill',
        6200,
        'NEFT',
        'NEFT/4004',
        'BANK-SBI-01',
        'Common',
        'Paid out',
        '',
        'Paid',
        'USR-ACC',
        '2026-05-08T09:00:00Z',
        'USR-ADMIN',
        '2026-05-09T10:00:00Z',
        '',
        '',
        '',
      ],
      [
        'EXP-CANC-05',
        'VOU-2026-000005',
        '',
        'Security',
        'Guard Salary',
        'Cancelled Vendor',
        'Duplicate bill',
        5000,
        'Cheque',
        'CHQ/5005',
        'BANK-SBI-01',
        'Common',
        '',
        '',
        'Cancelled',
        'USR-ADMIN',
        '2026-05-04T09:00:00Z',
        '',
        '',
        'USR-ADMIN',
        '2026-05-04T12:00:00Z',
        'Entered in error',
      ],
    ])
  );

  sheets.set(
    'Expense Category Master',
    createMockSheet(
      'Expense Category Master',
      ['Category_ID', 'Category_Name', 'Subcategory_Name', 'Description', 'Status'],
      [
        ['CAT-1', 'Security', 'Guard Salary', 'Security', 'Active'],
        ['CAT-2', 'Electricity', 'Common Meter', 'Power', 'Active'],
        ['CAT-3', 'Plumbing', 'Pipe Repair', 'Water line', 'Active'],
        ['CAT-4', 'DeprecatedCat', 'Old', 'Inactive', 'Inactive'],
      ]
    )
  );

  sheets.set(
    'Bank Account Master',
    createMockSheet(
      'Bank Account Master',
      ['BankAccount_ID', 'Bank_Name', 'Account_Number', 'Account_Type', 'Current_Balance', 'Status'],
      [
        ['BANK-SBI-01', 'SBI Main', '10001', 'Savings', 100000, 'Active'],
        ['BANK-HDFC-02', 'HDFC Reserve', '20002', 'Current', 75000, 'Active'],
        ['BANK-OLD-99', 'Closed Bank', '99999', 'Current', 5000, 'Inactive'],
      ]
    )
  );

  sheets.set(
    'Property Master',
    createMockSheet(
      'Property Master',
      ['PropertyID', 'Flat_No', 'Property_Status'],
      [
        ['PROP-A101', 'A-101', 'Active'],
        ['PROP-OLD', 'Z-999', 'Inactive'],
      ]
    )
  );

  sheets.set(
    'Role_Permission',
    createMockSheet(
      'Role_Permission',
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks'],
      rolePermissionRows
    )
  );

  sheets.set('Audit Log', createMockSheet('Audit Log', AUDIT_HEADERS, []));
  sheets.set('Account Head Master', createMockSheet('Account Head Master', ['Account_ID', 'Account_Name', 'Account_Type', 'Status'], []));
  sheets.set('Journal Register', createMockSheet('Journal Register', ['Journal_ID', 'Voucher_Type', 'Reference_ID', 'Entry_Date', 'Account_Name', 'Account_Type', 'Debit', 'Credit', 'Narration', 'Created_By', 'Created_At'], []));
  sheets.set(
    '_Operation Ledger',
    createMockSheet('_Operation Ledger', ['Operation_ID', 'Action', 'Record_ID', 'Status', 'Result_JSON', 'Updated_At'], [])
  );

  const mockSs = {
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, ['Operation_ID', 'Action', 'Record_ID', 'Status', 'Result_JSON', 'Updated_At'], []);
      sheets.set(name, sh);
      return sh;
    },
  };

  const cacheStore = new Map();
  let hexCounter = 1;

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Set,
    Map,
    Error,
    RegExp,
    isFinite,
    isNaN,
    SpreadsheetApp: {
      openById: () => mockSs,
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheStore.get(k) || null,
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => '',
      }),
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Kolkata',
    },
    Utilities: {
      formatDate: (d) => {
        const dt = d instanceof Date ? d : new Date(d);
        return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      },
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      getUuid: () => `uuid-${hexCounter++}`,
    },
    ContentService: {
      createTextOutput: (str) => ({
        _raw: str,
        setMimeType: () => ({ _raw: str }),
      }),
      MimeType: { JSON: 'JSON' },
    },
  };

  const code = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
  vm.runInNewContext(code, sandbox);

  // Stub deterministic helpers where GAS-specific globals (like Utilities hex digest) are simplified
  sandbox.randomHex_ = (len) => String(hexCounter++).padStart(len, '0').slice(0, len);
  sandbox.sha256_ = (v) => `hash_${String(v)}`;
  sandbox.json_ = (obj) => obj;
  sandbox.societyDataVersion_ = () => '1';
  sandbox.invalidateSocietyDataCaches_ = () => {};
  sandbox.bumpDashboardCacheVersion_ = () => '2';

  return { sandbox, sheets };
}

function sheetRowsAsObjects(sheet) {
  const [headers, ...rows] = sheet._rows;
  return rows.map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = r[i];
    });
    return obj;
  });
}

test('Role_Permission dynamically controls updateExpense_ for Admin, Committee, Accountant, custom roles, and Residents', () => {
  const { sandbox } = createSandbox([
    ['RP001', 'Admin', 'Expenses', true, true, false, true, true, 'Admin edit disabled dynamically'],
    ['RP002', 'Committee', 'Expenses', true, false, true, false, true, 'Committee granted Edit=TRUE'],
    ['RP003', 'Accountant', 'Expenses', true, true, true, false, false, 'Accountant granted Edit=TRUE'],
    ['RP004', 'Auditor', 'Expenses', true, false, true, false, false, 'Custom role granted Edit=TRUE'],
  ]);

  const baseReq = (opId, patch) => ({
    requestId: opId,
    expenseId: 'EXP-DRAFT-01',
    record: patch,
  });

  // 1. Admin denied when Can_Edit = FALSE in Role_Permission (not hardcoded!)
  assert.throws(
    () =>
      sandbox.updateExpense_(
        { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-ADMIN', fullName: 'Admin', role: 'Admin' },
        baseReq('op-admin-denied-001', { Payee_Name: 'New Vendor' })
      ),
    /Permission denied by Role_Permission/
  );

  // 2. Admin Resident Preview rejected even if previewing a role
  assert.throws(
    () =>
      sandbox.updateExpense_(
        { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-ADMIN', fullName: 'Admin', role: 'Admin' },
        { ...baseReq('op-preview-00001', { Payee_Name: 'New Vendor' }), previewRole: 'Resident' }
      ),
    /read-only/i
  );

  // 3. Resident strictly rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(
        { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-RES', fullName: 'Resident', role: 'Resident' },
        baseReq('op-res-denied-001', { Payee_Name: 'New Vendor' })
      ),
    /Permission denied/
  );

  // 4. Committee allowed when Can_Edit = TRUE in Role_Permission
  const commRes = sandbox.updateExpense_(
    { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-COMM', fullName: 'Committee Member', role: 'Committee' },
    baseReq('op-comm-ok-0001', { Payee_Name: 'Committee Updated Vendor', Payment_Amount: 13500 })
  );
  assert.equal(commRes.status, 'success');
  assert.equal(commRes.data.expense.Payee_Name, 'Committee Updated Vendor');
  assert.equal(commRes.data.expense.Payment_Amount, 13500);

  // 5. Custom role ("Auditor") allowed when configured in Role_Permission
  const auditorRes = sandbox.updateExpense_(
    { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-AUD', fullName: 'Internal Auditor', role: 'Auditor' },
    baseReq('op-aud-ok-00001', { Remarks: 'Verified voucher bill' })
  );
  assert.equal(auditorRes.status, 'success');
  assert.equal(auditorRes.data.expense.Remarks, 'Verified voucher bill');

  // 6. Explicit "Expenses Register" module row overrides "Expenses" dynamically
  const overrideCtx = createSandbox([
    ['RP010', 'Accountant', 'Expenses', true, true, false, false, false, 'Expenses edit off'],
    ['RP011', 'Accountant', 'Expenses Register', true, false, true, false, false, 'Expenses Register edit on'],
    ['RP012', 'Committee', 'Expenses', true, false, true, false, true, 'Expenses edit on'],
    ['RP013', 'Committee', 'Expenses Register', true, false, false, false, false, 'Expenses Register edit off'],
  ]);
  const accOverrideRes = overrideCtx.sandbox.updateExpense_(
    { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-ACC', fullName: 'Accountant', role: 'Accountant' },
    baseReq('op-acc-reg-override-1', { Remarks: 'Allowed via Expenses Register row' })
  );
  assert.equal(accOverrideRes.status, 'success');
  assert.throws(
    () =>
      overrideCtx.sandbox.updateExpense_(
        { societyCode: 'SOC1', databaseId: 'DB1', userId: 'USR-COMM', fullName: 'Committee', role: 'Committee' },
        baseReq('op-comm-reg-deny-1', { Remarks: 'Blocked by Expenses Register override' })
      ),
    /Permission denied by Role_Permission/
  );
});

test('updateExpense_ enforces Expense_Status rules, preserves system fields, validates masters, and logs UPDATE in Audit Log', () => {
  const { sandbox, sheets } = createSandbox([
    ['RP001', 'Admin', 'Expenses', true, true, true, true, true, 'Admin full access'],
    ['RP002', 'Accountant', 'Expenses', true, true, true, false, false, 'Accountant edit access'],
  ]);

  const adminSession = {
    societyCode: 'SOC1',
    databaseId: 'DB1',
    userId: 'USR-ADMIN-99',
    fullName: 'Society Treasurer',
    role: 'Admin',
  };

  // Paid expense rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-paid-block-01',
        expenseId: 'EXP-PAID-04',
        record: { Payment_Amount: 7000 },
      }),
    /Paid expenses cannot be edited directly/
  );

  // Cancelled expense rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-canc-block-01',
        expenseId: 'EXP-CANC-05',
        record: { Payment_Amount: 5500 },
      }),
    /Cancelled expenses cannot be edited/
  );

  // Amount <= 0 rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-amt-zero-001',
        expenseId: 'EXP-PEND-02',
        record: { Payment_Amount: 0 },
      }),
    /greater than zero/
  );

  // Inactive category rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-cat-inactive-1',
        expenseId: 'EXP-PEND-02',
        record: { Expense_Category: 'DeprecatedCat' },
      }),
    /inactive/i
  );

  // Inactive bank account rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-bank-inactive-1',
        expenseId: 'EXP-PEND-02',
        record: { Bank_Account: 'BANK-OLD-99' },
      }),
    /active society bank account/i
  );

  // Duplicate payee + ref + amount against non-Cancelled row rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-dup-check-001',
        expenseId: 'EXP-PEND-02',
        record: {
          Payee_Name: 'CESC Ltd',
          Payment_Reference: 'UPI/3003',
          Payment_Amount: 8500,
        },
      }),
    /already exists/
  );

  // Attempting to tamper with Voucher_No rejected
  assert.throws(
    () =>
      sandbox.updateExpense_(adminSession, {
        requestId: 'op-tamper-vou-01',
        expenseId: 'EXP-PEND-02',
        record: { Voucher_No: 'VOU-9999', Remarks: 'Try override' },
      }),
    /Voucher_No cannot be modified/
  );

  const rowCountBefore = sheets.get('Expense Register')._rows.length;

  // Successful update of Approved expense (all editable fields + ignores/preserves system fields)
  const res = sandbox.updateExpense_(adminSession, {
    requestId: 'op-edit-appr-0001',
    expenseId: 'EXP-APPR-03',
    record: {
      Payment_Date: '2026-05-12',
      Expense_Category: 'Plumbing',
      Expense_Subcategory: 'Main Valve',
      Payee_Name: 'Ganga Plumbing Works',
      Particulars: 'Replaced overhead tank valve',
      Payment_Amount: 9250.5,
      Payment_Mode: 'NEFT',
      Payment_Reference: 'NEFT/77889',
      Bank_Account: 'BANK-HDFC-02',
      PropertyID: 'PROP-A101',
      Remarks: 'Verified before payment',
      File_Reference: 'drive-file-999',
      // Attempted system-field injection must not overwrite stored values
      Expense_Status: 'Paid',
      Approved_By: 'FAKE-USER',
      Created_By: 'FAKE-CREATOR',
    },
  });

  assert.equal(res.status, 'success');
  // In-place update (no new row appended)
  assert.equal(sheets.get('Expense Register')._rows.length, rowCountBefore);

  const expensesAfter = sheetRowsAsObjects(sheets.get('Expense Register'));
  const updatedRow = expensesAfter.find((x) => x.Expense_ID === 'EXP-APPR-03');
  assert.equal(updatedRow.Voucher_No, 'VOU-2026-000003');
  assert.equal(updatedRow.Expense_Status, 'Approved');
  assert.equal(updatedRow.Approved_By, 'USR-COMM');
  assert.equal(updatedRow.Created_By, 'USR-ACC');
  assert.equal(updatedRow.Expense_Category, 'Plumbing');
  assert.equal(updatedRow.Payee_Name, 'Ganga Plumbing Works');
  assert.equal(Number(updatedRow.Payment_Amount), 9250.5);
  assert.equal(updatedRow.Bank_Account, 'BANK-HDFC-02');
  assert.equal(updatedRow.PropertyID, 'PROP-A101');
  assert.equal(updatedRow.File_Reference, 'drive-file-999');

  // Verify Audit Log entry
  const audits = sheetRowsAsObjects(sheets.get('Audit Log'));
  assert.equal(audits.length, 1);
  const log = audits[0];
  assert.equal(log.UserID, 'USR-ADMIN-99');
  assert.equal(log.Action_Type, 'UPDATE');
  assert.equal(log.Module_Name, 'Expense Register');
  assert.equal(log.Record_ID, 'EXP-APPR-03');
  assert.ok(log.Action_DateTime instanceof Date);
  assert.match(log.Remarks, /VOU-2026-000003/);
  const oldVal = JSON.parse(log.Old_Value);
  const newVal = JSON.parse(log.New_Value);
  assert.equal(oldVal.Payee_Name, 'CESC Ltd');
  assert.equal(newVal.Payee_Name, 'Ganga Plumbing Works');
  assert.equal(oldVal.Payment_Amount, 8500);
  assert.equal(newVal.Payment_Amount, 9250.5);

  // Verify Audit Log remains non-editable & non-deletable via CRUD API
  assert.throws(
    () =>
      sandbox.updateRecord_(adminSession, {
        requestId: 'op-audit-edit-01',
        module: 'auditLogs',
        recordId: log.Log_ID,
        record: { Remarks: 'Tampered' },
      }),
    /Unsupported module/
  );
  assert.throws(
    () =>
      sandbox.cancelRecord_(adminSession, {
        requestId: 'op-audit-del-001',
        module: 'auditLogs',
        recordId: log.Log_ID,
        reason: 'Delete attempt',
      }),
    /Unsupported module/
  );

  // Verify existing markExpensePaid_ still works seamlessly and uses updated amount & bank account
  const payRes = sandbox.markExpensePaid_(adminSession, {
    requestId: 'op-mark-paid-edited-1',
    expenseId: 'EXP-APPR-03',
  });
  assert.equal(payRes.status, 'success');
  const banks = sheetRowsAsObjects(sheets.get('Bank Account Master'));
  const hdfc = banks.find((b) => b.BankAccount_ID === 'BANK-HDFC-02');
  assert.equal(hdfc.Current_Balance, 75000 - 9250.5);
});
