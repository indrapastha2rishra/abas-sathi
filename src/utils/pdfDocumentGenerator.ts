/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import type {
  BillWiseDetails,
  FundInflowRegister,
  InvoiceRegister,
  PropertyMaster,
  RateMaster,
} from '../types/database';
import { formatDateDisplay } from './dateFormat';
import { roundMoney, toInvoiceAmount } from './invoiceOutstanding';
import type {
  HistoricalInvoiceAmounts,
  HistoricalOutstandingBillsResult,
  LastPaymentDetails,
} from './invoicePrintHelpers';
import { formatRupeesInWords } from './numberToWords';
import type {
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
  historicalAmounts?: HistoricalInvoiceAmounts | null;
  lastPayment?: LastPaymentDetails | null;
  outstandingBillsAsOn?: HistoricalOutstandingBillsResult | null;
}): GeneratedPdfDocument {
  const {
    invoice,
    societyName = 'Housing Society',
    societyAddress,
    societyRegistrationNo,
    matchedProperty,
    matchedRate,
    historicalAmounts,
    lastPayment,
    outstandingBillsAsOn,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentW = pageW - margin * 2;

  const invNo = String(invoice.Invoice_Number || invoice.InvoiceID || 'INVOICE').trim();
  const billingDateStr = formatDateDisplay(invoice.Billing_Date, '-');
  const dueDateStr = formatDateDisplay(invoice.Due_Date, '-');
  const periodStr = `${formatDateDisplay(invoice.Bill_Period_From, '-')} to ${formatDateDisplay(invoice.Bill_Period_To, '-')}`;

  let y = drawHeaderBand(doc, {
    societyName,
    societyAddress,
    societyRegistrationNo,
    badge: 'MAINTENANCE INVOICE',
    metaLines: [
      `Invoice No: ${invNo}`,
      `Billing Date: ${billingDateStr}`,
      `Due Date: ${dueDateStr}`,
    ],
  });

  // Billed To & Property Details Box
  const flatNo = matchedProperty?.Flat_No || invoice.Flat_Number || '-';
  const floorNoRaw = matchedProperty?.Floor_No;
  const floorLabel =
    floorNoRaw !== undefined && floorNoRaw !== null && String(floorNoRaw).trim() !== ''
      ? Number(floorNoRaw) === 0
        ? 'Ground Floor'
        : `Floor ${floorNoRaw}`
      : '-';

  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.roundedRect(margin, y, contentW, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text('BILLED TO', margin + 3, y + 5);
  doc.text('PROPERTY DETAILS', margin + contentW * 0.45, y + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(41, 53, 45);
  doc.text(sanitizePdfText(invoice.Owner_Name || 'Resident'), margin + 3, y + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Flat No: ${sanitizePdfText(flatNo)}`, margin + 3, y + 15.5);
  doc.text(`Billing Period: ${sanitizePdfText(periodStr)}`, margin + 3, y + 20);

  const propColX = margin + contentW * 0.45;
  doc.text(`Block/Tower: ${sanitizePdfText(matchedProperty?.Block_Tower, '-')}`, propColX, y + 10.5);
  doc.text(`Floor: ${sanitizePdfText(floorLabel)}`, propColX + 46, y + 10.5);
  doc.text(`Type: ${sanitizePdfText(matchedProperty?.Property_Type, '-')}`, propColX, y + 15.5);
  doc.text(`Occupancy: ${sanitizePdfText(matchedProperty?.Occupancy_Status, '-')}`, propColX + 46, y + 15.5);
  const superBuilt =
    matchedProperty?.Super_Built_up_Area != null
      ? `${matchedProperty.Super_Built_up_Area} Sq.Ft.`
      : invoice.Area_SqFt
        ? `${invoice.Area_SqFt} ${invoice.Unit_Of_Measure || 'Sq.Ft.'}`
        : '-';
  doc.text(`Area: ${sanitizePdfText(superBuilt)}`, propColX, y + 20);

  y += 30;

  // Line items table header
  doc.setFillColor(83, 107, 77);
  doc.rect(margin, y, contentW, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('Sl.', margin + 3, y + 5.3);
  doc.text('Particulars / Description', margin + 12, y + 5.3);
  doc.text('Basis', margin + 114, y + 5.3, { align: 'right' });
  doc.text('Rate', margin + 144, y + 5.3, { align: 'right' });
  doc.text('Amount', pageW - margin - 3, y + 5.3, { align: 'right' });
  y += 8;

  const method = String(invoice.Calculation_Method || matchedRate?.Calculation_Method || '').trim() || '-';
  const desc = String(invoice.Invoice_Description || '').trim() || '-';
  const partLines = doc.splitTextToSize(
    `${sanitizePdfText(invoice.Purpose || 'Maintenance')}\nCalculation Method: ${sanitizePdfText(method)}\nDescription: ${sanitizePdfText(desc)}`,
    84
  );
  const rowH = Math.max(12, partLines.length * 4.2 + 4);
  doc.setDrawColor(232, 225, 212);
  doc.rect(margin, y, contentW, rowH, 'S');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(41, 53, 45);
  doc.text('1', margin + 3, y + 5);
  doc.text(partLines, margin + 12, y + 5);
  doc.text(`${toInvoiceAmount(invoice.Area_SqFt)} ${sanitizePdfText(invoice.Unit_Of_Measure, 'Sq.Ft.')}`, margin + 114, y + 5, {
    align: 'right',
  });
  doc.text(
    `${fmtPdfINR(invoice.Rate_Per_SqFt_Unit)} / ${sanitizePdfText(invoice.Unit_Of_Measure, 'Sq.Ft.')}`,
    margin + 144,
    y + 5,
    { align: 'right' }
  );
  doc.setFont('helvetica', 'bold');
  doc.text(fmtPdfINR(invoice.Charge_Amount), pageW - margin - 3, y + 5, { align: 'right' });
  y += rowH;

  const extraLines: Array<{ sl: string; label: string; amtText: string }> = [];
  if (toInvoiceAmount(invoice.Late_Fee) > 0) {
    extraLines.push({ sl: '2', label: 'Late Payment Surcharge', amtText: `+${fmtPdfINR(invoice.Late_Fee)}` });
  }
  if (toInvoiceAmount(invoice.Discount_Amount) > 0) {
    extraLines.push({ sl: '3', label: 'Early Bird Concession / Discount', amtText: `-${fmtPdfINR(invoice.Discount_Amount)}` });
  }
  if (toInvoiceAmount(invoice.Adjustment_Amount) !== 0) {
    const adj = toInvoiceAmount(invoice.Adjustment_Amount);
    extraLines.push({
      sl: '4',
      label: 'Prior Adjustment',
      amtText: adj > 0 ? `+${fmtPdfINR(adj)}` : fmtPdfINR(adj),
    });
  }

  extraLines.forEach((line) => {
    doc.rect(margin, y, contentW, 7.5, 'S');
    doc.setFont('helvetica', 'normal');
    doc.text(line.sl, margin + 3, y + 5);
    doc.text(line.label, margin + 12, y + 5);
    doc.setFont('helvetica', 'bold');
    doc.text(line.amtText, pageW - margin - 3, y + 5, { align: 'right' });
    y += 7.5;
  });

  y += 6;
  const netPayable = historicalAmounts ? historicalAmounts.netCharge : Math.max(0, roundMoney(toInvoiceAmount(invoice.Net_Charge_Amount)));
  const paidAmt = historicalAmounts ? historicalAmounts.paidSoFar : Math.max(0, roundMoney(toInvoiceAmount(invoice.Paid_Amount)));
  const outstandingAmt = historicalAmounts
    ? historicalAmounts.outstanding
    : Math.max(0, roundMoney(netPayable - paidAmt));
  const statusLabel = historicalAmounts ? historicalAmounts.status : String(invoice.Invoice_Status || (outstandingAmt <= 0 ? 'Paid' : 'Unpaid'));

  // Totals box on right + Payment Instructions on left
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(83, 107, 77);
  doc.text('Payment Instructions:', margin, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(65, 75, 68);
  doc.text('- Please quote Flat No & Invoice No in payment remarks.', margin, y + 9);
  doc.text('- Use verified Society Bank / UPI details shared by Admin.', margin, y + 13.5);

  const totX = pageW - margin - 66;
  doc.setFillColor(247, 244, 236);
  doc.roundedRect(totX, y, 66, 24, 2, 2, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(41, 53, 45);
  doc.text('Net Payable:', totX + 3, y + 5.5);
  doc.setFont('helvetica', 'bold');
  doc.text(fmtPdfINR(netPayable), totX + 63, y + 5.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.text('Paid So Far:', totX + 3, y + 11);
  doc.text(fmtPdfINR(paidAmt), totX + 63, y + 11, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.text('Outstanding:', totX + 3, y + 16.5);
  doc.setTextColor(185, 56, 41);
  doc.text(fmtPdfINR(outstandingAmt), totX + 63, y + 16.5, { align: 'right' });

  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text(`Status: ${sanitizePdfText(statusLabel)}`, totX + 33, y + 21.5, { align: 'center' });
  y += 30;

  // Last Payment Details
  doc.setFillColor(247, 244, 236);
  doc.roundedRect(margin, y, contentW, 18, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text('LAST PAYMENT DETAILS', margin + 3, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(41, 53, 45);
  if (lastPayment) {
    doc.text(`Date: ${sanitizePdfText(formatDateDisplay(lastPayment.lastPaymentDate, '-'))}`, margin + 3, y + 10.5);
    doc.text(`Amount: ${fmtPdfINR(lastPayment.lastPaymentAmount)}`, margin + 48, y + 10.5);
    doc.text(`Mode: ${sanitizePdfText(lastPayment.paymentMode)}`, margin + 96, y + 10.5);
    doc.text(`Ref: ${sanitizePdfText(lastPayment.receivedReference)}`, margin + 135, y + 10.5);
  } else {
    doc.text('No Payment Recorded', margin + 3, y + 11.5);
  }
  y += 24;

  // Outstanding Bills as on Billing Date
  if (outstandingBillsAsOn && outstandingBillsAsOn.rows.length > 0 && y < 250) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(83, 107, 77);
    doc.text(`OUTSTANDING BILLS AS ON ${sanitizePdfText(billingDateStr)}`, margin, y);
    y += 3.5;

    doc.setFillColor(239, 236, 228);
    doc.rect(margin, y, contentW, 6.5, 'F');
    doc.setFontSize(7.5);
    doc.setTextColor(41, 53, 45);
    doc.text('Invoice No', margin + 2, y + 4.5);
    doc.text('Billing Date', margin + 38, y + 4.5);
    doc.text('Purpose', margin + 68, y + 4.5);
    doc.text('Invoice Amt', margin + 130, y + 4.5, { align: 'right' });
    doc.text('Paid', margin + 154, y + 4.5, { align: 'right' });
    doc.text('Outstanding', pageW - margin - 2, y + 4.5, { align: 'right' });
    y += 6.5;

    outstandingBillsAsOn.rows.slice(0, 8).forEach((row) => {
      if (y > 268) return;
      doc.setFont('helvetica', 'normal');
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 6, 'S');
      doc.text(sanitizePdfText(row.invoiceNumber), margin + 2, y + 4.2);
      doc.text(sanitizePdfText(formatDateDisplay(row.billingDate, '-')), margin + 38, y + 4.2);
      doc.text(sanitizePdfText(row.purpose).slice(0, 26), margin + 68, y + 4.2);
      doc.text(fmtPdfINR(row.invoiceAmount), margin + 130, y + 4.2, { align: 'right' });
      doc.text(fmtPdfINR(row.paidAmount), margin + 154, y + 4.2, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(fmtPdfINR(row.outstandingAmount), pageW - margin - 2, y + 4.2, { align: 'right' });
      y += 6;
    });

    doc.setFillColor(247, 244, 236);
    doc.rect(margin, y, contentW, 6.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.text('Total Outstanding:', margin + 120, y + 4.5);
    doc.text(fmtPdfINR(outstandingBillsAsOn.totalOutstanding), pageW - margin - 2, y + 4.5, { align: 'right' });
    y += 12;
  }

  // Footer
  const footerY = Math.max(y + 6, 272);
  doc.setDrawColor(200, 200, 200);
  doc.line(margin, footerY - 4, pageW - margin, footerY - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(110, 115, 110);
  doc.text('Computer generated invoice, issued under authorized society seal.', margin, footerY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(41, 53, 45);
  doc.text('Honorary Treasurer', pageW - margin, footerY, { align: 'right' });

  return finalizePdf(doc, `Invoice_${invNo}`);
}

export function generateReceiptPdfFile(params: {
  receipt: Partial<FundInflowRegister>;
  allocations?: BillWiseDetails[];
  societyName?: string;
  societyAddress?: string;
  societyRegistrationNo?: string;
}): GeneratedPdfDocument {
  const {
    receipt,
    allocations = [],
    societyName = 'Housing Society',
    societyAddress,
    societyRegistrationNo,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentW = pageW - margin * 2;

  const receiptNo = String(receipt.Receipt_Number || receipt.Transaction_ID || 'RECEIPT').trim();
  const dateStr = formatDateDisplay(receipt.Date_Of_Received, '-');
  const amountNum = Math.max(0, roundMoney(toInvoiceAmount(receipt.Received_Amount)));
  const amountWords = formatRupeesInWords(amountNum);

  let y = drawHeaderBand(doc, {
    societyName,
    societyAddress,
    societyRegistrationNo,
    badge: 'MONEY RECEIPT',
    metaLines: [
      `Receipt No: ${receiptNo}`,
      `Date Received: ${dateStr}`,
      `Status: ${String(receipt.Receipt_Status || 'Confirmed')}`,
    ],
  });

  // Acknowledgement box
  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  const ackText =
    `Received with thanks from ${sanitizePdfText(receipt.Owner_Name || 'Resident')} ` +
    `(Flat No: ${sanitizePdfText(receipt.Flat_No || receipt.PropertyID || '-')}, Property ID: ${sanitizePdfText(receipt.PropertyID || '-')}) ` +
    `the sum of ${fmtPdfINR(amountNum)} (${amountWords}) via ${sanitizePdfText(receipt.Received_Mode || '-')} ` +
    `(Ref: ${sanitizePdfText(receipt.Received_Reference || '-')}).`;
  const ackLines = doc.splitTextToSize(ackText, contentW - 8);
  const boxH = Math.max(26, ackLines.length * 4.8 + 14);
  doc.roundedRect(margin, y, contentW, boxH, 2, 2, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(41, 53, 45);
  doc.text(ackLines, margin + 4, y + 6.5);

  const figY = y + ackLines.length * 4.8 + 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(16, 98, 66);
  doc.text(`Rupees in Figures: ${fmtPdfINR(amountNum)}`, margin + 4, figY);
  doc.setTextColor(41, 53, 45);
  doc.text(`Rupees in Words: ${amountWords}`, margin + 72, figY, { maxWidth: contentW - 76 });
  y += boxH + 8;

  if (receipt.Remarks) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(95, 100, 96);
    doc.text(`Remarks: ${sanitizePdfText(receipt.Remarks)}`, margin, y);
    y += 6;
  }

  // Bill-wise Settlement Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(83, 107, 77);
  doc.text('BILL-WISE ALLOCATION DETAILS', margin, y);
  y += 4;

  if (allocations.length > 0) {
    doc.setFillColor(232, 225, 212);
    doc.rect(margin, y, contentW, 7, 'F');
    doc.setFontSize(8);
    doc.setTextColor(41, 53, 45);
    doc.text('Invoice No', margin + 3, y + 4.8);
    doc.text('Invoice Amt', margin + 88, y + 4.8, { align: 'right' });
    doc.text('O/S Before', margin + 120, y + 4.8, { align: 'right' });
    doc.text('Allocated', margin + 152, y + 4.8, { align: 'right' });
    doc.text('Balance Due', pageW - margin - 3, y + 4.8, { align: 'right' });
    y += 7;

    allocations.forEach((a) => {
      if (y > 260) return;
      doc.setFont('helvetica', 'normal');
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 6.8, 'S');
      doc.text(sanitizePdfText(a.Invoice_Number || a.InvoiceID), margin + 3, y + 4.6);
      doc.text(fmtPdfINR(a.Invoice_Amount), margin + 88, y + 4.6, { align: 'right' });
      doc.text(fmtPdfINR(a.Outstanding_Before), margin + 120, y + 4.6, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(fmtPdfINR(a.Allocated_Amount), margin + 152, y + 4.6, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.text(fmtPdfINR(a.Outstanding_After), pageW - margin - 3, y + 4.6, { align: 'right' });
      y += 6.8;
    });
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 105, 102);
    doc.text('No invoices allocated yet. Amount remains as unallocated advance balance.', margin, y + 4);
    y += 10;
  }

  const unalloc = roundMoney(toInvoiceAmount(receipt.Unallocated_Amount));
  if (unalloc > 0) {
    y += 4;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(253, 230, 138);
    doc.roundedRect(margin, y, contentW, 8.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 64, 14);
    doc.text('Unallocated Advance Balance (to be adjusted against future bills):', margin + 3, y + 5.6);
    doc.text(fmtPdfINR(unalloc), pageW - margin - 3, y + 5.6, { align: 'right' });
    y += 12;
  }

  const footerY = Math.max(y + 18, 250);
  doc.setDrawColor(210, 210, 210);
  doc.line(margin, footerY - 6, pageW - margin, footerY - 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(16, 98, 66);
  doc.text('Valid Electronic Payment Voucher', margin, footerY);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(41, 53, 45);
  doc.text('Authorized Signatory', pageW - margin, footerY, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(sanitizePdfText(societyName), pageW - margin, footerY + 4, { align: 'right' });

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
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;

  let y = drawHeaderBand(doc, {
    societyName,
    societyAddress,
    societyRegistrationNo,
    badge: 'MONTHLY RECEIPT & PAYMENT ACCOUNT',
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
    doc.roundedRect(bx, y, boxW, 13, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(95, 100, 96);
    doc.text(box.label, bx + 2.5, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(41, 53, 45);
    doc.text(box.val, bx + 2.5, y + 10.2);
  });
  y += 18;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 18) {
      doc.addPage();
      y = 14;
    }
  };

  // RECEIPTS SECTION
  ensureSpace(22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(83, 107, 77);
  doc.text('A. RECEIPTS (CASH / BANK INFLOWS)', margin, y);
  y += 3.5;

  const drawReceiptsHeader = () => {
    doc.setFillColor(83, 107, 77);
    doc.rect(margin, y, contentW, 6.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    doc.text('Owner Name', margin + 2, y + 4.6);
    doc.text('Flat', margin + 46, y + 4.6);
    doc.text('Date Received', margin + 62, y + 4.6);
    doc.text('Invoice Period', margin + 88, y + 4.6);
    doc.text('Mode', margin + 140, y + 4.6);
    doc.text('Amount', pageW - margin - 2, y + 4.6, { align: 'right' });
    y += 6.8;
  };
  drawReceiptsHeader();

  // Opening balance row
  doc.setFillColor(247, 244, 236);
  doc.setDrawColor(232, 225, 212);
  doc.rect(margin, y, contentW, 6.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(83, 107, 77);
  doc.text('To Opening Bank & Cash Balance (b/d)', margin + 2, y + 4.3);
  doc.text(fmtPdfINR(openingBalance), pageW - margin - 2, y + 4.3, { align: 'right' });
  y += 6.2;

  if (receiptRows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.rect(margin, y, contentW, 6.5, 'S');
    doc.text('No confirmed cash receipts for this period.', margin + 2, y + 4.5);
    y += 6.5;
  } else {
    receiptRows.forEach((row) => {
      if (y + 6.5 > pageH - 18) {
        doc.addPage();
        y = 14;
        drawReceiptsHeader();
      }
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 6.2, 'S');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(41, 53, 45);
      doc.text(sanitizePdfText(row.ownerName).slice(0, 24), margin + 2, y + 4.3);
      doc.text(sanitizePdfText(row.flatNo).slice(0, 8), margin + 46, y + 4.3);
      doc.text(sanitizePdfText(formatDateDisplay(row.dateOfReceived, '-')), margin + 62, y + 4.3);
      doc.text(sanitizePdfText(row.invoicePeriod).slice(0, 29), margin + 88, y + 4.3);
      doc.text(sanitizePdfText(row.receivedMode).slice(0, 12), margin + 140, y + 4.3);
      doc.setFont('helvetica', 'bold');
      doc.text(fmtPdfINR(row.receivedAmount), pageW - margin - 2, y + 4.3, { align: 'right' });
      y += 6.2;
    });
  }

  doc.setFillColor(239, 236, 228);
  doc.rect(margin, y, contentW, 6.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(41, 53, 45);
  doc.text('Total Receipts (incl. Opening Balance)', margin + 2, y + 4.7);
  doc.text(fmtPdfINR(roundMoney(openingBalance + totalReceipts)), pageW - margin - 2, y + 4.7, { align: 'right' });
  y += 12;

  // PAYMENTS SECTION
  ensureSpace(22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(180, 95, 65);
  doc.text('B. PAYMENTS (DISBURSED EXPENSES)', margin, y);
  y += 3.5;

  const drawPaymentsHeader = () => {
    doc.setFillColor(201, 121, 88);
    doc.rect(margin, y, contentW, 6.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    doc.text('Expense Category', margin + 2, y + 4.6);
    doc.text('Pay Date', margin + 40, y + 4.6);
    doc.text('Payee Name', margin + 62, y + 4.6);
    doc.text('Particulars', margin + 98, y + 4.6);
    doc.text('Mode', margin + 144, y + 4.6);
    doc.text('Amount', pageW - margin - 2, y + 4.6, { align: 'right' });
    y += 6.8;
  };
  drawPaymentsHeader();

  if (paymentRows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.rect(margin, y, contentW, 6.5, 'S');
    doc.text('No paid expenses disbursed for this period.', margin + 2, y + 4.5);
    y += 6.5;
  } else {
    paymentRows.forEach((row) => {
      if (y + 6.5 > pageH - 18) {
        doc.addPage();
        y = 14;
        drawPaymentsHeader();
      }
      doc.setDrawColor(232, 225, 212);
      doc.rect(margin, y, contentW, 6.2, 'S');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(41, 53, 45);
      doc.text(sanitizePdfText(row.expenseCategory).slice(0, 20), margin + 2, y + 4.3);
      doc.text(sanitizePdfText(formatDateDisplay(row.paymentDate, '-')), margin + 40, y + 4.3);
      doc.text(sanitizePdfText(row.payeeName).slice(0, 19), margin + 62, y + 4.3);
      doc.text(sanitizePdfText(row.particulars).slice(0, 25), margin + 98, y + 4.3);
      doc.text(sanitizePdfText(row.paymentMode).slice(0, 11), margin + 144, y + 4.3);
      doc.setFont('helvetica', 'bold');
      doc.text(fmtPdfINR(row.paymentAmount), pageW - margin - 2, y + 4.3, { align: 'right' });
      y += 6.2;
    });
  }

  doc.setFillColor(247, 244, 236);
  doc.rect(margin, y, contentW, 6.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(16, 98, 66);
  doc.text('By Closing Fund Balance (c/d)', margin + 2, y + 4.3);
  doc.text(fmtPdfINR(closingBalance), pageW - margin - 2, y + 4.3, { align: 'right' });
  y += 6.2;

  doc.setFillColor(239, 236, 228);
  doc.rect(margin, y, contentW, 6.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(41, 53, 45);
  doc.text('Total Outflows + Closing Balance', margin + 2, y + 4.7);
  doc.text(fmtPdfINR(roundMoney(totalPayments + closingBalance)), pageW - margin - 2, y + 4.7, { align: 'right' });
  y += 14;

  // End-of-Month Manual Verification & Authorisation Signature Blocks
  ensureSpace(34);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(83, 107, 77);
  doc.text('END-OF-MONTH VERIFICATION & AUTHORISATION', margin, y);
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

  return finalizePdf(doc, `Monthly_Receipt_Payment_${periodLabel}`);
}
