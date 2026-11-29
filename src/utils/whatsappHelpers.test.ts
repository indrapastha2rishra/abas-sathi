/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoiceWhatsAppMessage,
  buildReceiptWhatsAppMessage,
  buildWhatsAppShareUrl,
  canUseWhatsAppMessaging,
  normalizeWhatsAppPhone,
  resolveOwnerContactForRecord,
} from './whatsappHelpers';
import type { BillWiseDetails, FundInflowRegister, InvoiceRegister, OwnerMaster, OwnershipHistory } from '../types/database';

test('canUseWhatsAppMessaging permits only Admin and Accountant roles', () => {
  assert.equal(canUseWhatsAppMessaging('Admin'), true);
  assert.equal(canUseWhatsAppMessaging('Accountant'), true);
  assert.equal(canUseWhatsAppMessaging('Committee'), false);
  assert.equal(canUseWhatsAppMessaging('Resident'), false);
  assert.equal(canUseWhatsAppMessaging(''), false);
  assert.equal(canUseWhatsAppMessaging(undefined), false);
});

test('normalizeWhatsAppPhone formats Indian 10-digit, 0-prefixed, and +91 numbers', () => {
  assert.equal(normalizeWhatsAppPhone('98300 11111'), '919830011111');
  assert.equal(normalizeWhatsAppPhone('+91 98300-11111'), '919830011111');
  assert.equal(normalizeWhatsAppPhone('09830011111'), '919830011111');
  assert.equal(normalizeWhatsAppPhone('00919830011111'), '919830011111');
  assert.equal(normalizeWhatsAppPhone('12345'), '');
  assert.equal(normalizeWhatsAppPhone(''), '');
});

test('resolveOwnerContactForRecord resolves owner mobile from OwnerID or Ownership_ID', () => {
  const owners: OwnerMaster[] = [
    {
      OwnerID: 'OWN-1',
      Owner_Name: 'Ananya Sen',
      Mobile_No: '+91 98300 11111',
      Email_ID: 'ananya@example.com',
      Emergency_Contact: '',
      Owner_Address: '',
      Remarks: '',
      Created_By: '',
      Created_At: '',
    },
  ];
  const ownerships: OwnershipHistory[] = [
    {
      Ownership_ID: 'OSH-101',
      PropertyID: 'PROP-101',
      OwnerID: 'OWN-1',
      Ownership_Type: 'Sole',
      Ownership_Share: 100,
      Ownership_Start_Date: '2024-01-01',
      Ownership_End_Date: null,
      Ownership_Status: 'Current',
      Municipality_Assessee_No: '',
      Municipality_Holding_No: '',
      Khatian: '',
      JL_No: '',
      Deed_No: '',
      Owner_Document: '',
      Remarks: '',
      Created_By: '',
      Created_At: '',
    },
  ];

  const byOwner = resolveOwnerContactForRecord({ OwnerID: 'OWN-1' }, owners, ownerships);
  assert.equal(byOwner.ownerName, 'Ananya Sen');
  assert.equal(byOwner.normalizedPhone, '919830011111');

  const byOwnership = resolveOwnerContactForRecord({ Ownership_ID: 'OSH-101' }, owners, ownerships);
  assert.equal(byOwnership.normalizedPhone, '919830011111');
});

test('buildInvoiceWhatsAppMessage and buildReceiptWhatsAppMessage format society messages cleanly', () => {
  const invoice: Partial<InvoiceRegister> = {
    InvoiceID: 'INV-1',
    Invoice_Number: 'INV-2026-0001',
    Flat_Number: 'A-101',
    Owner_Name: 'Ananya Sen',
    Purpose: 'Monthly Maintenance',
    Billing_Date: '2026-04-01',
    Bill_Period_From: '2026-04-01',
    Bill_Period_To: '2026-04-30',
    Due_Date: '2026-04-15',
    Net_Charge_Amount: 2500,
    Paid_Amount: 500,
    Outstanding_Amount: 2000,
    Invoice_Status: 'Partially Paid',
  };
  const invMsg = buildInvoiceWhatsAppMessage({
    invoice,
    societyName: 'Indraprastha Residency',
    paidAmount: 500,
    outstandingAmount: 2000,
  });
  assert.match(invMsg, /Indraprastha Residency/);
  assert.match(invMsg, /INV-2026-0001/);
  assert.match(invMsg, /A-101/);
  assert.match(invMsg, /2,500\.00/);
  assert.match(invMsg, /2,000\.00/);

  const receipt: Partial<FundInflowRegister> = {
    Transaction_ID: 'TXN-1',
    Receipt_Number: 'RCT-2026-0009',
    Date_Of_Received: '2026-04-10',
    Flat_No: 'A-101',
    Owner_Name: 'Ananya Sen',
    Received_Amount: 2000,
    Received_Mode: 'UPI',
    Received_Reference: 'UTR998877',
    Unallocated_Amount: 0,
  };
  const allocs: BillWiseDetails[] = [
    {
      Allocation_ID: 'ALC-1',
      Transaction_ID: 'TXN-1',
      InvoiceID: 'INV-1',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-101',
      OwnerID: 'OWN-1',
      Invoice_Number: 'INV-2026-0001',
      Invoice_Amount: 2500,
      Previously_Paid: 500,
      Outstanding_Before: 2000,
      Allocated_Amount: 2000,
      Outstanding_After: 0,
      Allocation_Date: '2026-04-10',
      Remarks: '',
      Created_By: '',
      Created_At: '',
    },
  ];
  const recMsg = buildReceiptWhatsAppMessage({
    receipt,
    allocations: allocs,
    societyName: 'Indraprastha Residency',
  });
  assert.match(recMsg, /RCT-2026-0009/);
  assert.match(recMsg, /UTR998877/);
  assert.match(recMsg, /INV-2026-0001: Paid ₹2,000\.00/);

  const url = buildWhatsAppShareUrl('9830011111', recMsg);
  assert.ok(url.startsWith('https://wa.me/919830011111?text='));
  const fallbackUrl = buildWhatsAppShareUrl('', recMsg);
  assert.ok(fallbackUrl.startsWith('https://wa.me/?text='));
});
