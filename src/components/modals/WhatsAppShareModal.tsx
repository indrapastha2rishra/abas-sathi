/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, ExternalLink, FileText, MessageCircle, X } from 'lucide-react';
import {
  buildWhatsAppShareUrl,
  canUseWhatsAppMessaging,
  normalizeWhatsAppPhone,
} from '../../utils/whatsappHelpers';
import { GeneratedPdfDocument } from '../../utils/pdfDocumentGenerator';
import { UserRole } from '../../types/database';

interface WhatsAppShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRole: UserRole;
  title: string;
  recipientName: string;
  flatNo?: string;
  initialPhone: string;
  initialMessage: string;
  createPdf?: () => GeneratedPdfDocument;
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
  recipientName,
  flatNo,
  initialPhone,
  initialMessage,
  createPdf,
}) => {
  const [phone, setPhone] = useState(initialPhone);
  const [message, setMessage] = useState(initialMessage);
  const [copied, setCopied] = useState(false);
  const [shareHint, setShareHint] = useState('');

  const pdfDoc = useMemo<GeneratedPdfDocument | null>(() => {
    if (!isOpen || !createPdf) return null;
    try {
      return createPdf();
    } catch {
      return null;
    }
  }, [isOpen, createPdf]);

  useEffect(() => {
    if (!isOpen) return;
    setPhone(initialPhone);
    setMessage(initialMessage);
    setCopied(false);
    setShareHint('');
  }, [isOpen, initialPhone, initialMessage]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !canUseWhatsAppMessaging(activeRole)) return null;

  const normalizedPhone = normalizeWhatsAppPhone(phone);
  const whatsappUrl = buildWhatsAppShareUrl(phone, message);

  const handleCopy = async () => {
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

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-share-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div className="relative w-full max-w-lg rounded-2xl border border-[#E8E1D4] bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#E8E1D4] bg-[#F7F4EC] px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <MessageCircle className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 id="whatsapp-share-modal-title" className="text-sm font-bold text-[#29352D] truncate">
                {title}
              </h3>
              <p className="text-[11px] text-gray-500 truncate">
                {recipientName}{flatNo ? ` • Flat ${flatNo}` : ''}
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

        <div className="p-5 space-y-4 text-xs">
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
            <p className="mt-1 text-[10px] text-gray-500">
              {normalizedPhone
                ? `Ready to open WhatsApp chat with +${normalizedPhone}`
                : 'No valid mobile number found — you can type one above or pick a contact in WhatsApp.'}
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
              onClick={() => void handleCopy()}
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
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
