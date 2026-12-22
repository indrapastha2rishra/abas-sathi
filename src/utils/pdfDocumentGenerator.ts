/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import type {
  BankAccountMaster,
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  OwnerMaster,
  OwnershipHistory,
  PropertyMaster,
  RateMaster,
} from '../types/database';
import {
  enrichReceiptAllocationRows,
  formatPaymentModeWithRef,
  resolveApprovedByName,
  resolveBankNameForReceipt,
  resolveStrictOwnerDetails,
} from './receiptPrintHelpers';
import { formatDateDisplay } from './dateFormat';
import { isConfirmedReceipt, roundMoney, toInvoiceAmount } from './invoiceOutstanding';
import type {
  HistoricalInvoiceAmounts,
  HistoricalOutstandingBillsResult,
  LastPaymentDetails,
} from './invoicePrintHelpers';
import { formatRupeesInWords } from './numberToWords';
import {
  formatMonthlyPaymentDescription,
  formatMonthlyReceiptDescription,
  formatMonthlyReceiptOwnerFlat,
  MonthlyPaymentStatementRow,
  MonthlyReceiptStatementRow,
} from './monthlyReceiptPaymentHelpers';

export interface GeneratedPdfDocument {
  fileName: string;
  blob: Blob;
  file: File;
  bytes: Uint8Array;
}

function sanitizePdfText(value: unknown, fallback = '-'): string {
  const cleaned = String(value ?? '')
    .replace(/[\u0980-\u09FF]+/g, ' ')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function drawSingleLinePdfText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  baseFontSize: number,
  minFontSize = 4.6
): void {
  let fontSize = baseFontSize;
  doc.setFontSize(fontSize);
  while (fontSize > minFontSize && doc.getTextWidth(text) > maxWidth) {
    fontSize = Math.round((fontSize - 0.2) * 10) / 10;
    doc.setFontSize(fontSize);
  }
  doc.text(text, x, y);
  if (fontSize !== baseFontSize) {
    doc.setFontSize(baseFontSize);
  }
}

function fmtPdfINR(amount: unknown): string {
  const num = roundMoney(toInvoiceAmount(amount));
  const sign = num < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function sanitizeFileName(raw: string): string {
  return String(raw || 'document')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function finalizePdf(doc: jsPDF, baseName: string): GeneratedPdfDocument {
  const fileName = `${sanitizeFileName(baseName)}.pdf`;
  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const file =
    typeof File !== 'undefined'
      ? new File([bytes], fileName, { type: 'application/pdf' })
      : (Object.assign(blob, { name: fileName, lastModified: Date.now() }) as unknown as File);
  return { fileName, blob, file, bytes };
}

function drawHeaderBand(
  doc: jsPDF,
  params: {
    societyName: string;
    societyAddress?: string;
    societyRegistrationNo?: string;
    badge: string;
    metaLines: string[];
  }
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(params.societyName, 'Housing Society'), margin, y, { maxWidth: 105 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(83, 107, 77);
  doc.text(sanitizePdfText(params.badge), pageW - margin, y, { align: 'right' });

  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(90, 96, 92);
  if (params.societyAddress) {
    const addrLines = doc.splitTextToSize(`Address: ${sanitizePdfText(params.societyAddress)}`, 105);
    doc.text(addrLines, margin, y);
    y += addrLines.length * 4;
  }
  if (params.societyRegistrationNo) {
    doc.text(`Reg. No.: ${sanitizePdfText(params.societyRegistrationNo)}`, margin, y);
    y += 4;
  }

  let rightY = 22;
  doc.setFontSize(8.5);
  doc.setTextColor(41, 53, 45);
  params.metaLines.forEach((line, idx) => {
    doc.setFont('helvetica', idx === 0 ? 'bold' : 'normal');
    doc.text(sanitizePdfText(line), pageW - margin, rightY, { align: 'right' });
    rightY += 4.5;
  });

  const dividerY = Math.max(y, rightY) + 3;
  doc.setDrawColor(83, 107, 77);
  doc.setLineWidth(0.6);
  doc.line(margin, dividerY, pageW - margin, dividerY);
  return dividerY + 6;
}

export function generateInvoicePdfFile(params: {
  invoice: Partial<InvoiceRegister>;
  societyName?: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
  matchedProperty?: PropertyMaster | null;
  matchedRate?: RateMaster | null;
  owners?: OwnerMaster[];
  ownerships?: OwnershipHistory[];
  historicalAmounts?: HistoricalInvoiceAmounts | null;
  lastPayment?: LastPaymentDetails | null;
  outstandingBillsAsOn?: HistoricalOutstandingBillsResult | null;
  previousMeterReading?: number | null;
  approvedByName?: string;
}): GeneratedPdfDocument {
  const {
    invoice,
    societyName = '[Society Name]',
    societyAddress = '[Society Address]',
    societyRegistrationNo = '[Society Registration Number]',
    matchedProperty,
    matchedRate,
    owners = [],
    ownerships = [],
    historicalAmounts,
    lastPayment,
    outstandingBillsAsOn,
    previousMeterReading,
    approvedByName,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;

  const invNo = String(invoice.Invoice_Number || invoice.InvoiceID || 'INVOICE').trim();
  const billingDateStr = formatDateDisplay(invoice.Billing_Date, '-');
  const dueDateStr = formatDateDisplay(invoice.Due_Date, '-');
  const periodStr = `${formatDateDisplay(invoice.Bill_Period_From, '-')} to ${formatDateDisplay(invoice.Bill_Period_To, '-')}`;

  // Header matching InvoicePrintModal View & Print Mode
  let leftY = 15;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(societyName, 'Housing Society'), margin, leftY, { maxWidth: 108 });

  leftY += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(65, 75, 68);
  const addrText = `Society Address: ${sanitizePdfText(societyAddress, '-')}`;
  const addrLines = doc.splitTextToSize(addrText, 108);
  doc.text(addrLines, margin, leftY);
  leftY += addrLines.length * 3.8;
  doc.text(
    `Society Registration No.: ${sanitizePdfText(societyRegistrationNo, '-')}`,
    margin,
    leftY
  );
  leftY += 4.2;

  // Right header column
  doc.setFillColor(238, 241, 237);
  doc.roundedRect(pageW - margin - 42, 10.5, 42, 5.2, 1, 1, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(83, 107, 77);
  doc.text('MAINTENANCE INVOICE', pageW - margin - 21, 14.1, { align: 'center' });

  let rightY = 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(invNo), pageW - margin, rightY, { align: 'right' });
  rightY += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(107, 114, 128);
  doc.text(`Billing Date: ${sanitizePdfText(billingDateStr)}`, pageW - margin, rightY, { align: 'right' });
  rightY += 4.2;

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(201, 121, 88);
  doc.text(`Due Date: ${sanitizePdfText(dueDateStr)}`, pageW - margin, rightY, { align: 'right' });
  rightY += 4;

  const dividerY = Math.max(leftY, rightY) + 1.5;
  doc.setDrawColor(83, 107, 77);
  doc.setLineWidth(0.6);
  doc.line(margin, dividerY, pageW - margin, dividerY);
  let y = dividerY + 4;

  // Billed To & Property Details Box
  const flatNo = matchedProperty?.Flat_No || invoice.Flat_Number || '-';
  const blockTowerDisplay = String(matchedProperty?.Block_Tower || '').trim() || '-';
  const floorNoRaw = matchedProperty?.Floor_No;
  const floorLabel =
    floorNoRaw !== undefined && floorNoRaw !== null && String(floorNoRaw).trim() !== ''
      ? Number(floorNoRaw) === 0
        ? 'Ground Floor'
        : `Floor ${floorNoRaw}`
      : '-';
  const propertyTypeDisplay = matchedProperty?.Property_Type || '-';
  const occupancyDisplay = matchedProperty?.Occupancy_Status || '-';

  const areaItems: Array<{ label: string; value: string }> = [];
  if (matchedProperty?.Carpet_Area != null) {
    areaItems.push({ label: 'Carpet Area', value: `${matchedProperty.Carpet_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Allocated_Common_Area != null) {
    areaItems.push({ label: 'Common Area', value: `${matchedProperty.Allocated_Common_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Structural_Area != null) {
    areaItems.push({ label: 'Structural Area', value: `${matchedProperty.Structural_Area} Sq.Ft.` });
  }
  if (matchedProperty?.Super_Built_up_Area != null) {
    areaItems.push({ label: 'Super Built-up Area', value: `${matchedProperty.Super_Built_up_Area} Sq.Ft.` });
  }
  if (areaItems.length === 0 && Number(invoice.Area_SqFt || 0) > 0) {
    const basisLabel =
      invoice.Area_Basis && invoice.Area_Basis !== 'None'
        ? String(invoice.Area_Basis).replace(/_/g, ' ')
        : 'Billing Area';
    areaItems.push({
      label: basisLabel,
      value: `${invoice.Area_SqFt} ${invoice.Unit_Of_Measure || 'Sq.Ft.'}`,
    });
  }

  const propFields: Array<{ label: string; value: string }> = [
    { label: 'Block / Tower', value: blockTowerDisplay },
    { label: 'Floor', value: floorLabel },
    { label: 'Property Type', value: propertyTypeDisplay },
    { label: 'Occupancy', value: occupancyDisplay },
    ...areaItems,
  ];
  const ownerDetails = resolveStrictOwnerDetails(invoice, owners, ownerships);
  const leftColMaxW = contentW * 0.39;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  const addrLinesBilled = doc.splitTextToSize(`Address: ${sanitizePdfText(ownerDetails.ownerAddress, 'N/A')}`, leftColMaxW);
  const emailLinesBilled = doc.splitTextToSize(`Email: ${sanitizePdfText(ownerDetails.emailId, 'N/A')}`, leftColMaxW);
  const mobileLinesBilled = doc.splitTextToSize(`Mobile: ${sanitizePdfText(ownerDetails.mobileNo, 'N/A')}`, leftColMaxW);
  doc.setFontSize(8);
  const periodLines = doc.splitTextToSize(`Billing Period: ${sanitizePdfText(periodStr)}`, leftColMaxW);

  const leftContentH =
    12 +
    addrLinesBilled.length * 3.4 +
    emailLinesBilled.length * 3.4 +
    mobileLinesBilled.length * 3.4 +
    2 +
    4.2 +
    periodLines.length * 3.6 +
    2.5;

  const propRows = Math.ceil(propFields.length / 3);
  const detailsBoxH = Math.max(24, 10 + propRows * 8.5, leftContentH);

  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentW, detailsBoxH, 2, 2, 'FD');

  const splitX = margin + contentW * 0.42;
  doc.line(splitX, y + 3, splitX, y + detailsBoxH - 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(83, 107, 77);
  doc.text('BILLED TO', margin + 3, y + 4.8);
  doc.text('PROPERTY DETAILS', splitX + 4, y + 4.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(ownerDetails.ownerName || invoice.Owner_Name || '-'), margin + 3, y + 9.8, { maxWidth: leftColMaxW });

  let billedY = y + 13.6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(65, 75, 68);
  doc.text(addrLinesBilled, margin + 3, billedY);
  billedY += addrLinesBilled.length * 3.4;
  doc.text(emailLinesBilled, margin + 3, billedY);
  billedY += emailLinesBilled.length * 3.4;
  doc.text(mobileLinesBilled, margin + 3, billedY);
  billedY += mobileLinesBilled.length * 3.4 + 1.4;

  doc.setFontSize(8);
  doc.setTextColor(41, 53, 45);
  doc.text(`Flat No: ${sanitizePdfText(flatNo)}`, margin + 3, billedY);
  billedY += 4.2;
  doc.text(periodLines, margin + 3, billedY);

  const propInnerW = contentW * 0.58 - 6;
  const colW = propInnerW / 3;
  propFields.forEach((field, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const fx = splitX + 4 + col * colW;
    const fy = y + 9.5 + row * 8.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 110, 104);
    doc.text(sanitizePdfText(field.label), fx, fy);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(41, 53, 45);
    doc.text(sanitizePdfText(field.value), fx, fy + 3.6, { maxWidth: colW - 2 });
  });

  y += detailsBoxH + 4;

  // Line items table header
  doc.setFillColor(83, 107, 77);
  doc.rect(margin, y, contentW, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(255, 255, 255);
  doc.text('Sl.', margin + 3, y + 4.7);
  doc.text('Particulars / Description', margin + 12, y + 4.7);
  doc.text('Calculation Basis', margin + 120, y + 4.7, { align: 'right' });
  doc.text('Rate', margin + 150, y + 4.7, { align: 'right' });
  doc.text('Amount (Rs.)', pageW - margin - 3, y + 4.7, { align: 'right' });
  y += 7;

  const method = String(invoice.Calculation_Method || matchedRate?.Calculation_Method || '').trim() || '-';
  const desc = String(invoice.Invoice_Description || '').trim() || '-';
  const isElectric = /electric/i.test(String(invoice.Purpose || '').trim());
  const rawReading = invoice.Electricity_Meter_Reading;
  const currentReading =
    rawReading !== '' && rawReading !== null && rawReading !== undefined && Number.isFinite(Number(rawReading))
      ? roundMoney(Number(rawReading))
      : null;
  const readingDateStr = invoice.Electricity_Meter_Reading_Date
    ? formatDateDisplay(invoice.Electricity_Meter_Reading_Date, '')
    : '';
  const unitsConsumed =
    isElectric && Number.isFinite(Number(invoice.Quantity)) && Number(invoice.Quantity) > 0
      ? roundMoney(Number(invoice.Quantity))
      : isElectric
        ? roundMoney(toInvoiceAmount(invoice.Area_SqFt))
        : null;
  const prevReading =
    typeof previousMeterReading === 'number' && Number.isFinite(previousMeterReading)
      ? roundMoney(previousMeterReading)
      : currentReading !== null && unitsConsumed !== null && currentReading >= unitsConsumed
        ? roundMoney(currentReading - unitsConsumed)
        : null;

  const meterExtraLines: string[] = [];
  if (isElectric || currentReading !== null) {
    const readingParts: string[] = [];
    if (prevReading !== null) readingParts.push(`Prev Reading: ${prevReading}`);
    if (currentReading !== null) readingParts.push(`Meter Reading: ${currentReading}`);
    if (readingParts.length) meterExtraLines.push(readingParts.join(' | '));
    const dateParts: string[] = [];
    if (readingDateStr) dateParts.push(`Reading Date: ${readingDateStr}`);
    if (unitsConsumed !== null) dateParts.push(`Units Consumed: ${unitsConsumed} Unit`);
    if (dateParts.length) meterExtraLines.push(dateParts.join(' | '));
  }

  const partText = [
    sanitizePdfText(invoice.Purpose || 'Maintenance'),
    `Calculation Method: ${sanitizePdfText(method)}`,
    `Invoice Description: ${sanitizePdfText(desc)}`,
    ...meterExtraLines,
  ].join('\n');

  const partLines = doc.splitTextToSize(partText, 84);
  const rowH = Math.max(12, partLines.length * 4 + 3.5);
  doc.setDrawColor(232, 225, 212);
  doc.rect(margin, y, contentW, rowH, 'S');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(41, 53, 45);
  doc.text('1', margin + 3, y + 4.5);
  doc.text(partLines, margin + 12, y + 4.5);
  const basisQuantityDisplay = isElectric && unitsConsumed !== null
    ? `${unitsConsumed} ${sanitizePdfText(invoice.Unit_Of_Measure, 'Unit')}`
    : `${toInvoiceAmount(invoice.Area_SqFt)} ${sanitizePdfText(invoice.Unit_Of_Measure, 'Sq.Ft.')}`;
  const rateUnitDisplay = isElectric
    ? `${fmtPdfINR(invoice.Rate_Per_SqFt_Unit)} / ${sanitizePdfText(invoice.Unit_Of_Measure, 'Unit')}`
    : `${fmtPdfINR(invoice.Rate_Per_SqFt_Unit)} / ${sanitizePdfText(invoice.Unit_Of_Measure, 'Sq.Ft.')}`;
  doc.text(
    basisQuantityDisplay,
    margin + 120,
    y + 4.5,
    { align: 'right' }
  );
  doc.text(
    rateUnitDisplay,
    margin + 150,
    y + 4.5,
    { align: 'right' }
  );
  doc.setFont('helvetica', 'bold');
  doc.text(fmtPdfINR(invoice.Charge_Amount), pageW - margin - 3, y + 4.5, { align: 'right' });
  y += rowH;

  const extraLines: Array<{ sl: string; label: string; amtText: string; color: [number, number, number] }> = [];
  if (toInvoiceAmount(invoice.Late_Fee) > 0) {
    extraLines.push({
      sl: '2',
      label: 'Late Payment Surcharge',
      amtText: `+${fmtPdfINR(invoice.Late_Fee)}`,
      color: [180, 83, 9],
    });
  }
  const pdfDiscount = toInvoiceAmount(invoice.Discount_Amount);
  if (pdfDiscount !== 0) {
    extraLines.push({
      sl: '3',
      label: pdfDiscount > 0 ? 'Early Bird Concession' : 'Discount / Round-Off Adj.',
      amtText: pdfDiscount > 0 ? `-${fmtPdfINR(pdfDiscount)}` : `+${fmtPdfINR(Math.abs(pdfDiscount))}`,
      color: pdfDiscount > 0 ? [4, 120, 87] : [180, 83, 9],
    });
  }
  if (toInvoiceAmount(invoice.Adjustment_Amount) !== 0) {
    const adj = toInvoiceAmount(invoice.Adjustment_Amount);
    extraLines.push({
      sl: '4',
      label: 'Prior Adjustment',
      amtText: adj > 0 ? `+${fmtPdfINR(adj)}` : fmtPdfINR(adj),
      color: [41, 53, 45],
    });
  }

  extraLines.forEach((line) => {
    doc.setDrawColor(232, 225, 212);
    doc.rect(margin, y, contentW, 6.5, 'S');
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(41, 53, 45);
    doc.text(line.sl, margin + 3, y + 4.4);
    doc.setTextColor(...line.color);
    doc.text(line.label, margin + 12, y + 4.4);
    doc.setFont('helvetica', 'bold');
    doc.text(line.amtText, pageW - margin - 3, y + 4.4, { align: 'right' });
    y += 6.5;
  });

  y += 4;
  doc.setDrawColor(232, 225, 212);
  doc.line(margin, y, pageW - margin, y);
  y += 3.5;

  const netPayable = historicalAmounts ? historicalAmounts.netCharge : Math.max(0, roundMoney(toInvoiceAmount(invoice.Net_Charge_Amount)));
  const paidAmt = historicalAmounts ? historicalAmounts.paidSoFar : Math.max(0, roundMoney(toInvoiceAmount(invoice.Paid_Amount)));
  const outstandingAmt = historicalAmounts
    ? historicalAmounts.outstanding
    : Math.max(0, roundMoney(netPayable - paidAmt));
  const statusLabel = historicalAmounts ? historicalAmounts.status : String(invoice.Invoice_Status || (outstandingAmt <= 0 ? 'Paid' : 'Unpaid'));

  // Payment Instructions on left + Totals box on right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text('Payment Instructions:', margin, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(65, 75, 68);
  doc.text('- Please obtain current verified bank/UPI details from your Society Admin.', margin, y + 9.8);
  doc.text('- Please quote Flat No & Invoice No in payment remarks.', margin, y + 14.2);

  const totW = 66;
  const totX = pageW - margin - totW;
  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.roundedRect(totX, y, totW, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(41, 53, 45);
  doc.text('Net Payable:', totX + 3, y + 5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(fmtPdfINR(netPayable), totX + totW - 3, y + 5, { align: 'right' });

  doc.setDrawColor(232, 225, 212);
  doc.line(totX + 3, y + 7.2, totX + totW - 3, y + 7.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('Paid So Far:', totX + 3, y + 11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(4, 120, 87);
  doc.text(fmtPdfINR(paidAmt), totX + totW - 3, y + 11, { align: 'right' });

  doc.line(totX + 3, y + 12.8, totX + totW - 3, y + 12.8);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(41, 53, 45);
  doc.text('Outstanding:', totX + 3, y + 16.5);
  doc.setTextColor(201, 121, 88);
  doc.setFontSize(9);
  doc.text(fmtPdfINR(outstandingAmt), totX + totW - 3, y + 16.5, { align: 'right' });

  const statusFill: [number, number, number] =
    statusLabel === 'Paid'
      ? [209, 250, 229]
      : statusLabel === 'Overdue'
        ? [254, 226, 226]
        : [254, 243, 199];
  const statusTextCol: [number, number, number] =
    statusLabel === 'Paid'
      ? [6, 95, 70]
      : statusLabel === 'Overdue'
        ? [153, 27, 27]
        : [146, 64, 14];
  doc.setFillColor(...statusFill);
  doc.roundedRect(totX + 14, y + 18.2, totW - 28, 4.4, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(...statusTextCol);
  doc.text(`STATUS: ${sanitizePdfText(statusLabel).toUpperCase()}`, totX + totW / 2, y + 21.3, {
    align: 'center',
  });
  y += 28;

  // Last Payment Details (4-column grid matching View & Print Mode)
  const lpBoxH = lastPayment ? 16.5 : 13;
  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.roundedRect(margin, y, contentW, lpBoxH, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(83, 107, 77);
  doc.text('LAST PAYMENT DETAILS', margin + 3, y + 4.5);

  if (lastPayment) {
    const lpCols = [
      { label: 'Last Payment Date', value: formatDateDisplay(lastPayment.lastPaymentDate, '-'), color: [41, 53, 45] as [number, number, number] },
      { label: 'Last Payment Amount', value: fmtPdfINR(lastPayment.lastPaymentAmount), color: [6, 95, 70] as [number, number, number] },
      { label: 'Mode of Payment', value: lastPayment.paymentMode || '-', color: [41, 53, 45] as [number, number, number] },
      { label: 'Received Reference', value: lastPayment.receivedReference || '-', color: [41, 53, 45] as [number, number, number] },
    ];
    const lpColW = (contentW - 6) / 4;
    lpCols.forEach((col, idx) => {
      const cx = margin + 3 + idx * lpColW;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 110, 104);
      doc.text(col.label, cx, y + 9.2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(...col.color);
      doc.text(sanitizePdfText(col.value), cx, y + 13.2, { maxWidth: lpColW - 2 });
    });
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 110, 104);
    doc.text('No Payment Recorded', margin + 3, y + 9.8);
  }
  y += lpBoxH + 3.5;

  // Outstanding Bills as on [Billing Date] (always rendered to match View & Print Mode)
  if (y + 16 > pageH - 16) {
    doc.addPage();
    y = 14;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(83, 107, 77);
  doc.text(`OUTSTANDING BILLS AS ON ${sanitizePdfText(billingDateStr)}`, margin, y);
  y += 2;

  const oRows = outstandingBillsAsOn?.rows ?? [];
  if (oRows.length > 0) {
    const colInvX = margin + 2;
    const colDateX = margin + 37;
    const colPeriodX = margin + 54;
    const colPurposeX = margin + 88;
    const colAmtR = margin + 137;
    const colPaidR = margin + 159;
    const colOutR = pageW - margin - 2;

    const drawOutstandingHeader = () => {
      doc.setFillColor(247, 244, 236);
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 5.2, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(41, 53, 45);
      doc.text('Invoice Number', colInvX, y + 3.6);
      doc.text('Billing Date', colDateX, y + 3.6);
      doc.text('Billing Period', colPeriodX, y + 3.6);
      doc.text('Purpose', colPurposeX, y + 3.6);
      doc.text('Invoice Amount', colAmtR, y + 3.6, { align: 'right' });
      doc.text('Paid Amount', colPaidR, y + 3.6, { align: 'right' });
      doc.setTextColor(201, 121, 88);
      doc.text('Outstanding Amount', colOutR, y + 3.6, { align: 'right' });
      y += 5.2;
    };
    drawOutstandingHeader();

    oRows.forEach((row) => {
      if (y + 4.8 > pageH - 16) {
        doc.addPage();
        y = 14;
        drawOutstandingHeader();
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(41, 53, 45);
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 4.4, 'S');
      drawSingleLinePdfText(
        doc,
        sanitizePdfText(row.invoiceNumber),
        colInvX,
        y + 3.1,
        colDateX - colInvX - 1.5,
        6.6
      );
      doc.setFont('helvetica', 'normal');
      doc.text(sanitizePdfText(formatDateDisplay(row.billingDate, '-')), colDateX, y + 3.1);
      const rowPeriod = `${formatDateDisplay(row.billingPeriodFrom, '-')} to ${formatDateDisplay(row.billingPeriodTo, '-')}`;
      drawSingleLinePdfText(
        doc,
        sanitizePdfText(rowPeriod),
        colPeriodX,
        y + 3.1,
        colPurposeX - colPeriodX - 1.5,
        6.6
      );
      drawSingleLinePdfText(
        doc,
        sanitizePdfText(row.purpose, '-'),
        colPurposeX,
        y + 3.1,
        colAmtR - 19 - colPurposeX,
        6.6
      );
      doc.text(fmtPdfINR(row.invoiceAmount), colAmtR, y + 3.1, { align: 'right' });
      doc.setTextColor(4, 120, 87);
      doc.text(fmtPdfINR(row.paidAmount), colPaidR, y + 3.1, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(201, 121, 88);
      doc.text(fmtPdfINR(row.outstandingAmount), colOutR, y + 3.1, { align: 'right' });
      y += 4.4;
    });

    if (y + 6 > pageH - 16) {
      doc.addPage();
      y = 14;
    }
    doc.setFillColor(247, 244, 236);
    doc.setDrawColor(232, 225, 212);
    doc.rect(margin, y, contentW, 5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(41, 53, 45);
    doc.text('Total Outstanding', colPaidR, y + 3.5, { align: 'right' });
    doc.setTextColor(201, 121, 88);
    doc.text(fmtPdfINR(outstandingBillsAsOn?.totalOutstanding ?? 0), colOutR, y + 3.5, {
      align: 'right',
    });
    y += 8;
  } else {
    doc.setFillColor(247, 244, 236);
    doc.setDrawColor(232, 225, 212);
    doc.roundedRect(margin, y, contentW, 7, 2, 2, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.4);
    doc.setTextColor(100, 110, 104);
    doc.text('No Outstanding Bills', margin + 3, y + 4.6);
    y += 10;
  }

  // Footer Signature
  if (y + 15 > pageH - 6) {
    doc.addPage();
    y = 20;
  }
  const footerY = Math.max(y + 5, pageH - 16);
  doc.setDrawColor(220, 214, 200);
  doc.line(margin, footerY - 5, pageW - margin, footerY - 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(107, 114, 128);
  doc.text('Computer generated invoice, issued under authorized society seal.', margin, footerY);
  doc.text(`Verified on: ${sanitizePdfText(formatDateDisplay(new Date()))}`, margin, footerY + 3.8);

  const resolvedInvoiceApprover =
    sanitizePdfText(approvedByName, '') ||
    sanitizePdfText(resolveApprovedByName(invoice), '');
  if (resolvedInvoiceApprover) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(41, 53, 45);
    doc.text(resolvedInvoiceApprover, pageW - margin - 22, footerY - 2.8, {
      align: 'center',
      maxWidth: 48,
    });
  }

  doc.setDrawColor(156, 163, 175);
  doc.line(pageW - margin - 44, footerY - 1.5, pageW - margin, footerY - 1.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(41, 53, 45);
  doc.text('Honorary Treasurer', pageW - margin - 22, footerY + 2.2, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(107, 114, 128);
  doc.text(sanitizePdfText(societyName, 'Housing Society'), pageW - margin - 22, footerY + 5.6, {
    align: 'center',
  });

  return finalizePdf(doc, `Invoice_${invNo}`);
}

export function generateReceiptPdfFile(params: {
  receipt: Partial<FundInflowRegister>;
  allocations?: BillWiseDetails[];
  invoices?: InvoiceRegister[];
  owners?: OwnerMaster[];
  ownerships?: OwnershipHistory[];
  bankAccounts?: BankAccountMaster[];
  includeBankDetails?: boolean;
  creatorName?: string;
  approvedByName?: string;
  verificationBaseUrl?: string;
  societyName?: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
  societyPhone?: string;
  societyEmail?: string;
  societyLogo?: string;
}): GeneratedPdfDocument {
  const {
    receipt,
    allocations = [],
    invoices = [],
    owners = [],
    ownerships = [],
    bankAccounts = [],
    includeBankDetails = true,
    approvedByName,
    societyName = 'Housing Society',
    societyAddress,
    societyRegistrationNo,
    societyPhone,
    societyEmail,
    societyLogo,
  } = params;

  const rawReceiptNumber = String(receipt.Receipt_Number || '').trim();
  if (!isConfirmedReceipt(receipt as any) || !rawReceiptNumber) {
    throw new Error(
      'Official Money Receipt PDF can only be generated for Confirmed payments with a Receipt Number.'
    );
  }

  // A5 landscape (210mm x 148mm) = exact half of an A4 portrait sheet
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a5' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 10;
  const contentW = pageW - margin * 2;

  const receiptNo = rawReceiptNumber;
  const transactionIdStr = String(receipt.Transaction_ID || '').trim();
  const dateStr = formatDateDisplay(receipt.Date_Of_Received, '-');
  const amountNum = Math.max(0, roundMoney(toInvoiceAmount(receipt.Received_Amount)));
  const amountWords = formatRupeesInWords(amountNum);
  const ownerDetails = resolveStrictOwnerDetails(receipt, owners, ownerships);
  const cleanRegNo = String(societyRegistrationNo ?? '').trim();
  const cleanPhone = String(societyPhone ?? '').trim();
  const cleanEmail = String(societyEmail ?? '').trim();
  const cleanLogo = String(societyLogo ?? '').trim();
  const flatNoStr = String(receipt.Flat_No || '').trim() || '-';
  const modeWithRef = formatPaymentModeWithRef(receipt.Received_Mode, receipt.Received_Reference);
  const enrichedAllocations = enrichReceiptAllocationRows(allocations, invoices);
  const totalAllocatedSum = roundMoney(
    enrichedAllocations.reduce((sum, item) => sum + Math.max(0, toInvoiceAmount(item.allocatedAmount)), 0)
  );

  // Compact A5 Header Band with Society Logo (or Apartment/Society Vector Emblem fallback)
  const emblemX = margin;
  const emblemY = 6.8;
  const emblemSize = 9.2;
  let renderedLogoImage = false;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(cleanLogo)) {
    try {
      const fmtMatch = cleanLogo.match(/^data:image\/(png|jpeg|jpg|webp);base64,/i);
      const imgType = fmtMatch && fmtMatch[1].toLowerCase() === 'png' ? 'PNG' : 'JPEG';
      doc.addImage(cleanLogo, imgType, emblemX, emblemY, emblemSize, emblemSize);
      renderedLogoImage = true;
    } catch {
      renderedLogoImage = false;
    }
  }
  if (!renderedLogoImage) {
    doc.setFillColor(83, 107, 77);
    doc.roundedRect(emblemX, emblemY, emblemSize, emblemSize, 1.6, 1.6, 'F');
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.45);
    // Crisp minimalist residential house emblem inside badge
    doc.line(emblemX + 1.8, emblemY + 4.8, emblemX + emblemSize / 2, emblemY + 2.0);
    doc.line(emblemX + emblemSize / 2, emblemY + 2.0, emblemX + emblemSize - 1.8, emblemY + 4.8);
    doc.line(emblemX + 2.5, emblemY + 4.4, emblemX + 2.5, emblemY + 7.4);
    doc.line(emblemX + emblemSize - 2.5, emblemY + 4.4, emblemX + emblemSize - 2.5, emblemY + 7.4);
    doc.line(emblemX + 2.5, emblemY + 7.4, emblemX + emblemSize - 2.5, emblemY + 7.4);
    doc.rect(emblemX + 3.8, emblemY + 5.2, 1.6, 2.2, 'S');
  }

  const textStartX = margin + emblemSize + 2.4;
  let y = 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(societyName, 'Housing Society'), textStartX, y, { maxWidth: 106 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(16, 98, 66);
  doc.text('MONEY RECEIPT', pageW - margin, y, { align: 'right' });

  y += 4.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(90, 96, 92);
  if (societyAddress) {
    const addrLines = doc.splitTextToSize(sanitizePdfText(societyAddress), 106);
    doc.text(addrLines, textStartX, y);
    y += addrLines.length * 3.1;
  }
  const contactLine = [
    cleanPhone ? `Tel: ${sanitizePdfText(cleanPhone)}` : '',
    cleanEmail ? `Email: ${sanitizePdfText(cleanEmail)}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (contactLine) {
    doc.setFontSize(6.8);
    doc.text(contactLine, textStartX, y, { maxWidth: 106 });
    y += 3.0;
    doc.setFontSize(7.2);
  }
  if (cleanRegNo) {
    doc.text(`Society Registration No.: ${sanitizePdfText(cleanRegNo)}`, textStartX, y);
    y += 3.2;
  }

  let rightY = 14.0;
  doc.setFontSize(7.8);
  doc.setTextColor(41, 53, 45);
  doc.setFont('helvetica', 'bold');
  doc.text(`Receipt No: ${sanitizePdfText(receiptNo)}`, pageW - margin, rightY, { align: 'right' });
  rightY += 3.4;
  if (transactionIdStr) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(90, 96, 92);
    doc.text(`Transaction ID: ${sanitizePdfText(transactionIdStr)}`, pageW - margin, rightY, { align: 'right' });
    rightY += 3.2;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(41, 53, 45);
  doc.text(`Date: ${sanitizePdfText(dateStr)}  |  ${sanitizePdfText(receipt.Receipt_Status || 'Confirmed')}`, pageW - margin, rightY, {
    align: 'right',
  });
  rightY += 3.3;

  y = Math.max(y, rightY, emblemY + emblemSize + 0.8) + 1.2;
  doc.setDrawColor(16, 98, 66);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageW - margin, y);
  y += 3.0;

  // Compact Acknowledgement box (includes Receipt Date, Received From, Owner Email, Mobile; zero Property ID)
  const metaHeaderLine =
    `Receipt Date: ${sanitizePdfText(dateStr)}   |   ` +
    `Received From: ${sanitizePdfText(ownerDetails.ownerName)}   |   ` +
    `Owner Email: ${sanitizePdfText(ownerDetails.emailId, 'N/A')}   |   ` +
    `Mobile: ${sanitizePdfText(ownerDetails.mobileNo, 'N/A')}`;
  doc.setFontSize(7.2);
  const metaHeaderLines = doc.splitTextToSize(metaHeaderLine, contentW - 6);

  const ackText =
    `Received with thanks from ${sanitizePdfText(ownerDetails.ownerName, 'Resident')} ` +
    `(Flat No: ${sanitizePdfText(flatNoStr)}) ` +
    `the sum of ${fmtPdfINR(amountNum)} (${amountWords}) ${sanitizePdfText(modeWithRef)}.`;
  doc.setFontSize(7.8);
  const ackLines = doc.splitTextToSize(ackText, contentW - 6);
  const wordsLines = doc.splitTextToSize(`Rupees in Words: ${amountWords}`, contentW - 72);
  const metaH = metaHeaderLines.length * 3.2;
  const ackH = ackLines.length * 3.5;
  const wordsH = wordsLines.length * 3.4;
  const boxH = Math.max(18.5, 4.2 + metaH + 1.4 + ackH + 1.8 + wordsH + 2.2);

  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(65, 75, 68);
  doc.text(metaHeaderLines, margin + 3, y + 3.8);

  const ackStartY = y + 3.8 + metaH + 1.1;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(41, 53, 45);
  doc.text(ackLines, margin + 3, ackStartY);

  const figY = ackStartY + ackH + 1.6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(16, 98, 66);
  doc.text(`Rupees in Figures: ${fmtPdfINR(amountNum)}`, margin + 3, figY);
  doc.setTextColor(41, 53, 45);
  doc.text(wordsLines, margin + 68, figY);
  y += boxH + 2.4;

  if (receipt.Remarks) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.9);
    doc.setTextColor(95, 100, 96);
    doc.text(`Remarks: ${sanitizePdfText(receipt.Remarks)}`, margin, y, { maxWidth: contentW });
    y += 3.5;
  }

  // Compact Bill-wise Settlement Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(83, 107, 77);
  doc.text('BILL-WISE ALLOCATION DETAILS', margin, y);
  y += 2.0;

  const maxTableBottom = pageH - 25;
  const cInvX = margin + 2;
  const cPerX = margin + 34;
  const cPurX = margin + 84;
  const cAmtR = margin + 137;
  const cAllR = margin + 163;
  const cOutR = pageW - margin - 2;

  const drawAllocTableHeader = (startY: number) => {
    doc.setFillColor(232, 225, 212);
    doc.rect(margin, startY, contentW, 5.0, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(41, 53, 45);
    doc.text('Invoice Number', cInvX, startY + 3.5);
    doc.text('Billing Period', cPerX, startY + 3.5);
    doc.text('Purpose', cPurX, startY + 3.5);
    doc.text('Outstanding Before', cAmtR, startY + 3.5, { align: 'right' });
    doc.text('Allocated Amount', cAllR, startY + 3.5, { align: 'right' });
    doc.text('Outstanding Amount', cOutR, startY + 3.5, { align: 'right' });
    return startY + 5.0;
  };

  if (enrichedAllocations.length > 0) {
    y = drawAllocTableHeader(y);

    for (const row of enrichedAllocations) {
      if (y + 4.6 > maxTableBottom) {
        doc.addPage('a5', 'landscape');
        y = 12;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(83, 107, 77);
        doc.text(`BILL-WISE ALLOCATION DETAILS (Cont.) — ${sanitizePdfText(receiptNo)}`, margin, y);
        y = drawAllocTableHeader(y + 2.0);
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(41, 53, 45);
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 4.6, 'S');
      drawSingleLinePdfText(doc, sanitizePdfText(row.invoiceNumber, 'N/A'), cInvX, y + 3.2, 30.5, 6.6);
      drawSingleLinePdfText(doc, sanitizePdfText(row.billingPeriod, 'N/A'), cPerX, y + 3.2, 48.5, 6.6);
      drawSingleLinePdfText(doc, sanitizePdfText(row.purpose, 'N/A'), cPurX, y + 3.2, 30, 6.6);
      doc.text(fmtPdfINR(row.outstandingBefore), cAmtR, y + 3.2, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(16, 98, 66);
      doc.text(fmtPdfINR(row.allocatedAmount), cAllR, y + 3.2, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(41, 53, 45);
      doc.text(fmtPdfINR(row.outstandingAmount), cOutR, y + 3.2, { align: 'right' });
      y += 4.6;
    }

    if (y + 4.8 > maxTableBottom) {
      doc.addPage('a5', 'landscape');
      y = 14;
    }
    doc.setFillColor(247, 244, 236);
    doc.setDrawColor(232, 225, 212);
    doc.rect(margin, y, contentW, 4.6, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.7);
    doc.setTextColor(41, 53, 45);
    doc.text('Total Allocated Amount', cAmtR, y + 3.2, { align: 'right' });
    doc.setTextColor(16, 98, 66);
    doc.text(fmtPdfINR(totalAllocatedSum), cAllR, y + 3.2, { align: 'right' });
    y += 4.6;
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.4);
    doc.setTextColor(100, 105, 102);
    doc.text('No invoices allocated yet. Amount remains as unallocated advance balance.', margin, y + 3.3);
    y += 6.2;
  }

  const hasExplicitUnalloc =
    receipt.Unallocated_Amount !== undefined &&
    receipt.Unallocated_Amount !== null &&
    String(receipt.Unallocated_Amount).trim() !== '';
  const unalloc = hasExplicitUnalloc
    ? Math.max(0, roundMoney(toInvoiceAmount(receipt.Unallocated_Amount)))
    : Math.max(0, roundMoney(amountNum - totalAllocatedSum));
  if (y + 7.2 > pageH - 21) {
    doc.addPage('a5', 'landscape');
    y = 14;
  }
  y += 1.5;
  if (unalloc > 0) {
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.roundedRect(margin, y, contentW, 5.6, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(146, 64, 14);
    doc.text('Unallocated Advance Balance (to be adjusted against future bills):', margin + 2.5, y + 3.8);
    doc.text(fmtPdfINR(unalloc), pageW - margin - 2.5, y + 3.8, { align: 'right' });
  } else {
    doc.setFillColor(240, 253, 244);
    doc.setDrawColor(187, 247, 208);
    doc.roundedRect(margin, y, contentW, 5.4, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.0);
    doc.setTextColor(22, 101, 52);
    doc.text('Unallocated Advance Balance:', margin + 2.5, y + 3.6);
    doc.text(fmtPdfINR(0), pageW - margin - 2.5, y + 3.6, { align: 'right' });
  }

  // A5 Footer inside bottom edge with Honorary Treasurer authorization
  const dividerFooterY = pageH - 21;
  doc.setDrawColor(210, 210, 210);
  doc.line(margin, dividerFooterY, pageW - margin, dividerFooterY);

  const footerBaseY = pageH - 12;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(16, 98, 66);
  doc.text('Valid Electronic Payment Voucher', margin, footerBaseY);
  const resolvedBankName = includeBankDetails ? resolveBankNameForReceipt(receipt as any, bankAccounts) : '';
  if (resolvedBankName) {
    doc.setFontSize(6.6);
    doc.setTextColor(100, 105, 102);
    doc.text(`Bank: ${sanitizePdfText(resolvedBankName)}`, margin, footerBaseY + 3.6);
  }

  const resolvedReceiptApprover =
    sanitizePdfText(approvedByName, '') ||
    sanitizePdfText(receipt.Approved_By_Name, '') ||
    sanitizePdfText(receipt.Approved_By, '');
  if (resolvedReceiptApprover) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(41, 53, 45);
    doc.text(resolvedReceiptApprover, pageW - margin - 23, footerBaseY - 3.3, {
      align: 'center',
      maxWidth: 46,
    });
  }

  doc.setDrawColor(156, 163, 175);
  doc.line(pageW - margin - 46, footerBaseY - 2, pageW - margin, footerBaseY - 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(41, 53, 45);
  doc.text('Honorary Treasurer', pageW - margin, footerBaseY + 2, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 105, 102);
  doc.text(sanitizePdfText(societyName), pageW - margin, footerBaseY + 5.6, { align: 'right' });

  return finalizePdf(doc, `Money_Receipt_${receiptNo}`);
}

export function generateMonthlyStatementPdfFile(params: {
  societyName?: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
  periodLabel: string;
  openingBalance: number;
  openingSource: string;
  totalReceipts: number;
  totalPayments: number;
  closingBalance: number;
  receiptRows: MonthlyReceiptStatementRow[];
  paymentRows: MonthlyPaymentStatementRow[];
  printedDate: string;
  statementTitle?: string;
  verificationTitle?: string;
  fileNamePrefix?: string;
}): GeneratedPdfDocument {
  const {
    societyName = 'Housing Society',
    societyAddress,
    societyRegistrationNo,
    periodLabel,
    openingBalance,
    openingSource,
    totalReceipts,
    totalPayments,
    closingBalance,
    receiptRows,
    paymentRows,
    printedDate,
    statementTitle = 'MONTHLY RECEIPT AND PAYMENT STATEMENT',
    verificationTitle = 'END-OF-MONTH VERIFICATION & AUTHORISATION',
    fileNamePrefix = 'Monthly_Receipt_Payment_Statement',
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 11;
  const contentW = pageW - margin * 2;
  const colGap = 4;
  const colW = (contentW - colGap) / 2;
  const leftX = margin;
  const rightX = margin + colW + colGap;

  let y = drawHeaderBand(doc, {
    societyName,
    societyAddress,
    societyRegistrationNo,
    badge: statementTitle,
    metaLines: [
      `Period: ${periodLabel}`,
      `Opening Source: ${openingSource}`,
      `Generated: ${formatDateDisplay(printedDate)}`,
    ],
  });

  // 4-box Summary Strip
  const boxW = (contentW - 9) / 4;
  const summaryBoxes = [
    { label: 'Opening Balance', val: fmtPdfINR(openingBalance) },
    { label: `Confirmed Receipts (${receiptRows.length})`, val: fmtPdfINR(totalReceipts) },
    { label: `Paid Expenses (${paymentRows.length})`, val: fmtPdfINR(totalPayments) },
    { label: 'Closing Balance', val: fmtPdfINR(closingBalance) },
  ];
  summaryBoxes.forEach((box, idx) => {
    const bx = margin + idx * (boxW + 3);
    doc.setFillColor(247, 244, 236);
    doc.setDrawColor(232, 225, 212);
    doc.roundedRect(bx, y, boxW, 12, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(95, 100, 96);
    doc.text(box.label, bx + 2.5, y + 4.3);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(41, 53, 45);
    doc.text(box.val, bx + 2.5, y + 9.6);
  });
  y += 16;

  // Side-by-Side T-Account Column Headers
  const drawColumnHeaders = (topY: number) => {
    // Left Column Header (Receipts)
    doc.setFillColor(83, 107, 77);
    doc.rect(leftX, topY, colW, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(255, 255, 255);
    doc.text('RECEIPTS (INFLOWS)', leftX + 2.5, topY + 4.7);
    doc.text('AMOUNT', leftX + colW - 2.5, topY + 4.7, { align: 'right' });

    // Right Column Header (Payments)
    doc.setFillColor(201, 121, 88);
    doc.rect(rightX, topY, colW, 7, 'F');
    doc.text('PAYMENTS (OUTFLOWS)', rightX + 2.5, topY + 4.7);
    doc.text('AMOUNT', rightX + colW - 2.5, topY + 4.7, { align: 'right' });

    return topY + 7;
  };

  // Build unified drawable entry lists for Left (Receipts) & Right (Payments)
  type TwoColEntry = {
    kind: 'opening' | 'item' | 'closing' | 'empty';
    line1Left: string;
    line1Right: string;
    line2?: string;
  };

  const leftEntries: TwoColEntry[] = [
    {
      kind: 'opening',
      line1Left: 'To Opening Bank & Cash Balance (b/d)',
      line1Right: fmtPdfINR(openingBalance),
    },
    ...(receiptRows.length > 0
      ? receiptRows.map((row) => ({
          kind: 'item' as const,
          line1Left: sanitizePdfText(formatMonthlyReceiptOwnerFlat(row, '-')),
          line1Right: fmtPdfINR(row.receivedAmount),
          line2: sanitizePdfText(formatMonthlyReceiptDescription(row)),
        }))
      : [
          {
            kind: 'empty' as const,
            line1Left: 'No confirmed cash receipts for this period.',
            line1Right: '',
          },
        ]),
  ];

  const rightEntries: TwoColEntry[] = [
    ...(paymentRows.length > 0
      ? paymentRows.map((row) => ({
          kind: 'item' as const,
          line1Left: sanitizePdfText(row.expenseCategory),
          line1Right: fmtPdfINR(row.paymentAmount),
          line2: sanitizePdfText(formatMonthlyPaymentDescription(row)),
        }))
      : [
          {
            kind: 'empty' as const,
            line1Left: 'No paid expenses disbursed for this period.',
            line1Right: '',
          },
        ]),
    {
      kind: 'closing',
      line1Left: 'By Closing Fund Balance (c/d)',
      line1Right: fmtPdfINR(closingBalance),
    },
  ];

  const measureEntry = (entry: TwoColEntry): { h: number; line1Wrapped: string[]; line2Wrapped: string[] } => {
    if (entry.kind === 'opening' || entry.kind === 'closing' || entry.kind === 'empty') {
      return { h: 6.2, line1Wrapped: [entry.line1Left], line2Wrapped: [] };
    }
    doc.setFontSize(7.4);
    const line1Wrapped = doc.splitTextToSize(entry.line1Left, colW - 26);
    doc.setFontSize(6.3);
    const line2Wrapped = entry.line2 ? doc.splitTextToSize(entry.line2, colW - 5) : [];
    const h = Math.max(8.5, line1Wrapped.length * 3.4 + line2Wrapped.length * 3 + 3.2);
    return { h, line1Wrapped, line2Wrapped };
  };

  const drawEntry = (x: number, topY: number, entry: TwoColEntry) => {
    const measured = measureEntry(entry);
    doc.setDrawColor(232, 225, 212);
    if (entry.kind === 'opening' || entry.kind === 'closing') {
      doc.setFillColor(247, 244, 236);
      doc.rect(x, topY, colW, measured.h, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      doc.setTextColor(entry.kind === 'opening' ? 83 : 16, entry.kind === 'opening' ? 107 : 98, entry.kind === 'opening' ? 77 : 66);
      doc.text(entry.line1Left, x + 2, topY + 4.3);
      doc.text(entry.line1Right, x + colW - 2, topY + 4.3, { align: 'right' });
      return topY + measured.h;
    }
    if (entry.kind === 'empty') {
      doc.rect(x, topY, colW, measured.h, 'S');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.2);
      doc.setTextColor(125, 125, 125);
      doc.text(entry.line1Left, x + 2, topY + 4.2);
      return topY + measured.h;
    }
    doc.rect(x, topY, colW, measured.h, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(41, 53, 45);
    doc.text(measured.line1Wrapped, x + 2, topY + 3.6);
    doc.text(entry.line1Right, x + colW - 2, topY + 3.6, { align: 'right' });

    if (measured.line2Wrapped.length > 0) {
      const descY = topY + 3.6 + measured.line1Wrapped.length * 3.3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.3);
      doc.setTextColor(95, 102, 98);
      doc.text(measured.line2Wrapped, x + 2, descY);
    }
    return topY + measured.h;
  };

  let li = 0;
  let ri = 0;
  let colTopY = drawColumnHeaders(y);
  let leftY = colTopY;
  let rightY = colTopY;
  const pageBottomLimit = pageH - 22;

  while (li < leftEntries.length || ri < rightEntries.length) {
    let drewAnything = false;

    while (li < leftEntries.length) {
      const nextH = measureEntry(leftEntries[li]).h;
      if (leftY + nextH > pageBottomLimit) break;
      leftY = drawEntry(leftX, leftY, leftEntries[li]);
      li += 1;
      drewAnything = true;
    }

    while (ri < rightEntries.length) {
      const nextH = measureEntry(rightEntries[ri]).h;
      if (rightY + nextH > pageBottomLimit) break;
      rightY = drawEntry(rightX, rightY, rightEntries[ri]);
      ri += 1;
      drewAnything = true;
    }

    if (li < leftEntries.length || ri < rightEntries.length) {
      if (!drewAnything) {
        // Safety guard against oversized entry
        if (li < leftEntries.length) { leftY = drawEntry(leftX, leftY, leftEntries[li]); li += 1; }
        if (ri < rightEntries.length) { rightY = drawEntry(rightX, rightY, rightEntries[ri]); ri += 1; }
      }
      doc.addPage();
      colTopY = drawColumnHeaders(14);
      leftY = colTopY;
      rightY = colTopY;
    }
  }

  // Aligned Totals Row across Left & Right Columns
  let totalY = Math.max(leftY, rightY);
  if (totalY + 10 > pageH - 14) {
    doc.addPage();
    totalY = drawColumnHeaders(14);
  }

  doc.setFillColor(239, 236, 228);
  doc.setDrawColor(83, 107, 77);
  doc.rect(leftX, totalY, colW, 7, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(41, 53, 45);
  doc.text('Total Receipts (incl. Opening)', leftX + 2, totalY + 4.7);
  doc.setTextColor(83, 107, 77);
  doc.text(fmtPdfINR(roundMoney(openingBalance + totalReceipts)), leftX + colW - 2, totalY + 4.7, { align: 'right' });

  doc.setFillColor(239, 236, 228);
  doc.setDrawColor(201, 121, 88);
  doc.rect(rightX, totalY, colW, 7, 'FD');
  doc.setTextColor(41, 53, 45);
  doc.text('Total Outflows + Closing', rightX + 2, totalY + 4.7);
  doc.setTextColor(180, 95, 65);
  doc.text(fmtPdfINR(roundMoney(totalPayments + closingBalance)), rightX + colW - 2, totalY + 4.7, { align: 'right' });

  y = totalY + 13;

  // End-of-Month Manual Verification & Authorisation Signature Blocks
  if (y + 30 > pageH - 10) {
    doc.addPage();
    y = 16;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text(sanitizePdfText(verificationTitle), margin, y);
  y += 4;

  const sigW = (contentW - 8) / 3;
  const sigLabels = [
    { title: 'Prepared By', role: 'Accountant / Office Clerk' },
    { title: 'Verified By', role: 'Honorary Secretary / Auditor' },
    { title: 'Authorised Signatory', role: 'President / Treasurer & Society Seal' },
  ];
  sigLabels.forEach((sig, idx) => {
    const sx = margin + idx * (sigW + 4);
    doc.setDrawColor(214, 206, 192);
    doc.roundedRect(sx, y, sigW, 24, 1.5, 1.5, 'S');
    doc.setDrawColor(160, 160, 160);
    doc.line(sx + 4, y + 14, sx + sigW - 4, y + 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(41, 53, 45);
    doc.text(sig.title, sx + sigW / 2, y + 18.2, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 105, 102);
    doc.text(`${sig.role} | Date: ________`, sx + sigW / 2, y + 22, { align: 'center' });
  });

  return finalizePdf(doc, `${fileNamePrefix}_${periodLabel}`);
}
