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
        getDisplayValues: () =>
          readBlock().map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : String(v ?? '')))),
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

function createHarness(options = {}) {
  const flatCount = options.flatCount || 22;
  const cacheMap = new Map();
  const centralId = '1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470';
  const societyDbId = 'SOC-DB-ADV-INV';

  const centralSheets = {
    'Society Master': [
      ['Society_Code', 'Society_Status', 'Database_ID', 'Society_Name', 'Society_Address'],
      ['SO001', 'Active', societyDbId, 'Indraprastha Apartments', 'Rishra, Hooghly'],
    ],
    'Society User Access': [
      [
        'Society_Code',
        'Login_ID',
        'UserID',
        'Full_Name',
        'Email_ID',
        'Mobile_No',
        'Role',
        'PropertyID',
        'Ownership_ID',
        'OwnerID',
        'Account_Status',
        'Password_Salt',
        'Password_Hash',
        'Last_Login',
        'KYC_Documents',
      ],
    ],
  };

  const propRows = [
    [
      'PropertyID',
      'Flat_No',
      'Block_Tower',
      'Floor_No',
      'Property_Type',
      'Occupancy_Status',
      'Carpet_Area',
      'Allocated_Common_Area',
      'Structural_Area',
      'Super_Built_up_Area',
      'Property_Status',
    ],
  ];
  const ownerRows = [['OwnerID', 'Owner_Name', 'Email_ID', 'Mobile_No', 'Owner_Status']];
  const ownershipRows = [
    ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Status', 'Ownership_Start_Date', 'Ownership_End_Date'],
  ];

  for (let i = 1; i <= flatCount; i++) {
    const pid = `PROP-${String(i).padStart(3, '0')}`;
    const flatNo = `${Math.floor((i - 1) / 4) + 1}0${((i - 1) % 4) + 1}`;
    const block = i <= 12 ? 'Tower A' : 'Tower B';
    const ownId = `OWNR-${String(i).padStart(3, '0')}`;
    const oshId = `OSH-${String(i).padStart(3, '0')}`;
    // PROP-021 is Inactive; PROP-022 has zero Super_Built_up_Area for partial failure testing
    const status = i === 21 ? 'Inactive' : 'Active';
    const sba = i === 22 ? 0 : 1000 + i * 25;
    propRows.push([pid, flatNo, block, Math.floor((i - 1) / 4) + 1, '3BHK', 'Self Occupied', 800, 120, 920, sba, status]);
    ownerRows.push([
      ownId,
      `Owner ${i}`,
      `owner${i}@example.com`,
      i === 3 ? '' : `98300${String(10000 + i)}`,
      'Active',
    ]);
    if (i === 1) {
      // Property 1 had a prior owner (Transferred) and a current owner
      ownershipRows.push(['OSH-001-PREV', pid, 'OWNR-999', 'Transferred', '2022-01-01', '2026-03-31']);
      ownershipRows.push([oshId, pid, ownId, 'Current', '2026-04-01', '']);
      ownerRows.push(['OWNR-999', 'Former Owner 1', 'former1@example.com', '9830000999', 'Active']);
    } else {
      ownershipRows.push([oshId, pid, ownId, 'Current', '2025-04-01', '']);
    }
  }

  const invoiceHeaders = [
    'InvoiceID',
    'Invoice_Number',
    'Billing_Date',
    'Bill_Period_From',
    'Bill_Period_To',
    'Due_Date',
    'Ownership_ID',
    'PropertyID',
    'OwnerID',
    'Purpose',
    'Flat_Number',
    'Owner_Name',
    'RateID',
    'Rate_Per_SqFt_Unit',
    'Area_Basis',
    'Area_SqFt',
    'Quantity',
    'Charge_Amount',
    'Late_Fee',
    'Discount_Amount',
    'Adjustment_Amount',
    'Net_Charge_Amount',
    'Paid_Amount',
    'Outstanding_Amount',
    'Calculation_Method',
    'Unit_Of_Measure',
    'Invoice_Description',
    'File_Reference',
    'Invoice_Status',
    'Created_By',
    'Created_At',
    'Approved_By',
    'Approved_At',
    'Cancelled_At',
    'Cancelled_By',
    'Cancellation_Reason',
    'Rate_Effective_Date',
    'Remarks',
    'Electricity_Meter_Reading',
    'Electricity_Meter_Reading_Date',
  ];

  const invoiceRows = [
    invoiceHeaders,
    // Prior owner on PROP-001 had an Electricity bill closing at reading 5000 on 2026-03-31
    [
      'INV-OLD-ELEC-001',
      'INV-2026-0001',
      '2026-03-31',
      '2026-03-01',
      '2026-03-31',
      '2026-04-15',
      'OSH-001-PREV',
      'PROP-001',
      'OWNR-999',
      'Electricity',
      '101',
      'Former Owner 1',
      'RATE-ELEC',
      9,
      'None',
      100,
      100,
      900,
      0,
      0,
      0,
      900,
      900,
      0,
      'Quantity × Rate',
      'Unit',
      'Electricity Mar 2026',
      '',
      'Paid',
      'USR-ADM1',
      '2026-03-31',
      'USR-ADM1',
      '2026-03-31',
      '',
      '',
      '',
      '2025-04-01',
      '',
      5000,
      '2026-03-31',
    ],
    // Cancelled Electricity invoice on PROP-002 must be ignored when resolving previous reading
    [
      'INV-CANC-ELEC-002',
      'INV-2026-0002',
      '2026-04-30',
      '2026-04-01',
      '2026-04-30',
      '2026-05-15',
      'OSH-002',
      'PROP-002',
      'OWNR-002',
      'Electricity',
      '102',
      'Owner 2',
      'RATE-ELEC',
      9,
      'None',
      50,
      50,
      450,
      0,
      0,
      0,
      450,
      0,
      0,
      'Quantity × Rate',
      'Unit',
      'Cancelled test',
      '',
      'Cancelled',
      'USR-ADM1',
      '2026-04-30',
      'USR-ADM1',
      '2026-04-30',
      '2026-05-01',
      'USR-ADM1',
      'Wrong reading',
      '2025-04-01',
      '',
      9999,
      '2026-04-30',
    ],
  ];

  const societySheets = {
    'Property Master': propRows,
    'Owner Master': ownerRows,
    'Ownership History': ownershipRows,
    'Rate Master': [
      [
        'RateID',
        'Purpose',
        'Calculation_Method',
        'Area_Basis',
        'Rate_Per_SqFt_Unit',
        'Effective_From',
        'Effective_To',
        'Applicable_To',
        'Status',
      ],
      ['RATE-MAINT', 'Monthly Maintenance', 'Area × Rate', 'Super_Built-up_Area', 2.5, '2025-04-01', '', 'All Properties', 'Active'],
      ['RATE-ELEC', 'Electricity', 'Quantity × Rate', 'None', 9, '2025-04-01', '', 'All Properties', 'Active'],
      ['RATE-PUJA', 'Puja Fund', 'Fixed Amount', 'None', 1500, '2025-04-01', '', 'All Properties', 'Active'],
      ['RATE-INACTIVE', 'Old Maintenance', 'Area × Rate', 'Super_Built-up_Area', 1.5, '2020-04-01', '', 'All Properties', 'Inactive'],
      ['RATE-EXPIRED', 'Special Sinking Fund', 'Fixed Amount', 'None', 500, '2024-04-01', '2025-03-31', 'All Properties', 'Active'],
      ['RATE-MAPPED', 'Terrace Charge', 'Fixed Amount', 'None', 400, '2025-04-01', '', 'Mapped Properties', 'Active'],
    ],
    'Rate Property Mapping': [
      ['Mapping_ID', 'RateID', 'PropertyID', 'Effective_From', 'Effective_To', 'Status'],
      ['MAP-1', 'RATE-MAPPED', 'PROP-002', '2025-04-01', '', 'Active'],
    ],
    Invoice_Register: invoiceRows,
    'Journal Entries': [
      [
        'Journal_ID',
        'Entry_Type',
        'Reference_ID',
        'Entry_Date',
        'Account_Name',
        'Account_Type',
        'Debit',
        'Credit',
        'PropertyID',
        'Ownership_ID',
        'Narration',
        'Created_By',
        'Created_At',
      ],
    ],
    'Audit Log': [['Log_ID', 'UserID', 'Action_Type', 'Module_Name', 'Record_ID', 'Details']],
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
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: (k) => cacheMap.delete(k),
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
        Array.from(crypto.createHash('sha256').update(String(val), 'utf8').digest()).map((b) =>
          b > 127 ? b - 256 : b
        ),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10),
    },
  };

  vm.runInNewContext(codeSource, sandbox, { timeout: 5000 });
  const hashPassword = sandbox.hashPassword_;
  const usersSheet = centralSs.getSheetByName('Society User Access');
  const salt = 'adv-inv-salt';

  const seedUser = (loginId, userId, name, role, propId, oshId, ownerId, pass) => {
    usersSheet.appendRow([
      'SO001',
      loginId,
      userId,
      name,
      `${loginId}@example.com`,
      '9830011111',
      role,
      propId,
      oshId,
      ownerId,
      'Active',
      salt,
      hashPassword(salt, pass),
      '',
      '[]',
    ]);
  };

  seedUser('admin01', 'USR-ADM1', 'Society Admin', 'Admin', '', '', '', 'AdminPass#2026A');
  seedUser('acc01', 'USR-ACC1', 'Society Accountant', 'Accountant', '', '', '', 'AccPass#2026A');
  seedUser('comm01', 'USR-COM1', 'Committee Member', 'Committee', 'PROP-004', 'OSH-004', 'OWNR-004', 'ComPass#2026A');
  seedUser('res01', 'USR-RES1', 'Owner 1', 'Resident', 'PROP-001', 'OSH-001', 'OWNR-001', 'ResPass#2026A');

  const callPost = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const admToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'admin01', password: 'AdminPass#2026A' }).token;
  const accToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'acc01', password: 'AccPass#2026A' }).token;
  const commToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'comm01', password: 'ComPass#2026A' }).token;
  const resToken = callPost({ action: 'login', societyCode: 'SO001', loginId: 'res01', password: 'ResPass#2026A' }).token;

  return { callPost, admToken, accToken, commToken, resToken, societySs, sandbox };
}

test('1 & 4. Single Maintenance calculation & negative input rejection', () => {
  const { callPost, admToken } = createHarness();

  // PROP-002 has Super_Built_up_Area = 1050; rate = 2.5 => Charge = 2625
  // + Late 100 - Discount 50 + Adjustment (-25) = 2650
  const ok = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-single-maint-1',
    propertyId: 'PROP-002',
    rateId: 'RATE-MAINT',
    billingDate: '2026-05-01',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
    lateFee: 100,
    discount: 50,
    adjustment: -25,
    remarks: 'Calculation verification',
  });
  assert.equal(ok.status, 'success', ok.message);
  assert.equal(ok.data.invoice.Charge_Amount, 2625);
  assert.equal(ok.data.invoice.Net_Charge_Amount, 2650);
  assert.equal(ok.data.invoice.Purpose, 'Monthly Maintenance');

  // Negative late fee rejected
  const negLate = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-test-neg-late-001',
    propertyId: 'PROP-003',
    rateId: 'RATE-MAINT',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
    lateFee: -10,
  });
  assert.equal(negLate.status, 'error');
  assert.match(negLate.message, /non-negative/i);

  // Negative discount rejected
  const negDisc = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-test-neg-disc-001',
    propertyId: 'PROP-003',
    rateId: 'RATE-MAINT',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
    discount: -5,
  });
  assert.equal(negDisc.status, 'error');
  assert.match(negDisc.message, /non-negative/i);

  // Net invoice amount < 0 rejected
  const negNet = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-test-neg-net-001',
    propertyId: 'PROP-003',
    rateId: 'RATE-PUJA',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
    discount: 2000,
  });
  assert.equal(negNet.status, 'error');
  assert.match(negNet.message, /negative/i);
});

test('2 & 10. 20-flat batch generation succeeds sequentially, plus partial batch failure & duplicate reporting', () => {
  const { callPost, admToken, societySs } = createHarness();

  const items20 = [];
  for (let i = 1; i <= 20; i++) {
    items20.push({
      propertyId: `PROP-${String(i).padStart(3, '0')}`,
      rateId: 'RATE-MAINT',
      billingDate: '2026-06-01',
      billPeriodFrom: '2026-06-01',
      billPeriodTo: '2026-06-30',
      dueDate: '2026-06-30',
      lateFee: i === 1 ? 50 : 0,
      discount: i === 2 ? 25 : 0,
      adjustment: i === 3 ? -10 : 0,
    });
  }

  const batchRes = callPost({
    action: 'generateInvoicesBatch',
    token: admToken,
    requestId: 'op-batch-20-1',
    items: items20,
  });
  assert.equal(batchRes.status, 'success', batchRes.message);
  assert.equal(batchRes.data.summary.totalSelected, 20);
  assert.equal(batchRes.data.summary.successCount, 20);
  assert.equal(batchRes.data.summary.failedCount, 0);
  assert.equal(batchRes.data.summary.duplicateCount, 0);
  assert.equal(batchRes.data.generatedInvoices.length, 20);

  // Verify sequential formatted invoice numbers (Society/Purpose/FY/Serial)
  const invNumbers = batchRes.data.generatedInvoices.map((inv) => inv.Invoice_Number);
  assert.equal(new Set(invNumbers).size, 20);
  assert.equal(invNumbers[0], 'SO001/MNT/26-27/0001');
  assert.equal(invNumbers[19], 'SO001/MNT/26-27/0020');

  // Re-calling same opId returns cached idempotent result cleanly
  const replay = callPost({
    action: 'generateInvoicesBatch',
    token: admToken,
    requestId: 'op-batch-20-1',
    items: items20,
  });
  assert.equal(replay.status, 'success');
  assert.equal(replay.duplicate, true);
  assert.equal(replay.data.generatedInvoices.length, 20);

  // Partial batch: PROP-001 (Duplicate for June), PROP-021 (Inactive), PROP-022 (Missing Area), PROP-004 (Wait: PROP-004 also duplicate -> test Puja Fund where only PROP-005 valid + PROP-021 inactive)
  // Let's first generate Puja for PROP-004, then run batch with PROP-004 (dup), PROP-021 (inactive), PROP-005 (valid)
  const prePuja = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-test-pre-puja-001',
    propertyId: 'PROP-004',
    rateId: 'RATE-PUJA',
    billPeriodFrom: '2026-10-01',
    billPeriodTo: '2026-10-31',
    dueDate: '2026-10-20',
  });
  assert.equal(prePuja.status, 'success', prePuja.message);

  const partialBatch = callPost({
    action: 'generateInvoicesBatch',
    token: admToken,
    requestId: 'op-partial-batch-1',
    items: [
      { propertyId: 'PROP-004', rateId: 'RATE-PUJA', billPeriodFrom: '2026-10-01', billPeriodTo: '2026-10-31', dueDate: '2026-10-20' },
      { propertyId: 'PROP-021', rateId: 'RATE-PUJA', billPeriodFrom: '2026-10-01', billPeriodTo: '2026-10-31', dueDate: '2026-10-20' },
      { propertyId: 'PROP-022', rateId: 'RATE-MAINT', billPeriodFrom: '2026-10-01', billPeriodTo: '2026-10-31', dueDate: '2026-10-20' },
      { propertyId: 'PROP-005', rateId: 'RATE-PUJA', billPeriodFrom: '2026-10-01', billPeriodTo: '2026-10-31', dueDate: '2026-10-20' },
    ],
  });
  assert.equal(partialBatch.status, 'success');
  assert.equal(partialBatch.data.summary.totalSelected, 4);
  assert.equal(partialBatch.data.summary.successCount, 1);
  assert.equal(partialBatch.data.summary.duplicateCount, 1);
  assert.equal(partialBatch.data.summary.failedCount, 2);
  assert.equal(partialBatch.data.generatedInvoices[0].PropertyID, 'PROP-005');
  assert.equal(partialBatch.data.duplicates[0].propertyId, 'PROP-004');
  assert.equal(partialBatch.data.failures.length, 2);

  const journals = societySs.getSheetByName('_Journal Ledger')._data;
  assert.ok(journals.length > 40);
});

test('3. Rate Master inactive, expired, and Rate Property Mapping enforcement', () => {
  const { callPost, admToken } = createHarness();

  const inactive = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-rate-inact',
    propertyId: 'PROP-002',
    rateId: 'RATE-INACTIVE',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
  });
  assert.equal(inactive.status, 'error');

  const expired = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-rate-exp',
    propertyId: 'PROP-002',
    rateId: 'RATE-EXPIRED',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
  });
  assert.equal(expired.status, 'error');

  // PROP-003 is not in Rate Property Mapping for RATE-MAPPED
  const unmapped = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-rate-unmap',
    propertyId: 'PROP-003',
    rateId: 'RATE-MAPPED',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
  });
  assert.equal(unmapped.status, 'error');

  // PROP-002 IS mapped to RATE-MAPPED
  const mappedOk = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-rate-map-ok',
    propertyId: 'PROP-002',
    rateId: 'RATE-MAPPED',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-05-31',
  });
  assert.equal(mappedOk.status, 'success', mappedOk.message);
  assert.equal(mappedOk.data.invoice.Net_Charge_Amount, 400);
});

test('5, 6, 7, 8 & 9. Electricity meter readings, auto-fetch, ownership isolation, meter reset, and duplicate check', () => {
  const { callPost, admToken, accToken, societySs, sandbox } = createHarness();

  // Seed defaults first by calling getMyPermissions, then grant Accountant Can_Create
  callPost({ action: 'getMyPermissions', token: accToken });
  const permSheet = societySs.getSheetByName('Role_Permission');
  const permRows = permSheet._data;
  const modIdx = permRows[0].indexOf('Module_Name');
  const roleIdx = permRows[0].indexOf('Role');
  const createIdx = permRows[0].indexOf('Can_Create');
  const targetPermRow = permRows.find(
    (r, idx) => idx > 0 && r[roleIdx] === 'Accountant' && r[modIdx] === 'Maintenance & Invoices'
  );
  assert.ok(targetPermRow);
  targetPermRow[createIdx] = true;
  sandbox.clearRolePermissionCache_('SO001');

  // 7. Ownership transfer strict isolation: PROP-001's current ownership OSH-001 must NOT inherit OSH-001-PREV's reading 5000!
  const prevMap = callPost({ action: 'getElectricityPreviousReadings', token: admToken });
  assert.equal(prevMap.status, 'success');
  assert.equal(prevMap.data['PROP-001|OSH-001'], undefined);
  assert.equal(prevMap.data['PROP-001|OSH-001-PREV'].reading, 5000);
  // Cancelled invoice on PROP-002|OSH-002 must also not appear
  assert.equal(prevMap.data['PROP-002|OSH-002'], undefined);

  // Attempting to bill PROP-001|OSH-001 without manual opening reading must fail
  const missingOpening = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-no-open',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-04-01',
    billPeriodTo: '2026-04-30',
    dueDate: '2026-05-10',
    electricityMeterReading: 1200,
    electricityMeterReadingDate: '2026-04-30',
  });
  assert.equal(missingOpening.status, 'error');
  assert.match(missingOpening.message, /opening|previous meter reading/i);

  // 5. Generate first Electricity bill for PROP-001|OSH-001 with manual opening 1000 -> current 1250 = 250 units * 9 = 2250
  const elec1 = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-prop1-apr',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billingDate: '2026-04-30',
    billPeriodFrom: '2026-04-01',
    billPeriodTo: '2026-04-30',
    dueDate: '2026-05-10',
    previousMeterReading: 1000,
    electricityMeterReading: 1250,
    electricityMeterReadingDate: '2026-04-30',
  });
  assert.equal(elec1.status, 'success', elec1.message);
  assert.equal(elec1.data.invoice.Quantity, 250);
  assert.equal(elec1.data.invoice.Charge_Amount, 2250);
  assert.equal(elec1.data.invoice.Net_Charge_Amount, 2250);
  assert.equal(elec1.data.invoice.Electricity_Meter_Reading, 1250);
  assert.equal(elec1.data.invoice.Electricity_Meter_Reading_Date, '2026-04-30');

  // Verify exact Invoice_Register headers did NOT gain extra duplicate meter columns
  const headers = societySs.getSheetByName('Invoice_Register')._data[0];
  assert.equal(headers.filter((h) => /meter/i.test(String(h))).length, 2);

  // 9. Duplicate check for same period
  const elecDup = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-prop1-apr-dup',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-04-01',
    billPeriodTo: '2026-04-30',
    dueDate: '2026-05-10',
    electricityMeterReading: 1300,
    electricityMeterReadingDate: '2026-04-30',
  });
  assert.equal(elecDup.status, 'error');
  assert.match(elecDup.message, /already exists/i);

  // 6. Auto-fetch confirms PROP-001|OSH-001 now has latest reading 1250 on 2026-04-30
  const prevMap2 = callPost({ action: 'getElectricityPreviousReadings', token: admToken });
  assert.equal(prevMap2.data['PROP-001|OSH-001'].reading, 1250);
  assert.equal(prevMap2.data['PROP-001|OSH-001'].readingDate, '2026-04-30');

  // 8a. Lower Current Reading without Admin Reset blocked
  const lowerBlocked = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-lower-blocked',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-06-10',
    electricityMeterReading: 900,
    electricityMeterReadingDate: '2026-05-31',
  });
  assert.equal(lowerBlocked.status, 'error');
  assert.match(lowerBlocked.message, /lower than previous reading/i);

  // 8b. Earlier Reading Date blocked
  const dateBlocked = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-date-blocked',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-06-10',
    electricityMeterReading: 1350,
    electricityMeterReadingDate: '2026-04-15',
  });
  assert.equal(dateBlocked.status, 'error');
  assert.match(dateBlocked.message, /earlier than the previous/i);

  // 8c. Non-Admin (Accountant) blocked from Meter Reset override even with Can_Create = true
  const accResetBlocked = callPost({
    action: 'generateInvoice',
    token: accToken,
    requestId: 'op-elec-acc-reset',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-06-10',
    previousMeterReading: 0,
    electricityMeterReading: 150,
    electricityMeterReadingDate: '2026-05-31',
    meterResetApproved: true,
    meterResetReason: 'New meter installed',
  });
  assert.equal(accResetBlocked.status, 'error');
  assert.match(accResetBlocked.message, /Only Admin/i);

  // 8d. Admin Meter Reset override succeeds with reason
  const adminResetOk = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-elec-adm-reset',
    propertyId: 'PROP-001',
    rateId: 'RATE-ELEC',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    dueDate: '2026-06-10',
    previousMeterReading: 0,
    electricityMeterReading: 150,
    electricityMeterReadingDate: '2026-05-31',
    meterResetApproved: true,
    meterResetReason: 'Replaced faulty sub-meter',
  });
  assert.equal(adminResetOk.status, 'success', adminResetOk.message);
  assert.equal(adminResetOk.data.invoice.Quantity, 150);
  assert.equal(adminResetOk.data.invoice.Net_Charge_Amount, 1350);
  assert.match(adminResetOk.data.invoice.Remarks, /Replaced faulty sub-meter/);
});

test('11. Role permissions enforce Admin & granted Accountant only; Committee and Resident rejected', () => {
  const { callPost, accToken, commToken, resToken, societySs, sandbox } = createHarness();

  const resBlocked = callPost({
    action: 'generateInvoicesBatch',
    token: resToken,
    requestId: 'op-perm-res',
    items: [{ propertyId: 'PROP-001', rateId: 'RATE-PUJA', billPeriodFrom: '2026-05-01', billPeriodTo: '2026-05-31', dueDate: '2026-05-31' }],
  });
  assert.equal(resBlocked.status, 'error');

  const commBlocked = callPost({
    action: 'generateInvoicesBatch',
    token: commToken,
    requestId: 'op-perm-comm',
    items: [{ propertyId: 'PROP-001', rateId: 'RATE-PUJA', billPeriodFrom: '2026-05-01', billPeriodTo: '2026-05-31', dueDate: '2026-05-31' }],
  });
  assert.equal(commBlocked.status, 'error');

  // By default Accountant has Can_Create = false for Maintenance & Invoices
  const accDefaultBlocked = callPost({
    action: 'generateInvoicesBatch',
    token: accToken,
    requestId: 'op-perm-acc-default',
    items: [{ propertyId: 'PROP-002', rateId: 'RATE-PUJA', billPeriodFrom: '2026-05-01', billPeriodTo: '2026-05-31', dueDate: '2026-05-31' }],
  });
  assert.equal(accDefaultBlocked.status, 'error');

  // Grant Can_Create = true to Accountant -> batch succeeds
  const permRows = societySs.getSheetByName('Role_Permission')._data;
  const roleIdx = permRows[0].indexOf('Role');
  const modIdx = permRows[0].indexOf('Module_Name');
  const createIdx = permRows[0].indexOf('Can_Create');
  const row = permRows.find((r, i) => i > 0 && r[roleIdx] === 'Accountant' && r[modIdx] === 'Maintenance & Invoices');
  row[createIdx] = true;
  sandbox.clearRolePermissionCache_('SO001');

  const accAllowed = callPost({
    action: 'generateInvoicesBatch',
    token: accToken,
    requestId: 'op-perm-acc-ok',
    items: [{ propertyId: 'PROP-002', rateId: 'RATE-PUJA', billPeriodFrom: '2026-05-01', billPeriodTo: '2026-05-31', dueDate: '2026-05-31' }],
  });
  assert.equal(accAllowed.status, 'success', accAllowed.message);
  assert.equal(accAllowed.data.summary.successCount, 1);
});

test('12. Apps Script resolves Area_Basis "Carpet" -> Carpet_Area and "Super_Built-up" -> Super_Built-up with Area * Rate / Area x Rate', () => {
  const { callPost, admToken, societySs } = createHarness();
  const propSh = societySs.getSheetByName('Property Master');
  const propData = propSh._data;
  const sbuIdx = propData[0].indexOf('Super_Built_up_Area');
  if (sbuIdx >= 0) {
    propData[0][sbuIdx] = 'Super_Built-up';
  }

  const rateSh = societySs.getSheetByName('Rate Master');
  rateSh.appendRow([
    'RATE-CARPET',
    'Carpet Maintenance',
    'Area * Rate',
    'Carpet',
    3,
    '2026-01-01',
    '',
    'All Properties',
    'Active',
  ]);
  rateSh.appendRow([
    'RATE-SBU-SHORT',
    'SBU Maintenance',
    'Area x Rate',
    'Super_Built-up',
    2.5,
    '2026-01-01',
    '',
    'All Properties',
    'Active',
  ]);

  const res = callPost({
    action: 'generateInvoicesBatch',
    token: admToken,
    requestId: 'op-area-basis-aliases',
    items: [
      {
        propertyId: 'PROP-001',
        rateId: 'RATE-CARPET',
        billPeriodFrom: '2026-07-01',
        billPeriodTo: '2026-07-31',
        dueDate: '2026-08-10',
      },
      {
        propertyId: 'PROP-002',
        rateId: 'RATE-SBU-SHORT',
        billPeriodFrom: '2026-07-01',
        billPeriodTo: '2026-07-31',
        dueDate: '2026-08-10',
      },
    ],
  });
  assert.equal(res.status, 'success', res.message);
  assert.equal(res.data.summary.successCount, 2);

  const carpetInv = res.data.generatedInvoices[0];
  assert.equal(carpetInv.Area_Basis, 'Carpet_Area');
  assert.equal(carpetInv.Unit_Of_Measure, 'Sq.Ft.');
  assert.equal(carpetInv.Area_SqFt, 800);
  assert.equal(carpetInv.Charge_Amount, 2400);

  const sbuInv = res.data.generatedInvoices[1];
  assert.equal(sbuInv.Area_Basis, 'Super_Built-up_Area');
  assert.equal(sbuInv.Unit_Of_Measure, 'Sq.Ft.');
  assert.equal(sbuInv.Area_SqFt, 1050);
  assert.equal(sbuInv.Charge_Amount, 2625);
});

test('13. Backend invoice numbering uses Society/Purpose/BillingDateFY/Serial, isolates counters, and never reuses Cancelled serials', () => {
  const { callPost, admToken, societySs } = createHarness();

  // First Electricity bill on Billing_Date 2027-02-15 -> Indian FY 26-27 -> SO001/ELE/26-27/0001
  const elecFeb = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-fy-elec-test-1',
    propertyId: 'PROP-002',
    rateId: 'RATE-ELEC',
    billingDate: '2027-02-15',
    billPeriodFrom: '2027-02-01',
    billPeriodTo: '2027-02-28',
    dueDate: '2027-03-10',
    previousMeterReading: 100,
    electricityMeterReading: 200,
    electricityMeterReadingDate: '2027-02-15',
  });
  assert.equal(elecFeb.status, 'success', elecFeb.message);
  assert.equal(elecFeb.data.invoice.Invoice_Number, 'SO001/ELE/26-27/0001');

  // Mark SO001/ELE/26-27/0001 as Cancelled directly on sheet -> next Electricity bill in 26-27 must be 0002 (never reuse 0001)
  const invSheet = societySs.getSheetByName('Invoice_Register');
  const numIdx = invSheet._data[0].indexOf('Invoice_Number');
  const statusIdx = invSheet._data[0].indexOf('Invoice_Status');
  const createdRow = invSheet._data.find((r, idx) => idx > 0 && r[numIdx] === 'SO001/ELE/26-27/0001');
  assert.ok(createdRow);
  createdRow[statusIdx] = 'Cancelled';

  const elecFeb2 = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-fy-elec-test-2',
    propertyId: 'PROP-003',
    rateId: 'RATE-ELEC',
    billingDate: '2027-03-15',
    billPeriodFrom: '2027-03-01',
    billPeriodTo: '2027-03-31',
    dueDate: '2027-04-10',
    previousMeterReading: 100,
    electricityMeterReading: 250,
    electricityMeterReadingDate: '2027-03-15',
  });
  assert.equal(elecFeb2.status, 'success', elecFeb2.message);
  assert.equal(elecFeb2.data.invoice.Invoice_Number, 'SO001/ELE/26-27/0002');

  // April 1 2027 transitions to Indian FY 27-28 -> restarts at 0001
  const elecApr27 = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-fy-elec-test-3',
    propertyId: 'PROP-003',
    rateId: 'RATE-ELEC',
    billingDate: '2027-04-01',
    billPeriodFrom: '2027-04-01',
    billPeriodTo: '2027-04-30',
    dueDate: '2027-05-10',
    electricityMeterReading: 320,
    electricityMeterReadingDate: '2027-04-01',
  });
  assert.equal(elecApr27.status, 'success', elecApr27.message);
  assert.equal(elecApr27.data.invoice.Invoice_Number, 'SO001/ELE/27-28/0001');
});

test('14. Backend Net Amount round-off rounds >=0.50 up, <0.50 down, and adjusts Discount_Amount automatically', () => {
  const { callPost, admToken, societySs } = createHarness();
  const rateSh = societySs.getSheetByName('Rate Master');
  rateSh.appendRow([
    'RATE-FRAC-DOWN',
    'Festival Fund',
    'Fixed Amount',
    'None',
    1250.49,
    '2026-01-01',
    '',
    'All Properties',
    'Active',
  ]);
  rateSh.appendRow([
    'RATE-FRAC-UP',
    'Other Charges',
    'Fixed Amount',
    'None',
    1250.75,
    '2026-01-01',
    '',
    'All Properties',
    'Active',
  ]);

  // .49 rounds down to 1250, Discount_Amount becomes +0.49
  const downRes = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-round-down-test-1',
    propertyId: 'PROP-004',
    rateId: 'RATE-FRAC-DOWN',
    billingDate: '2026-08-01',
    billPeriodFrom: '2026-08-01',
    billPeriodTo: '2026-08-31',
    dueDate: '2026-08-15',
  });
  assert.equal(downRes.status, 'success', downRes.message);
  assert.equal(downRes.data.invoice.Invoice_Number, 'SO001/FST/26-27/0001');
  assert.equal(downRes.data.invoice.Charge_Amount, 1250.49);
  assert.equal(downRes.data.invoice.Discount_Amount, 0.49);
  assert.equal(downRes.data.invoice.Net_Charge_Amount, 1250);

  // .75 rounds up to 1251; with 0 original discount, Discount_Amount becomes -0.25
  const upRes = callPost({
    action: 'generateInvoice',
    token: admToken,
    requestId: 'op-round-up-test-1',
    propertyId: 'PROP-004',
    rateId: 'RATE-FRAC-UP',
    billingDate: '2026-08-01',
    billPeriodFrom: '2026-08-01',
    billPeriodTo: '2026-08-31',
    dueDate: '2026-08-15',
  });
  assert.equal(upRes.status, 'success', upRes.message);
  assert.equal(upRes.data.invoice.Invoice_Number, 'SO001/OTH/26-27/0001');
  assert.equal(upRes.data.invoice.Charge_Amount, 1250.75);
  assert.equal(upRes.data.invoice.Discount_Amount, -0.25);
  assert.equal(upRes.data.invoice.Net_Charge_Amount, 1251);
});

