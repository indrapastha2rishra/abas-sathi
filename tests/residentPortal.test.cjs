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

function createResidentHarness({ rolePermissionRows, societyUserMasterRows, userRowOverride, extraNotices, extraOwnerships, extraProperties, extraInvoices, financialYearRows, clearInvoicesAndReceipts, skipLogin } = {}) {
  const cacheMap = new Map();
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-RES';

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
      ...(extraProperties || []),
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name', 'Email_ID', 'Mobile_No'],
      ['OWNR-1', 'Rina Sen', 'rina@example.com', '9876543210'],
      ['OWNR-2', 'Amit Das', 'amit@example.com', '9876543211'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date', 'Ownership_Type', 'Ownership_Share', 'Deed_No', 'Municipality_Assessee_No', 'Municipality_Holding_No', 'Khatian', 'JL_No', 'Remarks', 'Owner_Document'],
      ['OWN-101', 'PROP-101', 'OWNR-1', 'Current', '2025-04-01', 'Sole', 100, 'DEED-101', 'ASS-101', 'HLD-101', 'KH-1', 'JL-1', 'Initial', ''],
      ['OWN-101-OLD', 'PROP-101', 'OWNR-2', 'Transferred', '2020-04-01', 'Purchased', 100, 'DEED-OLD', '', '', '', '', '', ''],
      ['OWN-102', 'PROP-102', 'OWNR-2', 'Current', '2025-04-01', 'Sole', 100, 'DEED-102', '', '', '', '', '', ''],
      ...(extraOwnerships || []),
    ],
    'Tenant Master': [
      ['Tenant_ID', 'PropertyID', 'Ownership_ID', 'Tenant_Name', 'Status'],
      ['TEN-101', 'PROP-101', 'OWN-101', 'Suman Paul', 'Active'],
      ['TEN-102', 'PROP-102', 'OWN-102', 'Kiran Roy', 'Active'],
    ],
    'Property Utility Details': [
      ['Utility_ID', 'PropertyID', 'Utility_Type', 'Consumer_ID', 'Meter_No', 'Status'],
      ['UT-101', 'PROP-101', 'WBSEDCL Electricity', 'CID-101', 'M-101', 'Active'],
      ['UT-102', 'PROP-102', 'WBSEDCL Electricity', 'CID-102', 'M-102', 'Active'],
    ],
    'Invoice_Register': clearInvoicesAndReceipts
      ? [['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Billing_Date', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status']]
      : [
          ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Billing_Date', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
          ['INV-1', 'INV-001', ' prop-101 ', ' own-101 ', 'OWNR-1', '2026-11-01', 2500, 0, 2500, 'Unpaid'],
          ['INV-OLD', 'INV-OLD', 'PROP-101', 'OWN-101-OLD', 'OWNR-2', '2026-11-01', 999, 0, 999, 'Unpaid'],
          ['INV-2', 'INV-002', 'PROP-102', 'OWN-102', 'OWNR-2', '2026-11-01', 3000, 0, 3000, 'Unpaid'],
          ...(extraInvoices || []),
        ],
    'Fund Inflow Register': clearInvoicesAndReceipts
      ? [['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Flat_No', 'Owner_Name', 'Received_Amount', 'Received_Mode', 'Received_Reference', 'Bank_Account', 'Unallocated_Amount', 'Remarks', 'File_Reference', 'Created_By', 'Created_At', 'Receipt_Status']]
      : [
          ['Transaction_ID', 'Receipt_Number', 'Date_Of_Received', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Flat_No', 'Owner_Name', 'Received_Amount', 'Received_Mode', 'Received_Reference', 'Bank_Account', 'Unallocated_Amount', 'Remarks', 'File_Reference', 'Created_By', 'Created_At', 'Receipt_Status'],
          ['TXN-1', 'RCT-1', '2026-04-05', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 2000, 'UPI', 'UPI-111', 'BA-1', 500, 'Apr bill', '', 'USR-ADM1', '2026-04-05', 'Confirmed'],
          ['TXN-2', 'RCT-2', '2026-04-06', 'PROP-102', 'OWN-102', 'OWNR-2', '102', 'Amit Das', 3000, 'NEFT', 'NEFT-222', 'BA-1', 0, 'Apr bill', '', 'USR-ADM1', '2026-04-06', 'Confirmed'],
        ],
    'Bill Wise Details': clearInvoicesAndReceipts
      ? [['Allocation_ID', 'Transaction_ID', 'InvoiceID', 'PropertyID', 'Ownership_ID', 'Allocated_Amount']]
      : [
          ['Allocation_ID', 'Transaction_ID', 'InvoiceID', 'PropertyID', 'Ownership_ID', 'Allocated_Amount'],
          ['ALL-1', 'TXN-1', 'INV-1', 'PROP-101', 'OWN-101', 1500],
          ['ALL-2', 'TXN-2', 'INV-2', 'PROP-102', 'OWN-102', 3000],
        ],
    'Activity Request Register': [
      ['Request_ID', 'Request_Number', 'PropertyID', 'Ownership_ID', 'Requested_By', 'Subject', 'Request_Status'],
      ['REQ-1', 'REQ-001', 'PROP-101', 'OWN-101', 'USR-RES1', 'Leakage check', 'Pending'],
      ['REQ-LEGACY', 'REQ-002', 'PROP-101', '', 'USR-ADM1', 'Common lobby bulb', 'In Progress'],
      ['REQ-OTHER', 'REQ-003', 'PROP-102', 'OWN-102', 'USR-RES2', 'Private 102', 'Pending'],
    ],
    'Notice Master': [
      ['Notice_ID', 'Notice_Title', 'Notice_Status', 'Visibility', 'Publish_Date', 'Expiry_Date', 'Attachment', 'Selected_Properties'],
      ['NOT-ALL', 'AGM Schedule', 'Published', 'All', '2026-04-01', '2099-12-31', 'FILE-NOTICE-ALL', ''],
      ['NOT-RES', 'Residents Circular', 'Active', 'All Residents', '2026-04-02', '', '', ''],
      ['NOT-COMM', 'Committee Confidential', 'Published', 'Committee Only', '2026-04-03', '', 'FILE-NOTICE-COMM', ''],
      ...(extraNotices || []),
    ],
    'Gallery Master': [
      ['Gallery_ID', 'Event_Name', 'Status', 'Visibility', 'Photo_File_Reference'],
      ['GAL-1', 'Durga Puja', 'Active', 'Residents Only', 'FILE-GAL-1'],
      ['GAL-COMM', 'Committee Meet', 'Active', 'Committee', 'FILE-GAL-COMM'],
    ],
    'Gallery_Photos': [
      ['Photo_ID', 'Gallery_ID', 'Photo_File_Reference', 'Status'],
      ['PH-1', ' gal-1 ', 'FILE-GAL-PH1', 'Active'],
      ['PH-2', 'GAL-COMM', 'FILE-GAL-COMM', 'Active'],
    ],
    '_File Registry': [
      ['File_ID', 'File_Name', 'Mime_Type', 'Category', 'PropertyID', 'OwnerID', 'Uploaded_By', 'Related_Module', 'Related_Record_ID'],
      ['FILE-NOTICE-ALL', 'agm.pdf', 'application/pdf', 'Notice Attachment', '', '', 'USR-ADM1', 'notices', 'NOT-ALL'],
      ['FILE-NOTICE-COMM', 'secret.pdf', 'application/pdf', 'Notice Attachment', '', '', 'USR-ADM1', 'notices', 'NOT-COMM'],
      ['FILE-GAL-PH1', 'puja.png', 'image/png', 'Gallery Photo', '', '', 'USR-ADM1', 'gallery', 'GAL-1'],
      ['FILE-OTHER-PROP', 'other.pdf', 'application/pdf', 'Payment Proof', 'PROP-102', 'OWNR-2', 'USR-RES2', 'receipts', 'TXN-2'],
    ],
    'Expense Register': [['Expense_ID', 'Expense_Status', 'Payment_Amount', 'Payment_Date']],
    'Bank Account Master': [['BankAccount_ID', 'Account_Name', 'Opening_Balance']],
    'Preventive Maintenance Master': [['Maintenance_ID', 'Maintenance_Status']],
    'Financial Year Master': financialYearRows || [
      ['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current'],
      ['FY-2025-26', '2025-26', '2025-04-01', '2026-03-31', false],
      ['FY-2026-27', '2026-27', '2026-04-01', '2027-03-31', true],
    ],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID']],
    'Role_Permission': rolePermissionRows || [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks'],
      ['RP1', 'Resident', 'Dashboard', true, false, false, false, false, ''],
      ['RP2', 'Resident', 'My Flat', true, false, false, false, false, ''],
      ['RP3', 'Resident', 'My Bills', true, false, false, false, false, ''],
      ['RP4', 'Resident', 'Pay Now', true, true, false, false, false, ''],
      ['RP5', 'Resident', 'Payment History', true, false, false, false, false, ''],
      ['RP6', 'Resident', 'Activity Requests', true, true, false, false, false, ''],
      ['RP7', 'Resident', 'Notices & Gallery', true, false, false, false, false, ''],
      ['RP8', 'Resident', 'Resident Portal', true, false, false, false, false, ''],
    ],
    ...(societyUserMasterRows ? { 'User Master & Role Management': societyUserMasterRows } : {}),
  };

  const centralSs = makeSpreadsheet(centralId, centralSheets);
  const societySs = makeSpreadsheet(societyDbId, societySheets);
  const dbMap = { [centralId]: centralSs, [societyDbId]: societySs };

  const fakeBlob = (fileId) => ({
    getBytes: () => Array.from(Buffer.from('FILE:' + fileId)),
    getContentType: () => (fileId.endsWith('PH1') ? 'image/png' : 'application/pdf'),
    getName: () => fileId + '.dat',
  });

  const sandbox = {
    console,
    Logger: { log: () => {} },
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
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE', ANYONE: 'ANYONE' },
      Permission: { NONE: 'NONE' },
      getFolderById: () => {
        const subFolder = {
          getId: () => 'SUB-FOLDER-SO001',
          getSharingAccess: () => 'PRIVATE',
          createFile: (blob) => {
            const fid = 'DRV-UPLOAD-' + crypto.randomUUID().slice(0, 8);
            return {
              getId: () => fid,
              getName: () => blob.getName(),
              setSharing: () => {},
              setTrashed: () => {},
            };
          },
        };
        return {
          getSharingAccess: () => 'PRIVATE',
          getFoldersByName: () => ({ hasNext: () => true, next: () => subFolder }),
          createFolder: () => subFolder,
        };
      },
      getFileById: (fileId) => ({
        getBlob: () => fakeBlob(fileId),
        getName: () => fileId + '.dat',
        getMimeType: () => (fileId.endsWith('PH1') ? 'image/png' : 'application/pdf'),
        getSharingAccess: () => 'PRIVATE',
        getParents: () => {
          let yielded = false;
          return {
            hasNext: () => !yielded,
            next: () => {
              yielded = true;
              return {
                getName: () => 'Society_SO001',
                getParents: () => ({ hasNext: () => false, next: () => null }),
              };
            },
          };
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
      newBlob: (bytes, mimeType, fileName) => ({
        getBytes: () => bytes,
        getContentType: () => mimeType,
        getName: () => fileName,
      }),
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
    },
  };

  vm.runInNewContext(codeSource, sandbox, { timeout: 5000 });
  const hashPassword = sandbox.hashPassword_;
  const usersSheet = centralSs.getSheetByName('Society User Access');
  const salt = 'res-salt-1';
  const baseUser = {
    societyCode: 'SO001',
    loginId: 'res101',
    userId: 'USR-RES1',
    fullName: 'Rina Sen',
    email: 'rina@example.com',
    mobile: '9876543210',
    role: 'Resident',
    propertyId: 'PROP-101',
    ownershipId: 'OWN-101',
    ownerId: 'OWNR-1',
    accountStatus: 'Active',
    ...(userRowOverride || {}),
  };
  usersSheet.appendRow([
    baseUser.societyCode,
    baseUser.loginId,
    baseUser.userId,
    baseUser.fullName,
    baseUser.email,
    baseUser.mobile,
    baseUser.role,
    baseUser.propertyId,
    baseUser.ownershipId,
    baseUser.ownerId,
    baseUser.accountStatus,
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
  const login = skipLogin ? null : callPost({ action: 'login', societyCode: 'SO001', loginId: baseUser.loginId, password: 'ResPass#2026A' });
  if (!skipLogin) assert.equal(login.status, 'success');
  return { sandbox, callPost, token: login?.token || '', login, centralSs, societySs };
}

test('Resident getRoleDashboardData loads all Resident Portal modules with strict PropertyID + Ownership_ID scoping and Resident permission aliases', () => {
  const harness = createResidentHarness();
  const dash = harness.callPost({ action: 'getRoleDashboardData', token: harness.token });
  assert.equal(dash.status, 'success');
  assert.equal(dash.data.properties.length, 1);
  assert.equal(dash.data.properties[0].PropertyID, 'PROP-101');
  assert.equal(dash.data.owners.length, 1);
  assert.equal(dash.data.owners[0].Owner_Name, 'Rina Sen');
  assert.equal(dash.data.tenants.length, 1);
  assert.equal(dash.data.propertyUtilityDetails.length, 1);
  assert.equal(dash.data.propertyUtilityDetails[0].Meter_No, 'M-101');
  // Strict ownership isolation: INV-1 matches (' prop-101 ', ' own-101 '), INV-OLD & INV-2 excluded
  assert.deepEqual(dash.data.invoices.map(i => i.InvoiceID), ['INV-1']);
  assert.deepEqual(dash.data.receipts.map(r => r.Transaction_ID), ['TXN-1']);
  assert.deepEqual(dash.data.billWiseDetails.map(a => a.Allocation_ID), ['ALL-1']);
  // Activity requests: PROP-101 with OWN-101 or blank ownership allowed, PROP-102 blocked
  assert.deepEqual(dash.data.activityRequests.map(r => r.Request_ID), ['REQ-1', 'REQ-LEGACY']);
  // Notices & Gallery: committee-only filtered out
  assert.deepEqual(dash.data.notices.map(n => n.Notice_ID), ['NOT-ALL', 'NOT-RES']);
  assert.deepEqual(dash.data.gallery.map(g => g.Gallery_ID), ['GAL-1']);
  assert.deepEqual(dash.data.galleryPhotos.map(p => p.Photo_ID), ['PH-1']);
});

test('Resident getModuleData respects Resident Role_Permission aliases and enforces default-deny when missing', () => {
  const deniedHarness = createResidentHarness({
    rolePermissionRows: [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks'],
      ['RP1', 'Resident', 'Dashboard', true, false, false, false, false, ''],
      ['RP2', 'Resident', 'My Flat', false, false, false, false, false, 'Denied'],
      ['RP3', 'Resident', 'My Bills', false, false, false, false, false, 'Denied'],
    ],
  });
  const deniedFlat = deniedHarness.callPost({ action: 'getModuleData', token: deniedHarness.token, module: 'propertyUtilityDetails' });
  assert.equal(deniedFlat.status, 'error');
  assert.match(deniedFlat.message, /Permission denied/);

  const deniedBills = deniedHarness.callPost({ action: 'getModuleData', token: deniedHarness.token, module: 'invoices' });
  assert.equal(deniedBills.status, 'error');

  const allowedHarness = createResidentHarness();
  const utilRes = allowedHarness.callPost({ action: 'getModuleData', token: allowedHarness.token, module: 'propertyUtilityDetails' });
  assert.equal(utilRes.status, 'success');
  assert.equal(utilRes.data.length, 1);
  const billRes = allowedHarness.callPost({ action: 'getModuleData', token: allowedHarness.token, module: 'invoices' });
  assert.equal(billRes.status, 'success');
  assert.deepEqual(billRes.data.map(i => i.InvoiceID), ['INV-1']);
});

test('Resident getPrivateFile allows active resident-visible notices/gallery and blocks committee/other-flat files', () => {
  const harness = createResidentHarness();

  const noticeFile = harness.callPost({ action: 'getPrivateFile', token: harness.token, fileId: 'FILE-NOTICE-ALL' });
  assert.equal(noticeFile.status, 'success');
  assert.ok(noticeFile.data.base64);

  const galleryPhoto = harness.callPost({ action: 'getPrivateFile', token: harness.token, fileId: 'FILE-GAL-PH1' });
  assert.equal(galleryPhoto.status, 'success');
  assert.equal(galleryPhoto.data.mimeType, 'image/png');

  const commNoticeFile = harness.callPost({ action: 'getPrivateFile', token: harness.token, fileId: 'FILE-NOTICE-COMM' });
  assert.equal(commNoticeFile.status, 'error');

  const otherFlatFile = harness.callPost({ action: 'getPrivateFile', token: harness.token, fileId: 'FILE-OTHER-PROP', propertyId: 'PROP-102' });
  assert.equal(otherFlatFile.status, 'error');
});

test('Resident submitPayment bumps dashboard cache version immediately so new payment is returned right away', () => {
  const harness = createResidentHarness();
  const dashBefore = harness.callPost({ action: 'getRoleDashboardData', token: harness.token });
  assert.equal(dashBefore.data.receipts.length, 1);

  const submitted = harness.callPost({
    action: 'submitPayment',
    token: harness.token,
    requestId: 'req-submit-pay-0001',
    propertyId: 'PROP-101',
    ownershipId: 'OWN-101',
    ownerId: 'OWNR-1',
    amount: 1000,
    mode: 'UPI',
    reference: 'UPI-999111',
    remarks: 'May payment',
  });
  assert.equal(submitted.status, 'success');

  const dashAfter = harness.callPost({ action: 'getRoleDashboardData', token: harness.token });
  assert.equal(dashAfter.status, 'success');
  assert.equal(dashAfter.data.receipts.length, 2);
});

test('Resident mapping enriches blank PropertyID/Ownership_ID from society User Master & Role Management and Admin updates sync back', () => {
  const harness = createResidentHarness({
    userRowOverride: { propertyId: '', ownershipId: '', ownerId: '' },
    societyUserMasterRows: [
      ['UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role', 'PropertyID', 'Ownership_ID', 'Account_Status', 'Last_Login', 'Created_By', 'Created_At'],
      ['USR-RES1', 'Rina Sen', 'rina@example.com', '9876543210', 'Resident', 'PROP-101', 'OWN-101', 'Active', '', 'USR-ADM1', '2026-04-01'],
    ],
  });

  assert.equal(harness.login.user.propertyId, 'PROP-101');
  assert.equal(harness.login.user.ownershipId, 'OWN-101');

  const dash = harness.callPost({ action: 'getRoleDashboardData', token: harness.token });
  assert.equal(dash.status, 'success');
  assert.equal(dash.data.properties[0].PropertyID, 'PROP-101');
  assert.deepEqual(dash.data.invoices.map((i) => i.InvoiceID), ['INV-1']);

  const adminLogin = harness.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' });
  assert.equal(adminLogin.status, 'success');
  const updated = harness.callPost({
    action: 'adminUpdateUser',
    token: adminLogin.token,
    userId: 'USR-RES1',
    updates: {
      Full_Name: 'Rina Sen Updated',
      PropertyID: 'PROP-102',
      Ownership_ID: 'OWN-102',
    },
  });
  assert.equal(updated.status, 'success');
  const umRows = harness.societySs.getSheetByName('User Master & Role Management')._data;
  assert.equal(umRows[1][1], 'Rina Sen Updated');
  assert.equal(umRows[1][5], 'PROP-102');
  assert.equal(umRows[1][6], 'OWN-102');
});

test('Resident missing PropertyID or missing Ownership_ID returns explicit validation errors instead of blank data', () => {
  const noPropHarness = createResidentHarness({
    userRowOverride: { propertyId: '', ownershipId: '', ownerId: '' },
  });
  const noPropDash = noPropHarness.callPost({ action: 'getRoleDashboardData', token: noPropHarness.token });
  assert.equal(noPropDash.status, 'error');
  assert.equal(noPropDash.message, 'Your PropertyID is not assigned.');

  const noOwnHarness = createResidentHarness({
    userRowOverride: { propertyId: 'PROP-101', ownershipId: '', ownerId: '' },
  });
  const noOwnDash = noOwnHarness.callPost({ action: 'getRoleDashboardData', token: noOwnHarness.token });
  assert.equal(noOwnDash.status, 'error');
  assert.equal(noOwnDash.message, 'Your Ownership_ID is not assigned.');
});

test('Inactive Resident cannot login or access protected Resident endpoints', () => {
  const harness = createResidentHarness({
    userRowOverride: { accountStatus: 'Inactive' },
    skipLogin: true,
  });
  const loginRes = harness.callPost({ action: 'login', societyCode: 'SO001', loginId: 'res101', password: 'ResPass#2026A' });
  assert.equal(loginRes.status, 'error');
  assert.equal(loginRes.code, 'AUTH_ERROR');
  assert.equal(loginRes.message, 'Your account is inactive.');
});

test('Resident backend blocks cross-flat spoofing on getModuleData, activityRequests createRecord, and submitPayment', () => {
  const harness = createResidentHarness();

  const probe = harness.callPost({
    action: 'getModuleData',
    token: harness.token,
    module: 'invoices',
    propertyId: 'PROP-102',
  });
  assert.equal(probe.status, 'error');

  const spoofReq = harness.callPost({
    action: 'createRecord',
    token: harness.token,
    module: 'activityRequests',
    record: { PropertyID: 'PROP-102', Ownership_ID: 'OWN-102', Subject: 'Spoof attempt' },
  });
  assert.equal(spoofReq.status, 'error');

  const spoofPay = harness.callPost({
    action: 'submitPayment',
    token: harness.token,
    requestId: 'req-spoof-1',
    propertyId: 'PROP-102',
    ownershipId: 'OWN-102',
    amount: 500,
    mode: 'UPI',
    reference: 'SPOOF-1',
  });
  assert.equal(spoofPay.status, 'error');
});

test('Resident Notice filtering honors Selected_Properties, Notice_Status, and Expiry_Date, and zero-bills flat succeeds cleanly', () => {
  const harness = createResidentHarness({
    clearInvoicesAndReceipts: true,
    extraNotices: [
      ['NOT-101', 'Water Cut Tower A 101', 'Published', 'Selected Properties', '2026-04-05', '2099-12-31', '', 'PROP-101'],
      ['NOT-102', 'Flat 102 Only', 'Published', 'Selected Properties', '2026-04-05', '2099-12-31', '', 'PROP-102'],
      ['NOT-DRAFT', 'Unpublished Draft', 'Draft', 'All Residents', '2026-04-05', '2099-12-31', '', ''],
      ['NOT-EXPIRED', 'Old Notice', 'Published', 'All Residents', '2020-01-01', '2020-01-31', '', ''],
    ],
  });
  const dash = harness.callPost({ action: 'getRoleDashboardData', token: harness.token });
  assert.equal(dash.status, 'success');
  assert.deepEqual(dash.data.invoices, []);
  assert.deepEqual(dash.data.receipts, []);
  assert.deepEqual(dash.data.notices.map((n) => n.Notice_ID), ['NOT-ALL', 'NOT-RES', 'NOT-101']);
});

test('Resident can update allowlisted Ownership Title & Municipal Records and cannot mutate protected fields or other flats', () => {
  const harness = createResidentHarness();

  const updateRes = harness.callPost({
    action: 'updateRecord',
    token: harness.token,
    requestId: 'req-own-upd-1',
    module: 'ownershipHistory',
    recordId: 'OWN-101',
    record: {
      Ownership_Type: 'Joint',
      Deed_No: 'DEED-2026-99',
      Municipality_Assessee_No: 'ASS-999',
      Municipality_Holding_No: 'HLD-999',
      Khatian: 'KH-55',
      JL_No: 'JL-12',
      Remarks: 'Updated by owner',
      // Attempt to tamper with protected fields (must be stripped)
      Ownership_Share: 50,
      Ownership_Status: 'Transferred',
      PropertyID: 'PROP-102',
      OwnerID: 'OWNR-2',
    },
  });
  assert.equal(updateRes.status, 'success', updateRes.message);
  assert.equal(updateRes.data.record.Ownership_Type, 'Joint');
  assert.equal(updateRes.data.record.Deed_No, 'DEED-2026-99');
  assert.equal(updateRes.data.record.Municipality_Assessee_No, 'ASS-999');
  assert.equal(updateRes.data.record.Municipality_Holding_No, 'HLD-999');
  assert.equal(updateRes.data.record.Khatian, 'KH-55');
  assert.equal(updateRes.data.record.JL_No, 'JL-12');
  assert.equal(updateRes.data.record.Remarks, 'Updated by owner');
  // Protected fields preserved
  assert.equal(updateRes.data.record.Ownership_Share, 100);
  assert.equal(updateRes.data.record.Ownership_Status, 'Current');
  assert.equal(updateRes.data.record.PropertyID, 'PROP-101');
  assert.equal(updateRes.data.record.OwnerID, 'OWNR-1');

  // Invalid Ownership_Type rejected
  const badType = harness.callPost({
    action: 'updateRecord',
    token: harness.token,
    requestId: 'req-own-upd-2',
    module: 'ownershipHistory',
    recordId: 'OWN-101',
    record: { Ownership_Type: 'InvalidType' },
  });
  assert.equal(badType.status, 'error');

  // Cannot update transferred/inactive ownership on same flat or another flat's ownership
  const oldOwn = harness.callPost({
    action: 'updateRecord',
    token: harness.token,
    requestId: 'req-own-upd-3',
    module: 'ownershipHistory',
    recordId: 'OWN-101-OLD',
    record: { Deed_No: 'TAMPER' },
  });
  assert.equal(oldOwn.status, 'error');

  const otherFlatOwn = harness.callPost({
    action: 'updateRecord',
    token: harness.token,
    requestId: 'req-own-upd-4',
    module: 'ownershipHistory',
    recordId: 'OWN-102',
    record: { Deed_No: 'TAMPER' },
  });
  assert.equal(otherFlatOwn.status, 'error');

  // Cannot create or cancel ownershipHistory records as Resident
  const createRes = harness.callPost({
    action: 'createRecord',
    token: harness.token,
    requestId: 'req-own-create-1',
    module: 'ownershipHistory',
    record: { Ownership_ID: 'OWN-NEW', PropertyID: 'PROP-101' },
  });
  assert.equal(createRes.status, 'error');
});

test('Resident can upload Ownership Document only for their active Ownership_ID', () => {
  const harness = createResidentHarness();
  const samplePdfBase64 = Buffer.from('%PDF-1.4 test deed').toString('base64');

  const okUpload = harness.callPost({
    action: 'uploadPrivateFile',
    token: harness.token,
    requestId: 'req-own-doc-upload-001',
    operationId: 'req-own-doc-upload-001',
    fileName: 'title-deed.pdf',
    mimeType: 'application/pdf',
    base64: samplePdfBase64,
    category: 'Ownership Document',
    propertyId: 'PROP-101',
    ownerId: 'OWNR-1',
    relatedModule: 'ownershipHistory',
    relatedRecordId: 'OWN-101',
  });
  assert.equal(okUpload.status, 'success', okUpload.message);
  assert.equal(okUpload.data.linked, true);
  assert.ok(okUpload.data.fileId);

  const ownRows = harness.societySs.getSheetByName('Ownership History')._data;
  assert.equal(ownRows[1][13], okUpload.data.fileId);

  const crossFlatUpload = harness.callPost({
    action: 'uploadPrivateFile',
    token: harness.token,
    requestId: 'req-own-doc-upload-002',
    operationId: 'req-own-doc-upload-002',
    fileName: 'tamper.pdf',
    mimeType: 'application/pdf',
    base64: samplePdfBase64,
    category: 'Ownership Document',
    propertyId: 'PROP-102',
    ownerId: 'OWNR-2',
    relatedModule: 'ownershipHistory',
    relatedRecordId: 'OWN-102',
  });
  assert.equal(crossFlatUpload.status, 'error');
});

test('Resident getModuleData supports financialYears and FY+Month filtered invoices scoped strictly to Resident', () => {
  const harness = createResidentHarness({
    extraInvoices: [
      ['INV-OCT', 'INV-OCT-2026', 'PROP-101', 'OWN-101', 'OWNR-1', '2026-10-05', 2200, 0, 2200, 'Unpaid'],
      ['INV-FY25-NOV', 'INV-NOV-2025', 'PROP-101', 'OWN-101', 'OWNR-1', '2025-11-05', 1800, 1800, 0, 'Paid'],
      ['INV-OTHER-OCT', 'INV-102-OCT', 'PROP-102', 'OWN-102', 'OWNR-2', '2026-10-05', 3000, 0, 3000, 'Unpaid'],
    ],
  });

  const fyRes = harness.callPost({ action: 'getModuleData', token: harness.token, module: 'financialYears' });
  assert.equal(fyRes.status, 'success');
  assert.deepEqual(fyRes.data.map((f) => f.FY_ID), ['FY-2025-26', 'FY-2026-27']);

  // Default Nov 2026 in FY-2026-27
  const nov2026 = harness.callPost({
    action: 'getModuleData',
    token: harness.token,
    module: 'invoices',
    fyId: 'FY-2026-27',
    month: 11,
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
  });
  assert.equal(nov2026.status, 'success');
  assert.deepEqual(nov2026.data.map((i) => i.InvoiceID), ['INV-1']);

  // Oct 2026 in FY-2026-27 (PROP-102 OCT excluded)
  const oct2026 = harness.callPost({
    action: 'getModuleData',
    token: harness.token,
    module: 'invoices',
    fyId: 'FY-2026-27',
    month: 10,
    fromDate: '2026-04-01',
    toDate: '2027-03-31',
  });
  assert.equal(oct2026.status, 'success');
  assert.deepEqual(oct2026.data.map((i) => i.InvoiceID), ['INV-OCT']);

  // Nov 2025 in FY-2025-26: Resident getModuleData is restricted to Active FY only and must return []
  const nov2025 = harness.callPost({
    action: 'getModuleData',
    token: harness.token,
    module: 'invoices',
    fyId: 'FY-2025-26',
    month: 11,
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });
  assert.equal(nov2025.status, 'success');
  assert.deepEqual(nov2025.data, []);

  // Resident getModuleData for receipts in prior FY must also return []
  const recPriorFy = harness.callPost({
    action: 'getModuleData',
    token: harness.token,
    module: 'receipts',
    fyId: 'FY-2025-26',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });
  assert.equal(recPriorFy.status, 'success');
  assert.deepEqual(recPriorFy.data, []);
});

test('Resident wrong Ownership_ID or wrong OwnerID fails closed at login and on active sessions', () => {
  const wrongOwnLogin = createResidentHarness({
    userRowOverride: { propertyId: 'PROP-101', ownershipId: 'OWN-WRONG-999', ownerId: 'OWNR-1' },
    skipLogin: true,
  });
  const badOwnLoginRes = wrongOwnLogin.callPost({ action: 'login', societyCode: 'SO001', loginId: 'res101', password: 'ResPass#2026A' });
  assert.equal(badOwnLoginRes.status, 'error');

  const wrongOwnerLogin = createResidentHarness({
    userRowOverride: { propertyId: 'PROP-101', ownershipId: 'OWN-101', ownerId: 'OWNR-WRONG-999' },
    skipLogin: true,
  });
  const badOwnerLoginRes = wrongOwnerLogin.callPost({ action: 'login', societyCode: 'SO001', loginId: 'res101', password: 'ResPass#2026A' });
  assert.equal(badOwnerLoginRes.status, 'error');

  // Even for an already-logged-in session, if Ownership History becomes transferred/mismatched or OwnerID mismatches, data endpoints fail closed.
  const activeHarness = createResidentHarness();
  const ownSh = activeHarness.societySs.getSheetByName('Ownership History');
  ownSh._data[1][2] = 'OWNR-OTHER'; // OwnerID changed on active ownership row -> session.ownerId mismatches
  const wrongOwnerDash = activeHarness.callPost({ action: 'getRoleDashboardData', token: activeHarness.token, refresh: true });
  assert.equal(wrongOwnerDash.status, 'error');
  assert.match(wrongOwnerDash.message, /OwnerID does not match/i);

  const wrongOwnerRec = activeHarness.callPost({ action: 'getModuleData', token: activeHarness.token, module: 'receipts', refresh: true });
  assert.equal(wrongOwnerRec.status, 'error');
  assert.match(wrongOwnerRec.message, /OwnerID does not match/i);

  ownSh._data[1][3] = 'Transferred'; // Ownership becomes inactive
  ownSh._data[1][2] = 'OWNR-1';
  const inactiveOwnDash = activeHarness.callPost({ action: 'getRoleDashboardData', token: activeHarness.token, refresh: true });
  assert.equal(inactiveOwnDash.status, 'error');
  assert.match(inactiveOwnDash.message, /ownership mapping not found or inactive/i);
});

test('Resident with Fund Inflow permission can load resident_history modules (receipts, billWiseDetails, properties, owners, ownershipHistory, financialYears)', () => {
  const fundInflowOnlyHarness = createResidentHarness({
    rolePermissionRows: [
      ['Permission_ID', 'Role', 'Module_Name', 'Can_View', 'Can_Create', 'Can_Edit', 'Can_Delete', 'Can_Approve', 'Remarks'],
      ['RP1', 'Resident', 'Fund Inflow', true, false, false, false, false, ''],
    ],
  });
  for (const mod of ['receipts', 'billWiseDetails', 'properties', 'owners', 'ownershipHistory', 'invoices', 'financialYears']) {
    const res = fundInflowOnlyHarness.callPost({ action: 'getModuleData', token: fundInflowOnlyHarness.token, module: mod });
    assert.equal(res.status, 'success', `Expected ${mod} to succeed under Fund Inflow permission, got: ${res.message}`);
  }
});

test('getModuleData surfaces explicit missing column error when Fund Inflow Register lacks Transaction_ID', () => {
  const harness = createResidentHarness();
  const inflowSheet = harness.societySs.getSheetByName('Fund Inflow Register');
  inflowSheet._data[0][0] = 'Bad_Txn_Col';
  const res = harness.callPost({ action: 'getModuleData', token: harness.token, module: 'receipts' });
  assert.equal(res.status, 'error');
  assert.match(res.message, /Required column\(s\) missing in Fund Inflow Register: Transaction_ID/);
});

test('Resident Active FY filtering restricts invoices/receipts to Active FY while preserving exact previous FY unpaid & FIFO benchmark (5000 + 3000 - 2000 = 6000) and staff full-FY access', () => {
  const harness = createResidentHarness({ clearInvoicesAndReceipts: true });
  const invSh = harness.societySs.getSheetByName('Invoice_Register');
  const recSh = harness.societySs.getSheetByName('Fund Inflow Register');
  const allocSh = harness.societySs.getSheetByName('Bill Wise Details');

  // Previous FY (FY-2025-26):
  // - Paid invoice (must be excluded from Active FY My Bill AND zero outstanding)
  invSh.appendRow(['INV-25-PAID', 'INV-2025-001', 'PROP-101', 'OWN-101', 'OWNR-1', '2025-08-01', 1500, 1500, 0, 'Paid']);
  // - Cancelled invoice (must be excluded from Active FY AND excluded from outstanding)
  invSh.appendRow(['INV-25-CANC', 'INV-2025-002', 'PROP-101', 'OWN-101', 'OWNR-1', '2025-09-01', 900, 0, 900, 'Cancelled']);
  // - Unpaid invoice ₹5,000 from previous FY
  invSh.appendRow(['INV-25-DUE', 'INV-2025-003', 'PROP-101', 'OWN-101', 'OWNR-1', '2026-02-01', 5000, 0, 5000, 'Unpaid']);
  // - Other flat prior FY unpaid invoice (strict isolation check)
  invSh.appendRow(['INV-25-OTHER', 'INV-2025-999', 'PROP-102', 'OWN-102', 'OWNR-2', '2026-02-01', 8000, 0, 8000, 'Unpaid']);

  // Previous FY Confirmed payment paying INV-25-PAID (must NOT appear in Resident Payment History / My Receipts)
  recSh.appendRow(['TXN-25-PAID', 'RCT-2025-001', '2025-08-10', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 1500, 'UPI', 'UPI-25-1', 'BA-1', 0, 'Prev FY paid', '', 'USR-ADM1', '2025-08-10', 'Confirmed']);
  allocSh.appendRow(['ALL-25-PAID', 'TXN-25-PAID', 'INV-25-PAID', 'PROP-101', 'OWN-101', 1500]);

  // Active FY (FY-2026-27):
  // - Current FY invoice ₹3,000
  invSh.appendRow(['INV-26-CUR', 'INV-2026-001', 'PROP-101', 'OWN-101', 'OWNR-1', '2026-05-01', 3000, 0, 3000, 'Unpaid']);
  // - Current FY payment ₹2,000 allocated FIFO to INV-25-DUE (prior FY unpaid bill)
  recSh.appendRow(['TXN-26-FIFO', 'RCT-2026-001', '2026-05-10', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 2000, 'NEFT', 'NEFT-26-1', 'BA-1', 0, 'FIFO payment', '', 'USR-ADM1', '2026-05-10', 'Confirmed']);
  allocSh.appendRow(['ALL-26-FIFO', 'TXN-26-FIFO', 'INV-25-DUE', 'PROP-101', 'OWN-101', 2000]);
  // - Current FY Confirmed receipt with ZERO allocation and full unallocated advance ₹500
  recSh.appendRow(['TXN-26-ADV', 'RCT-2026-002', '2026-06-05', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 500, 'UPI', 'UPI-26-2', 'BA-1', 500, 'Advance only', '', 'USR-ADM1', '2026-06-05', 'Confirmed']);

  const dash = harness.callPost({ action: 'getRoleDashboardData', token: harness.token, refresh: true });
  assert.equal(dash.status, 'success');
  assert.equal(dash.activeFinancialYear.fyId, 'FY-2026-27');

  // Active FY only in My Bill & Payment History
  assert.deepEqual(dash.data.invoices.map((i) => i.InvoiceID), ['INV-26-CUR']);
  assert.deepEqual(dash.data.receipts.map((r) => r.Transaction_ID).sort(), ['TXN-26-ADV', 'TXN-26-FIFO']);
  // Cross-FY Transaction_ID link stays intact in billWiseDetails so receipt PDF & bill details work
  assert.deepEqual(dash.data.billWiseDetails.map((a) => a.Transaction_ID), ['TXN-26-FIFO']);

  // Benchmark Outstanding: 5000 (Prev FY) + 3000 (Current FY) - 2000 (FIFO allocation) = 6000
  assert.equal(dash.summary.outstandingMaintenance, 6000);
  assert.equal(dash.residentFinancialSummary.totalOutstanding, 6000);
  assert.equal(dash.residentFinancialSummary.previousFyOutstanding, 3000);
  assert.equal(dash.residentFinancialSummary.currentFyOutstanding, 3000);
  assert.equal(dash.residentFinancialSummary.previousFyUnpaidCount, 1);
  assert.equal(dash.residentFinancialSummary.unpaidPreviousFyInvoices.length, 1);
  assert.equal(dash.residentFinancialSummary.unpaidPreviousFyInvoices[0].InvoiceID, 'INV-25-DUE');
  assert.equal(dash.residentFinancialSummary.unpaidPreviousFyInvoices[0].Calculated_Outstanding, 3000);

  // Dashboard summary endpoint matches exact 6000 figure
  const sumRes = harness.callPost({ action: 'getDashboardSummary', token: harness.token, refresh: true });
  assert.equal(sumRes.status, 'success');
  assert.equal(sumRes.summary.outstandingMaintenance, 6000);
  assert.equal(sumRes.residentFinancialSummary.totalOutstanding, 6000);

  // Resident getModuleData only exposes Active FY invoices & receipts (including zero-allocation confirmed advance receipt)
  const modInv = harness.callPost({ action: 'getModuleData', token: harness.token, module: 'invoices', refresh: true });
  assert.deepEqual(modInv.data.map((i) => i.InvoiceID), ['INV-26-CUR']);
  const modRec = harness.callPost({ action: 'getModuleData', token: harness.token, module: 'receipts', refresh: true });
  assert.deepEqual(modRec.data.map((r) => r.Transaction_ID).sort(), ['TXN-26-ADV', 'TXN-26-FIFO']);

  // Staff (Admin) still sees ALL FY invoices & receipts unchanged
  const admLogin = harness.callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' });
  assert.equal(admLogin.status, 'success');
  const admInv = harness.callPost({ action: 'getModuleData', token: admLogin.token, module: 'invoices', refresh: true });
  assert.ok(admInv.data.some((i) => i.InvoiceID === 'INV-25-PAID'));
  assert.ok(admInv.data.some((i) => i.InvoiceID === 'INV-25-DUE'));
  assert.ok(admInv.data.some((i) => i.InvoiceID === 'INV-26-CUR'));
  const admRec = harness.callPost({ action: 'getModuleData', token: admLogin.token, module: 'receipts', refresh: true });
  assert.ok(admRec.data.some((r) => r.Transaction_ID === 'TXN-25-PAID'));
  assert.ok(admRec.data.some((r) => r.Transaction_ID === 'TXN-26-FIFO'));
});

test('Active Financial Year resolves dynamically from Financial Year Master without hardcoding FY 2026-27', () => {
  const harness = createResidentHarness({
    clearInvoicesAndReceipts: true,
    financialYearRows: [
      ['FY_ID', 'FY_Name', 'Start_Date', 'End_Date', 'Is_Current'],
      ['FY-2026-27', '2026-27', '2026-04-01', '2027-03-31', false],
      ['FY-2027-28', '2027-28', '2027-04-01', '2028-03-31', true],
    ],
  });
  const invSh = harness.societySs.getSheetByName('Invoice_Register');
  const recSh = harness.societySs.getSheetByName('Fund Inflow Register');
  const allocSh = harness.societySs.getSheetByName('Bill Wise Details');

  // Prior FY-2026-27 partial bill (4000 billed, 1500 allocated via Bill Wise Details = 2500 outstanding) + prior receipt
  invSh.appendRow(['INV-26-PART', 'INV-2026-100', 'PROP-101', 'OWN-101', 'OWNR-1', '2027-01-15', 4000, 1500, 2500, 'Partially Paid']);
  recSh.appendRow(['TXN-26-OLD', 'RCT-2026-100', '2027-01-20', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 1500, 'UPI', 'UPI-26-100', 'BA-1', 0, 'Prior FY partial', '', 'USR-ADM1', '2027-01-20', 'Confirmed']);
  allocSh.appendRow(['ALL-26-OLD', 'TXN-26-OLD', 'INV-26-PART', 'PROP-101', 'OWN-101', 1500]);

  // New Active FY-2027-28 bill + receipt
  invSh.appendRow(['INV-27-CUR', 'INV-2027-001', 'PROP-101', 'OWN-101', 'OWNR-1', '2027-04-05', 3000, 0, 3000, 'Unpaid']);
  recSh.appendRow(['TXN-27-CUR', 'RCT-2027-001', '2027-04-12', 'PROP-101', 'OWN-101', 'OWNR-1', '101', 'Rina Sen', 1000, 'UPI', 'UPI-27-001', 'BA-1', 1000, 'Active FY unallocated', '', 'USR-ADM1', '2027-04-12', 'Confirmed']);

  const dash = harness.callPost({ action: 'getRoleDashboardData', token: harness.token, refresh: true });
  assert.equal(dash.status, 'success');
  assert.equal(dash.activeFinancialYear.fyId, 'FY-2027-28');
  assert.deepEqual(dash.data.invoices.map((i) => i.InvoiceID), ['INV-27-CUR']);
  assert.deepEqual(dash.data.receipts.map((r) => r.Transaction_ID), ['TXN-27-CUR']);
  assert.equal(dash.residentFinancialSummary.previousFyOutstanding, 2500);
  assert.equal(dash.residentFinancialSummary.currentFyOutstanding, 3000);
  assert.equal(dash.residentFinancialSummary.totalOutstanding, 5500);
});


