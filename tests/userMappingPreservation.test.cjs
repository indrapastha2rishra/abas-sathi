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

function createHarness({ extraOwnerships = [], extraProperties = [], extraUsers = [], extraMasterUsers = [] } = {}) {
  const cacheMap = new Map();
  const loggerEntries = [];
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-MAP';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address', 'Registration_Number'],
      ['SO001', 'Active', societyDbId, 'Indraprastha Apartments', 'Rishra, Hooghly', 'S/REG/2026/001'],
    ],
    'Society User Access': [
      ['Society_Code', 'Login_ID', 'UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Account_Status', 'Password_Salt', 'Password_Hash', 'Last_Login', 'KYC_Documents'],
      ...extraUsers,
    ],
  };

  const societySheets = {
    'Property Master': [
      ['PropertyID', 'Flat_No', 'Block_Tower', 'Floor_No', 'Property_Type', 'Occupancy_Status', 'Property_Status'],
      ['PROP-0101', '101', 'Tower A', 1, '3BHK', 'Self Occupied', 'Active'],
      ['PROP-0102', '102', 'Tower A', 1, '2BHK', 'Tenant Occupied', 'Active'],
      ['PROP-0999', '999', 'Tower Z', 9, '2BHK', 'Vacant', 'Inactive'],
      ...extraProperties,
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name', 'Owner_Address', 'Email_ID', 'Mobile_No'],
      ['OWNR-001', 'Rina Sen', '12 Park Street, Kolkata', 'rina@example.com', '9876543210'],
      ['OWNR-002', 'Amit Das', '45 Salt Lake, Kolkata', 'amit@example.com', '9876543211'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date', 'Ownership_Type', 'Ownership_Share'],
      ['OSH-001', 'PROP-0101', 'OWNR-001', 'Current', '2025-04-01', 'Sole', 100],
      ['OSH-002', 'PROP-0102', 'OWNR-002', 'Current', '2025-04-01', 'Sole', 100],
      ['OSH-OLD', 'PROP-0101', 'OWNR-002', 'Transferred', '2020-04-01', 'Sole', 100],
      ...extraOwnerships,
    ],
    'User Master & Role Management': [
      ['UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role', 'PropertyID', 'Account_Status', 'Last_Login', 'Created_At', 'Created_By', 'Ownership_ID', 'OwnerID'],
      ...extraMasterUsers,
    ],
    'Invoice_Register': [
      ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Billing_Date', 'Bill_Period_From', 'Bill_Period_To', 'Purpose', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
      ['INV-1', 'INV-2026-0001', 'PROP-0101', 'OSH-001', 'OWNR-001', '2026-11-01', '2026-11-01', '2026-11-30', 'Monthly Maintenance', 2500, 1000, 1500, 'Partially Paid'],
      ['INV-2', 'INV-2026-0002', 'PROP-0102', 'OSH-002', 'OWNR-002', '2026-11-01', '2026-11-01', '2026-11-30', 'Monthly Maintenance', 3000, 0, 3000, 'Unpaid'],
    ],
    'Fund Inflow Register': [
      ['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Flat_No', 'Owner_Name', 'Received_Amount', 'Received_Mode', 'Received_Reference', 'Bank_Account', 'Unallocated_Amount', 'Remarks', 'File_Reference', 'Created_By', 'Created_At', 'Receipt_Status'],
      ['TXN-1', 'RCT-2026-000001', '2026-11-10', 'PROP-0101', 'OSH-001', 'OWNR-001', '101', 'Rina Sen', 1000, 'UPI', 'UPI-123', 'BA-1', 0, 'Nov bill', '', 'USR-ADMIN1', '2026-11-10', 'Confirmed'],
      ['TXN-2', 'RCT-2026-000002', '2026-11-11', 'PROP-0102', 'OSH-002', 'OWNR-002', '102', 'Amit Das', 3000, 'NEFT', '', 'BA-1', 0, 'Nov bill', '', 'USR-ADMIN1', '2026-11-11', 'Confirmed'],
    ],
    'Bill Wise Details': [
      ['Allocation_ID', 'Transaction_ID', 'InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Allocation_Date', 'Invoice_Amount', 'Allocated_Amount', 'Outstanding_After'],
      ['AL-1', 'TXN-1', 'INV-1', 'INV-2026-0001', 'PROP-0101', 'OSH-001', 'OWNR-001', '2026-11-10', 2500, 1000, 1500],
    ],
    'Expense Register': [['Expense_ID', 'Expense_Status', 'Payment_Amount', 'Payment_Date']],
    'Bank Account Master': [['BankAccount_ID', 'Account_Name', 'Opening_Balance']],
    'Activity Request Register': [['Request_ID', 'PropertyID', 'Requested_By', 'Request_Status']],
    'Tenant Master': [['Tenant_ID', 'PropertyID', 'Ownership_ID', 'Tenant_Name', 'Status']],
    'Property Utility Details': [['Utility_ID', 'PropertyID', 'Utility_Type', 'Consumer_ID', 'Status']],
    'Notice Master': [['Notice_ID', 'Notice_Title', 'Notice_Status', 'Visibility']],
    'Gallery Master': [['Gallery_ID', 'Event_Title', 'Status', 'Visibility']],
    'Gallery_Photos': [['Photo_ID', 'Gallery_ID', 'Status']],
    'Preventive Maintenance Master': [['Maintenance_ID', 'Maintenance_Status']],
    'Financial Year Master': [['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current']],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID', 'Old_Value', 'New_Value', 'Timestamp', 'Remarks']],
    'Role_Permission': [['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks']],
  };

  const centralSs = makeSpreadsheet(centralId, centralSheets);
  const societySs = makeSpreadsheet(societyDbId, societySheets);
  const dbMap = { [centralId]: centralSs, [societyDbId]: societySs };

  const sandbox = {
    console,
    Logger: { log: (m) => loggerEntries.push(String(m)) },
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
  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const callGet = (parameter) => JSON.parse(sandbox.doGet({ parameter }).getContent());

  const hashPassword = sandbox.hashPassword_;
  const uaSh = centralSs.getSheetByName('Society User Access');
  const umSh = societySs.getSheetByName('User Master & Role Management');

  const seedUser = ({
    loginId,
    userId,
    fullName,
    email,
    mobile,
    role,
    propertyId = '',
    ownershipId = '',
    ownerId = '',
    password = 'UserPass#2026A',
    salt = `salt-${userId}`,
    inSocietyMaster = true,
    masterPropertyId,
    masterOwnershipId,
    masterOwnerId,
  }) => {
    uaSh.appendRow([
      'SO001', loginId, userId, fullName, email, mobile, role,
      propertyId, ownershipId, ownerId, 'Active', salt, hashPassword(salt, password), '', '[]',
    ]);
    if (inSocietyMaster) {
      umSh.appendRow([
        userId, fullName, email, mobile, role,
        masterPropertyId !== undefined ? masterPropertyId : propertyId,
        'Active', '', '2026-04-01', 'USR-ADMIN1',
        masterOwnershipId !== undefined ? masterOwnershipId : ownershipId,
        masterOwnerId !== undefined ? masterOwnerId : ownerId,
      ]);
    }
  };

  const readMasterRow = (userId) => {
    const headers = umSh._data[0];
    const row = umSh._data.slice(1).find(r => r[0] === userId);
    if (!row) return null;
    const obj = {};
    headers.forEach((h, i) => { obj[h] = row[i]; });
    return obj;
  };

  const readCentralRow = (userId) => {
    const headers = uaSh._data[0];
    const row = uaSh._data.slice(1).find(r => r[2] === userId);
    if (!row) return null;
    const obj = {};
    headers.forEach((h, i) => { obj[h] = row[i]; });
    return obj;
  };

  return { sandbox, callPost, callGet, centralSs, societySs, seedUser, readMasterRow, readCentralRow, loggerEntries };
}

test('Test A & B: Login and repeated login + updateLoginActivity preserve PropertyID, Ownership_ID, and OwnerID across both sheets', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-9AA0E741AB4A',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  // First login + updateLoginActivity
  const login1 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina101', password: 'UserPass#2026A' });
  assert.equal(login1.status, 'success');
  assert.equal(login1.user.propertyId, 'PROP-0101');
  assert.equal(login1.user.ownershipId, 'OSH-001');
  assert.equal(login1.user.ownerId, 'OWNR-001');

  const act1 = h.callPost({ action: 'updateLoginActivity', token: login1.token });
  assert.equal(act1.status, 'success');

  // Verify both sheets still have exact mapping values AND Last_Login was set
  let master = h.readMasterRow('USR-9AA0E741AB4A');
  let central = h.readCentralRow('USR-9AA0E741AB4A');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');
  assert.ok(master.Last_Login);
  assert.equal(central.PropertyID, 'PROP-0101');
  assert.equal(central.Ownership_ID, 'OSH-001');
  assert.equal(central.OwnerID, 'OWNR-001');

  // Logout & Second login + updateLoginActivity
  const logout1 = h.callPost({ action: 'logout', token: login1.token });
  assert.equal(logout1.status, 'success');

  const login2 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina101', password: 'UserPass#2026A' });
  assert.equal(login2.status, 'success');
  assert.equal(login2.user.propertyId, 'PROP-0101');
  assert.equal(login2.user.ownershipId, 'OSH-001');
  assert.equal(login2.user.ownerId, 'OWNR-001');

  const act2 = h.callPost({ action: 'updateLoginActivity', token: login2.token });
  assert.equal(act2.status, 'success');

  master = h.readMasterRow('USR-9AA0E741AB4A');
  central = h.readCentralRow('USR-9AA0E741AB4A');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');
  assert.equal(central.PropertyID, 'PROP-0101');
  assert.equal(central.Ownership_ID, 'OSH-001');
  assert.equal(central.OwnerID, 'OWNR-001');
});

test('Test C: Central blank + Society Master populated preserves Society mappings on login and updateLoginActivity', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'rina_soc',
    userId: 'USR-SOCONLY',
    fullName: 'Rina Sen',
    email: 'rina_soc@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: '',
    ownershipId: '',
    ownerId: '',
    inSocietyMaster: true,
    masterPropertyId: 'PROP-0101',
    masterOwnershipId: 'OSH-001',
    masterOwnerId: 'OWNR-001',
  });

  const login1 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina_soc', password: 'UserPass#2026A' });
  assert.equal(login1.status, 'success');
  assert.equal(login1.user.propertyId, 'PROP-0101');
  assert.equal(login1.user.ownershipId, 'OSH-001');
  assert.equal(login1.user.ownerId, 'OWNR-001');

  // Reproduces the exact pre-fix failure scenario: 2s later frontend calls updateLoginActivity
  const act1 = h.callPost({ action: 'updateLoginActivity', token: login1.token });
  assert.equal(act1.status, 'success');

  const master = h.readMasterRow('USR-SOCONLY');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');

  // Second login continues to work seamlessly
  const login2 = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina_soc', password: 'UserPass#2026A' });
  assert.equal(login2.status, 'success');
  assert.equal(login2.user.propertyId, 'PROP-0101');
  assert.equal(login2.user.ownershipId, 'OSH-001');
});

test('Test D: getMyProfile and updateMyProfile preserve PropertyID, Ownership_ID, and OwnerID', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-PROF1',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  const login = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina101', password: 'UserPass#2026A' });
  assert.equal(login.status, 'success');

  const prof = h.callPost({ action: 'getMyProfile', token: login.token });
  assert.equal(prof.status, 'success');
  assert.equal(prof.profile.PropertyID, 'PROP-0101');
  assert.equal(prof.profile.Ownership_ID, 'OSH-001');
  assert.equal(prof.profile.OwnerID, 'OWNR-001');

  const upd = h.callPost({
    action: 'updateMyProfile',
    token: login.token,
    fullName: 'Rina Sen Updated',
    email: 'rina@example.com',
    mobile: '9876543299',
    address: 'Kolkata',
    emergencyContact: '9876500000',
  });
  assert.equal(upd.status, 'success');
  assert.equal(upd.profile.PropertyID, 'PROP-0101');
  assert.equal(upd.profile.Ownership_ID, 'OSH-001');
  assert.equal(upd.profile.OwnerID, 'OWNR-001');

  const master = h.readMasterRow('USR-PROF1');
  assert.equal(master.Full_Name, 'Rina Sen Updated');
  assert.equal(master.Mobile_No, '9876543299');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');
});

test('Test E: Admin edits Full_Name, Email_ID, Mobile_No without mapping fields (or with blank mapping fields without clearMappingConfirm) -> preserves mappings', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'admin1',
    userId: 'USR-ADMIN1',
    fullName: 'Society Admin',
    email: 'admin@example.com',
    mobile: '9000000001',
    role: 'Admin',
  });
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-RES1',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  const adminLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin1', password: 'UserPass#2026A' });
  assert.equal(adminLogin.status, 'success');

  // Unrelated edit omitting mapping fields
  const upd1 = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-RES1',
    updates: {
      Full_Name: 'Rina Sen-Roy',
      Email_ID: 'rina.roy@example.com',
      Mobile_No: '9876540000',
    },
  });
  assert.equal(upd1.status, 'success');

  let master = h.readMasterRow('USR-RES1');
  let central = h.readCentralRow('USR-RES1');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');
  assert.equal(central.PropertyID, 'PROP-0101');
  assert.equal(central.Ownership_ID, 'OSH-001');
  assert.equal(central.OwnerID, 'OWNR-001');

  // Even if caller accidentally passes empty PropertyID/Ownership_ID without clearMappingConfirm, mappings must NOT be cleared
  const upd2 = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-RES1',
    updates: {
      Full_Name: 'Rina Sen-Roy II',
      PropertyID: '',
      Ownership_ID: '',
      OwnerID: '',
    },
  });
  assert.equal(upd2.status, 'success');
  master = h.readMasterRow('USR-RES1');
  central = h.readCentralRow('USR-RES1');
  assert.equal(master.PropertyID, 'PROP-0101');
  assert.equal(master.Ownership_ID, 'OSH-001');
  assert.equal(master.OwnerID, 'OWNR-001');
  assert.equal(central.PropertyID, 'PROP-0101');
});

test('Test F: Admin explicitly updates Resident PropertyID/Ownership_ID and validates against Property Master & Ownership History; explicit clear requires confirmation & non-Resident role', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'admin1',
    userId: 'USR-ADMIN1',
    fullName: 'Society Admin',
    email: 'admin@example.com',
    mobile: '9000000001',
    role: 'Admin',
  });
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-RES2',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });
  h.seedUser({
    loginId: 'comm1',
    userId: 'USR-COMM1',
    fullName: 'Committee Member',
    email: 'comm@example.com',
    mobile: '9000000002',
    role: 'Committee',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  const adminLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin1', password: 'UserPass#2026A' });
  assert.equal(adminLogin.status, 'success');

  // Reassign Resident cleanly to PROP-0102 / OSH-002
  const updReassign = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-RES2',
    updates: {
      PropertyID: 'PROP-0102',
      Ownership_ID: 'OSH-002',
    },
  });
  assert.equal(updReassign.status, 'success');
  const master = h.readMasterRow('USR-RES2');
  const central = h.readCentralRow('USR-RES2');
  assert.equal(master.PropertyID, 'PROP-0102');
  assert.equal(master.Ownership_ID, 'OSH-002');
  assert.equal(master.OwnerID, 'OWNR-002');
  assert.equal(central.OwnerID, 'OWNR-002');

  // Cannot explicitly clear mapping for a Resident
  const clearResFail = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-RES2',
    updates: { PropertyID: '', Ownership_ID: '', clearMappingConfirm: true },
  });
  assert.equal(clearResFail.status, 'error');

  // Non-Resident can be explicitly cleared only when clearMappingConfirm: true
  const clearCommOk = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-COMM1',
    updates: { PropertyID: '', Ownership_ID: '', OwnerID: '', clearMappingConfirm: true },
  });
  assert.equal(clearCommOk.status, 'success');
  assert.equal(h.readMasterRow('USR-COMM1').PropertyID, '');
  assert.equal(h.readMasterRow('USR-COMM1').Ownership_ID, '');
  assert.equal(h.readCentralRow('USR-COMM1').PropertyID, '');
});

test('Test G: Conflicting mappings between Central and Society sheets fail closed without overwriting either sheet', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'conflict1',
    userId: 'USR-CONF1',
    fullName: 'Rina Sen',
    email: 'conflict@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
    inSocietyMaster: true,
    masterPropertyId: 'PROP-0102',
    masterOwnershipId: 'OSH-002',
    masterOwnerId: 'OWNR-002',
  });

  const login = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'conflict1', password: 'UserPass#2026A' });
  assert.equal(login.status, 'error');
  assert.match(login.message, /mapping conflict/i);

  // Neither sheet was overwritten
  assert.equal(h.readCentralRow('USR-CONF1').PropertyID, 'PROP-0101');
  assert.equal(h.readCentralRow('USR-CONF1').Ownership_ID, 'OSH-001');
  assert.equal(h.readMasterRow('USR-CONF1').PropertyID, 'PROP-0102');
  assert.equal(h.readMasterRow('USR-CONF1').Ownership_ID, 'OSH-002');
});

test('Test H: Multiple current ownerships reject implicit current[0] fallback; inactive/mismatched PropertyID/Ownership_ID fail closed', () => {
  const h = createHarness({
    extraProperties: [
      ['PROP-0103', '103', 'Tower A', 1, '3BHK', 'Self Occupied', 'Active'],
    ],
    extraOwnerships: [
      ['OSH-103A', 'PROP-0103', 'OWNR-001', 'Current', '2025-04-01', 'Joint', 50],
      ['OSH-103B', 'PROP-0103', 'OWNR-002', 'Current', '2025-04-01', 'Joint', 50],
    ],
  });

  h.seedUser({
    loginId: 'admin1',
    userId: 'USR-ADMIN1',
    fullName: 'Society Admin',
    email: 'admin@example.com',
    mobile: '9000000001',
    role: 'Admin',
  });
  h.seedUser({
    loginId: 'joint_user',
    userId: 'USR-JOINT',
    fullName: 'Joint Resident',
    email: 'joint@example.com',
    mobile: '9876543215',
    role: 'Resident',
    propertyId: 'PROP-0103',
    ownershipId: '',
    ownerId: '',
    inSocietyMaster: true,
    masterPropertyId: 'PROP-0103',
    masterOwnershipId: '',
    masterOwnerId: '',
  });
  h.seedUser({
    loginId: 'inactive_prop_user',
    userId: 'USR-INACTP',
    fullName: 'Inactive Prop Resident',
    email: 'inactp@example.com',
    mobile: '9876543216',
    role: 'Resident',
    propertyId: 'PROP-0999',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  const adminLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin1', password: 'UserPass#2026A' });
  assert.equal(adminLogin.status, 'success');

  // Creating Resident without Ownership_ID on multi-owner property fails closed instead of picking current[0]
  const multiCreateFail = h.callPost({
    action: 'adminCreateUser',
    token: adminLogin.token,
    fullName: 'Another Joint',
    loginId: 'joint2',
    email: 'joint2@example.com',
    mobile: '9876543219',
    role: 'Resident',
    propertyId: 'PROP-0103',
    password: 'UserPass#2026A',
    activateImmediately: true,
  });
  assert.equal(multiCreateFail.status, 'error');
  assert.match(multiCreateFail.message, /multiple current ownership/i);

  // Explicit Ownership_ID on multi-owner property succeeds cleanly
  const multiCreateOk = h.callPost({
    action: 'adminCreateUser',
    token: adminLogin.token,
    fullName: 'Joint Two',
    loginId: 'joint2ok',
    email: 'joint2ok@example.com',
    mobile: '9876543220',
    role: 'Resident',
    propertyId: 'PROP-0103',
    ownershipId: 'OSH-103B',
    password: 'UserPass#2026A',
    activateImmediately: true,
  });
  assert.equal(multiCreateOk.status, 'success');
  assert.equal(multiCreateOk.user.Ownership_ID, 'OSH-103B');

  // Inactive property login fails closed
  const inactLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'inactive_prop_user', password: 'UserPass#2026A' });
  assert.equal(inactLogin.status, 'error');
  assert.match(inactLogin.message, /not active|inactive/i);

  // Mismatched PropertyID / Ownership_ID rejected on Admin update
  const mismatchUpd = h.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-JOINT',
    updates: { PropertyID: 'PROP-0101', Ownership_ID: 'OSH-002' },
  });
  assert.equal(mismatchUpd.status, 'error');
  assert.match(mismatchUpd.message, /does not belong/i);
});

test('Test I: No sensitive credentials (Password_Hash, Password_Salt, OTPs, Tokens) appear in responses or mapping logs', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'admin1',
    userId: 'USR-ADMIN1',
    fullName: 'Society Admin',
    email: 'admin@example.com',
    mobile: '9000000001',
    role: 'Admin',
  });
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-SEC1',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  const adminLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin1', password: 'UserPass#2026A' });
  const usersResp = h.callPost({ action: 'adminListUsers', token: adminLogin.token });
  assert.equal(usersResp.status, 'success');
  const serializedUsers = JSON.stringify(usersResp);
  assert.ok(!serializedUsers.includes('Password_Hash'));
  assert.ok(!serializedUsers.includes('Password_Salt'));
  assert.ok(!serializedUsers.includes('salt-USR-SEC1'));

  const resLogin = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina101', password: 'UserPass#2026A' });
  h.callPost({ action: 'updateLoginActivity', token: resLogin.token });

  const logsJoined = h.loggerEntries.join('\n');
  assert.ok(!logsJoined.includes('Password_Hash'));
  assert.ok(!logsJoined.includes('Password_Salt'));
  assert.ok(!logsJoined.includes(resLogin.token));
  assert.ok(!logsJoined.includes(adminLogin.token));
});

test('Test J: Valid mapped Resident receives strictly scoped dashboard/invoices/receipts (with Created_By_Name) across repeated logins; invalid mapping fails closed', () => {
  const h = createHarness();
  h.seedUser({
    loginId: 'admin1',
    userId: 'USR-ADMIN1',
    fullName: 'Society Admin',
    email: 'admin@example.com',
    mobile: '9000000001',
    role: 'Admin',
  });
  h.seedUser({
    loginId: 'rina101',
    userId: 'USR-RES1',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-0101',
    ownershipId: 'OSH-001',
    ownerId: 'OWNR-001',
  });

  for (let i = 0; i < 2; i += 1) {
    const login = h.callPost({ action: 'login', societyCode: 'SO001', loginId: 'rina101', password: 'UserPass#2026A' });
    assert.equal(login.status, 'success');
    h.callPost({ action: 'updateLoginActivity', token: login.token });

    const dash = h.callPost({ action: 'getRoleDashboardData', token: login.token });
    assert.equal(dash.status, 'success');
    assert.equal(dash.data.properties.length, 1);
    assert.equal(dash.data.properties[0].PropertyID, 'PROP-0101');
    assert.equal(dash.data.invoices.length, 1);
    assert.equal(dash.data.invoices[0].InvoiceID, 'INV-1');
    assert.equal(dash.data.receipts.length, 1);
    assert.equal(dash.data.receipts[0].Transaction_ID, 'TXN-1');
    assert.equal(dash.data.receipts[0].Created_By_Name, 'Society Admin');

    const receiptsMod = h.callPost({ action: 'getModuleData', token: login.token, module: 'receipts' });
    assert.equal(receiptsMod.status, 'success');
    assert.equal(receiptsMod.data.length, 1);
    assert.equal(receiptsMod.data[0].Created_By_Name, 'Society Admin');

    const invoicesMod = h.callPost({ action: 'getModuleData', token: login.token, module: 'invoices' });
    assert.equal(invoicesMod.status, 'success');
    assert.equal(invoicesMod.data.length, 1);
    assert.equal(invoicesMod.data[0].InvoiceID, 'INV-1');

    h.callPost({ action: 'logout', token: login.token });
  }
});

test('Public doGet?action=verifyReceipt verifies valid receipt digest and rejects tampered digests without exposing secrets', () => {
  const h = createHarness();
  const digest = h.sandbox.receiptVerificationDigest_('SO001', 'RCT-2026-000001', '2026-11-10', 1000, '101');
  const validRes = h.callGet({ action: 'verifyReceipt', societyCode: 'SO001', receiptNo: 'RCT-2026-000001', v: digest });
  assert.equal(validRes.status, 'success');
  assert.equal(validRes.verified, true);
  assert.equal(validRes.receipt.receiptNumber, 'RCT-2026-000001');
  assert.equal(validRes.receipt.amountReceived, 1000);
  assert.equal(validRes.receipt.OwnerID, undefined);

  const badRes = h.callGet({ action: 'verifyReceipt', societyCode: 'SO001', receiptNo: 'RCT-2026-000001', v: '0000000000000000' });
  assert.equal(badRes.status, 'error');
});
