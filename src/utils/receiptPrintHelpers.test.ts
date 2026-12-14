/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReceiptVerificationData,
  enrichReceiptAllocationRows,
  formatModeOnlyWithOptionalRef,
  formatPaymentModeWithRef,
  parseReceiptVerificationParams,
  resolveApprovedByName,
  resolveBankNameForReceipt,
  resolveReceiptCreatorName,
  resolveStrictOwnerDetails,
} from './receiptPrintHelpers';

test('enrichReceiptAllocationRows maps Billing Period & Purpose from matched Invoice_Register rows with N/A fallback', () => {
  const rows = enrichReceiptAllocationRows(
    [
      {
        Allocation_ID: 'AL-1',
        Transaction_ID: 'TXN-1',
        InvoiceID: 'INV-1',
        Invoice_Number: 'INV-2026-0001',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OSH-101',
        OwnerID: 'OWNR-1',
        Allocation_Date: '2026-11-18',
        Invoice_Amount: 3000,
        Previously_Paid: 0,
        Outstanding_Before: 3000,
        Allocated_Amount: 2000,
        Outstanding_After: 1000,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-11-18',
      },
      {
        Allocation_ID: 'AL-2',
        Transaction_ID: 'TXN-1',
        InvoiceID: 'INV-MISSING',
        Invoice_Number: 'INV-2026-9999',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OSH-101',
        OwnerID: 'OWNR-1',
        Allocation_Date: '2026-11-18',
        Invoice_Amount: 500,
        Previously_Paid: 0,
        Outstanding_Before: 500,
        Allocated_Amount: 500,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-11-18',
      },
    ],
    [
      {
        InvoiceID: 'INV-1',
        Invoice_Number: 'INV-2026-0001',
        Purpose: 'Monthly Maintenance',
        Bill_Period_From: '2026-10-01',
        Bill_Period_To: '2026-10-31',
      } as any,
    ]
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].billingPeriod, '01-Oct-2026 to 31-Oct-2026');
  assert.equal(rows[0].purpose, 'Monthly Maintenance');
  assert.equal(rows[0].outstandingBefore, 3000);
  assert.equal(rows[0].invoiceAmount, 3000);
  assert.equal(rows[0].allocatedAmount, 2000);
  assert.equal(rows[0].outstandingAmount, 1000);

  // Never substitutes Allocation_Date when invoice cannot be matched
  assert.equal(rows[1].billingPeriod, 'N/A');
  assert.equal(rows[1].purpose, 'N/A');
});

test('resolveStrictOwnerDetails strictly matches OwnerID then Ownership_ID and leaves zero undefined strings', () => {
  const owners = [
    {
      OwnerID: 'OWNR-1',
      Owner_Name: 'Rina Sen',
      Owner_Address: '12 Park Street, Kolkata 700016',
      Email_ID: 'rina@example.com',
      Mobile_No: '9876543210',
    },
    {
      OwnerID: 'OWNR-2',
      Owner_Name: 'Amit Das',
      Owner_Address: '45 Salt Lake, Kolkata',
      Email_ID: 'amit@example.com',
      Mobile_No: '9876543211',
    },
  ] as any;

  const ownerships = [
    {
      Ownership_ID: 'OSH-101',
      PropertyID: 'PROP-101',
      OwnerID: 'OWNR-1',
      Ownership_Status: 'Current',
    },
    {
      Ownership_ID: 'OSH-101-OLD',
      PropertyID: 'PROP-101',
      OwnerID: 'OWNR-2',
      Ownership_Status: 'Transferred',
    },
  ] as any;

  // Strict match by OwnerID
  const byOwnerId = resolveStrictOwnerDetails(
    { OwnerID: 'OWNR-2', PropertyID: 'PROP-101' },
    owners,
    ownerships
  );
  assert.equal(byOwnerId.ownerName, 'Amit Das');
  assert.equal(byOwnerId.ownerAddress, '45 Salt Lake, Kolkata');
  assert.equal(byOwnerId.emailId, 'amit@example.com');
  assert.equal(byOwnerId.mobileNo, '9876543211');

  // Strict fallback by Ownership_ID when OwnerID missing
  const byOwnershipId = resolveStrictOwnerDetails(
    { Ownership_ID: 'OSH-101', PropertyID: 'PROP-101', Owner_Name: 'Rina Sen' },
    owners,
    ownerships
  );
  assert.equal(byOwnershipId.ownerAddress, '12 Park Street, Kolkata 700016');
  assert.equal(byOwnershipId.emailId, 'rina@example.com');

  // Never emits literal "undefined"
  const missing = resolveStrictOwnerDetails({ OwnerID: 'OWNR-UNKNOWN', Owner_Name: undefined }, owners, ownerships);
  assert.equal(missing.ownerName, 'Resident');
  assert.equal(missing.ownerAddress, '');
  assert.equal(missing.emailId, '');
  assert.equal(missing.mobileNo, '');
});

test('formatPaymentModeWithRef & formatModeOnlyWithOptionalRef hide (Ref: ...) when reference is blank, null, undefined, or hyphen', () => {
  assert.equal(formatPaymentModeWithRef('UPI', 'UPI/998877'), 'via UPI (Ref: UPI/998877)');
  assert.equal(formatPaymentModeWithRef('Cash', ''), 'via Cash');
  assert.equal(formatPaymentModeWithRef('Cash', undefined), 'via Cash');
  assert.equal(formatPaymentModeWithRef('Cash', null), 'via Cash');
  assert.equal(formatPaymentModeWithRef('Cash', '-'), 'via Cash');

  assert.equal(formatModeOnlyWithOptionalRef('NEFT', 'NEFT-123'), 'NEFT (Ref: NEFT-123)');
  assert.equal(formatModeOnlyWithOptionalRef('Cash', '   '), 'Cash');
  assert.ok(!formatModeOnlyWithOptionalRef('Cash', '').includes('Ref:'));
});

test('resolveReceiptCreatorName prefers Created_By_Name, then user lookup, then currentUser, then fallback', () => {
  assert.equal(
    resolveReceiptCreatorName({ Created_By: 'USR-1', Created_By_Name: 'Arun Chatterjee' }),
    'Arun Chatterjee'
  );
  assert.equal(
    resolveReceiptCreatorName(
      { Created_By: 'USR-2' },
      { users: [{ UserID: 'USR-2', Full_Name: 'Meera Bose' }] }
    ),
    'Meera Bose'
  );
  assert.equal(
    resolveReceiptCreatorName(
      { Created_By: 'USR-3' },
      { currentUser: { UserID: 'USR-3', Full_Name: 'Debu Roy' } }
    ),
    'Debu Roy'
  );
  assert.equal(resolveReceiptCreatorName({}), 'Authorized Staff');
});

test('resolveApprovedByName resolves approver name from Approved_By_Name, Approved_By ID lookup, audit log ALLOCATE entry, or Created_By fallback', () => {
  assert.equal(
    resolveApprovedByName({
      Approved_By: 'USR-TREAS',
      Approved_By_Name: 'Soumitra Sen',
      Created_By_Name: 'Other User',
    }),
    'Soumitra Sen'
  );

  assert.equal(
    resolveApprovedByName(
      { Approved_By: 'USR-ACC2', Created_By: 'USR-RES1' },
      { users: [{ UserID: 'USR-ACC2', Full_Name: 'Nandini Roy' }] }
    ),
    'Nandini Roy'
  );

  assert.equal(
    resolveApprovedByName(
      { Transaction_ID: 'TXN-555', Created_By: 'USR-RES1', Created_By_Name: 'Resident Payer' },
      {
        currentUser: { UserID: 'USR-ADM1', Full_Name: 'Treasurer Anirban' },
        auditLogs: [
          {
            Record_ID: 'TXN-555',
            Module_Name: 'Fund Inflow Register',
            Action_Type: 'ALLOCATE',
            UserID: 'USR-ADM1',
            User_Name: 'Treasurer Anirban',
          },
        ],
      }
    ),
    'Treasurer Anirban'
  );

  assert.equal(
    resolveApprovedByName(
      { Created_By: 'USR-ADM9', Created_By_Name: 'Society Admin' },
      {}
    ),
    'Society Admin'
  );

  assert.equal(resolveApprovedByName({}, { fallback: '' }), '');
});

test('buildReceiptVerificationData generates scannable QR matrix and round-trips through parseReceiptVerificationParams without leaking sensitive info', () => {
  const qr = buildReceiptVerificationData({
    receipt: {
      Receipt_Number: 'RCT-2026-000012',
      Date_Of_Received: '2026-11-18',
      Receipt_Status: 'Confirmed',
      Flat_No: 'A-101',
      Received_Amount: 4250,
    },
    societyName: 'Green Acres Residency',
    receivedFrom: 'Rina Sen',
    verificationBaseUrl: 'https://abassathi.app/',
  });

  assert.ok(qr.size >= 21);
  assert.equal(qr.modules.length, qr.size);
  assert.ok(qr.url.includes('verifyReceipt=1'));
  assert.ok(qr.url.includes('rno=RCT-2026-000012'));
  assert.ok(!qr.url.includes('Password'));
  assert.ok(!qr.url.includes('token'));

  const query = qr.url.split('?')[1];
  const parsed = parseReceiptVerificationParams(query);
  assert.equal(parsed.isVerificationRequest, true);
  assert.equal(parsed.isValidDigest, true);
  assert.equal(parsed.fields.receiptNumber, 'RCT-2026-000012');
  assert.equal(parsed.fields.flatNumber, 'A-101');
  assert.equal(parsed.fields.amountReceived, '4250.00');

  // Tampered amount fails verification digest
  const tampered = parseReceiptVerificationParams(query.replace('4250.00', '9999.00'));
  assert.equal(tampered.isVerificationRequest, true);
  assert.equal(tampered.isValidDigest, false);
});

test('resolveBankNameForReceipt resolves Bank_Name from matching BankAccountMaster record and falls back cleanly', () => {
  const bankAccounts = [
    {
      BankAccount_ID: 'BANK-01',
      Bank_Name: 'State Bank of India',
      Account_Number: '30912345678',
      Account_Name: 'Indra Prastha Main A/C',
    },
    {
      BankAccount_ID: 'BANK-02',
      Bank_Name: 'HDFC Bank',
      Account_Number: '502000998877',
      Account_Name: 'Sinking Fund A/C',
    },
  ] as any[];

  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: 'bank-01' }, bankAccounts),
    'State Bank of India'
  );
  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: 'BANK 01' }, bankAccounts),
    'State Bank of India'
  );
  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: '502000998877' }, bankAccounts),
    'HDFC Bank'
  );
  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: 'Indra Prastha Main A/C' }, bankAccounts),
    'State Bank of India'
  );
  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: 'BANK-02', Bank_Name: 'Axis Bank' }, bankAccounts),
    'Axis Bank'
  );
  assert.equal(
    resolveBankNameForReceipt({ Bank_Account: 'BANK-99' }, bankAccounts),
    'BANK-99'
  );
  assert.equal(resolveBankNameForReceipt({ Bank_Account: '' }, bankAccounts), '');
});

test('enrichReceiptAllocationRows resolves Billing Period and Purpose from enriched BillWiseDetails metadata when prior-FY invoice is omitted in Resident preview', () => {
  const rows = enrichReceiptAllocationRows(
    [
      {
        Allocation_ID: 'AL-PREV-1',
        Transaction_ID: 'TXN-2026-01',
        InvoiceID: 'INV-PREV-2025',
        Invoice_Number: 'INV-2025-0011',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OSH-101',
        OwnerID: 'OWNR-1',
        Allocation_Date: '2026-06-05',
        Bill_Period_From: '2025-09-01',
        Bill_Period_To: '2025-09-30',
        Purpose: 'Sinking Fund',
        Invoice_Amount: 2500,
        Previously_Paid: 0,
        Outstanding_Before: 2500,
        Allocated_Amount: 2500,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-06-05',
      } as any,
      {
        Allocation_ID: 'AL-PREV-2',
        Transaction_ID: 'TXN-2026-01',
        InvoiceID: 'INV-PREV-2025-B',
        Invoice_Number: 'INV-2025-0012',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OSH-101',
        OwnerID: 'OWNR-1',
        Allocation_Date: '2026-06-05',
        Billing_Period_From: '2025-10-01',
        Billing_Period_To: '2025-10-31',
        Invoice_Purpose: 'Monthly Maintenance',
        Invoice_Amount: 1500,
        Previously_Paid: 0,
        Outstanding_Before: 1500,
        Allocated_Amount: 1500,
        Outstanding_After: 0,
        Remarks: '',
        Created_By: 'USR-1',
        Created_At: '2026-06-05',
      } as any,
    ],
    []
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].billingPeriod, '01-Sep-2025 to 30-Sep-2025');
  assert.equal(rows[0].purpose, 'Sinking Fund');
  assert.equal(rows[1].billingPeriod, '01-Oct-2025 to 31-Oct-2025');
  assert.equal(rows[1].purpose, 'Monthly Maintenance');
});

