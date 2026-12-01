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
        getDisplayValues: () => readBlock().map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : String(v ?? '')))),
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

function createHarness() {
  const cacheMap = new Map();
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-PAY-LINK';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address'],
      ['SO001', 'Active', societyDbId, 'Indraprastha Apartments', 'Rishra'],
    ],
    'Society User Access': [
      ['Society_Code', 'Login_ID', 'UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Account_Status', 'Password_Salt', 'Password_Hash', 'Last_Login', 'KYC_Documents'],
    ],
  };

  const societySheets = {
    'Property Master': [
      ['PropertyID', 'Flat_No', 'Block_Tower', 'Floor_No', 'Property_Type', 'Occupancy_Status', 'Property_Status'],
      ['PROP-101', '101', 'Tower A', 1, '3BHK', 'Self Occupied', 'Active'],
      ['PROP-102', '102', 'Tower A', 1, '2BHK', 'Tenant Occupied', 'Active'],
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name', 'Email_ID', 'Mobile_No'],
      ['OWNR-1', 'Kartick Das', 'kartick@example.com', '9876543210'],
      ['OWNR-2', 'Mintu Kar', 'mintu@example.com', '9876543211'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date'],
      ['OSH-001', 'PROP-101', 'OWNR-1', 'Current', '2025-04-01'],
      ['OSH-001-OLD', 'PROP-101', 'OWNR-2', 'Transferred', '2020-04-01'],
      ['OSH-002', 'PROP-102', 'OWNR-2', 'Current', '2025-04-01'],
    ],
    'Invoice_Register': [
      ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Purpose', 'Billing_Date', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
      ['INV-101-A', 'INV-2026-0001', 'PROP-101', 'OSH-001', 'OWNR-1', 'Maintenance', '2026-04-01', 2000, 0, 2000, 'Unpaid'],
      ['INV-101-B', 'INV-2026-0002', 'PROP-101', 'OSH-001', 'OWNR-1', 'Water Charges', '2026-05-01', 1000, 0, 1000, 'Unpaid'],
      ['INV-101-OLD', 'INV-2025-0009', 'PROP-101', 'OSH-001-OLD', 'OWNR-2', 'Maintenance', '2025-05-01', 1500, 0, 1500, 'Unpaid'],
      ['INV-102-A', 'INV-2026-0003', 'PROP-102', 'OSH-002', 'OWNR-2', 'Maintenance', '2026-04-01', 3000, 0, 3000, 'Unpaid'],
    ],
    'Fund Inflow Register': [
      ['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Flat_No', 'Owner_Name', 'Received_Amount', 'Received_Mode', 'Received_Reference', 'Bank_Account', 'Unallocated_Amount', 'Remarks', 'File_Reference', 'Created_By', 'Created_At', 'Receipt_Status'],
      ['TXN-LEGACY-101', 'RCT-2026-0001', '', 'PROP-101', 'OSH-001', 'OWNR-1', '101', 'Kartick Das', 1500, 'UPI', 'UPI-LEGACY-1', 'BA-1', 0, 'Legacy receipt with Created_At only', '', 'USR-ADM1', '2026-04-10', 'Confirmed'],
      ['TXN-102-OTHER', 'RCT-2026-0002', '2026-04-12', 'PROP-102', 'OSH-002', 'OWNR-2', '102', 'Mintu Kar', 3000, 'NEFT', 'NEFT-OTHER', 'BA-1', 0, 'Other flat', '', 'USR-ADM1', '2026-04-12', 'Confirmed'],
    ],
    'Bill Wise Details': [
      ['Allocation_ID', 'Transaction_ID', 'InvoiceID', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Invoice_Number', 'Invoice_Amount', 'Previously_Paid', 'Outstanding_Before', 'Allocated_Amount', 'Outstanding_After', 'Allocation_Date', 'Allocation_Status', 'Created_By', 'Created_At'],
      ['ALC-LEGACY-BLANK-PROP', 'TXN-LEGACY-101', 'INV-101-A', '', '', '', 'INV-2026-0001', 2000, 0, 2000, 500, 1500, '', 'Active', 'USR-ADM1', '2026-04-10'],
      ['ALC-CANCELLED', 'TXN-LEGACY-101', 'INV-101-A', 'PROP-101', 'OSH-001', 'OWNR-1', 'INV-2026-0001', 2000, 0, 2000, 200, 1800, '2026-04-11', 'Cancelled', 'USR-ADM1', '2026-04-11'],
      ['ALC-OLD-OWNERSHIP', 'TXN-OLD-OWN', 'INV-101-OLD', '', '', '', 'INV-2025-0009', 1500, 0, 1500, 1500, 0, '2025-05-05', 'Active', 'USR-ADM1', '2025-05-05'],
      ['ALC-OTHER-PROP', 'TXN-102-OTHER', 'INV-102-A', 'PROP-102', 'OSH-002', 'OWNR-2', 'INV-2026-0003', 3000, 0, 3000, 3000, 0, '2026-04-12', 'Active', 'USR-ADM1', '2026-04-12'],
    ],
    'Bank Account Master': [
      ['BankAccount_ID', 'Bank_Name', 'Account_Name', 'Account_Number', 'Current_Balance', 'Status', 'Is_Default'],
      ['BA-1', 'SBI', 'Main Maintenance A/c', '123456789', 50000, 'Active', true],
    ],
    'Financial Year Master': [
      ['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current'],
      ['FY-2026-27', '2026-27', '2026-04-01', '2027-03-31', true],
    ],
    'Journal Entries': [
      ['Journal_ID', 'Entry_Type', 'Reference_ID', 'Entry_Date', 'Account_Name', 'Account_Type', 'Debit', 'Credit', 'PropertyID', 'Ownership_ID', 'Narration', 'Created_By', 'Created_At'],
    ],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID']],
    'Role_Permission': [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve'],
      ['RP1', 'Resident', 'Dashboard', true, false, false, false, false],
      ['RP2', 'Resident', 'My Bills', true, false, false, false, false],
      ['RP3', 'Resident', 'Pay Now', true, true, false, false, false],
      ['RP4', 'Resident', 'Payment History', true, false, false, false, false],
      ['RP5', 'Resident', 'Resident Portal', true, false, false, false, false],
      ['RP6', 'Admin', 'Payments', true, true, true, true, true],
      ['RP7', 'Admin', 'Bill Wise Details', true, true, true, true, true],
      ['RP8', 'Admin', 'Fund Inflow', true, true, true, true, true],
    ],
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
        put: (k, v) => {
          cacheMap.set(k, String(v));
        },
        remove: (k) => {
          cacheMap.delete(k);
        },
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
        Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
    },
  };

  vm.runInNewContext(codeSource, sandbox, { timeout: 5000 });
  const hashPassword = sandbox.hashPassword_;
  const usersSheet = centralSs.getSheetByName('Society User Access');
  const salt = 'pay-salt-1';
  usersSheet.appendRow([
    'SO001',
    'res101',
    'USR-RES1',
    'Kartick Das',
    'kartick@example.com',
    '9876543210',
    'Resident',
    'PROP-101',
    'OSH-001',
    'OWNR-1',
    'Active',
    salt,
    hashPassword(salt, 'ResPass#2026A'),
    '',
    '[]',
  ]);
  usersSheet.appendRow([
    'SO001',
    'admin01',
    'USR-ADM1',
    'Society Admin',
    'admin@example.com',
    '9999999999',
    'Admin',
    '',
    '',
    '',
    'Active',
    salt,
    hashPassword(salt, 'AdminPass#2026A'),
    '',
    '[]',
  ]);

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const resLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'res101', password: 'ResPass#2026A' });
  const admLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' });
  assert.equal(resLogin.status, 'success');
  assert.equal(admLogin.status, 'success');

  return { callPost, resToken: resLogin.token, admToken: admLogin.token, societySs };
}

test('Resident scoping preserves legacy blank-PropertyID Bill Wise Details matching scoped receipt/invoice while rejecting cancelled or other ownership rows', () => {
  const { callPost, resToken } = createHarness();

  const dash = callPost({ action: 'getRoleDashboardData', token: resToken });
  assert.equal(dash.status, 'success');
  assert.deepEqual(
    dash.data.receipts.map((r) => r.Transaction_ID),
    ['TXN-LEGACY-101']
  );
  assert.deepEqual(
    dash.data.billWiseDetails.map((a) => a.Allocation_ID),
    ['ALC-LEGACY-BLANK-PROP']
  );

  const allocModule = callPost({
    action: 'getModuleData',
    token: resToken,
    module: 'billWiseDetails',
    filters: { fromDate: '2026-04-01', toDate: '2027-03-31' },
  });
  assert.equal(allocModule.status, 'success');
  assert.deepEqual(
    allocModule.data.map((a) => a.Allocation_ID),
    ['ALC-LEGACY-BLANK-PROP']
  );

  const receiptModule = callPost({
    action: 'getModuleData',
    token: resToken,
    module: 'receipts',
    filters: { fromDate: '2026-04-01', toDate: '2027-03-31', month: 4 },
  });
  assert.equal(receiptModule.status, 'success');
  assert.deepEqual(
    receiptModule.data.map((r) => r.Transaction_ID),
    ['TXN-LEGACY-101']
  );
});

test('Payment lifecycle links Fund Inflow Register, Invoice_Register, and Bill Wise Details across confirm and confirmed-advance allocation', () => {
  const { callPost, resToken, admToken } = createHarness();

  const sub = callPost({
    action: 'submitPayment',
    token: resToken,
    requestId: 'op-submit-payment-1001',
    amount: 2500,
    mode: 'UPI',
    reference: 'UPI-2500-XYZ',
    propertyId: 'PROP-101',
    ownershipId: 'OSH-001',
    invoiceIds: ['INV-101-A', 'INV-101-B'],
    remarks: 'Combined advance + invoice payment',
  });
  assert.equal(sub.status, 'success', sub.message);
  const txnId = sub.data.transactionId;
  assert.ok(txnId);

  const confirm = callPost({
    action: 'confirmPayment',
    token: admToken,
    requestId: 'op-confirm-payment-1001',
    transactionId: txnId,
    allocations: [{ invoiceId: 'INV-101-A', amount: 1500 }],
  });
  assert.equal(confirm.status, 'success', confirm.message);
  assert.equal(confirm.data.allocated, 1500);
  assert.equal(confirm.data.unallocated, 1000);
  assert.equal(confirm.data.allocationRows.length, 1);
  assert.ok(confirm.data.receiptNo);

  // Allocate remaining confirmed unallocated advance to second invoice
  const allocAdvance = callPost({
    action: 'allocatePayment',
    token: admToken,
    requestId: 'op-allocate-advance-1001',
    transactionId: txnId,
    allocations: [{ invoiceId: 'INV-101-B', amount: 1000 }],
  });
  assert.equal(allocAdvance.status, 'success', allocAdvance.message);
  assert.equal(allocAdvance.data.allocated, 1000);
  assert.equal(allocAdvance.data.unallocated, 0);
  assert.equal(allocAdvance.data.allocationRows.length, 1);

  const resReceipts = callPost({ action: 'getModuleData', token: resToken, module: 'receipts' });
  const updatedRec = resReceipts.data.find((r) => r.Transaction_ID === txnId);
  assert.equal(updatedRec.Receipt_Status, 'Confirmed');
  assert.equal(Number(updatedRec.Unallocated_Amount), 0);

  const resAllocations = callPost({ action: 'getModuleData', token: resToken, module: 'billWiseDetails' });
  const txnAllocs = resAllocations.data.filter((a) => a.Transaction_ID === txnId);
  assert.equal(txnAllocs.length, 2);
  assert.deepEqual(
    txnAllocs.map((a) => a.InvoiceID).sort(),
    ['INV-101-A', 'INV-101-B']
  );

  const resInvoices = callPost({ action: 'getModuleData', token: resToken, module: 'invoices' });
  const invB = resInvoices.data.find((i) => i.InvoiceID === 'INV-101-B');
  assert.equal(Number(invB.Paid_Amount), 1000);
  assert.equal(Number(invB.Outstanding_Amount), 0);
  assert.equal(invB.Invoice_Status, 'Paid');

  // Verify Admin can also retrieve both Fund Inflow Register and Bill Wise Details
  const admReceipts = callPost({ action: 'getModuleData', token: admToken, module: 'receipts' });
  const admAllocations = callPost({ action: 'getModuleData', token: admToken, module: 'billWiseDetails' });
  assert.ok(admReceipts.data.some((r) => r.Transaction_ID === txnId));
  assert.equal(admAllocations.data.filter((a) => a.Transaction_ID === txnId).length, 2);
});
