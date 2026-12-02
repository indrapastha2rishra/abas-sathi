/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Info,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import {
  BulkWhatsAppRecipientInput,
  BulkWhatsAppRecipientState,
  BulkWhatsAppSendStatus,
  buildWhatsAppShareUrl,
  canUseWhatsAppMessaging,
  normalizeWhatsAppPhone,
  prepareBulkWhatsAppRecipients,
  validateIndianMobileNumber,
} from '../../utils/whatsappHelpers';
import { GeneratedPdfDocument } from '../../utils/pdfDocumentGenerator';
import { UserRole } from '../../types/database';
import { roundMoney, toInvoiceAmount } from '../../utils/invoiceOutstanding';

interface WhatsAppShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRole: UserRole;
  title: string;
  recipientName?: string;
  flatNo?: string;
  initialPhone?: string;
  initialMessage?: string;
  createPdf?: () => GeneratedPdfDocument;
  bulkItems?: BulkWhatsAppRecipientInput[];
  createPdfForItem?: (item: BulkWhatsAppRecipientInput) => GeneratedPdfDocument;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function openExternalLink(url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export const WhatsAppShareModal: React.FC<WhatsAppShareModalProps> = ({
  isOpen,
  onClose,
  activeRole,
  title,
  recipientName = '',
  flatNo,
  initialPhone = '',
  initialMessage = '',
  createPdf,
  bulkItems,
  createPdfForItem,
}) => {
  const isBulkMode = Array.isArray(bulkItems) && bulkItems.length > 0;

  // Single-recipient state
  const [phone, setPhone] = useState(initialPhone);
  const [message, setMessage] = useState(initialMessage);
  const [copied, setCopied] = useState(false);
  const [shareHint, setShareHint] = useState('');

  // Bulk-recipient state
  const [recipients, setRecipients] = useState<BulkWhatsAppRecipientState[]>([]);
  const [activeRecipientId, setActiveRecipientId] = useState<string>('');
  const [bulkHint, setBulkHint] = useState<string>('');
  const [bulkCopied, setBulkCopied] = useState<boolean>(false);

  const pdfDoc = useMemo<GeneratedPdfDocument | null>(() => {
    if (!isOpen || isBulkMode || !createPdf) return null;
    try {
      return createPdf();
    } catch {
      return null;
    }
  }, [isOpen, isBulkMode, createPdf]);

  useEffect(() => {
    if (!isOpen) return;
    if (isBulkMode && bulkItems) {
      const prepared = prepareBulkWhatsAppRecipients(bulkItems);
      setRecipients(prepared);
      setActiveRecipientId(prepared[0]?.id || '');
      setBulkHint('');
      setBulkCopied(false);
    } else {
      setPhone(initialPhone);
      setMessage(initialMessage);
      setCopied(false);
      setShareHint('');
    }
  }, [isOpen, isBulkMode, bulkItems, initialPhone, initialMessage]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const activeRecipient = useMemo(
    () => recipients.find((r) => r.id === activeRecipientId) || recipients[0] || null,
    [recipients, activeRecipientId]
  );

  const bulkStats = useMemo(() => {
    const total = recipients.length;
    const selected = recipients.filter((r) => r.selected).length;
    const valid = recipients.filter((r) => r.phoneValid).length;
    const invalid = total - valid;
    const opened = recipients.filter((r) => r.status === 'Opened / Shared').length;
    const confirmed = recipients.filter((r) => r.status === 'Manually Confirmed').length;
    return { total, selected, valid, invalid, opened, confirmed };
  }, [recipients]);

  if (!isOpen || !canUseWhatsAppMessaging(activeRole)) return null;

  const normalizedPhone = normalizeWhatsAppPhone(phone);
  const singlePhoneCheck = validateIndianMobileNumber(phone);
  const whatsappUrl = buildWhatsAppShareUrl(phone, message);

  const handleCopySingle = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadAttachment = () => {
    if (!pdfDoc) return;
    triggerBlobDownload(pdfDoc.blob, pdfDoc.fileName);
    setShareHint(`Downloaded ${pdfDoc.fileName}. You can attach it directly in WhatsApp.`);
  };

  const handleSendViaWhatsApp = async () => {
    if (pdfDoc) {
      const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
      if (nav?.share && typeof nav.canShare === 'function') {
        try {
          if (nav.canShare({ files: [pdfDoc.file] })) {
            await nav.share({
              title,
              text: message,
              files: [pdfDoc.file],
            });
            onClose();
            return;
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
        }
      }
      triggerBlobDownload(pdfDoc.blob, pdfDoc.fileName);
    }
    openExternalLink(whatsappUrl);
    onClose();
  };

  // Bulk helpers
  const updateRecipient = (id: string, patch: Partial<BulkWhatsAppRecipientState>) => {
    setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleBulkPhoneChange = (id: string, nextPhone: string) => {
    const check = validateIndianMobileNumber(nextPhone);
    setRecipients((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              phone: nextPhone,
              phoneValid: check.valid,
              phoneError: check.error,
              selected: check.valid ? r.selected : r.selected,
            }
          : r
      )
    );
  };

  const handleDownloadRowPdf = (row: BulkWhatsAppRecipientState): GeneratedPdfDocument | null => {
    if (!createPdfForItem) return null;
    try {
      const generated = createPdfForItem(row);
      triggerBlobDownload(generated.blob, generated.fileName);
      setBulkHint(`Downloaded ${generated.fileName} for Flat ${row.flatNo}. Attach it inside WhatsApp if needed.`);
      return generated;
    } catch {
      setBulkHint(`Could not generate PDF for Flat ${row.flatNo}.`);
      return null;
    }
  };

  const handleOpenRowWhatsApp = (row: BulkWhatsAppRecipientState) => {
    const check = validateIndianMobileNumber(row.phone);
    if (!check.valid) {
      updateRecipient(row.id, { phoneValid: false, phoneError: check.error });
      setActiveRecipientId(row.id);
      setBulkHint(
        `Flat ${row.flatNo} (${row.recipientName}) needs a valid 10-digit Indian mobile number before opening WhatsApp.`
      );
      return;
    }
    let pdfFileName = '';
    if (createPdfForItem) {
      try {
        const generated = createPdfForItem(row);
        triggerBlobDownload(generated.blob, generated.fileName);
        pdfFileName = generated.fileName;
      } catch {
        // Still allow wa.me launch even if attachment fails
      }
    }
    const url = buildWhatsAppShareUrl(check.normalized, row.message);
    openExternalLink(url);
    updateRecipient(row.id, {
      phoneValid: true,
      phoneError: undefined,
      status: row.status === 'Manually Confirmed' ? 'Manually Confirmed' : 'Opened / Shared',
    });
    setBulkHint(
      pdfFileName
        ? `Opened WhatsApp chat for Flat ${row.flatNo} (+${check.normalized}) and downloaded ${pdfFileName}.`
        : `Opened WhatsApp chat for Flat ${row.flatNo} (+${check.normalized}).`
    );
  };

  const handleOpenNextPending = () => {
    const nextRow = recipients.find(
      (r) => r.selected && r.phoneValid && r.status === 'Pending'
    );
    if (!nextRow) {
      setBulkHint(
        'No pending selected recipients with a valid mobile number remain. Review any invalid numbers or confirm sent items.'
      );
      return;
    }
    setActiveRecipientId(nextRow.id);
    handleOpenRowWhatsApp(nextRow);
  };

  const handleDownloadSelectedPdfs = () => {
    if (!createPdfForItem) return;
    const targets = recipients.filter((r) => r.selected);
    if (!targets.length) {
      setBulkHint('Select at least one recipient to download PDFs.');
      return;
    }
    targets.forEach((row, idx) => {
      window.setTimeout(() => {
        try {
          const generated = createPdfForItem(row);
          triggerBlobDownload(generated.blob, generated.fileName);
        } catch {
          // ignore individual failure
        }
      }, idx * 180);
    });
    setBulkHint(`Preparing PDF downloads for ${targets.length} selected invoice(s).`);
  };

  const handleMarkSelectedConfirmed = () => {
    const selectedValidCount = recipients.filter((r) => r.selected && r.phoneValid).length;
    if (!selectedValidCount) {
      setBulkHint('Select recipients with valid mobile numbers to mark as Manually Confirmed.');
      return;
    }
    setRecipients((prev) =>
      prev.map((r) =>
        r.selected && r.phoneValid ? { ...r, status: 'Manually Confirmed' as BulkWhatsAppSendStatus } : r
      )
    );
    setBulkHint(`Marked ${selectedValidCount} recipient(s) as Manually Confirmed.`);
  };

  const handleCopyActiveMessage = async () => {
    if (!activeRecipient) return;
    try {
      await navigator.clipboard.writeText(activeRecipient.message);
      setBulkCopied(true);
      setTimeout(() => setBulkCopied(false), 2000);
    } catch {
      setBulkCopied(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-share-modal-title"
      data-testid="whatsapp-share-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        className={`relative w-full ${
          isBulkMode ? 'max-w-5xl max-h-[92vh]' : 'max-w-lg max-h-[92vh]'
        } flex flex-col rounded-2xl border border-[#E8E1D4] bg-white shadow-2xl overflow-hidden`}
      >
        <div className="shrink-0 flex items-center justify-between border-b border-[#E8E1D4] bg-[#F7F4EC] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <MessageCircle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 id="whatsapp-share-modal-title" className="text-sm font-bold text-[#29352D] truncate">
                {title}
              </h3>
              <p className="text-[11px] text-gray-500 truncate">
                {isBulkMode
                  ? `${bulkStats.total} recipient(s) • Click-to-chat via WhatsApp (wa.me)`
                  : `${recipientName}${flatNo ? ` • Flat ${flatNo}` : ''}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] cursor-pointer"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {isBulkMode ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
            {/* Honest Disclaimer & Summary Counters */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
              <Info className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <p>
                Browser click-to-chat (<span className="font-mono">wa.me</span>) opens WhatsApp with each owner&apos;s pre-filled message and downloads the PDF invoice for attachment. Automated silent background WhatsApp delivery is not performed—confirm each send after dispatching in WhatsApp.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2">
                <span className="block text-[10px] text-gray-500">Recipients</span>
                <strong className="text-sm text-[#29352D]">{bulkStats.total}</strong>
              </div>
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2">
                <span className="block text-[10px] text-gray-500">Selected</span>
                <strong className="text-sm text-[#536B4D]">{bulkStats.selected}</strong>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                <span className="block text-[10px] text-emerald-700">Valid Mobile</span>
                <strong className="text-sm text-emerald-800">{bulkStats.valid}</strong>
              </div>
              <div className="rounded-xl border border-red-200 bg-red-50/70 px-3 py-2">
                <span className="block text-[10px] text-red-700">Invalid / Missing</span>
                <strong className="text-sm text-red-800">{bulkStats.invalid}</strong>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2">
                <span className="block text-[10px] text-sky-700">Opened / Shared</span>
                <strong className="text-sm text-sky-800">{bulkStats.opened}</strong>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                <span className="block text-[10px] text-emerald-700">Manually Confirmed</span>
                <strong className="text-sm text-emerald-800">{bulkStats.confirmed}</strong>
              </div>
            </div>

            {/* Bulk Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F7F4EC] p-2.5 rounded-xl border border-[#E8E1D4]">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setRecipients((prev) => prev.map((r) => ({ ...r, selected: r.phoneValid })))
                  }
                  className="rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
                >
                  Select Valid Only
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRecipients((prev) => prev.map((r) => ({ ...r, selected: true })))
                  }
                  className="rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRecipients((prev) => prev.map((r) => ({ ...r, selected: false })))
                  }
                  className="rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {createPdfForItem && (
                  <button
                    type="button"
                    onClick={handleDownloadSelectedPdfs}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#536B4D] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#536B4D] hover:bg-[#536B4D]/10 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Selected PDFs</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleMarkSelectedConfirmed}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Mark Selected Confirmed</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenNextPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Open Next Pending on WhatsApp</span>
                </button>
              </div>
            </div>

            {bulkHint && (
              <div
                role="status"
                className="rounded-xl border border-[#536B4D]/30 bg-[#536B4D]/5 px-3 py-2 text-[11px] font-medium text-[#29352D]"
              >
                {bulkHint}
              </div>
            )}

            {/* Recipients Table */}
            <div className="rounded-xl border border-[#E8E1D4] overflow-hidden">
              <div className="max-h-[34vh] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#536B4D] text-white sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 font-semibold w-8">Sel</th>
                      <th className="px-3 py-2 font-semibold">Flat / Invoice</th>
                      <th className="px-3 py-2 font-semibold">Owner</th>
                      <th className="px-3 py-2 font-semibold">Mobile No. (Editable)</th>
                      <th className="px-3 py-2 font-semibold text-right">Net Amount</th>
                      <th className="px-3 py-2 font-semibold text-center">Status</th>
                      <th className="px-3 py-2 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E1D4]">
                    {recipients.map((row) => {
                      const isActive = activeRecipient?.id === row.id;
                      const netAmt = roundMoney(toInvoiceAmount(row.invoice.Net_Charge_Amount));
                      const invNo = String(row.invoice.Invoice_Number || row.invoice.InvoiceID || '—');
                      return (
                        <tr
                          key={row.id}
                          className={`${isActive ? 'bg-[#F7F4EC]' : 'bg-white hover:bg-neutral-50'} transition-colors`}
                        >
                          <td className="px-3 py-2 align-top">
                            <input
                              type="checkbox"
                              aria-label={`Select Flat ${row.flatNo}`}
                              checked={row.selected}
                              onChange={(e) => updateRecipient(row.id, { selected: e.target.checked })}
                              className="h-4 w-4 accent-[#536B4D] cursor-pointer mt-0.5"
                            />
                          </td>
                          <td className="px-3 py-2 align-top">
                            <div className="font-bold text-[#29352D]">Flat {row.flatNo}</div>
                            <div className="text-[10px] font-mono text-gray-500">{invNo}</div>
                          </td>
                          <td className="px-3 py-2 align-top font-medium text-[#29352D]">
                            {row.recipientName}
                          </td>
                          <td className="px-3 py-2 align-top">
                            <input
                              type="tel"
                              aria-label={`Mobile number for Flat ${row.flatNo}`}
                              value={row.phone}
                              onChange={(e) => handleBulkPhoneChange(row.id, e.target.value)}
                              placeholder="10-digit mobile"
                              className={`w-36 rounded-lg border px-2 py-1 font-mono text-[11px] focus:outline-hidden ${
                                row.phoneValid
                                  ? 'border-[#E8E1D4] bg-white text-[#29352D] focus:border-[#536B4D]'
                                  : 'border-red-300 bg-red-50 text-red-900 focus:border-red-500'
                              }`}
                            />
                            {!row.phoneValid && (
                              <span className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-red-700">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>{row.phoneError || 'Invalid mobile'}</span>
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 align-top text-right font-bold text-[#29352D] whitespace-nowrap">
                            ₹{netAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2 align-top text-center">
                            <span
                              className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                                row.status === 'Manually Confirmed'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : row.status === 'Opened / Shared'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-neutral-100 text-neutral-700'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 align-top text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setActiveRecipientId(row.id)}
                                className="rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-[10px] font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
                              >
                                Preview
                              </button>
                              {createPdfForItem && (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadRowPdf(row)}
                                  className="rounded-lg border border-[#E8E1D4] bg-white px-2 py-1 text-[10px] font-semibold text-[#536B4D] hover:bg-[#F7F4EC] cursor-pointer"
                                  title={`Download PDF for Flat ${row.flatNo}`}
                                >
                                  PDF
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenRowWhatsApp(row)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold cursor-pointer ${
                                  row.phoneValid
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    : 'bg-neutral-200 text-neutral-600 hover:bg-neutral-300'
                                }`}
                              >
                                <MessageCircle className="h-3 w-3" />
                                <span>WhatsApp</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateRecipient(row.id, {
                                    status:
                                      row.status === 'Manually Confirmed'
                                        ? 'Pending'
                                        : 'Manually Confirmed',
                                  })
                                }
                                className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                              >
                                {row.status === 'Manually Confirmed' ? 'Confirmed' : 'Confirm'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Active Recipient Message Editor */}
            {activeRecipient && (
              <div className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#29352D]">
                      Message Preview — Flat {activeRecipient.flatNo} ({activeRecipient.recipientName})
                    </span>
                    <span className="ml-2 text-[11px] text-gray-500">
                      {activeRecipient.invoice.Invoice_Number || activeRecipient.invoice.InvoiceID}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyActiveMessage()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E1D4] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#29352D] hover:bg-neutral-50 cursor-pointer"
                    >
                      {bulkCopied ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                      <span>{bulkCopied ? 'Copied' : 'Copy Text'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenRowWhatsApp(activeRecipient)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <MessageCircle className="h-3 w-3" />
                      <span>Open WhatsApp</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <textarea
                  aria-label={`Message preview for Flat ${activeRecipient.flatNo}`}
                  rows={6}
                  value={activeRecipient.message}
                  onChange={(e) => updateRecipient(activeRecipient.id, { message: e.target.value })}
                  className="w-full rounded-xl border border-[#E8E1D4] bg-white p-3 text-xs leading-relaxed text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[#E8E1D4] px-4 py-2 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
              >
                Done / Close
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-y-auto p-5 space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-[#29352D] mb-1">
                Recipient WhatsApp Mobile Number:
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 9830011111 or +91 98300 11111"
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-2 font-mono text-xs text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
              <p className={`mt-1 text-[10px] ${singlePhoneCheck.valid ? 'text-emerald-700' : 'text-amber-700'}`}>
                {normalizedPhone && singlePhoneCheck.valid
                  ? `Ready to open WhatsApp chat with +${normalizedPhone}`
                  : singlePhoneCheck.error || 'No valid Indian mobile number found — you can type one above or pick a contact in WhatsApp.'}
              </p>
            </div>

            {pdfDoc && (
              <div
                data-testid="whatsapp-pdf-attachment"
                className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white border border-emerald-200 text-emerald-700">
                    <FileText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                      Attached PDF Document
                    </p>
                    <p className="text-xs font-semibold text-[#29352D] truncate">
                      {pdfDoc.fileName}{' '}
                      <span className="font-normal text-gray-500">
                        ({Math.max(1, Math.round(pdfDoc.blob.size / 1024))} KB)
                      </span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadAttachment}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download PDF</span>
                </button>
              </div>
            )}

            <div>
              <label className="block font-semibold text-[#29352D] mb-1">
                Message Preview (Editable):
              </label>
              <textarea
                rows={8}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/70 p-3 text-xs leading-relaxed text-[#29352D] focus:border-[#536B4D] focus:outline-hidden"
              />
            </div>

            {shareHint && (
              <p className="text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                {shareHint}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E8E1D4]">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[#E8E1D4] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-neutral-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCopySingle()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2 text-xs font-semibold text-[#29352D] hover:bg-[#E8E1D4] cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Text'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSendViaWhatsApp()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs cursor-pointer"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>{pdfDoc ? 'Send PDF & Message on WhatsApp' : 'Send on WhatsApp'}</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
