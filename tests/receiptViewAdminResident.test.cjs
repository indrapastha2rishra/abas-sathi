const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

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
  };
}

function createSandbox() {
  const sheets = new Map();

  sheets.set(
    'Property Master',
    createMockSheet(
      'Property Master',
      ['PropertyID', 'Flat_No', 'Property_Status'],
      [['PROP-101', 'A-101', 'Active']]
    )
  );

  sheets.set(
    'Owner Master',
    createMockSheet(
      'Owner Master',
      ['OwnerID', 'Owner_Name', 'Mobile_No', 'Email_ID', 'Owner_Address'],
      [['OWNR-1', 'Rina Sen', '9876543210', 'rina@example.com', 'Flat A-101']]
    )
  );

  sheets.set(
    'Ownership History',
    createMockSheet(
      'Ownership History',
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Start_Date', 'Ownership_End_Date', 'Ownership_Status'],
      [['OSH-101', 'PROP-101', 'OWNR-1', '2024-04-01', '', 'Current']]
    )
  );

  sheets.set(
    'Tenant Master',
    createMockSheet('Tenant Master', ['Tenant_ID', 'PropertyID', 'Status'], [])
  );

  sheets.set(
    'Financial Year Master',
    createMockSheet(
      'Financial Year Master',
      ['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current', 'FY_Status'],
      [
        ['FY-25-26', '2025-2026', '2025-04-01', '2026-03-31', 'FALSE', 'Closed'],
        ['FY-26-27', '2026-2027', '2026-04-01', '2027-03-31', 'TRUE', 'Active'],
      ]
    )
  );

  sheets.set(
    'Invoice_Register',
    createMockSheet(
      'Invoice_Register',
      [
        'InvoiceID',
        'Invoice_Number',
        'Billing_Date',
        'Bill_Period_From',
        'Bill_Period_To',
        'Due_Date',
        'PropertyID',
        'Ownership_ID',
        'OwnerID',
        'Flat_Number',
        'Owner_Name',
        'Purpose',
        'Net_Charge_Amount',
        'Paid_Amount',
        'Outstanding_Amount',
        'Invoice_Status',
        'Created_By',
      ],
      [
        [
          'INV-PREV-1',
          'INV-2025-0010',
          '2025-12-01',
          '2025-12-01',
          '2025-12-31',
          '2025-12-15',
          'PROP-101',
          'OSH-101',
          'OWNR-1',
          'A-101',
          'Rina Sen',
          'Monthly Maintenance',
          2000,
          2000,
          0,
          'Paid',
          'USR-ADMIN',
        ],
        [
          'INV-LEGACY-2',
          'INV-2025-0011',
          '2026-01-01',
          '2026-01-01',
          '2026-01-31',
          '2026-01-15',
          'PROP-101',
          '',
          'OWNR-1',
          'A-101',
          'Rina Sen',
          'Sinking Fund',
          1500,
          1500,
          0,
          'Paid',
          'USR-ADMIN',
        ],
        [
          'INV-CUR-3',
          'INV-2026-0001',
          '2026-06-01',
          '2026-06-01',
          '2026-06-30',
          '2026-06-15',
          'PROP-101',
          'OSH-101',
          'OWNR-1',
          'A-101',
          'Rina Sen',
          'Water Charges',
          500,
          0,
          500,
          'Issued',
          'USR-ADMIN',
        ],
      ]
    )
  );

  sheets.set(
    'Fund Inflow Register',
    createMockSheet(
      'Fund Inflow Register',
      [
        'Transaction_ID',
        'Receipt_Number',
        'Date_Of_Received',
        'PropertyID',
        'Ownership_ID',
        'OwnerID',
        'Flat_No',
        'Owner_Name',
        'Received_Amount',
        'Received_Mode',
        'Received_Reference',
        'Bank_Account',
        'Unallocated_Amount',
        'Receipt_Status',
        'Created_By',
      ],
      [
        [
          'TXN-2026-100',
          'RCT-2026-000100',
          '2026-06-10',
          'PROP-101',
          'OSH-101',
          'OWNR-1',
          'A-101',
          'Rina Sen',
          3500,
          'UPI',
          'UPI/123',
          'BANK-1',
          0,
          'Confirmed',
          'USR-ADMIN',
        ],
      ]
    )
  );

  sheets.set(
    'Bill Wise Details',
    createMockSheet(
      'Bill Wise Details',
      [
        'Allocation_ID',
        'Transaction_ID',
        'InvoiceID',
        'Invoice_Number',
        'PropertyID',
        'Ownership_ID',
        'OwnerID',
        'Allocation_Date',
        'Invoice_Amount',
        'Previously_Paid',
        'Outstanding_Before',
        'Allocated_Amount',
        'Outstanding_After',
      ],
      [
        [
          'ALL-1',
          'TXN-2026-100',
          'INV-PREV-1',
          'INV-2025-0010',
          'PROP-101',
          'OSH-101',
          'OWNR-1',
          '2026-06-10',
          2000,
          0,
          2000,
          2000,
          0,
        ],
        [
          'ALL-2',
          'TXN-2026-100',
          'INV-LEGACY-2',
          'INV-2025-0011',
          'PROP-101',
          '',
          'OWNR-1',
          '2026-06-10',
          1500,
          0,
          1500,
          1500,
          0,
        ],
      ]
    )
  );

  sheets.set(
    'Role_Permission',
    createMockSheet(
      'Role_Permission',
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve'],
      [
        ['P1', 'Resident', 'Dashboard', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P2', 'Resident', 'Maintenance & Invoices', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P3', 'Resident', 'Payments', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P4', 'Resident', 'Bill Wise Details', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P5', 'Resident', 'Properties & Residents', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P6', 'Resident', 'Owner Management', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P7', 'Resident', 'Ownership History', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
        ['P8', 'Resident', 'Financial Year Management', 'TRUE', 'FALSE', 'FALSE', 'FALSE', 'FALSE'],
      ]
    )
  );

  sheets.set(
    'User Master',
    createMockSheet(
      'User Master',
      ['UserID', 'Full_Name', 'Role'],
      [['USR-ADMIN', 'Society Admin', 'Admin']]
    )
  );

  sheets.set('Activity Request Register', createMockSheet('Activity Request Register', ['Request_ID', 'PropertyID'], []));
  sheets.set('Notice Master', createMockSheet('Notice Master', ['Notice_ID', 'Status'], []));
  sheets.set('Gallery Master', createMockSheet('Gallery Master', ['Gallery_ID', 'Status'], []));
  sheets.set('Gallery_Photos', createMockSheet('Gallery_Photos', ['Photo_ID', 'Gallery_ID'], []));
  sheets.set('Property Utility Details', createMockSheet('Property Utility Details', ['Utility_ID', 'PropertyID'], []));

  const mockSs = {
    getSheetByName: (name) => sheets.get(name) || null,
  };

  const cacheStore = new Map();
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
      getUuid: () => 'uuid-1',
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
  sandbox.sha256_ = (v) => `hash_${String(v)}`;
  sandbox.json_ = (obj) => obj;
  sandbox.societyDataVersion_ = () => '1';
  sandbox.dashboardCacheVersion_ = () => '1';
  sandbox.rolePermissionRows_ = () => [
    { Role: 'Resident', Module_Name: 'Dashboard', Can_View: true },
    { Role: 'Resident', Module_Name: 'Maintenance & Invoices', Can_View: true },
    { Role: 'Resident', Module_Name: 'Payments', Can_View: true },
    { Role: 'Resident', Module_Name: 'Bill Wise Details', Can_View: true },
    { Role: 'Resident', Module_Name: 'Properties & Residents', Can_View: true },
    { Role: 'Resident', Module_Name: 'Owner Management', Can_View: true },
    { Role: 'Resident', Module_Name: 'Ownership History', Can_View: true },
    { Role: 'Resident', Module_Name: 'Financial Year Management', Can_View: true },
  ];

  return sandbox;
}

const adminSession = {
  userId: 'USR-ADMIN',
  role: 'Admin',
  societyCode: 'SOC1',
  databaseId: 'DB1',
};

test('Admin View as Resident enriches Bill Wise Details with prior-FY Billing Period & Purpose in getDashboardData_', () => {
  const sandbox = createSandbox();
  const res = sandbox.getDashboardData_(adminSession, {
    previewRole: 'Resident',
    previewPropertyId: 'PROP-101',
    refresh: true,
  });

  assert.equal(res.status, 'success');
  assert.equal(res.role, 'Admin');
  assert.ok(res.residentFinancialSummary);

  // Active-FY invoices excludes FY 2025-26 invoices by default in dashboard load
  assert.equal(res.data.invoices.length, 1);
  assert.equal(res.data.invoices[0].InvoiceID, 'INV-CUR-3');

  // Yet billWiseDetails rows settled by the Active-FY receipt carry enriched period & purpose
  const bills = res.data.billWiseDetails;
  assert.equal(bills.length, 2);

  const b1 = bills.find((b) => b.InvoiceID === 'INV-PREV-1');
  assert.ok(b1);
  assert.equal(b1.Bill_Period_From, '2025-12-01');
  assert.equal(b1.Bill_Period_To, '2025-12-31');
  assert.equal(b1.Purpose, 'Monthly Maintenance');

  const b2 = bills.find((b) => b.InvoiceID === 'INV-LEGACY-2');
  assert.ok(b2);
  assert.equal(b2.Bill_Period_From, '2026-01-01');
  assert.equal(b2.Bill_Period_To, '2026-01-31');
  assert.equal(b2.Purpose, 'Sinking Fund');
});

test('Admin View as Resident getModuleData_ returns enriched billWiseDetails and includes prior-FY & receipt-linked invoices when includeAllFinancialYears=true', () => {
  const sandbox = createSandbox();

  const billRes = sandbox.getModuleData_(adminSession, {
    module: 'billWiseDetails',
    propertyId: 'PROP-101',
    previewRole: 'Resident',
    previewPropertyId: 'PROP-101',
    page: 1,
    limit: 50,
  });
  assert.equal(billRes.status, 'success');
  assert.equal(billRes.data.length, 2);
  assert.equal(billRes.data.find((b) => b.InvoiceID === 'INV-PREV-1').Purpose, 'Monthly Maintenance');
  assert.equal(billRes.data.find((b) => b.InvoiceID === 'INV-LEGACY-2').Bill_Period_From, '2026-01-01');

  const invRes = sandbox.getModuleData_(adminSession, {
    module: 'invoices',
    propertyId: 'PROP-101',
    includeAllFinancialYears: true,
    previewRole: 'Resident',
    previewPropertyId: 'PROP-101',
    page: 1,
    limit: 200,
  });
  assert.equal(invRes.status, 'success');
  const ids = invRes.data.map((inv) => inv.InvoiceID);
  assert.ok(ids.includes('INV-CUR-3'));
  assert.ok(ids.includes('INV-PREV-1'));
  assert.ok(ids.includes('INV-LEGACY-2'));
});
