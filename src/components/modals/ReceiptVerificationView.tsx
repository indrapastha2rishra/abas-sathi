/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ShieldCheck, AlertTriangle, ArrowLeft, Receipt } from 'lucide-react';
import { parseReceiptVerificationParams } from '../../utils/receiptPrintHelpers';
import { formatRupeesInFigures } from '../../utils/numberToWords';

interface Props {
  search: string;
  onBackToApp: () => void;
}

export const ReceiptVerificationView: React.FC<Props> = ({ search, onBackToApp }) => {
  const parsed = parseReceiptVerificationParams(search);
  const { isValidDigest, fields } = parsed;

  return (
    <main className="min-h-screen bg-[#F7F4EC] text-[#29352D] flex items-center justify-center p-4">
      <section className="w-full max-w-lg rounded-3xl border border-[#E8E1D4] bg-white p-6 shadow-xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E8E1D4] pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                isValidDigest ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {isValidDigest ? <ShieldCheck className="h-6 w-6" /> : <AlertTriangle className="h-6 w-6" />}
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-[#29352D] leading-snug">
                {isValidDigest ? 'Verified Electronic Receipt' : 'Receipt Verification Warning'}
              </h1>
              <p className="text-xs text-[#29352D]/70 truncate">
                {fields.societyName || 'ABAS SATHI Housing Society'}
              </p>
            </div>
          </div>
          <span
            className={`self-start sm:self-auto shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${
              isValidDigest ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
            }`}
          >
            {isValidDigest ? 'Valid Checksum' : 'Unverified'}
          </span>
        </div>

        <div className="rounded-2xl bg-[#F7F4EC] border border-[#E8E1D4] p-4 space-y-2.5 text-sm">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#536B4D]">
            <Receipt className="h-4 w-4" />
            <span>Receipt Summary</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <span className="text-[#29352D]/60 block">Receipt Number</span>
              <strong className="text-[#29352D]">{fields.receiptNumber || 'N/A'}</strong>
            </div>
            <div>
              <span className="text-[#29352D]/60 block">Receipt Date</span>
              <strong className="text-[#29352D]">{fields.receiptDate || 'N/A'}</strong>
            </div>
            <div>
              <span className="text-[#29352D]/60 block">Receipt Status</span>
              <strong className="text-emerald-700">{fields.receiptStatus || 'N/A'}</strong>
            </div>
            <div>
              <span className="text-[#29352D]/60 block">Flat Number</span>
              <strong className="text-[#29352D]">{fields.flatNumber || 'N/A'}</strong>
            </div>
            <div>
              <span className="text-[#29352D]/60 block">Received From</span>
              <strong className="text-[#29352D]">{fields.receivedFrom || 'N/A'}</strong>
            </div>
            <div>
              <span className="text-[#29352D]/60 block">Amount Received</span>
              <strong className="text-emerald-800 text-sm">
                {formatRupeesInFigures(fields.amountReceived || 0)}
              </strong>
            </div>
          </div>
        </div>

        {!isValidDigest && (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
            The verification signature in this QR code link could not be validated. Confirm directly with your Society Office before relying on this receipt.
          </p>
        )}

        <button
          type="button"
          onClick={onBackToApp}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#536B4D] px-4 py-3 text-sm font-bold text-white hover:bg-[#3F523A] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Return to ABAS SATHI</span>
        </button>
      </section>
    </main>
  );
};
