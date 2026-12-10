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
      ['RP9', 'Accountant', 'Payments', true, true, true, false, true],
      ['RP10', 'Accountant', 'Bill Wise Details', true, true, true, false, true],
      ['RP11', 'Accountant', 'Fund Inflow', true, true, true, false, true],
      ['RP12', 'Committee', 'Payments', true, false, false, false, false],
      ['RP13', 'Committee', 'Bill Wise Details', true, false, false, false, false],
      ['RP14', 'Committee', 'Fund Inflow', true, false, false, false, false],
      ['RP15', 'Admin', 'Maintenance & Invoices', true, true, true, true, true],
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
  usersSheet.appendRow([
    'SO001',
    'acc01',
    'USR-ACC1',
    'Society Accountant',
    'acc@example.com',
    '9888888888',
    'Accountant',
    '',
    '',
    '',
    'Active',
    salt,
    hashPassword(salt, 'AccPass#2026A'),
    '',
    '[]',
  ]);
  usersSheet.appendRow([
    'SO001',
    'comm01',
    'USR-COM1',
    'Committee Member',
    'comm@example.com',
    '9777777777',
    'Committee',
    '',
    '',
    '',
    'Active',
    salt,
    hashPassword(salt, 'CommPass#2026A'),
    '',
    '[]',
  ]);

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const resLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'res101', password: 'ResPass#2026A' });
  const admLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' });
  const accLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'acc01', password: 'AccPass#2026A' });
  const comLogin = callPost({ action: 'login', societyCode: 'SO001', loginId: 'comm01', password: 'CommPass#2026A' });
  assert.equal(resLogin.status, 'success');
  assert.equal(admLogin.status, 'success');
  assert.equal(accLogin.status, 'success');
  assert.equal(comLogin.status, 'success');

  return {
    callPost,
    resToken: resLogin.token,
    admToken: admLogin.token,
    accToken: accLogin.token,
    comToken: comLogin.token,
    societySs,
  };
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

test('Bank Account details are stripped for Resident and Committee while visible to Admin and Accountant, and paymentMode/receiptNumber filters work', () => {
  const { callPost, resToken, comToken, admToken, accToken } = createHarness();

  const resDash = callPost({ action: 'getRoleDashboardData', token: resToken });
  assert.equal(resDash.data.receipts[0].Bank_Account, '');
  assert.ok(!resDash.data.receipts[0].Bank_Name);

  const resMod = callPost({ action: 'getModuleData', token: resToken, module: 'receipts' });
  assert.equal(resMod.data[0].Bank_Account, '');
  assert.ok(!resMod.data[0].Bank_Name);

  const comMod = callPost({ action: 'getModuleData', token: comToken, module: 'receipts' });
  assert.equal(comMod.status, 'success');
  assert.equal(comMod.data.length, 2);
  assert.ok(comMod.data.every((r) => r.Bank_Account === '' && !r.Bank_Name));

  const admMod = callPost({ action: 'getModuleData', token: admToken, module: 'receipts' });
  assert.equal(admMod.data.length, 2);
  assert.equal(admMod.data[0].Bank_Account, 'BA-1');
  assert.equal(admMod.data[0].Bank_Name, 'SBI');

  const accMod = callPost({
    action: 'getModuleData',
    token: accToken,
    module: 'receipts',
    paymentMode: 'NEFT',
    receiptNumber: 'RCT-2026-0002',
  });
  assert.equal(accMod.status, 'success');
  assert.equal(accMod.data.length, 1);
  assert.equal(accMod.data[0].Transaction_ID, 'TXN-102-OTHER');
  assert.equal(accMod.data[0].Bank_Account, 'BA-1');
  assert.equal(accMod.data[0].Bank_Name, 'SBI');
});

test('Multi-payment against same invoice links both Transaction_IDs cleanly without duplicate Transaction_ID or Receipt_Number', () => {
  const { callPost, admToken } = createHarness();

  const p1 = callPost({
    action: 'recordConfirmedPayment',
    token: admToken,
    requestId: 'op-multi-pay-1001',
    propertyId: 'PROP-101',
    ownershipId: 'OSH-001',
    amount: 400,
    mode: 'UPI',
    reference: 'UPI-M-1',
    bankAccountId: 'BA-1',
    date: '2026-06-01',
    allocations: [{ invoiceId: 'INV-101-B', amount: 400 }],
  });
  assert.equal(p1.status, 'success', p1.message);

  const p2 = callPost({
    action: 'recordConfirmedPayment',
    token: admToken,
    requestId: 'op-multi-pay-1002',
    propertyId: 'PROP-101',
    ownershipId: 'OSH-001',
    amount: 600,
    mode: 'NEFT',
    reference: 'NEFT-M-2',
    bankAccountId: 'BA-1',
    date: '2026-06-05',
    allocations: [{ invoiceId: 'INV-101-B', amount: 600 }],
  });
  assert.equal(p2.status, 'success', p2.message);
  assert.notEqual(p1.data.transactionId, p2.data.transactionId);
  assert.notEqual(p1.data.receiptNo, p2.data.receiptNo);

  const invRes = callPost({ action: 'getModuleData', token: admToken, module: 'invoices' });
  const invB = invRes.data.find((i) => i.InvoiceID === 'INV-101-B');
  assert.equal(Number(invB.Paid_Amount), 1000);
  assert.equal(Number(invB.Outstanding_Amount), 0);
  assert.equal(invB.Invoice_Status, 'Paid');

  const allocRes = callPost({ action: 'getModuleData', token: admToken, module: 'billWiseDetails' });
  const invBAllocs = allocRes.data.filter((a) => a.InvoiceID === 'INV-101-B' && (a.Transaction_ID === p1.data.transactionId || a.Transaction_ID === p2.data.transactionId));
  assert.equal(invBAllocs.length, 2);
});

test('Resident blank Ownership_ID fallback allows matching PropertyID + verified OwnerID while blocking blank or other OwnerID, and staff sort=desc returns newest first across all FYs', () => {
  const { callPost, resToken, admToken, societySs } = createHarness();
  const recSh = societySs.getSheetByName('Fund Inflow Register');
  const allocSh = societySs.getSheetByName('Bill Wise Details');

  // Legacy receipt with blank Ownership_ID belonging to current verified owner (OWNR-1) within Active FY -> MUST BE VISIBLE
  recSh.appendRow([
    'TXN-LEGACY-BLANK-OID-VALID',
    'RCT-2026-0099',
    '2026-05-15',
    'PROP-101',
    '',
    'OWNR-1',
    '101',
    'Kartick Das',
    1200,
    'NEFT',
    'NEFT-LEG-1',
    'BA-1',
    200,
    'Legacy owner-verified receipt',
    '',
    'USR-ADM1',
    '2026-05-15',
    'Confirmed',
  ]);
  allocSh.appendRow([
    'ALC-LEG-VALID',
    'TXN-LEGACY-BLANK-OID-VALID',
    'INV-101-A',
    'PROP-101',
    '',
    'OWNR-1',
    'INV-2026-0001',
    2000,
    0,
    2000,
    1000,
    1000,
    '2026-05-15',
    'Active',
    'USR-ADM1',
    '2026-05-15',
  ]);

  // Prior-FY receipt for current owner (FY-2025-26) -> MUST BE EXCLUDED for Resident, INCLUDED for Staff
  recSh.appendRow([
    'TXN-PRIOR-FY-ONLY',
    'RCT-2025-0088',
    '2025-11-15',
    'PROP-101',
    'OSH-001',
    'OWNR-1',
    '101',
    'Kartick Das',
    1500,
    'UPI',
    'UPI-PRIOR-88',
    'BA-1',
    0,
    'Prior FY receipt',
    '',
    'USR-ADM1',
    '2025-11-15',
    'Confirmed',
  ]);

  // Legacy receipt on same PropertyID with blank Ownership_ID and PREVIOUS owner (OWNR-2) -> MUST BE BLOCKED
  recSh.appendRow([
    'TXN-LEGACY-BLANK-OID-PREV-OWNER',
    'RCT-2021-0001',
    '2021-06-10',
    'PROP-101',
    '',
    'OWNR-2',
    '101',
    'Mintu Kar',
    1800,
    'Cash',
    'CASH-OLD',
    'BA-1',
    0,
    'Previous owner blank Ownership_ID',
    '',
    'USR-ADM1',
    '2021-06-10',
    'Confirmed',
  ]);

  // Legacy receipt on same PropertyID with blank Ownership_ID AND blank OwnerID -> MUST BE BLOCKED
  recSh.appendRow([
    'TXN-LEGACY-BLANK-OID-BLANK-OWNER',
    'RCT-2021-0002',
    '2021-06-11',
    'PROP-101',
    '',
    '',
    '101',
    'Unknown',
    900,
    'Cash',
    'CASH-UNK',
    'BA-1',
    0,
    'Unowned legacy row',
    '',
    'USR-ADM1',
    '2021-06-11',
    'Confirmed',
  ]);

  // Pending Verification receipt for current owner -> MUST BE VISIBLE
  recSh.appendRow([
    'TXN-PENDING-101',
    '',
    '2026-12-01',
    'PROP-101',
    'OSH-001',
    'OWNR-1',
    '101',
    'Kartick Das',
    750,
    'UPI',
    'UPI-PEND-750',
    'BA-1',
    750,
    'Awaiting verification',
    '',
    'USR-RES1',
    '2026-12-01',
    'Pending Verification',
  ]);

  const resReceipts = callPost({ action: 'getModuleData', token: resToken, module: 'receipts', refresh: true });
  assert.equal(resReceipts.status, 'success');
  const resTxns = resReceipts.data.map((r) => r.Transaction_ID);
  assert.ok(resTxns.includes('TXN-LEGACY-101'));
  assert.ok(resTxns.includes('TXN-LEGACY-BLANK-OID-VALID'));
  assert.ok(resTxns.includes('TXN-PENDING-101'));
  assert.ok(!resTxns.includes('TXN-PRIOR-FY-ONLY'));
  assert.ok(!resTxns.includes('TXN-LEGACY-BLANK-OID-PREV-OWNER'));
  assert.ok(!resTxns.includes('TXN-LEGACY-BLANK-OID-BLANK-OWNER'));
  assert.ok(!resTxns.includes('TXN-102-OTHER'));

  const resAlloc = callPost({ action: 'getModuleData', token: resToken, module: 'billWiseDetails', refresh: true });
  assert.equal(resAlloc.status, 'success');
  assert.ok(resAlloc.data.some((a) => a.Allocation_ID === 'ALC-LEG-VALID'));
  assert.ok(!resAlloc.data.some((a) => a.Allocation_ID === 'ALC-OLD-OWNERSHIP'));

  // Staff with no FY/month filter + sort=desc sees ALL receipts across years, newest row first
  const staffAll = callPost({ action: 'getModuleData', token: admToken, module: 'receipts', sort: 'desc', page: 1, limit: 50 });
  assert.equal(staffAll.status, 'success');
  assert.equal(staffAll.data[0].Transaction_ID, 'TXN-PENDING-101');
  assert.ok(staffAll.data.some((r) => r.Transaction_ID === 'TXN-LEGACY-BLANK-OID-VALID'));
  assert.ok(staffAll.data.some((r) => r.Transaction_ID === 'TXN-PRIOR-FY-ONLY'));
  assert.ok(staffAll.data.some((r) => r.Transaction_ID === 'TXN-102-OTHER'));
});

test('Resident getModuleData paginates > 200 receipts and billWiseDetails cleanly and refresh sees new recordConfirmedPayment immediately', () => {
  const { callPost, resToken, admToken, societySs } = createHarness();
  const recSh = societySs.getSheetByName('Fund Inflow Register');
  const allocSh = societySs.getSheetByName('Bill Wise Details');

  for (let i = 1; i <= 214; i++) {
    const txn = `TXN-PAGE-${String(i).padStart(3, '0')}`;
    const rct = `RCT-2026-${String(i + 10).padStart(4, '0')}`;
    recSh.appendRow([
      txn,
      rct,
      '2026-07-01',
      'PROP-101',
      'OSH-001',
      'OWNR-1',
      '101',
      'Kartick Das',
      100,
      'UPI',
      `UTR-${i}`,
      'BA-1',
      100,
      'Paginated receipt',
      '',
      'USR-ADM1',
      '2026-07-01',
      'Confirmed',
    ]);
    allocSh.appendRow([
      `ALC-PAGE-${String(i).padStart(3, '0')}`,
      txn,
      'INV-101-A',
      'PROP-101',
      'OSH-001',
      'OWNR-1',
      'INV-2026-0001',
      2000,
      0,
      2000,
      1,
      1999,
      '2026-07-01',
      'Active',
      'USR-ADM1',
      '2026-07-01',
    ]);
  }
  for (let i = 1; i <= 35; i++) {
    recSh.appendRow([
      `TXN-OTHER-PAGE-${i}`,
      `RCT-OTHER-${i}`,
      '2026-07-01',
      'PROP-102',
      'OSH-002',
      'OWNR-2',
      '102',
      'Mintu Kar',
      500,
      'NEFT',
      `NEFT-OTH-${i}`,
      'BA-1',
      0,
      'Other flat paginated',
      '',
      'USR-ADM1',
      '2026-07-01',
      'Confirmed',
    ]);
  }

  // Initial seed already has 1 eligible receipt for PROP-101 + 214 added = 215 total
  const p1 = callPost({ action: 'getModuleData', token: resToken, module: 'receipts', page: 1, limit: 200, refresh: true });
  assert.equal(p1.status, 'success');
  assert.equal(p1.pagination.total, 215);
  assert.equal(p1.pagination.totalPages, 2);
  assert.equal(p1.data.length, 200);

  const p2 = callPost({ action: 'getModuleData', token: resToken, module: 'receipts', page: 2, limit: 200 });
  assert.equal(p2.status, 'success');
  assert.equal(p2.pagination.total, 215);
  assert.equal(p2.data.length, 15);
  const combinedIds = new Set([...p1.data, ...p2.data].map((r) => r.Transaction_ID));
  assert.equal(combinedIds.size, 215);
  assert.ok([...p1.data, ...p2.data].every((r) => r.PropertyID === 'PROP-101'));

  const allocP1 = callPost({ action: 'getModuleData', token: resToken, module: 'billWiseDetails', page: 1, limit: 200, refresh: true });
  const allocP2 = callPost({ action: 'getModuleData', token: resToken, module: 'billWiseDetails', page: 2, limit: 200 });
  assert.equal(allocP1.status, 'success');
  assert.equal(allocP2.status, 'success');
  assert.equal(allocP1.data.length, 200);
  assert.equal(allocP2.data.length, 15);

  // Warm Resident dashboard cache before Admin records a new confirmed payment
  const warmDash = callPost({ action: 'getRoleDashboardData', token: resToken });
  assert.equal(warmDash.status, 'success');
  assert.equal(warmDash.data.receipts.length, 215);

  const recNew = callPost({
    action: 'recordConfirmedPayment',
    token: admToken,
    requestId: 'op-cache-inv-new-1',
    propertyId: 'PROP-101',
    ownershipId: 'OSH-001',
    amount: 500,
    mode: 'UPI',
    reference: 'UPI-NEW-500',
    bankAccountId: 'BA-1',
    date: '2026-08-01',
    allocations: [{ invoiceId: 'INV-101-B', amount: 500 }],
  });
  assert.equal(recNew.status, 'success', recNew.message);

  // Resident immediately sees the new payment & allocation without stale cache hiding it
  const dashAfter = callPost({ action: 'getRoleDashboardData', token: resToken });
  assert.equal(dashAfter.status, 'success');
  assert.equal(dashAfter.data.receipts.length, 216);
  assert.ok(dashAfter.data.receipts.some((r) => r.Transaction_ID === recNew.data.transactionId));
  assert.ok(dashAfter.data.billWiseDetails.some((a) => a.Transaction_ID === recNew.data.transactionId));
});



