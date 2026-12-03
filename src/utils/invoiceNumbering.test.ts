/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInvoiceNumberPrefix,
  generateNextFormattedInvoiceNumber,
  getIndianFinancialYearCodeFromBillingDate,
  resolveInvoicePurposeCode,
} from './invoiceNumbering';

test('resolveInvoicePurposeCode maps standard and custom purposes accurately', () => {
  assert.equal(resolveInvoicePurposeCode('Maintenance'), 'MNT');
  assert.equal(resolveInvoicePurposeCode('Electricity'), 'ELE');
  assert.equal(resolveInvoicePurposeCode('Festival Fund'), 'FST');
  assert.equal(resolveInvoicePurposeCode('Water Charges'), 'WTR');
  assert.equal(resolveInvoicePurposeCode('Other Charges'), 'OTH');
  assert.equal(resolveInvoicePurposeCode('Monthly Maintenance'), 'MNT');
  assert.equal(resolveInvoicePurposeCode('Puja Fund'), 'FST');
  assert.equal(resolveInvoicePurposeCode('Parking Penalty'), 'OTH');
  assert.equal(resolveInvoicePurposeCode('Parking Fee', { 'Parking Fee': 'PRK' }), 'PRK');
});

test('getIndianFinancialYearCodeFromBillingDate calculates Apr-Mar FY strictly from Billing Date', () => {
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2026-03-31'), '25-26');
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2026-04-01'), '26-27');
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2026-12-03'), '26-27');
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2027-02-15'), '26-27');
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2027-03-31'), '26-27');
  assert.equal(getIndianFinancialYearCodeFromBillingDate('2027-04-01'), '27-28');
  assert.throws(() => getIndianFinancialYearCodeFromBillingDate('invalid-date'));
});

test('generateNextFormattedInvoiceNumber separates sequences per Society, Purpose, FY and never reuses cancelled numbers', () => {
  const existing = [
    { Invoice_Number: 'SO001/MNT/26-27/0001', Invoice_Status: 'Paid' },
    { Invoice_Number: 'SO001/MNT/26-27/0002', Invoice_Status: 'Cancelled' },
    { Invoice_Number: 'SO001/ELE/26-27/0014', Invoice_Status: 'Unpaid' },
    { Invoice_Number: 'SO001/MNT/25-26/0099', Invoice_Status: 'Paid' },
    { Invoice_Number: 'SO002/MNT/26-27/0100', Invoice_Status: 'Paid' },
  ];

  // Cancelled 0002 must NOT be reused -> next for SO001 + MNT + 26-27 is 0003
  assert.equal(
    generateNextFormattedInvoiceNumber({
      existingInvoices: existing,
      societyCode: 'SO001',
      purpose: 'Maintenance',
      billingDate: '2026-05-01',
    }),
    'SO001/MNT/26-27/0003'
  );

  // Separate Electricity counter
  assert.equal(
    generateNextFormattedInvoiceNumber({
      existingInvoices: existing,
      societyCode: 'SO001',
      purpose: 'Electricity',
      billingDate: '2027-02-15',
    }),
    'SO001/ELE/26-27/0015'
  );

  // New Financial Year (2027-04-01 -> 27-28) starts cleanly at 0001
  assert.equal(
    generateNextFormattedInvoiceNumber({
      existingInvoices: existing,
      societyCode: 'SO001',
      purpose: 'Maintenance',
      billingDate: '2027-04-01',
    }),
    'SO001/MNT/27-28/0001'
  );

  // Dynamic different Society Code
  assert.equal(
    generateNextFormattedInvoiceNumber({
      existingInvoices: existing,
      societyCode: 'SO002',
      purpose: 'Maintenance',
      billingDate: '2026-05-01',
    }),
    'SO002/MNT/26-27/0101'
  );

  assert.equal(
    buildInvoiceNumberPrefix({
      societyCode: 'so003',
      purpose: 'Water Charges',
      billingDate: '2026-08-10',
    }),
    'SO003/WTR/26-27'
  );
});
