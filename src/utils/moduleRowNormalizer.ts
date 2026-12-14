/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { normalizeAreaBasis } from './invoiceGenerationHelpers';

export const keyOfHeader = (h: string): string =>
  String(h || '')
    .trim()
    .replace(/[.\/()-]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

const HEADER_ALIASES: Record<string, string> = {
  Flat_No: 'Flat_No',
  Flat_No_: 'Flat_No',
  'Flat_No.': 'Flat_No',
  Floor_No: 'Floor_No',
  Block_Tower: 'Block_Tower',
  Property_Type: 'Property_Type',
  Cover_Area: 'Carpet_Area',
  Cover: 'Carpet_Area',
  Carpet_Area: 'Carpet_Area',
  Carpet: 'Carpet_Area',
  Coridoor_Area: 'Allocated_Common_Area',
  Corridor_Area: 'Allocated_Common_Area',
  Corridor: 'Allocated_Common_Area',
  Allocated_Common_Area: 'Allocated_Common_Area',
  Allocated_Common: 'Allocated_Common_Area',
  Common_Area: 'Allocated_Common_Area',
  Common: 'Allocated_Common_Area',
  Super_Buildup_Area: 'Structural_Area',
  Super_Builtup_Area: 'Structural_Area',
  Structural_Area: 'Structural_Area',
  Structural: 'Structural_Area',
  Built_up_Area: 'Structural_Area',
  Total_Area: 'Super_Built_up_Area',
  Super_Built_up_Area: 'Super_Built_up_Area',
  Super_Built_up: 'Super_Built_up_Area',
  Occupancy_Status: 'Occupancy_Status',
  Property_Status: 'Property_Status',
  Owner_Name: 'Owner_Name',
  Email_ID: 'Email_ID',
  Mobile_No: 'Mobile_No',
  Invoice_ID: 'InvoiceID',
  Invoice_No: 'Invoice_Number',
  InvoiceNo: 'Invoice_Number',
  Bill_No: 'Invoice_Number',
  Property_ID: 'PropertyID',
  Owner_ID: 'OwnerID',
  Rate_ID: 'RateID',
  OwnershipID: 'Ownership_ID',
  TransactionID: 'Transaction_ID',
  Txn_ID: 'Transaction_ID',
  Receipt_Transaction_ID: 'Transaction_ID',
  Receipt_No: 'Receipt_Number',
  ReceiptNo: 'Receipt_Number',
  Date_of_Received: 'Date_Of_Received',
  Date_Of_Receipt: 'Date_Of_Received',
  Receipt_Date: 'Date_Of_Received',
  Received_Date: 'Date_Of_Received',
  Amount_Received: 'Received_Amount',
  Receipt_Amount: 'Received_Amount',
  Receipt_Mode: 'Received_Mode',
  UTR_Ref: 'Received_Reference',
  Reference_No: 'Received_Reference',
  Unallocated_Amt: 'Unallocated_Amount',
  Advance_Balance: 'Unallocated_Amount',
  AllocationID: 'Allocation_ID',
  Alloc_ID: 'Allocation_ID',
  Invoice_Amt: 'Invoice_Amount',
  Bill_Amount: 'Invoice_Amount',
  Allocated_Amt: 'Allocated_Amount',
  Allocation_Amount: 'Allocated_Amount',
  Allocation_Amt: 'Allocated_Amount',
  AllocationDate: 'Allocation_Date',
  Allocated_Date: 'Allocation_Date',
  OS_Before: 'Outstanding_Before',
  O_S_Before: 'Outstanding_Before',
  OS_After: 'Outstanding_After',
  O_S_After: 'Outstanding_After',
  Prev_Paid: 'Previously_Paid',
  Net_Charge: 'Net_Charge_Amount',
  Net_Amount: 'Net_Charge_Amount',
  Rate_Status: 'Status',
  Rate_Sq_Ft_Unit: 'Rate_Per_SqFt_Unit',
  Rate_Per_Sq_Ft_Unit: 'Rate_Per_SqFt_Unit',
  Rate_Per_SqFt: 'Rate_Per_SqFt_Unit',
  Rate_Per_Unit: 'Rate_Per_SqFt_Unit',
  Rate_Unit: 'Rate_Per_SqFt_Unit',
  Rate: 'Rate_Per_SqFt_Unit',
  AreaBasis: 'Area_Basis',
  Calc_Method: 'Calculation_Method',
  Electricity_Meter_Reading: 'Electricity_Meter_Reading',
  Electricity_Meter_Reading_Date: 'Electricity_Meter_Reading_Date',
  Billing_Period_From: 'Bill_Period_From',
  Period_From: 'Bill_Period_From',
  Billing_Period_To: 'Bill_Period_To',
  Period_To: 'Bill_Period_To',
  Invoice_Purpose: 'Purpose',
};

// Only true numeric/monetary/area/quantity/order fields should be coerced from strings to JS Numbers.
// Identifiers (PropertyID, Ownership_ID, OwnerID, Transaction_ID, InvoiceID, Allocation_ID, UserID),
// Flat numbers ("0101"), Receipt/Invoice numbers, UTR references, and phone numbers MUST stay strings.
const NUMERIC_MODULE_FIELDS = new Set<string>([
  'Floor_No',
  'Carpet_Area',
  'Allocated_Common_Area',
  'Structural_Area',
  'Super_Built_up_Area',
  'Ownership_Share',
  'Rate_Per_SqFt_Unit',
  'Area_SqFt',
  'Quantity',
  'Charge_Amount',
  'Late_Fee',
  'Discount_Amount',
  'Adjustment_Amount',
  'Net_Charge_Amount',
  'Paid_Amount',
  'Outstanding_Amount',
  'Electricity_Meter_Reading',
  'Received_Amount',
  'Unallocated_Amount',
  'Invoice_Amount',
  'Previously_Paid',
  'Outstanding_Before',
  'Allocated_Amount',
  'Outstanding_After',
  'Payment_Amount',
  'Opening_Balance',
  'Current_Balance',
  'Display_Order',
  'Estimated_Cost',
  'Actual_Cost',
  '__row',
]);

const NUMERIC_SUFFIX_RE = /_(?:Amount|Area|Balance|Fee|Cost|Paid|Before|After|Total|Count|Share)$/i;

const shouldCoerceNumericField = (fieldName: string): boolean =>
  NUMERIC_MODULE_FIELDS.has(fieldName) || NUMERIC_SUFFIX_RE.test(fieldName);

export const normalizeModuleRows = (rows: any[]) =>
  (Array.isArray(rows) ? rows : []).map((row) => {
    const out: Record<string, any> = {};
    Object.keys(row || {}).forEach((key) => {
      let normalized = keyOfHeader(key);
      const rawHeader = String(key).trim().toLowerCase().replace(/\s+/g, '_');
      if (/^super_built[- _]up(_area)?$/.test(rawHeader)) normalized = 'Super_Built_up_Area';
      if (/^calc(?:ulation)?[- _]?method$/i.test(rawHeader)) normalized = 'Calculation_Method';
      if (/^property[_ ]?id$/i.test(rawHeader)) normalized = 'PropertyID';
      if (/^ownership[_ ]?id$/i.test(rawHeader)) normalized = 'Ownership_ID';
      if (/^owner[_ ]?id$/i.test(rawHeader)) normalized = 'OwnerID';
      if (/^flat[_ ]?no\.?$/i.test(rawHeader)) normalized = 'Flat_No';
      if (/^owner[_ ]?name$/i.test(rawHeader)) normalized = 'Owner_Name';

      normalized = HEADER_ALIASES[normalized] || normalized;
      let value = row[key];
      if (typeof value === 'string' && shouldCoerceNumericField(normalized)) {
        const trimmed = value.trim();
        if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) {
          value = Number(trimmed);
        } else if (trimmed !== '' && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(trimmed)) {
          value = Number(trimmed.replace(/,/g, ''));
        }
      }
      if (out[normalized] === undefined || out[normalized] === '') {
        out[normalized] = value;
      }
    });
    if (out.Area_Basis !== undefined && String(out.Area_Basis).trim() !== '') {
      out.Area_Basis = normalizeAreaBasis(out.Area_Basis);
    }
    if (out.Calculation_Method !== undefined && out.Calculation_Method !== null) {
      out.Calculation_Method = String(out.Calculation_Method).trim();
    }
    return out;
  });
