const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');

const codeSource = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');

function makeSheet(name, rows, parent) {
  const data = rows.map(r => [...r]);
  const sheet = {
    getName: () => name,
    getParent: () => parent,
    getLastRow: () => data.length,
    getLastColumn: () => (data[0] ? data[0].length : 0),
    getDataRange: () => sheet.getRange(1, 1, Math.max(1, data.length), Math.max(1, sheet.getLastColumn())),
    appendRow: (row) => { data.push([...row]); },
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
        getDisplayValues: () => readBlock().map(r => r.map(v => (v instanceof Date ? v.toISOString() : String(v ?? '')))),
        setValue: () => {},
        setValues: () => {},
      };
    },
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

function createStaffHarness() {
  const societyDbId = 'SOC-DB-STAFF';
  const societySheets = {
    'Financial Year Master': [
      ['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current', 'FY_Status'],
      ['FY-2025-26', 'FY 2025-26', '2025-04-01', '2026-03-31', false, 'Closed'],
      ['FY-2026-27', 'FY 2026-27', '2026-04-01', '2027-03-31', true, 'Active'],
    ],
    'Invoice_Register': [
      ['InvoiceID', 'Invoice_Number', 'Billing_Date', 'Flat_Number', 'Net_Charge_Amount', 'Invoice_Status'],
      ['INV-1', 'INV-2025-11', '2025-11-10', '101', 1500, 'Paid'],
      ['INV-2', 'INV-2026-10', new Date('2026-10-12T00:00:00Z'), '101', 1800, 'Paid'],
      ['INV-3', 'INV-2026-11A', '15/11/2026', '102', 2000, 'Unpaid'],
      ['INV-4', 'INV-2026-11B', '2026-11-22', '103', 2200, 'Unpaid'],
      ['INV-5', 'INV-2027-02', '2027-02-05', '104', 2400, 'Unpaid'],
    ],
    'Fund Inflow Register': [
      ['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'Flat_No', 'Received_Amount', 'Receipt_Status'],
      ['TXN-1', 'RCT-2025-11', '2025-11-15', '101', 1500, 'Confirmed'],
      ['TXN-2', 'RCT-2026-11A', '2026-11-18', '102', 2000, 'Confirmed'],
      ['TXN-3', 'RCT-2026-11B', '20/11/2026', '103', 2200, 'Pending Verification'],
      ['TXN-4', 'RCT-2027-02', '2027-02-10', '104', 2400, 'Confirmed'],
    ],
    'Role_Permission': [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Can_Print_Export'],
      ['P1', 'Admin', 'Maintenance & Invoices', true, true, true, true, true, true],
      ['P2', 'Admin', 'Payments', true, true, true, true, true, true],
    ],
  };

  const societySs = makeSpreadsheet(societyDbId, societySheets);
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Utilities: {
      Charset: { UTF_8: 'UTF_8' },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val)).digest()),
      formatDate: (d, _tz, fmt) => {
        if (fmt === 'yyyy-MM-dd') {
          return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        }
        return d.toISOString().slice(0, 10);
      },
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    CacheService: {
      getScriptCache: () => ({
        get: () => null,
        put: () => {},
        remove: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (txt) => ({ setMimeType: () => txt }),
    },
    SpreadsheetApp: {
      openById: (id) => (id === societyDbId ? societySs : null),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(codeSource, sandbox);
  return {
    sandbox,
    session: { role: 'Admin', userId: 'USR-ADM1', societyCode: 'SO001', databaseId: societyDbId },
  };
}

test('getModuleData_ filters invoices strictly by Financial Year and Month on Billing_Date with pagination', () => {
  const { sandbox, session } = createStaffHarness();

  const nov2026 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'invoices',
    fyId: 'FY-2026-27',
    month: 11,
    page: 1,
    limit: 1,
  }));
  assert.equal(nov2026.status, 'success');
  assert.equal(nov2026.pagination.total, 2);
  assert.equal(nov2026.pagination.totalPages, 2);
  assert.equal(nov2026.data.length, 1);
  assert.equal(nov2026.data[0].InvoiceID, 'INV-3');

  const nov2026Page2 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'invoices',
    fyId: 'FY-2026-27',
    month: 11,
    page: 2,
    limit: 1,
  }));
  assert.equal(nov2026Page2.data.length, 1);
  assert.equal(nov2026Page2.data[0].InvoiceID, 'INV-4');

  const feb2027 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'invoices',
    fyId: 'FY-2026-27',
    month: 2,
    page: 1,
    limit: 50,
  }));
  assert.equal(feb2027.data.map(r => r.InvoiceID).join(','), 'INV-5');

  const nov2025 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'invoices',
    fyId: 'FY-2025-26',
    month: 11,
    page: 1,
    limit: 50,
  }));
  assert.equal(nov2025.data.map(r => r.InvoiceID).join(','), 'INV-1');
});

test('getModuleData_ filters receipts strictly by Financial Year and Month on Date_Of_Received', () => {
  const { sandbox, session } = createStaffHarness();

  const nov2026 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'receipts',
    fyId: 'FY-2026-27',
    month: 11,
    page: 1,
    limit: 50,
  }));
  assert.equal(nov2026.pagination.total, 2);
  assert.deepEqual(nov2026.data.map(r => r.Transaction_ID), ['TXN-2', 'TXN-3']);

  const aug2026 = JSON.parse(sandbox.getModuleData_(session, {
    module: 'receipts',
    fyId: 'FY-2026-27',
    month: 8,
    page: 1,
    limit: 50,
  }));
  assert.equal(aug2026.pagination.total, 0);
  assert.deepEqual(aug2026.data, []);
});
