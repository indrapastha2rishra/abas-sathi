/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePropertyInvoicePreviewRow,
  evaluatePropertyEligibilityForBatch,
  getActiveInvoicePurposes,
  lookupLatestElectricityReading,
  normalizeAreaBasis,
  resolveApplicableRateForProperty,
  resolvePropertyAreaForBasis,
  resolveSingleOwnershipForPeriod,
  validateElectricityMeterInputs,
} from './invoiceGenerationHelpers';
import type {
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
  RateMaster,
  RatePropertyMapping,
} from '../types/database';

const makeProperty = (id: string, flatNo: string, area = 1000, status: PropertyMaster['Property_Status'] = 'Active'): PropertyMaster => ({
  PropertyID: id,
  Flat_No: flatNo,
  Block_Tower: 'A',
  Floor_No: 1,
  Property_Type: '2BHK',
  Carpet_Area: area - 200,
  Allocated_Common_Area: 100,
  Structural_Area: area - 100,
  Super_Built_up_Area: area,
  Occupancy_Status: 'Self Occupied',
  Property_Status: status,
  Remarks: '',
  Created_By: 'Admin',
  Created_At: '2025-01-01',
});

const makeOwner = (id: string, name: string, mobile = '9830011111'): OwnerMaster => ({
  OwnerID: id,
  Owner_Name: name,
  Mobile_No: mobile,
  Email_ID: 'owner@example.com',
  Emergency_Contact: '',
  Owner_Address: 'Kolkata',
  Remarks: '',
  Owner_Status: 'Active',
  Created_By: 'Admin',
  Created_At: '2025-01-01',
});

const makeOwnership = (
  id: string,
  propertyId: string,
  ownerId: string,
  start: string,
  end: string | null = null,
  status: OwnershipHistory['Ownership_Status'] = 'Current'
): OwnershipHistory => ({
  Ownership_ID: id,
  PropertyID: propertyId,
  OwnerID: ownerId,
  Ownership_Type: 'Sole',
  Ownership_Share: 100,
  Ownership_Start_Date: start,
  Ownership_End_Date: end,
  Ownership_Status: status,
  Municipality_Assessee_No: '',
  Municipality_Holding_No: '',
  Khatian: '',
  JL_No: '',
  Deed_No: '',
  Owner_Document: '',
  Remarks: '',
  Created_By: 'Admin',
  Created_At: start,
});

test('getActiveInvoicePurposes extracts unique active purposes cleanly', () => {
  const rates: RateMaster[] = [
    {
      RateID: 'R1',
      Purpose: 'Maintenance',
      Area_Basis: 'Super_Built-up_Area',
      Rate_Per_SqFt_Unit: 2.5,
      Effective_From: '2026-01-01',
      Effective_To: null,
      Calculation_Method: 'Area × Rate',
      Applicable_To: 'All Properties',
      Status: 'Active',
      Remarks: '',
      Approved_By: 'Admin',
      Approved_At: '2026-01-01',
      File_Reference: '',
      Created_By: 'Admin',
      Created_At: '2026-01-01',
    },
    {
      RateID: 'R2',
      Purpose: 'Electricity',
      Area_Basis: 'None',
      Rate_Per_SqFt_Unit: 8,
      Effective_From: '2026-01-01',
      Effective_To: null,
      Calculation_Method: 'Quantity × Rate',
      Applicable_To: 'All Properties',
      Status: 'Active',
      Remarks: '',
      Approved_By: 'Admin',
      Approved_At: '2026-01-01',
      File_Reference: '',
      Created_By: 'Admin',
      Created_At: '2026-01-01',
    },
    {
      RateID: 'R3',
      Purpose: 'Old Water',
      Area_Basis: 'None',
      Rate_Per_SqFt_Unit: 100,
      Effective_From: '2024-01-01',
      Effective_To: '2025-12-31',
      Calculation_Method: 'Fixed Amount',
      Applicable_To: 'All Properties',
      Status: 'Inactive',
      Remarks: '',
      Approved_By: 'Admin',
      Approved_At: '2024-01-01',
      File_Reference: '',
      Created_By: 'Admin',
      Created_At: '2024-01-01',
    },
  ];
  assert.deepEqual(getActiveInvoicePurposes(rates), ['Maintenance', 'Electricity']);
});

test('resolveApplicableRateForProperty respects RatePropertyMapping, Applicable_To, and Effective dates', () => {
  const rates: RateMaster[] = [
    {
      RateID: 'R-GEN',
      Purpose: 'Maintenance',
      Area_Basis: 'Super_Built-up_Area',
      Rate_Per_SqFt_Unit: 2.5,
      Effective_From: '2026-04-01',
      Effective_To: null,
      Calculation_Method: 'Area × Rate',
      Applicable_To: 'All Properties',
      Status: 'Active',
      Remarks: '',
      Approved_By: 'Admin',
      Approved_At: '2026-04-01',
      File_Reference: '',
      Created_By: 'Admin',
      Created_At: '2026-04-01',
    },
    {
      RateID: 'R-PENT',
      Purpose: 'Maintenance',
      Area_Basis: 'Super_Built-up_Area',
      Rate_Per_SqFt_Unit: 3.5,
      Effective_From: '2026-04-01',
      Effective_To: null,
      Calculation_Method: 'Area × Rate',
      Applicable_To: 'Mapped',
      Status: 'Active',
      Remarks: '',
      Approved_By: 'Admin',
      Approved_At: '2026-04-01',
      File_Reference: '',
      Created_By: 'Admin',
      Created_At: '2026-04-01',
    },
  ];
  const mappings: RatePropertyMapping[] = [
    {
      Rate_Mapping_ID: 'RM-1',
      RateID: 'R-PENT',
      PropertyID: 'PROP-201',
      Effective_From: '2026-04-01',
      Effective_To: null,
      Status: 'Active',
      Created_By: 'Admin',
      Created_At: '2026-04-01',
    },
  ];

  // Mapped property prefers R-PENT when preferredRateId is AUTO
  assert.equal(
    resolveApplicableRateForProperty({
      propertyId: 'PROP-201',
      purpose: 'Maintenance',
      rates,
      rateMappings: mappings,
      referenceDate: '2026-05-01',
      preferredRateId: 'AUTO',
    })?.RateID,
    'R-PENT'
  );

  // Unmapped property falls back to R-GEN
  assert.equal(
    resolveApplicableRateForProperty({
      propertyId: 'PROP-101',
      purpose: 'Maintenance',
      rates,
      rateMappings: mappings,
      referenceDate: '2026-05-01',
      preferredRateId: 'AUTO',
    })?.RateID,
    'R-GEN'
  );

  // Date before Effective_From rejects
  assert.equal(
    resolveApplicableRateForProperty({
      propertyId: 'PROP-101',
      purpose: 'Maintenance',
      rates,
      rateMappings: mappings,
      referenceDate: '2026-03-01',
      preferredRateId: 'AUTO',
    }),
    null
  );
});

test('lookupLatestElectricityReading strictly isolates by both PropertyID and Ownership_ID and ignores cancelled bills', () => {
  const invoices: Partial<InvoiceRegister>[] = [
    {
      InvoiceID: 'INV-OLD-OWNER',
      Invoice_Number: 'INV-2026-0001',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-OLD',
      Purpose: 'Electricity',
      Billing_Date: '2026-01-31',
      Bill_Period_To: '2026-01-31',
      Invoice_Status: 'Paid',
      Electricity_Meter_Reading: 4200,
      Electricity_Meter_Reading_Date: '2026-01-30',
    },
    {
      InvoiceID: 'INV-NEW-1',
      Invoice_Number: 'INV-2026-0002',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-NEW',
      Purpose: 'Electricity',
      Billing_Date: '2026-02-28',
      Bill_Period_To: '2026-02-28',
      Invoice_Status: 'Paid',
      Electricity_Meter_Reading: 4350,
      Electricity_Meter_Reading_Date: '2026-02-27',
    },
    {
      InvoiceID: 'INV-NEW-CANCELLED',
      Invoice_Number: 'INV-2026-0003',
      PropertyID: 'PROP-101',
      Ownership_ID: 'OSH-NEW',
      Purpose: 'Electricity',
      Billing_Date: '2026-03-31',
      Bill_Period_To: '2026-03-31',
      Invoice_Status: 'Cancelled',
      Electricity_Meter_Reading: 9999,
      Electricity_Meter_Reading_Date: '2026-03-30',
    },
  ];

  // For OSH-NEW, finds 4350 (ignores cancelled 9999 and ignores OSH-OLD 4200)
  const newOwnerLookup = lookupLatestElectricityReading({
    propertyId: 'PROP-101',
    ownershipId: 'OSH-NEW',
    invoices,
  });
  assert.equal(newOwnerLookup.found, true);
  assert.equal(newOwnerLookup.reading, 4350);
  assert.equal(newOwnerLookup.readingDate, '2026-02-27');

  // For a fresh ownership OSH-BRAND-NEW on PROP-101, does NOT inherit prior reading (found === false), gives hint only
  const brandNewOwnerLookup = lookupLatestElectricityReading({
    propertyId: 'PROP-101',
    ownershipId: 'OSH-BRAND-NEW',
    invoices,
  });
  assert.equal(brandNewOwnerLookup.found, false);
  assert.equal(brandNewOwnerLookup.reading, null);
  assert.equal(brandNewOwnerLookup.priorOwnerHint?.reading, 4350);
});

test('validateElectricityMeterInputs blocks lower readings & earlier dates unless Admin enables meter reset with reason', () => {
  const invalidLower = validateElectricityMeterInputs({
    previousReading: 1500,
    currentReading: 1200,
    previousReadingDate: '2026-04-30',
    currentReadingDate: '2026-05-31',
    allowMeterReset: false,
    userRole: 'Admin',
  });
  assert.equal(invalidLower.valid, false);
  assert.match(String(invalidLower.error), /cannot be lower/i);

  const invalidDate = validateElectricityMeterInputs({
    previousReading: 1500,
    currentReading: 1600,
    previousReadingDate: '2026-04-30',
    currentReadingDate: '2026-04-25',
    allowMeterReset: false,
    userRole: 'Admin',
  });
  assert.equal(invalidDate.valid, false);
  assert.match(String(invalidDate.error), /cannot be earlier/i);

  const nonAdminReset = validateElectricityMeterInputs({
    previousReading: 1500,
    currentReading: 120,
    previousReadingDate: '2026-04-30',
    currentReadingDate: '2026-05-31',
    allowMeterReset: true,
    meterResetReason: 'New meter installed',
    userRole: 'Accountant',
  });
  assert.equal(nonAdminReset.valid, false);
  assert.match(String(nonAdminReset.error), /Only Admin/i);

  const validAdminReset = validateElectricityMeterInputs({
    previousReading: 1500,
    currentReading: 120,
    previousReadingDate: '2026-04-30',
    currentReadingDate: '2026-05-31',
    allowMeterReset: true,
    meterResetReason: 'Meter replaced on 01-May-2026',
    userRole: 'Admin',
  });
  assert.equal(validAdminReset.valid, true);
  assert.equal(validAdminReset.unitsConsumed, 120);
});

test('computePropertyInvoicePreviewRow calculates Maintenance and Electricity invoices identically to backend spec', () => {
  const prop = makeProperty('PROP-101', 'A-101', 1200);
  const owner = makeOwner('OWN-1', 'Kartick Das');
  const osh = makeOwnership('OSH-1', 'PROP-101', 'OWN-1', '2025-01-01');
  const maintRate: RateMaster = {
    RateID: 'RATE-M',
    Purpose: 'Maintenance',
    Area_Basis: 'Super_Built-up_Area',
    Rate_Per_SqFt_Unit: 2.5,
    Effective_From: '2026-01-01',
    Effective_To: null,
    Calculation_Method: 'Area × Rate',
    Applicable_To: 'All Properties',
    Status: 'Active',
    Remarks: '',
    Approved_By: 'Admin',
    Approved_At: '2026-01-01',
    File_Reference: '',
    Created_By: 'Admin',
    Created_At: '2026-01-01',
  };
  const elecRate: RateMaster = {
    ...maintRate,
    RateID: 'RATE-E',
    Purpose: 'Electricity',
    Area_Basis: 'None',
    Rate_Per_SqFt_Unit: 8.5,
    Calculation_Method: 'Quantity × Rate',
  };

  const maintEligibility = evaluatePropertyEligibilityForBatch({
    property: prop,
    purpose: 'Maintenance',
    rates: [maintRate, elecRate],
    ownerships: [osh],
    owners: [owner],
    invoices: [],
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    billingDate: '2026-05-01',
    preferredRateId: 'RATE-M',
  });
  assert.equal(maintEligibility.eligible, true);

  const maintRow = computePropertyInvoicePreviewRow({
    eligibility: maintEligibility,
    draft: {
      propertyId: 'PROP-101',
      lateFee: 100,
      discount: 50,
      adjustment: -150,
      previousReadingInput: '',
      currentReadingInput: '',
      readingDate: '2026-05-31',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Maintenance',
  });
  assert.equal(maintRow.valid, true);
  assert.equal(maintRow.chargeAmount, 3000); // 1200 * 2.5
  assert.equal(maintRow.netChargeAmount, 2900); // 3000 + 100 - 50 - 150

  // Negative net amount rejected cleanly
  const badNetRow = computePropertyInvoicePreviewRow({
    eligibility: maintEligibility,
    draft: {
      propertyId: 'PROP-101',
      lateFee: 0,
      discount: 4000,
      adjustment: 0,
      previousReadingInput: '',
      currentReadingInput: '',
      readingDate: '2026-05-31',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Maintenance',
  });
  assert.equal(badNetRow.valid, false);
  assert.match(String(badNetRow.error), /cannot be negative/i);

  // Electricity with auto-fetched previous reading
  const prevElectricInvoice: Partial<InvoiceRegister> = {
    InvoiceID: 'INV-E1',
    Invoice_Number: 'INV-2026-0100',
    PropertyID: 'PROP-101',
    Ownership_ID: 'OSH-1',
    Purpose: 'Electricity',
    Bill_Period_From: '2026-04-01',
    Bill_Period_To: '2026-04-30',
    Billing_Date: '2026-04-30',
    Invoice_Status: 'Unpaid',
    Electricity_Meter_Reading: 1250,
    Electricity_Meter_Reading_Date: '2026-04-30',
  };
  const elecEligibility = evaluatePropertyEligibilityForBatch({
    property: prop,
    purpose: 'Electricity',
    rates: [maintRate, elecRate],
    ownerships: [osh],
    owners: [owner],
    invoices: [prevElectricInvoice as InvoiceRegister],
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    billingDate: '2026-05-31',
    preferredRateId: 'RATE-E',
  });
  assert.equal(elecEligibility.eligible, true);
  assert.equal(elecEligibility.previousElectricity?.reading, 1250);

  const elecRow = computePropertyInvoicePreviewRow({
    eligibility: elecEligibility,
    draft: {
      propertyId: 'PROP-101',
      lateFee: 50,
      discount: 0,
      adjustment: 0,
      previousReadingInput: '1250',
      currentReadingInput: '1400',
      readingDate: '2026-05-31',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Electricity',
  });
  assert.equal(elecRow.valid, true);
  assert.equal(elecRow.unitsConsumed, 150);
  assert.equal(elecRow.chargeAmount, 1275); // 150 * 8.5
  assert.equal(elecRow.netChargeAmount, 1325); // 1275 + 50
});

test('resolveSingleOwnershipForPeriod rejects periods spanning ownership transfers', () => {
  const osh1 = makeOwnership('OSH-1', 'PROP-101', 'OWN-1', '2024-01-01', '2026-05-15', 'Transferred');
  const osh2 = makeOwnership('OSH-2', 'PROP-101', 'OWN-2', '2026-05-16', null, 'Current');
  const spanned = resolveSingleOwnershipForPeriod({
    propertyId: 'PROP-101',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    ownerships: [osh1, osh2],
  });
  assert.equal(spanned.ownership, null);
  assert.ok(spanned.error);

  const splitFirst = resolveSingleOwnershipForPeriod({
    propertyId: 'PROP-101',
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-15',
    ownerships: [osh1, osh2],
  });
  assert.equal(splitFirst.ownership?.Ownership_ID, 'OSH-1');
});

test('resolvePropertyAreaForBasis resolves Super_Built-up_Area separately from Structural_Area', () => {
  const prop = makeProperty('PROP-101', '101', 1200);
  // prop.Structural_Area is 1100, prop.Super_Built_up_Area is 1200
  assert.equal(resolvePropertyAreaForBasis(prop, 'Super_Built-up_Area'), 1200);
  assert.equal(resolvePropertyAreaForBasis(prop, 'Super_Built_up_Area'), 1200);
  assert.equal(resolvePropertyAreaForBasis(prop, 'Structural_Area'), 1100);
});

test('normalizeAreaBasis, resolvePropertyAreaForBasis, and computePropertyInvoicePreviewRow map Carpet & Super_Built-up with Area x Rate cleanly', () => {
  assert.equal(normalizeAreaBasis('Carpet'), 'Carpet_Area');
  assert.equal(normalizeAreaBasis('Super_Built-up'), 'Super_Built-up_Area');
  assert.equal(normalizeAreaBasis('Super Built-up'), 'Super_Built-up_Area');
  assert.equal(normalizeAreaBasis('Structural'), 'Structural_Area');
  assert.equal(normalizeAreaBasis('Allocated_Common'), 'Allocated_Common_Area');

  // Raw sheet row where column is literally named "Super_Built-up" and values are comma-formatted
  const rawProp = {
    PropertyID: 'PROP-RAW-1',
    Flat_No: '301',
    Block_Tower: 'A',
    Floor_No: 3,
    Property_Type: '3BHK',
    Carpet_Area: '1,050',
    Allocated_Common_Area: '120',
    Structural_Area: '1,170',
    'Super_Built-up': '1,320',
    Occupancy_Status: 'Self Occupied',
    Property_Status: 'Active',
  } as unknown as PropertyMaster;

  assert.equal(resolvePropertyAreaForBasis(rawProp, 'Carpet'), 1050);
  assert.equal(resolvePropertyAreaForBasis(rawProp, 'Super_Built-up'), 1320);
  assert.equal(resolvePropertyAreaForBasis(rawProp, 'Structural'), 1170);
  assert.equal(resolvePropertyAreaForBasis(rawProp, 'Allocated_Common'), 120);

  const owner = makeOwner('OWN-301', 'Test Owner');
  const osh = makeOwnership('OSH-301', 'PROP-RAW-1', 'OWN-301', '2025-01-01');
  const rateWithAsciiX = {
    RateID: 'RATE-M-X',
    Purpose: 'Maintenance',
    Area_Basis: 'Super_Built-up',
    Rate_Per_SqFt_Unit: 2.5,
    Effective_From: '2026-01-01',
    Effective_To: null,
    Calculation_Method: 'Area x Rate',
    Applicable_To: 'All Properties',
    Status: 'Active',
    Remarks: '',
    Approved_By: 'Admin',
    Approved_At: '2026-01-01',
    File_Reference: '',
    Created_By: 'Admin',
    Created_At: '2026-01-01',
  } as unknown as RateMaster;

  const elig = evaluatePropertyEligibilityForBatch({
    property: rawProp,
    purpose: 'Maintenance',
    rates: [rateWithAsciiX],
    ownerships: [osh],
    owners: [owner],
    invoices: [],
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    billingDate: '2026-05-01',
  });
  assert.equal(elig.eligible, true);

  const preview = computePropertyInvoicePreviewRow({
    eligibility: elig,
    draft: {
      propertyId: 'PROP-RAW-1',
      lateFee: 0,
      discount: 0,
      adjustment: 0,
      previousReadingInput: '',
      currentReadingInput: '',
      readingDate: '',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Maintenance',
  });
  assert.equal(preview.valid, true);
  assert.equal(preview.calculationMethod, 'Area × Rate');
  assert.equal(preview.areaBasis, 'Super_Built-up_Area');
  assert.equal(preview.areaSqFt, 1320);
  assert.equal(preview.unitOfMeasure, 'Sq.Ft.');
  assert.equal(preview.chargeAmount, 3300); // 1320 * 2.5
  assert.equal(preview.netChargeAmount, 3300);
});

test('computePropertyInvoicePreviewRow applies whole-rupee Net Amount round-off and stores difference in Discount', () => {
  const prop = makeProperty('PROP-RO', '401', 1000);
  const owner = makeOwner('OWN-RO', 'Round Off Resident');
  const osh = makeOwnership('OSH-RO', 'PROP-RO', 'OWN-RO', '2025-01-01');
  const rateDown: RateMaster = {
    RateID: 'RATE-RO-DOWN',
    Purpose: 'Fixed Fee',
    Area_Basis: 'None',
    Rate_Per_SqFt_Unit: 1250.49,
    Effective_From: '2026-01-01',
    Effective_To: null,
    Calculation_Method: 'Fixed Amount',
    Applicable_To: 'All Properties',
    Status: 'Active',
    Remarks: '',
    Approved_By: 'Admin',
    Approved_At: '2026-01-01',
    File_Reference: '',
    Created_By: 'Admin',
    Created_At: '2026-01-01',
  };
  const eligDown = evaluatePropertyEligibilityForBatch({
    property: prop,
    purpose: 'Fixed Fee',
    rates: [rateDown],
    ownerships: [osh],
    owners: [owner],
    invoices: [],
    billPeriodFrom: '2026-05-01',
    billPeriodTo: '2026-05-31',
    billingDate: '2026-05-01',
  });
  const rowDown = computePropertyInvoicePreviewRow({
    eligibility: eligDown,
    draft: {
      propertyId: 'PROP-RO',
      lateFee: 0,
      discount: 0,
      adjustment: 0,
      previousReadingInput: '',
      currentReadingInput: '',
      readingDate: '',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Fixed Fee',
  });
  assert.equal(rowDown.valid, true);
  assert.equal(rowDown.calculatedNetChargeAmount, 1250.49);
  assert.equal(rowDown.netChargeAmount, 1250);
  assert.equal(rowDown.roundOffAdjustment, 0.49);
  assert.equal(rowDown.discount, 0.49);

  const rowUp = computePropertyInvoicePreviewRow({
    eligibility: {
      ...eligDown,
      rate: { ...rateDown, Rate_Per_SqFt_Unit: 1350.75 },
    },
    draft: {
      propertyId: 'PROP-RO',
      lateFee: 0,
      discount: 100,
      adjustment: 0,
      previousReadingInput: '',
      currentReadingInput: '',
      readingDate: '',
      meterResetApproved: false,
      meterResetReason: '',
    },
    userRole: 'Admin',
    purpose: 'Fixed Fee',
  });
  assert.equal(rowUp.valid, true);
  assert.equal(rowUp.calculatedNetChargeAmount, 1250.75);
  assert.equal(rowUp.netChargeAmount, 1251);
  assert.equal(rowUp.roundOffAdjustment, -0.25);
  assert.equal(rowUp.originalDiscount, 100);
  assert.equal(rowUp.discount, 99.75);
});

