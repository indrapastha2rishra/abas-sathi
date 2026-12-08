const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const FUND_INFLOW_HEADERS = [
  'Transaction_ID',
  'Receipt_Number',
  'Date_Of_Received',
  'PropertyID',
  'Ownership_ID',
  'OwnerID',
  'Flat No.',
  'Owner Name',
  'Received_Amount',
  'Received_Mode',
  'Received_Reference',
  'Bank_Account',
  'Unallocated_Amount',
  'Remarks',
  'File_Reference',
  'Created_By',
  'Created_At',
  'Receipt_Status',
];

const BILL_WISE_HEADERS = [
  'Allocation_ID',
  'Transaction_ID',
  'InvoiceID',
  'PropertyID',
  'Ownership_ID',
  'OwnerID',
  'Invoice_Number',
  'Invoice_Amount',
  'Previously_Paid',
  'Outstanding_Before',
  'Allocated_Amount',
  'Outstanding_After',
  'Allocation_Date',
  'Remarks',
  'Created_By',
  'Created_At',
];

function createMockSheet(name, headers, initialRows = []) {
  const rows = [headers.slice(), ...initialRows.map((r) => r.slice())];
  const sheet = {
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
  return sheet;
}

function createSandbox() {
  const sheets = new Map();
  sheets.set(
    'Property Master',
    createMockSheet('Property Master', ['PropertyID', 'Flat_No', 'Property_Status'], [['PROP-101', 'A-101', 'Active']])
  );
  sheets.set(
    'Owner Master',
    createMockSheet('Owner Master', ['OwnerID', 'Owner_Name', 'Owner_Status'], [['OWNR-101', 'Alice Sen', 'Active']])
  );
  sheets.set(
    'Ownership History',
    createMockSheet(
      'Ownership History',
      ['Ownership_ID', 'PropertyID', 'OwnerID', 'Ownership_Start_Date', 'Ownership_Status'],
      [['OWN-101', 'PROP-101', 'OWNR-101', '2025-04-01', 'Current']]
    )
  );
  sheets.set(
    'Bank Account Master',
    createMockSheet(
      'Bank Account Master',
      ['BankAccount_ID', 'Bank_Name', 'Account_Number', 'Current_Balance', 'Status', 'Is_Default'],
      [['BANK-1', 'SBI Society A/C', '11223344', 50000, 'Active', 'TRUE']]
    )
  );
  sheets.set(
    'Invoice_Register',
    createMockSheet(
      'Invoice_Register',
      ['InvoiceID', 'Invoice_Number', 'PropertyID', 'Ownership_ID', 'OwnerID', 'Net_Charge_Amount', 'Paid_Amount', 'Outstanding_Amount', 'Invoice_Status'],
      [
        ['INV-1', 'SO001/MNT/26-27/0001', 'PROP-101', 'OWN-101', 'OWNR-101', 3000, 1000, 2000, 'Partially Paid'],
        ['INV-2', 'SO001/WTR/26-27/0001', 'PROP-101', 'OWN-101', 'OWNR-101', 1500, 0, 1500, 'Unpaid'],
      ]
    )
  );
  sheets.set(
    'Fund Inflow Register',
    createMockSheet('Fund Inflow Register', FUND_INFLOW_HEADERS, [
      [
        'TXN-OLD-1',
        'RCT-2026-000001',
        '2026-04-05',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'A-101',
        'Alice Sen',
        1000,
        'UPI',
        'UTR0001',
        'BANK-1',
        0,
        'Previous partial payment',
        '',
        'ADM-1',
        '2026-04-05T10:00:00Z',
        'Confirmed',
      ],
      [
        'TXN-PENDING-2',
        '',
        '2026-04-06',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'A-101',
        'Alice Sen',
        500,
        'UPI',
        'UTR0002',
        'BANK-1',
        500,
        'Unverified resident upload',
        '',
        'RES-1',
        '2026-04-06T10:00:00Z',
        'Pending Verification',
      ],
    ])
  );
  sheets.set(
    'Bill Wise Details',
    createMockSheet('Bill Wise Details', BILL_WISE_HEADERS, [
      [
        'ALC-OLD-1',
        'TXN-OLD-1',
        'INV-1',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'SO001/MNT/26-27/0001',
        3000,
        0,
        3000,
        1000,
        2000,
        '2026-04-05',
        'Initial part payment',
        'ADM-1',
        '2026-04-05T10:00:00Z',
      ],
      [
        'ALC-PEND-2',
        'TXN-PENDING-2',
        'INV-1',
        'PROP-101',
        'OWN-101',
        'OWNR-101',
        'SO001/MNT/26-27/0001',
        3000,
        1000,
        2000,
        500,
        1500,
        '2026-04-06',
        'Pending receipt allocation should be ignored',
        'ADM-1',
        '2026-04-06T10:00:00Z',
      ],
    ])
  );
  sheets.set(
    'Audit Log',
    createMockSheet('Audit Log', ['Log_ID', 'UserID', 'User_Name', 'Action_Type', 'Module_Name', 'Record_ID', 'Old_Value', 'New_Value', 'Action_DateTime', 'Remarks'])
  );
  sheets.set(
    'General Ledger',
    createMockSheet('General Ledger', ['Entry_ID', 'Source_Module', 'Source_ID', 'Entry_Date', 'Account_Name', 'Account_Type', 'Debit', 'Credit', 'PropertyID', 'Ownership_ID', 'Narration', 'Created_By', 'Created_At'])
  );

  const mockSs = {
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sh = createMockSheet(name, ['Operation_ID', 'Action', 'Record_ID', 'Status', 'Result_JSON', 'Created_At']);
      sheets.set(name, sh);
      return sh;
    },
  };

  const context = {
    SpreadsheetApp: {
      openById: () => mockSs,
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        releaseLock: () => {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (txt) => ({
        setMimeType: () => ({
          getContent: () => txt,
        }),
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: () => null,
        put: () => {},
        remove: () => {},
      }),
    },
    Utilities: {
      getUuid: () => 'uuid-test-1234',
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
    },
    Logger: {
      log: () => {},
    },
  };

  const source = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Code.gs'), 'utf8');
  vm.runInNewContext(source, context, { timeout: 5000 });
  // Stub helpers that touch CacheService/Config/Journal outside our test focus
  context.requirePermission_ = () => {};
  context.clearFundBalanceCache_ = () => {};
  context.bumpDashboardCacheVersion_ = () => {};
  context.postJournalEntry_ = () => {};

  return { context, sheets };
}

test('recordConfirmedPayment_ populates exact 18 Fund Inflow Register columns and 16 Bill Wise Details columns without altering sheet schemas', () => {
  const { context, sheets } = createSandbox();
  const session = {
    userId: 'ADM-001',
    fullName: 'Society Admin',
    role: 'Admin',
    societyCode: 'SO001',
    databaseId: 'DB-TEST',
  };
  const body = {
    requestId: 'REQ-RECORD-PAY-0001',
    propertyId: 'PROP-101',
    ownershipId: 'OWN-101',
    ownerId: 'OWNR-101',
    dateOfReceived: '2026-05-12',
    amount: 3200,
    mode: 'NEFT',
    reference: 'NEFT556677',
    bankAccount: 'BANK-1',
    remarks: 'Cleared May maintenance & part water',
    fileReference: 'drive-file-99',
    allocations: [
      { invoiceId: 'INV-1', amount: 2000 },
      { invoiceId: 'INV-2', amount: 1000 },
    ],
  };

  const out = JSON.parse(context.recordConfirmedPayment_(session, body).getContent());
  assert.equal(out.status, 'success');
  assert.equal(out.data.receiptNo, 'RCT-2026-27-000002');
  assert.equal(out.data.allocated, 3000);
  assert.equal(out.data.unallocated, 200);

  // Verify sheet headers were NOT modified (exact 18 & 16 columns)
  const inflowRows = sheets.get('Fund Inflow Register')._rows;
  assert.deepEqual(inflowRows[0], FUND_INFLOW_HEADERS);
  assert.equal(inflowRows.length, 4); // header + 2 seed + 1 inserted

  const savedInflow = inflowRows[3];
  const inflowObj = Object.fromEntries(FUND_INFLOW_HEADERS.map((h, i) => [h, savedInflow[i]]));
  assert.equal(inflowObj.Transaction_ID, out.data.transactionId);
  assert.equal(inflowObj.Receipt_Number, 'RCT-2026-27-000002');
  assert.equal(inflowObj.PropertyID, 'PROP-101');
  assert.equal(inflowObj.Ownership_ID, 'OWN-101');
  assert.equal(inflowObj.OwnerID, 'OWNR-101');
  assert.equal(inflowObj['Flat No.'], 'A-101');
  assert.equal(inflowObj['Owner Name'], 'Alice Sen');
  assert.equal(inflowObj.Received_Amount, 3200);
  assert.equal(inflowObj.Received_Mode, 'NEFT');
  assert.equal(inflowObj.Received_Reference, 'NEFT556677');
  assert.equal(inflowObj.Bank_Account, 'BANK-1');
  assert.equal(inflowObj.Unallocated_Amount, 200);
  assert.equal(inflowObj.Remarks, 'Cleared May maintenance & part water');
  assert.equal(inflowObj.File_Reference, 'drive-file-99');
  assert.equal(inflowObj.Created_By, 'ADM-001');
  assert.equal(inflowObj.Receipt_Status, 'Confirmed');
  assert.equal(Object.prototype.toString.call(inflowObj.Date_Of_Received), '[object Date]');
  assert.equal(inflowObj.Date_Of_Received.getFullYear(), 2026);
  assert.equal(inflowObj.Date_Of_Received.getMonth(), 4);
  assert.equal(inflowObj.Date_Of_Received.getDate(), 12);

  // Verify Bill Wise Details exact 16 columns and Previously_Paid calculation (ignoring Pending receipt!)
  const billRows = sheets.get('Bill Wise Details')._rows;
  assert.deepEqual(billRows[0], BILL_WISE_HEADERS);
  assert.equal(billRows.length, 5); // header + 2 seed + 2 new rows

  const alloc1 = Object.fromEntries(BILL_WISE_HEADERS.map((h, i) => [h, billRows[3][i]]));
  assert.equal(alloc1.Transaction_ID, out.data.transactionId);
  assert.equal(alloc1.InvoiceID, 'INV-1');
  assert.equal(alloc1.Invoice_Number, 'SO001/MNT/26-27/0001');
  assert.equal(alloc1.Invoice_Amount, 3000);
  assert.equal(alloc1.Previously_Paid, 1000); // Pending TXN-PENDING-2 ignored!
  assert.equal(alloc1.Outstanding_Before, 2000);
  assert.equal(alloc1.Allocated_Amount, 2000);
  assert.equal(alloc1.Outstanding_After, 0);
  assert.equal(alloc1.Remarks, 'Cleared May maintenance & part water');

  const alloc2 = Object.fromEntries(BILL_WISE_HEADERS.map((h, i) => [h, billRows[4][i]]));
  assert.equal(alloc2.InvoiceID, 'INV-2');
  assert.equal(alloc2.Previously_Paid, 0);
  assert.equal(alloc2.Outstanding_Before, 1500);
  assert.equal(alloc2.Allocated_Amount, 1000);
  assert.equal(alloc2.Outstanding_After, 500);

  // Verify Invoice_Register and Bank Account Master updated
  const invRows = sheets.get('Invoice_Register')._rows;
  assert.equal(invRows[1][6], 3000); // INV-1 Paid_Amount
  assert.equal(invRows[1][7], 0); // INV-1 Outstanding_Amount
  assert.equal(invRows[1][8], 'Paid');
  assert.equal(invRows[2][6], 1000); // INV-2 Paid_Amount
  assert.equal(invRows[2][7], 500); // INV-2 Outstanding_Amount
  assert.equal(invRows[2][8], 'Partially Paid');

  const bankRows = sheets.get('Bank Account Master')._rows;
  assert.equal(bankRows[1][3], 53200); // 50000 + 3200

  // Verify idempotent retry with same requestId returns duplicate without creating duplicate rows
  const retryOut = JSON.parse(context.recordConfirmedPayment_(session, body).getContent());
  assert.equal(retryOut.status, 'success');
  assert.equal(retryOut.duplicate, true);
  assert.equal(inflowRows.length, 4);
  assert.equal(billRows.length, 5);
});

test('nextReceiptNumber_ generates RCT-FY-number format such as RCT-2026-27-000049 and handles FY boundaries', () => {
  const { context, sheets } = createSandbox();
  const sh = sheets.get('Fund Inflow Register');

  // Seed receipt RCT-2026-27-000048 inside FY 2026-27
  sh.appendRow([
    'TXN-SEED-48',
    'RCT-2026-27-000048',
    '2026-08-15',
    'PROP-101',
    'OWN-101',
    'OWNR-101',
    'A-101',
    'Alice Sen',
    500,
    'UPI',
    'UTR48',
    'BANK-1',
    0,
    '',
    '',
    'ADM-1',
    '2026-08-15T10:00:00Z',
    'Confirmed',
  ]);

  assert.equal(context.nextReceiptNumber_(sh, '2026-09-01'), 'RCT-2026-27-000049');
  // Jan–Mar 2027 still belong to FY 2026-27
  assert.equal(context.nextReceiptNumber_(sh, '2027-02-15'), 'RCT-2026-27-000049');
  // 31 March 2026 belongs to FY 2025-26 and starts independent FY sequence
  assert.equal(context.nextReceiptNumber_(sh, '2026-03-31'), 'RCT-2025-26-000001');
  // 01 April 2027 begins FY 2027-28 cleanly at 000001
  assert.equal(context.nextReceiptNumber_(sh, '2027-04-01'), 'RCT-2027-28-000001');

  // Confirming a pending resident payment via settlePayment_ also issues RCT-FY-number
  const settleOut = JSON.parse(
    context
      .settlePayment_(
        {
          userId: 'ADM-001',
          fullName: 'Society Admin',
          role: 'Admin',
          societyCode: 'SO001',
          databaseId: 'DB-TEST',
        },
        {
          requestId: 'REQ-SETTLE-FY-0001',
          transactionId: 'TXN-PENDING-2',
        }
      )
      .getContent()
  );
  assert.equal(settleOut.status, 'success');
  assert.equal(settleOut.data.receiptNo, 'RCT-2026-27-000049');
});

test('uploadPrivateFile_ stores Payment Proof in Society_Documents/[SocietyID]/03_Payment_Receipts/, enforces 0.5 MB limit, and isolates societies', () => {
  const { context, sheets } = createSandbox();

  const foldersById = new Map();
  const filesById = new Map();
  let folderSeq = 0;
  let fileSeq = 0;

  function makeMockFolder(name, parentFolder = null) {
    const id = `FLD-${++folderSeq}`;
    const childFolders = [];
    const childFiles = [];
    const folder = {
      getId: () => id,
      getName: () => name,
      getSharingAccess: () => 'PRIVATE',
      setSharing: () => {},
      getParents: () => {
        let idx = 0;
        const list = parentFolder ? [parentFolder] : [];
        return { hasNext: () => idx < list.length, next: () => list[idx++] };
      },
      getFoldersByName: (targetName) => {
        const matches = childFolders.filter((f) => f.getName() === targetName);
        let idx = 0;
        return { hasNext: () => idx < matches.length, next: () => matches[idx++] };
      },
      getFilesByName: (targetName) => {
        const matches = childFiles.filter((f) => f.getName() === targetName);
        let idx = 0;
        return { hasNext: () => idx < matches.length, next: () => matches[idx++] };
      },
      createFolder: (subName) => {
        const sub = makeMockFolder(subName, folder);
        childFolders.push(sub);
        return sub;
      },
      createFile: (blob) => {
        const fid = `FILE-${++fileSeq}`;
        const saved = {
          getId: () => fid,
          getName: () => blob.name,
          getSharingAccess: () => 'PRIVATE',
          setSharing: () => {},
          setTrashed: () => {},
          getBlob: () => ({
            getBytes: () => blob.bytes,
            getContentType: () => blob.mime,
          }),
          getParents: () => {
            let idx = 0;
            return { hasNext: () => idx === 0, next: () => (idx++ === 0 ? folder : null) };
          },
          _parentFolderName: folder.getName(),
        };
        childFiles.push(saved);
        filesById.set(fid, saved);
        return saved;
      },
      _childFolders: childFolders,
      _childFiles: childFiles,
    };
    foldersById.set(id, folder);
    return folder;
  }

  const rootFolder = makeMockFolder('AbasSathi_Root');

  context.DriveApp = {
    Access: { PRIVATE: 'PRIVATE' },
    Permission: { NONE: 'NONE' },
    getFolderById: (id) => foldersById.get(id),
    getFileById: (id) => filesById.get(id),
    getRootFolder: () => rootFolder,
  };
  context.societyDriveInfo_ = () => ({ Drive_Folder_ID: rootFolder.getId(), Society_Status: 'Active' });
  context.Utilities.newBlob = (bytes, mime, name) => ({ bytes, mime, name });
  context.Utilities.base64Decode = (b64) => Array.from(Buffer.from(b64, 'base64'));
  context.Utilities.base64Encode = (bytes) => Buffer.from(bytes).toString('base64');
  context.Utilities.formatDate = (dt) => new Date(dt).toISOString().slice(0, 10);
  context.Session = { getScriptTimeZone: () => 'Asia/Kolkata' };

  const sessionSO001 = {
    userId: 'ADM-001',
    fullName: 'Society Admin',
    role: 'Admin',
    societyCode: 'SO001',
    databaseId: 'DB-TEST',
  };
  const sessionSO002 = {
    userId: 'ADM-002',
    fullName: 'Society Two Admin',
    role: 'Admin',
    societyCode: 'SO002',
    databaseId: 'DB-TEST',
  };

  // Rejects > 0.5 MB (512 KB) payment proof
  const overHalfMbB64 = Buffer.alloc(512 * 1024 + 512, 7).toString('base64');
  assert.throws(
    () =>
      context.uploadPrivateFile_(sessionSO001, {
        requestId: 'REQ-UPLOAD-OVER-512KB',
        fileName: 'oversized_receipt.jpg',
        mimeType: 'image/jpeg',
        base64: overHalfMbB64,
        category: 'Payment Proof',
        propertyId: 'PROP-101',
        ownerId: 'OWNR-101',
        relatedModule: 'receipts',
        relatedRecordId: 'TXN-OLD-1',
        proofFlow: 'record_payment',
        receiptNumber: 'RCT-2026-27-000049',
      }),
    /must not exceed 0\.5 MB/
  );

  // Accepts <= 512 KB Record Payment proof -> Society_Documents/SO001/03_Payment_Receipts/RP_SO001_<ReceiptNo>_<UID>.jpg
  const validPayload = Buffer.alloc(420 * 1024, 9).toString('base64');
  const recordUploadRes = JSON.parse(
    context
      .uploadPrivateFile_(sessionSO001, {
        requestId: 'REQ-UPLOAD-VALID-RP',
        fileName: 'compressed_receipt.jpg',
        mimeType: 'image/jpeg',
        base64: validPayload,
        category: 'Payment Proof',
        propertyId: 'PROP-101',
        ownerId: 'OWNR-101',
        relatedModule: 'receipts',
        relatedRecordId: 'TXN-OLD-1',
        proofFlow: 'record_payment',
        receiptNumber: 'RCT-2026-27-000049',
      })
      .getContent()
  );

  assert.equal(recordUploadRes.status, 'success');
  assert.equal(recordUploadRes.data.linked, true);
  assert.match(recordUploadRes.data.fileName, /^RP_SO001_RCT-2026-27-000049_[A-F0-9]+\.jpg$/);

  // Accepts <= 512 KB Society Payment WEBP proof -> Society_Documents/SO001/03_Payment_Receipts/SP_SO001_<Date>_<UID>.webp
  const webpPayload = Buffer.alloc(210 * 1024, 5).toString('base64');
  const societyUploadRes = JSON.parse(
    context
      .uploadPrivateFile_(sessionSO001, {
        requestId: 'REQ-UPLOAD-VALID-SP',
        fileName: 'resident_upi.webp',
        mimeType: 'image/webp',
        base64: webpPayload,
        category: 'Payment Proof',
        propertyId: 'PROP-101',
        ownerId: 'OWNR-101',
        relatedModule: 'receipts',
        relatedRecordId: 'TXN-PENDING-2',
        proofFlow: 'society_payment',
        paymentDate: '2026-04-12',
      })
      .getContent()
  );
  assert.equal(societyUploadRes.status, 'success');
  assert.match(societyUploadRes.data.fileName, /^SP_SO001_2026-04-12_[A-F0-9]+\.webp$/);

  // Verify Society_Documents -> SO001 -> 03_Payment_Receipts folder structure (no duplicate folders)
  const societyDocsRoot = rootFolder._childFolders.find((f) => f.getName() === 'Society_Documents');
  assert.ok(societyDocsRoot, 'Expected Society_Documents parent folder');
  const so001Folder = societyDocsRoot._childFolders.find((f) => f.getName() === 'SO001');
  assert.ok(so001Folder, 'Expected dynamic SO001 folder under Society_Documents');
  const receiptsSubfolder1 = so001Folder._childFolders.find((f) => f.getName() === '03_Payment_Receipts');
  assert.ok(receiptsSubfolder1, 'Expected 03_Payment_Receipts subfolder under SO001');
  assert.equal(so001Folder._childFolders.filter((f) => f.getName() === '03_Payment_Receipts').length, 1);
  assert.equal(receiptsSubfolder1._childFiles.length, 2);

  // Verify SO002 saves strictly under Society_Documents/SO002/03_Payment_Receipts/
  const so002Res = JSON.parse(
    context
      .uploadPrivateFile_(sessionSO002, {
        requestId: 'REQ-UPLOAD-SO002',
        fileName: 'proof.pdf',
        mimeType: 'application/pdf',
        base64: webpPayload,
        category: 'Payment Proof',
        propertyId: 'PROP-101',
        ownerId: 'OWNR-101',
        proofFlow: 'society_payment',
        paymentDate: '2026-04-13',
      })
      .getContent()
  );
  assert.equal(so002Res.status, 'success');
  assert.match(so002Res.data.fileName, /^SP_SO002_2026-04-13_[A-F0-9]+\.pdf$/);
  const so002Folder = societyDocsRoot._childFolders.find((f) => f.getName() === 'SO002');
  assert.ok(so002Folder, 'Expected dynamic SO002 folder under Society_Documents');
  const receiptsSubfolder2 = so002Folder._childFolders.find((f) => f.getName() === '03_Payment_Receipts');
  assert.ok(receiptsSubfolder2, 'Expected 03_Payment_Receipts subfolder under SO002');
  assert.equal(receiptsSubfolder2._childFiles.length, 1);
  assert.equal(receiptsSubfolder1._childFiles.length, 2, 'SO002 upload must never land inside SO001');

  // Verify File_Reference updated on Fund Inflow Register
  const inflowRows = sheets.get('Fund Inflow Register')._rows;
  assert.equal(inflowRows[1][14], recordUploadRes.data.fileId);

  // Verify authorized getPrivateFile_ resolves Society_Documents/SO001/03_Payment_Receipts
  const fetched = JSON.parse(
    context.getPrivateFile_(sessionSO001, { fileId: recordUploadRes.data.fileId, propertyId: 'PROP-101' }).getContent()
  );
  assert.equal(fetched.status, 'success');
  assert.equal(fetched.data.mimeType, 'image/jpeg');

  // Verify SO001 cannot read SO002 file even via getPrivateFile_
  assert.throws(
    () => context.getPrivateFile_(sessionSO001, { fileId: so002Res.data.fileId }),
    /does not belong|not registered/
  );
});

test('Record Society Payment Test 1 & 2: Fund Inflow Register maps PropertyID and Ownership_ID accurately by header name (including reordered columns)', () => {
  const { context, sheets } = createSandbox();

  // Add PROP-001 / OWN-001 and PROP-002 / OWN-005 into Property Master, Owner Master, Ownership History
  const propSh = sheets.get('Property Master');
  propSh.appendRow(['PROP-001', 'B-001', 'Active']);
  propSh.appendRow(['PROP-002', 'B-002', 'Active']);

  const ownerSh = sheets.get('Owner Master');
  ownerSh.appendRow(['OWNR-001', 'Rohan Das', 'Active']);
  ownerSh.appendRow(['OWNR-005', 'Priya Sen', 'Active']);

  const ownSh = sheets.get('Ownership History');
  ownSh.appendRow(['OWN-001', 'PROP-001', 'OWNR-001', '2025-04-01', 'Current']);
  ownSh.appendRow(['OWN-005', 'PROP-002', 'OWNR-005', '2025-04-01', 'Current']);

  // Reorder Fund Inflow Register columns so Ownership_ID appears BEFORE PropertyID to prove header-based mapping
  const reorderedHeaders = [
    'Transaction_ID',
    'Receipt_Number',
    'Date_Of_Received',
    'Ownership_ID',
    'PropertyID',
    'OwnerID',
    'Flat No.',
    'Owner Name',
    'Received_Amount',
    'Received_Mode',
    'Received_Reference',
    'Bank_Account',
    'Unallocated_Amount',
    'Remarks',
    'File_Reference',
    'Created_By',
    'Created_At',
    'Receipt_Status',
  ];
  const reorderedInflowSheet = createMockSheet('Fund Inflow Register', reorderedHeaders, []);
  sheets.set('Fund Inflow Register', reorderedInflowSheet);

  const session = {
    userId: 'ADM-001',
    fullName: 'Society Admin',
    role: 'Admin',
    societyCode: 'SO001',
    databaseId: 'DB-TEST',
  };

  // Test 1: PROP-001 + OWN-001
  const out1 = JSON.parse(
    context
      .recordConfirmedPayment_(session, {
        requestId: 'REQ-MAP-PROP001-OWN001',
        propertyId: 'PROP-001',
        ownershipId: 'OWN-001',
        ownerId: 'OWNR-001',
        dateOfReceived: '2026-06-10',
        amount: 2500,
        mode: 'NEFT',
        reference: 'NEFT-P1-O1',
        bankAccount: 'BANK-1',
        remarks: 'Test 1 payment',
        allocations: [],
      })
      .getContent()
  );
  assert.equal(out1.status, 'success');
  assert.equal(out1.data.receipt.PropertyID, 'PROP-001');
  assert.equal(out1.data.receipt.Ownership_ID, 'OWN-001');

  const rowsAfter1 = reorderedInflowSheet._rows;
  assert.equal(rowsAfter1.length, 2);
  const saved1 = Object.fromEntries(reorderedHeaders.map((h, i) => [h, rowsAfter1[1][i]]));
  assert.equal(saved1.PropertyID, 'PROP-001');
  assert.equal(saved1.Ownership_ID, 'OWN-001');
  assert.equal(saved1.OwnerID, 'OWNR-001');

  // Test 2: PROP-002 + OWN-005
  const out2 = JSON.parse(
    context
      .recordConfirmedPayment_(session, {
        requestId: 'REQ-MAP-PROP002-OWN005',
        propertyId: 'PROP-002',
        ownershipId: 'OWN-005',
        ownerId: 'OWNR-005',
        dateOfReceived: '2026-06-11',
        amount: 3100,
        mode: 'UPI',
        reference: 'UPI-P2-O5',
        bankAccount: 'BANK-1',
        remarks: 'Test 2 payment',
        allocations: [],
      })
      .getContent()
  );
  assert.equal(out2.status, 'success');
  assert.equal(out2.data.receipt.PropertyID, 'PROP-002');
  assert.equal(out2.data.receipt.Ownership_ID, 'OWN-005');

  const rowsAfter2 = reorderedInflowSheet._rows;
  assert.equal(rowsAfter2.length, 3);
  const saved2 = Object.fromEntries(reorderedHeaders.map((h, i) => [h, rowsAfter2[2][i]]));
  assert.equal(saved2.PropertyID, 'PROP-002');
  assert.equal(saved2.Ownership_ID, 'OWN-005');
  assert.equal(saved2.OwnerID, 'OWNR-005');
});

test('Record Society Payment Test 3: Rejects non-existent PropertyID, non-existent Ownership_ID, or Ownership_ID from another PropertyID without writing rows', () => {
  const { context, sheets } = createSandbox();

  const propSh = sheets.get('Property Master');
  propSh.appendRow(['PROP-001', 'B-001', 'Active']);
  propSh.appendRow(['PROP-002', 'B-002', 'Active']);

  const ownerSh = sheets.get('Owner Master');
  ownerSh.appendRow(['OWNR-001', 'Rohan Das', 'Active']);
  ownerSh.appendRow(['OWNR-005', 'Priya Sen', 'Active']);

  const ownSh = sheets.get('Ownership History');
  ownSh.appendRow(['OWN-001', 'PROP-001', 'OWNR-001', '2025-04-01', 'Current']);
  ownSh.appendRow(['OWN-005', 'PROP-002', 'OWNR-005', '2025-04-01', 'Current']);

  const inflowRowsBefore = sheets.get('Fund Inflow Register')._rows.length;
  const billRowsBefore = sheets.get('Bill Wise Details')._rows.length;

  const session = {
    userId: 'ADM-001',
    fullName: 'Society Admin',
    role: 'Admin',
    societyCode: 'SO001',
    databaseId: 'DB-TEST',
  };

  // Mismatched Ownership_ID (OWN-005 belongs to PROP-002, NOT PROP-001)
  assert.throws(
    () =>
      context.recordConfirmedPayment_(session, {
        requestId: 'REQ-INVALID-MISMATCH-1',
        propertyId: 'PROP-001',
        ownershipId: 'OWN-005',
        dateOfReceived: '2026-06-12',
        amount: 1500,
        mode: 'Cash',
        reference: '',
        bankAccount: 'BANK-1',
        allocations: [],
      }),
    /Ownership_ID OWN-005 does not belong to PropertyID PROP-001/
  );

  // Non-existent Ownership_ID
  assert.throws(
    () =>
      context.recordConfirmedPayment_(session, {
        requestId: 'REQ-INVALID-OWN-999',
        propertyId: 'PROP-001',
        ownershipId: 'OWN-999',
        dateOfReceived: '2026-06-12',
        amount: 1500,
        mode: 'Cash',
        reference: '',
        bankAccount: 'BANK-1',
        allocations: [],
      }),
    /Invalid Ownership_ID: OWN-999 was not found in Ownership History/
  );

  // Non-existent PropertyID
  assert.throws(
    () =>
      context.recordConfirmedPayment_(session, {
        requestId: 'REQ-INVALID-PROP-999',
        propertyId: 'PROP-999',
        ownershipId: 'OWN-001',
        dateOfReceived: '2026-06-12',
        amount: 1500,
        mode: 'Cash',
        reference: '',
        bankAccount: 'BANK-1',
        allocations: [],
      }),
    /Invalid PropertyID: PROP-999 was not found in Property Master/
  );

  assert.equal(sheets.get('Fund Inflow Register')._rows.length, inflowRowsBefore);
  assert.equal(sheets.get('Bill Wise Details')._rows.length, billRowsBefore);
});

