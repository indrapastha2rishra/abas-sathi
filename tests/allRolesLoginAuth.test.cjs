const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const crypto = require('node:crypto');
const authValidation = require('../src/utils/authValidation');
const codeSource = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');

function loadAuthValidationModule() {
  return authValidation;
}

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
            matchCase: (b) => { matchCase = Boolean(b); return finder; },
            matchEntireCell: (b) => { entire = Boolean(b); return finder; },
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

function createSocietyHarness() {
  const cacheMap = new Map();
  const logs = [];
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-ALLROLES';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address'],
      ['SO001', 'Active', societyDbId, 'Indraprastha Apartments', 'Rishra, Hooghly'],
    ],
    'Society User Access': [
      [
        'Society_Code', 'Login_ID', 'UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role',
        'PropertyID', 'Ownership_ID', 'OwnerID', 'Account_Status', 'Password_Salt', 'Password_Hash',
        'Access_Start_Date', 'Access_End_Date', 'Last_Login', 'KYC_Documents',
      ],
    ],
  };

  const societySheets = {
    'Property Master': [
      ['PropertyID', 'Flat_No', 'Block_Tower', 'Floor_No', 'Occupancy_Status', 'Property_Status'],
      ['PROP-0013', '013', 'A', 0, 'Common', 'Active'],
      ['PROP-0101', '101', 'A', 1, 'Self Occupied', 'Active'],
      ['PROP-0102', '102', 'A', 1, 'Self Occupied', 'Active'],
      ['PROP-0103', '103', 'A', 1, 'Self Occupied', 'Active'],
      ['PROP-0202', '202', 'A', 2, 'Self Occupied', 'Active'],
      ['PROP-0303', '303', 'A', 3, 'Self Occupied', 'Active'],
      ['PROP-0999', '999', 'Z', 9, 'Vacant', 'Inactive'],
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name', 'Email_ID', 'Mobile_No'],
      ['OWNER-001', 'Kartick Das', 'kartick@example.com', '9876543101'],
      ['OWNER-002', 'Mintu Kar', 'mintu@example.com', '9876543102'],
      ['OWNER-003', 'Rajnish Kumar Upadhyay', 'rajnish@example.com', '9876543103'],
      ['OWNER-007', 'Meghnath Subuddhi', 'meghnath@example.com', '9876543202'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date'],
      ['OSH-001', 'PROP-0101', 'OWNER-001', 'Current', '2025-04-01'],
      ['OSH-002', 'PROP-0102', 'OWNER-002', 'Current', '2025-04-01'],
      ['OSH-003', 'PROP-0103', 'OWNER-003', 'Current', '2025-04-01'],
      ['OSH-007', 'PROP-0202', 'OWNER-007', 'Current', '2025-04-01'],
    ],
    'User Master & Role Management': [
      ['UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role', 'PropertyID', 'Ownership_ID', 'Account_Status', 'Last_Login', 'Created_By', 'Created_At'],
      ['USR001', 'Indra Prastha Admin', 'admin@example.com', '9000000001', 'Admin', 'PROP-0013', '', 'Active', '', 'SYSTEM', '2026-04-01'],
      ['USR-63BF23E81C82', 'Meghnath Subuddhi', 'meghnath@example.com', '9876543202', 'Committee', 'PROP-0202', 'OSH-007', 'Active', '', 'USR001', '2026-04-01'],
      ['USR-9AA0E741AB4A', 'Kartick Das', 'kartick@example.com', '9876543101', 'Resident', 'PROP-0101', 'OSH-001', 'Active', '', 'USR001', '2026-04-01'],
      // Real-world issue on 102: Ownership_ID column stores OWNER-002 instead of OSH-002
      ['USR-EA89A7FCC0C7', 'Mintu Kar', 'mintu@example.com', '9876543102', 'Resident', 'PROP-0102', 'OWNER-002', 'Active', '', 'USR001', '2026-04-01'],
      // Real-world conflict on 103 (Committee): Society Master has PROP-0103/OWNER-003 while Central has PROP-0102
      ['USR-923BF741C4CA', 'Rajnish Kumar Upadhyay', 'rajnish@example.com', '9876543103', 'Committee', 'PROP-0103', 'OWNER-003', 'Active', '', 'USR001', '2026-04-01'],
    ],
    'Tenant Master': [['Tenant_ID', 'PropertyID', 'Status']],
    'Rate Master': [['RateID', 'Purpose', 'Area_Basis', 'Rate_Per_SqFt_Unit', 'Status']],
    'Invoice_Register': [
      ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Billing_Date', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
      ['INV-101', 'INV-2026-0101', 'PROP-0101', 'OSH-001', 'OWNER-001', '2026-11-01', 2500, 0, 2500, 'Unpaid'],
      ['INV-102', 'INV-2026-0102', 'PROP-0102', 'OSH-002', 'OWNER-002', '2026-11-01', 2700, 0, 2700, 'Unpaid'],
      ['INV-202', 'INV-2026-0202', 'PROP-0202', 'OSH-007', 'OWNER-007', '2026-11-01', 3100, 0, 3100, 'Unpaid'],
    ],
    'Fund Inflow Register': [
      ['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Received_Amount', 'Receipt_Status', 'Created_By'],
      ['TXN-101', 'RCT-2026-000101', '2026-11-05', 'PROP-0101', 'OSH-001', 'OWNER-001', 2500, 'Confirmed', 'USR001'],
      ['TXN-102', 'RCT-2026-000102', '2026-11-06', 'PROP-0102', 'OSH-002', 'OWNER-002', 2700, 'Confirmed', 'USR001'],
    ],
    'Bill Wise Details': [['Allocation_ID', 'Transaction_ID', 'InvoiceID', 'PropertyID', 'Ownership_ID', 'Allocated_Amount']],
    'Expense Register': [['Expense_ID', 'Expense_Status', 'Payment_Amount', 'Payment_Date']],
    'Bank Account Master': [['BankAccount_ID', 'Account_Name', 'Opening_Balance']],
    'Activity Request Register': [['Request_ID', 'PropertyID', 'Requested_By', 'Request_Status']],
    'Notice Master': [['Notice_ID', 'Notice_Title', 'Notice_Status', 'Visibility']],
    'Gallery Master': [['Gallery_ID', 'Event_Title', 'Status', 'Visibility']],
    'Gallery_Photos': [['Photo_ID', 'Gallery_ID', 'Status']],
    'Preventive Maintenance Master': [['Maintenance_ID', 'Maintenance_Status']],
    'Property Utility Details': [['Utility_ID', 'PropertyID']],
    'Financial Year Master': [['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current']],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID']],
    'Role_Permission': [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks'],
    ],
  };

  const centralSs = makeSpreadsheet(centralId, centralSheets);
  const societySs = makeSpreadsheet(societyDbId, societySheets);
  const dbMap = { [centralId]: centralSs, [societyDbId]: societySs };

  const captureLog = (...args) => logs.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  const sandbox = {
    console: { log: captureLog, info: captureLog, warn: captureLog, error: captureLog },
    Logger: { log: captureLog },
    Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '', setProperty: () => {} }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheMap.has(k) ? cacheMap.get(k) : null),
        put: (k, v) => { cacheMap.set(k, String(v)); },
        remove: (k) => { cacheMap.delete(k); },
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
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
    },
  };

  vm.runInNewContext(codeSource, sandbox, { timeout: 5000 });
  const hashPassword = sandbox.hashPassword_;
  const uaSh = centralSs.getSheetByName('Society User Access');

  const seedCentralUser = ({
    societyCode = 'SO001',
    loginId,
    userId,
    fullName,
    email,
    mobile,
    role,
    propertyId = '',
    ownershipId = '',
    ownerId = '',
    status = 'Active',
    password = 'StrongPass#2026A',
    salt = `salt-${loginId}`,
    startDate = '',
    endDate = '',
  }) => {
    uaSh.appendRow([
      societyCode, loginId, userId, fullName, email, mobile, role,
      propertyId, ownershipId, ownerId, status, salt, hashPassword(salt, password),
      startDate, endDate, '', '[]',
    ]);
  };

  // Seed all 6 prompt users (numeric Login_ID cells stored as numbers like Google Sheets)
  seedCentralUser({ loginId: 'admin', userId: 'USR001', fullName: 'Indra Prastha Admin', email: 'admin@example.com', mobile: '9000000001', role: 'Admin', propertyId: 'PROP-0013', password: 'AdminPass#2026A' });
  seedCentralUser({ loginId: 101, userId: 'USR-9AA0E741AB4A', fullName: 'Kartick Das', email: 'kartick@example.com', mobile: '9876543101', role: 'Resident', propertyId: 'PROP-0101', ownershipId: '', password: 'User101Pass#2026A' });
  seedCentralUser({ loginId: 102, userId: 'USR-EA89A7FCC0C7', fullName: 'Mintu Kar', email: 'mintu@example.com', mobile: '9876543102', role: ' resident ', propertyId: 'PROP-0102', ownershipId: '', password: 'User102Pass#2026A' });
  seedCentralUser({ loginId: 202, userId: 'USR-63BF23E81C82', fullName: 'Meghnath Subuddhi', email: 'meghnath@example.com', mobile: '9876543202', role: 'Committee', propertyId: 'PROP-0202', ownershipId: '', password: 'User202Pass#2026A' });
  seedCentralUser({ loginId: 103, userId: 'USR-923BF741C4CA', fullName: 'Rajnish Kumar Upadhyay', email: 'rajnish@example.com', mobile: '9876543103', role: 'committee', propertyId: 'PROP-0102', ownershipId: '', password: 'User103Pass#2026A' });
  seedCentralUser({ loginId: 303, userId: 'USR-303COMM', fullName: 'Committee Member 303', email: 'comm303@example.com', mobile: '9876543303', role: 'COMMITTEE', propertyId: 'PROP-0303', ownershipId: '', password: 'User303Pass#2026A' });
  seedCentralUser({ loginId: 'acct01', userId: 'USR-ACCT01', fullName: 'Society Accountant', email: 'acct@example.com', mobile: '9876543999', role: 'Accountant', propertyId: '', ownershipId: '', password: 'AcctPass#2026A' });

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { sandbox, callPost, centralSs, societySs, cacheMap, logs, seedCentralUser };
}

test('All 6 prompt users (admin, 101, 102, 202, 103, 303) plus Accountant authenticate cleanly and load role-appropriate dashboard & permissions', () => {
  const h = createSocietyHarness();

  // 1. admin (USR001)
  const adminRes = h.callPost({ action: 'login', societyCode: ' so001 ', loginId: 'ADMIN', password: 'AdminPass#2026A' });
  assert.equal(adminRes.status, 'success');
  assert.equal(adminRes.user.role, 'Admin');
  assert.equal(adminRes.user.userId, 'USR001');
  const adminDash = h.callPost({ action: 'getRoleDashboardData', token: adminRes.token });
  assert.equal(adminDash.status, 'success');
  assert.equal(adminDash.data.invoices.length, 3);
  assert.equal(adminDash.data.bankAccounts.length, 0);

  // 2. 101 (Kartick Das - Resident, numeric Login_ID, blank Ownership_ID in Central -> enriched OSH-001)
  const r101 = h.callPost({ action: 'login', societyCode: 'so001', loginId: '101', password: 'User101Pass#2026A' });
  assert.equal(r101.status, 'success', r101.message);
  assert.equal(r101.user.role, 'Resident');
  assert.equal(r101.user.userId, 'USR-9AA0E741AB4A');
  assert.equal(r101.user.propertyId, 'PROP-0101');
  assert.equal(r101.user.ownershipId, 'OSH-001');
  const perms101 = h.callPost({ action: 'getMyPermissions', token: r101.token });
  assert.equal(perms101.status, 'success');
  assert.ok(perms101.data.some(r => r.Role === 'Resident' && r.Module_Name === 'Dashboard' && r.Can_View === true));
  const dash101 = h.callPost({ action: 'getRoleDashboardData', token: r101.token });
  assert.equal(dash101.status, 'success', dash101.message);
  assert.deepEqual(dash101.data.invoices.map(i => i.InvoiceID), ['INV-101']);
  assert.deepEqual(dash101.data.receipts.map(r => r.Transaction_ID), ['TXN-101']);

  // 3. 102 (Mintu Kar - Resident with OWNER-002 stored in Ownership_ID column of User Master)
  const r102 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: '102', password: 'User102Pass#2026A' });
  assert.equal(r102.status, 'success', r102.message);
  assert.equal(r102.user.role, 'Resident');
  assert.equal(r102.user.userId, 'USR-EA89A7FCC0C7');
  assert.equal(r102.user.propertyId, 'PROP-0102');
  assert.equal(r102.user.ownershipId, 'OSH-002');
  assert.equal(r102.user.ownerId, 'OWNER-002');
  const dash102 = h.callPost({ action: 'getRoleDashboardData', token: r102.token });
  assert.equal(dash102.status, 'success', dash102.message);
  assert.deepEqual(dash102.data.invoices.map(i => i.InvoiceID), ['INV-102']);
  assert.deepEqual(dash102.data.receipts.map(r => r.Transaction_ID), ['TXN-102']);
  // Simulate 30s AUTH_USER cache expiration: requireSession_ must re-resolve OSH-002 cleanly without reverting to OWNER-002
  h.cacheMap.delete(h.sandbox.sessionUserCacheKey_('SO001', 'USR-EA89A7FCC0C7'));
  const inv102AfterExpiry = h.callPost({ action: 'getModuleData', token: r102.token, module: 'invoices' });
  assert.equal(inv102AfterExpiry.status, 'success', inv102AfterExpiry.message);
  assert.deepEqual(inv102AfterExpiry.data.map(i => i.InvoiceID), ['INV-102']);
  // Ensure neither Google Sheet had its stored OWNER-002 value overwritten during login
  const master102Row = h.societySs.getSheetByName('User Master & Role Management')._data.find(r => r[0] === 'USR-EA89A7FCC0C7');
  assert.equal(master102Row[6], 'OWNER-002');

  // 4. 202 (Meghnath Subuddhi - Committee, PROP-0202 / OSH-007)
  const c202 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: '202', password: 'User202Pass#2026A' });
  assert.equal(c202.status, 'success', c202.message);
  assert.equal(c202.user.role, 'Committee');
  assert.equal(c202.user.userId, 'USR-63BF23E81C82');
  assert.equal(c202.user.propertyId, 'PROP-0202');
  assert.equal(c202.user.ownershipId, 'OSH-007');
  const perms202 = h.callPost({ action: 'getMyPermissions', token: c202.token });
  assert.equal(perms202.status, 'success');
  assert.ok(perms202.data.some(r => r.Role === 'Committee' && r.Module_Name === 'Dashboard' && r.Can_View === true));
  const dash202 = h.callPost({ action: 'getRoleDashboardData', token: c202.token });
  assert.equal(dash202.status, 'success', dash202.message);
  assert.equal(dash202.data.invoices.length, 3);
  assert.equal(dash202.data.bankAccounts, undefined);
  assert.equal(h.callPost({ action: 'updateLoginActivity', token: c202.token }).status, 'success');

  // 5. 103 (Rajnish Kumar Upadhyay - Committee with Central PROP-0102 vs Society PROP-0103 conflict)
  const c103 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: '103', password: 'User103Pass#2026A' });
  assert.equal(c103.status, 'success', c103.message);
  assert.equal(c103.user.role, 'Committee');
  assert.equal(c103.user.userId, 'USR-923BF741C4CA');
  assert.equal(c103.user.mappingConflict, true);
  // Conflicting PropertyID must NEVER be silently assigned in the active session
  assert.equal(c103.user.propertyId, '');
  assert.equal(c103.user.ownershipId, '');
  const dash103 = h.callPost({ action: 'getRoleDashboardData', token: c103.token });
  assert.equal(dash103.status, 'success', dash103.message);
  assert.equal(dash103.data.invoices.length, 3);
  // Resident preview mode must remain blocked while conflict exists, and getMyProfile must keep conflicting fields cleared
  const preview103 = h.callPost({ action: 'getRoleDashboardData', token: c103.token, viewAsResident: true });
  assert.equal(preview103.status, 'error');
  assert.match(preview103.message, /mapping conflict/i);
  const profile103 = h.callPost({ action: 'getMyProfile', token: c103.token });
  assert.equal(profile103.status, 'success');
  assert.equal(profile103.profile.PropertyID, '');
  assert.equal(profile103.profile.Mapping_Conflict, true);
  // Neither Sheet was overwritten by the conflict
  assert.equal(h.centralSs.getSheetByName('Society User Access')._data.find(r => r[2] === 'USR-923BF741C4CA')[7], 'PROP-0102');
  assert.equal(h.societySs.getSheetByName('User Master & Role Management')._data.find(r => r[0] === 'USR-923BF741C4CA')[5], 'PROP-0103');

  // 6. 303 (Committee present in Society User Access without a User Master row)
  const c303 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: '303', password: 'User303Pass#2026A' });
  assert.equal(c303.status, 'success', c303.message);
  assert.equal(c303.user.role, 'Committee');
  const dash303 = h.callPost({ action: 'getRoleDashboardData', token: c303.token });
  assert.equal(dash303.status, 'success', dash303.message);
  assert.equal(dash303.data.invoices.length, 3);

  // 7. Accountant
  const acct = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'acct01', password: 'AcctPass#2026A' });
  assert.equal(acct.status, 'success', acct.message);
  assert.equal(acct.user.role, 'Accountant');
  const acctDash = h.callPost({ action: 'getRoleDashboardData', token: acct.token });
  assert.equal(acctDash.status, 'success', acctDash.message);

  // Security check: no secrets in any logs or responses
  const allResponses = JSON.stringify([adminRes, r101, r102, c202, c103, c303, acct, profile103]);
  const allLogs = h.logs.join('\n');
  for (const secret of ['Password_Hash', 'Password_Salt', 'AdminPass#2026A', 'User102Pass#2026A', 'SOC-DB-ALLROLES', '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470']) {
    assert.ok(!allResponses.includes(secret), `Secret leaked in response: ${secret}`);
    assert.ok(!allLogs.includes(secret), `Secret leaked in logs: ${secret}`);
  }
  assert.ok(!allLogs.includes(r101.token));
  assert.ok(!allLogs.includes(c103.token));
});

test('Access_Start_Date, Access_End_Date, Inactive status, and Resident mapping validation return accurate error codes', () => {
  const h = createSocietyHarness();
  h.seedCentralUser({
    loginId: 'expired01',
    userId: 'USR-EXP1',
    fullName: 'Expired User',
    email: 'exp@example.com',
    mobile: '9000000011',
    role: 'Committee',
    password: 'ExpPass#2026A',
    startDate: '2020-01-01',
    endDate: '2021-01-01',
  });
  h.seedCentralUser({
    loginId: 'future01',
    userId: 'USR-FUT1',
    fullName: 'Future User',
    email: 'fut@example.com',
    mobile: '9000000012',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    password: 'FutPass#2026A',
    startDate: '2099-01-01',
    endDate: '',
  });
  h.seedCentralUser({
    loginId: 'inact_prop_res',
    userId: 'USR-INP1',
    fullName: 'Inactive Prop Resident',
    email: 'inp@example.com',
    mobile: '9000000013',
    role: 'Resident',
    propertyId: 'PROP-0999',
    ownershipId: 'OSH-001',
    password: 'InpPass#2026A',
  });

  const expLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'expired01', password: 'ExpPass#2026A' });
  assert.equal(expLogin.status, 'error');
  assert.equal(expLogin.code, 'AUTH_ERROR');
  assert.match(expLogin.message, /expired/i);

  const futLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'future01', password: 'FutPass#2026A' });
  assert.equal(futLogin.status, 'error');
  assert.equal(futLogin.code, 'AUTH_ERROR');
  assert.match(futLogin.message, /not active yet/i);

  // Wrong password on expired account must NOT leak expiration status (no user enumeration)
  const expWrongPw = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'expired01', password: 'WrongPassword#2026A' });
  assert.equal(expWrongPw.status, 'error');
  assert.equal(expWrongPw.code, 'AUTH_ERROR');
  assert.doesNotMatch(expWrongPw.message, /expired/i);

  // Inactive property validation error returns VALIDATION_ERROR (not AUTH_ERROR) so frontend never treats it as expired session
  const inpLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'inact_prop_res', password: 'InpPass#2026A' });
  assert.equal(inpLogin.status, 'error');
  assert.equal(inpLogin.code, 'VALIDATION_ERROR');
  assert.match(inpLogin.message, /inactive PropertyID/i);
});

test('Frontend formatFriendlyLoginError distinguishes all 6 user-facing login error scenarios without leaking secrets', () => {
  const { formatFriendlyLoginError } = loadAuthValidationModule();

  assert.match(
    formatFriendlyLoginError({ code: 'AUTH_ERROR', message: 'Unable to sign in...' }, 'en'),
    /Invalid Society Code, Login ID or Password/i
  );
  assert.match(
    formatFriendlyLoginError({ code: 'AUTH_ERROR', message: 'Your account is inactive.' }, 'en'),
    /Account is inactive/i
  );
  assert.match(
    formatFriendlyLoginError({ code: 'AUTH_ERROR', message: 'Account access has expired.' }, 'en'),
    /Account access has expired/i
  );
  assert.match(
    formatFriendlyLoginError({ code: 'RATE_LIMITED', message: 'Too many sign-in attempts.' }, 'en'),
    /Too many login attempts/i
  );
  assert.match(
    formatFriendlyLoginError({ code: 'SERVER_ERROR', message: 'Backend down' }, 'en'),
    /Authentication service temporarily unavailable/i
  );
  assert.match(
    formatFriendlyLoginError({ code: 'VALIDATION_ERROR', message: 'User mapping conflict detected...' }, 'en'),
    /User profile mapping requires administrator verification/i
  );
});
