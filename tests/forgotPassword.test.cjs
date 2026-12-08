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

function createForgotPasswordHarness({ remainingQuota = 100, mailError = null } = {}) {
  const cacheMap = new Map();
  const sentEmails = [];
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-FP';
  const otherSocietyDbId = 'SOC-DB-FP-2';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address'],
      ['SO001', 'Active', societyDbId, 'Indra Prastha-II', 'Rishra'],
      ['SO002', 'Active', otherSocietyDbId, 'Other Society', 'Kolkata'],
    ],
    'Society User Access': [
      [
        'Society_Code', 'Login_ID', 'UserID', 'Full_Name', 'Email_ID', 'Mobile_No', 'Role',
        'PropertyID', 'Ownership_ID', 'OwnerID', 'Account_Status', 'Password_Salt', 'Password_Hash',
        'Password_Changed_At', 'Last_Login', 'KYC_Documents',
      ],
      ['SO001', '101', 'USR-RES-1', 'Kartick Das', 'kartick@example.com', '9876543210', 'Resident', 'PROP-101', 'OSH-001', 'OWN-001', 'Active', '', '', '', '', '[]'],
      ['SO001', 'inactive1', 'USR-INACTIVE', 'Inactive User', 'inactive@example.com', '9876543211', 'Resident', 'PROP-102', 'OSH-002', 'OWN-002', 'Inactive', '', '', '', '', '[]'],
      ['SO002', '101', 'USR-RES-2', 'Other Resident', 'other@example.com', '9876543212', 'Resident', 'PROP-201', 'OSH-201', 'OWN-201', 'Active', '', '', '', '', '[]'],
    ],
  };

  const makeSocietyDb = (id, ownershipId) => makeSpreadsheet(id, {
    'Property Master': [
      ['PropertyID', 'Flat_No', 'Property_Status'],
      ['PROP-101', '101', 'Active'],
      ['PROP-102', '102', 'Active'],
      ['PROP-201', '201', 'Active'],
    ],
    'Owner Master': [
      ['OwnerID', 'Owner_Name'],
      ['OWN-001', 'Kartick Das'],
      ['OWN-002', 'Inactive User'],
      ['OWN-201', 'Other Resident'],
    ],
    'Ownership History': [
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status'],
      [ownershipId, id === societyDbId ? 'PROP-101' : 'PROP-201', id === societyDbId ? 'OWN-001' : 'OWN-201', 'Current'],
    ],
    'User Master & Role Management': [
      ['UserID', 'Full_Name', 'Email_ID', 'Role', 'PropertyID', 'Ownership_ID', 'Account_Status'],
      ['USR-RES-1', 'Kartick Das', 'kartick@example.com', 'Resident', 'PROP-101', 'OSH-001', 'Active'],
    ],
    'Role_Permission': [['Permission_ID', 'Role', 'Module_Name', 'Can_View']],
  });

  const centralSs = makeSpreadsheet(centralId, centralSheets);
  const societySs = makeSocietyDb(societyDbId, 'OSH-001');
  const otherSocietySs = makeSocietyDb(otherSocietyDbId, 'OSH-201');
  const dbMap = { [centralId]: centralSs, [societyDbId]: societySs, [otherSocietyDbId]: otherSocietySs };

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
    MailApp: {
      getRemainingDailyQuota: () => remainingQuota,
      sendEmail: (opts) => {
        if (mailError) throw mailError;
        sentEmails.push(opts);
      },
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

  // Seed initial valid passwords for USR-RES-1 and USR-RES-2
  const usersSheet = centralSs.getSheetByName('Society User Access');
  const setInitialPassword = (rowIndex, pwd) => {
    const salt = sandbox.randomHex_(24);
    const hash = sandbox.hashPassword_(salt, pwd);
    sandbox.setCell_(usersSheet, rowIndex, 'Password_Salt', salt);
    sandbox.setCell_(usersSheet, rowIndex, 'Password_Hash', hash);
  };
  setInitialPassword(2, 'InitialPass#2026A');
  setInitialPassword(4, 'OtherSociety#2026B');

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  return { sandbox, callPost, sentEmails, cacheMap, centralSs };
}

function extractOtp(emailObj) {
  const match = String(emailObj && emailObj.body || '').match(/\b(\d{6})\b/);
  return match ? match[1] : '';
}

test('forgotPasswordRequest uses targeted loginContext_ instead of full-sheet societyAndUsers_', () => {
  const start = codeSource.indexOf('function forgotPasswordRequest_(body)');
  const end = codeSource.indexOf('const CRUD_MODULES', start);
  const section = codeSource.slice(start, end);
  assert.doesNotMatch(section, /societyAndUsers_\(code\)/);
  assert.match(section, /loginContext_\(code,\s*loginId\)/);
});

test('Scenario 1 & 8 & 9: valid registered email resets password, clears lockout, and logs in with new password', () => {
  const { callPost, sentEmails } = createForgotPasswordHarness();

  // Trigger multiple failed logins first to simulate a locked-out user resetting password.
  for (let i = 0; i < 10; i++) {
    callPost({ action: 'login', societyCode: 'SO001', loginId: '101', password: 'WrongPassword#1' });
  }
  const lockedRes = callPost({ action: 'login', societyCode: 'SO001', loginId: '101', password: 'InitialPass#2026A' });
  assert.equal(lockedRes.status, 'error');
  assert.equal(lockedRes.code, 'RATE_LIMITED');

  const reqRes = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'so001',
    loginId: '101',
    email: 'KARTICK@EXAMPLE.COM',
  });
  assert.equal(reqRes.status, 'success');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'kartick@example.com');
  assert.equal(sentEmails[0].name, 'ABAS SATHI');
  const otp = extractOtp(sentEmails[0]);
  assert.match(otp, /^\d{6}$/);

  const verifyRes = callPost({
    action: 'forgotPasswordVerify',
    societyCode: 'SO001',
    loginId: '101',
    otp,
    newPassword: 'UpdatedPass#2026Z',
  });
  assert.equal(verifyRes.status, 'success');

  // Old password no longer works
  const oldLogin = callPost({
    action: 'login',
    societyCode: 'SO001',
    loginId: '101',
    password: 'InitialPass#2026A',
  });
  assert.equal(oldLogin.status, 'error');

  // New password works immediately and preserves tenant isolation (SO001 Resident)
  const newLogin = callPost({
    action: 'login',
    societyCode: 'SO001',
    loginId: '101',
    password: 'UpdatedPass#2026Z',
  });
  assert.equal(newLogin.status, 'success');
  assert.equal(newLogin.user.role, 'Resident');
  assert.equal(newLogin.user.userId, 'USR-RES-1');
  assert.equal(newLogin.user.propertyId, 'PROP-101');
});

test('Scenario 2: unregistered email, wrong society, and inactive user return identical non-enumerating response and send no mail', () => {
  const { callPost, sentEmails } = createForgotPasswordHarness();

  const unregistered = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'stranger@example.com',
  });
  const unknownSociety = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO999',
    loginId: '101',
    email: 'kartick@example.com',
  });
  const inactiveUser = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: 'inactive1',
    email: 'inactive@example.com',
  });

  assert.equal(unregistered.status, 'success');
  assert.equal(unknownSociety.status, 'success');
  assert.equal(inactiveUser.status, 'success');
  assert.equal(unregistered.message, unknownSociety.message);
  assert.equal(unknownSociety.message, inactiveUser.message);
  assert.equal(sentEmails.length, 0);
});

test('Scenario 3: invalid email format is rejected cleanly before hitting lookup or MailApp', () => {
  const { callPost, sentEmails } = createForgotPasswordHarness();
  const invalid = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'invalid-email-format',
  });
  assert.equal(invalid.status, 'error');
  assert.equal(invalid.code, 'VALIDATION_ERROR');
  assert.equal(sentEmails.length, 0);
});

test('Scenario 4: repeated Forgot Password requests within 60s cooldown are rate-limited', () => {
  const { callPost, sentEmails } = createForgotPasswordHarness();

  const first = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  assert.equal(first.status, 'success');
  assert.equal(sentEmails.length, 1);

  const second = callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  assert.equal(second.status, 'error');
  assert.equal(second.code, 'RATE_LIMITED');
  assert.equal(sentEmails.length, 1);
});

test('Scenario 6 & 7: expired OTP and already-used OTP are rejected cleanly with distinct safe error codes', () => {
  const { callPost, sentEmails, cacheMap } = createForgotPasswordHarness();

  callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  const otp = extractOtp(sentEmails[0]);

  // Simulate already-used OTP after a successful reset
  const firstVerify = callPost({
    action: 'forgotPasswordVerify',
    societyCode: 'SO001',
    loginId: '101',
    otp,
    newPassword: 'ResetOncePass#2026A',
  });
  assert.equal(firstVerify.status, 'success');

  const replayVerify = callPost({
    action: 'forgotPasswordVerify',
    societyCode: 'SO001',
    loginId: '101',
    otp,
    newPassword: 'ResetTwicePass#2026B',
  });
  assert.equal(replayVerify.status, 'error');
  assert.equal(replayVerify.code, 'OTP_ALREADY_USED');

  // Request another code after clearing throttle, then expire cache entry
  for (const key of Array.from(cacheMap.keys())) {
    if (key.startsWith('OTP_REQ_')) cacheMap.delete(key);
  }
  callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  const otp2 = extractOtp(sentEmails[1]);
  for (const key of Array.from(cacheMap.keys())) {
    if (key.startsWith('PWD_OTP_') && !key.startsWith('PWD_OTP_USED_')) cacheMap.delete(key);
  }

  const expiredVerify = callPost({
    action: 'forgotPasswordVerify',
    societyCode: 'SO001',
    loginId: '101',
    otp: otp2,
    newPassword: 'ExpiredTestPass#2026C',
  });
  assert.equal(expiredVerify.status, 'error');
  assert.equal(expiredVerify.code, 'OTP_EXPIRED');
});

test('Mail quota exhaustion and MailApp failure surface actionable errors and roll back cooldown on send failure', () => {
  const quotaZero = createForgotPasswordHarness({ remainingQuota: 0 });
  const quotaRes = quotaZero.callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  assert.equal(quotaRes.status, 'error');
  assert.equal(quotaRes.code, 'EMAIL_QUOTA_EXCEEDED');

  const mailDown = createForgotPasswordHarness({ mailError: new Error('Temporary SMTP failure') });
  const failRes = mailDown.callPost({
    action: 'forgotPasswordRequest',
    societyCode: 'SO001',
    loginId: '101',
    email: 'kartick@example.com',
  });
  assert.equal(failRes.status, 'error');
  assert.equal(failRes.code, 'MAIL_DELIVERY_FAILED');
  // Cooldown must be rolled back on delivery failure so user can retry immediately
  const hasThrottle = Array.from(mailDown.cacheMap.keys()).some(k => k.startsWith('OTP_REQ_'));
  assert.equal(hasThrottle, false);
});
