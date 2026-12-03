/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, Download, FileText, X, AlertCircle, Languages, Loader2, RotateCcw } from 'lucide-react';
import { NoticeMaster } from '../../types/database';
import { formatDateDisplay } from '../../utils/dateFormat';
import { useApp } from '../../context/AppContext';
import { tx } from '../../utils/i18n';
import {
  ENGLISH_NOTICE_LANGUAGE_OPTION,
  INDIAN_CONSTITUTIONAL_LANGUAGES,
  ORIGINAL_NOTICE_LANGUAGE_OPTION,
  findNoticeLanguageOption,
  formatNoticeLanguageOptionLabel,
} from '../../utils/indianLanguages';
import {
  TranslatedNoticePayload,
  readCachedNoticeTranslation,
  translateNoticeContent,
} from '../../utils/noticeTranslation';

interface NoticeDetailModalProps {
  notice: NoticeMaster | null;
  onClose: () => void;
  onDownloadAttachment?: (fileId: string, fileName: string) => Promise<void> | void;
  downloadError?: string;
}

export const NoticeDetailModal: React.FC<NoticeDetailModalProps> = ({
  notice,
  onClose,
  onDownloadAttachment,
  downloadError,
}) => {
  const { language, t } = useApp();
  const [downloading, setDownloading] = useState(false);
  const [selectedLangCode, setSelectedLangCode] = useState<string>('original');
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState('');
  const [translatedNotice, setTranslatedNotice] = useState<TranslatedNoticePayload | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    setSelectedLangCode('original');
    setTranslating(false);
    setTranslationError('');
    setTranslatedNotice(null);
  }, [notice?.Notice_ID]);

  useEffect(() => {
    if (!notice) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [notice, onClose]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runTranslation = useCallback(
    async (targetCode: string) => {
      if (!notice) return;
      abortRef.current?.abort();

      if (targetCode === 'original') {
        setSelectedLangCode('original');
        setTranslating(false);
        setTranslationError('');
        setTranslatedNotice(null);
        return;
      }

      const rawTitle = String(notice.Notice_Title || '');
      const rawDescription = String(notice.Notice_Description || '');
      const rawCategory = String(notice.Notice_Category || 'General');
      const noticeKey = String(notice.Notice_ID || notice.Notice_Number || rawTitle || 'notice');

      setSelectedLangCode(targetCode);
      setTranslationError('');

      const cached = readCachedNoticeTranslation(
        noticeKey,
        targetCode,
        rawTitle,
        rawDescription,
        rawCategory
      );
      if (cached) {
        setTranslating(false);
        setTranslatedNotice(cached);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setTranslating(true);
      try {
        const result = await translateNoticeContent({
          noticeId: noticeKey,
          title: rawTitle,
          description: rawDescription,
          category: rawCategory,
          targetLanguage: targetCode,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setTranslatedNotice(result);
          setTranslationError('');
        }
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        setTranslatedNotice(null);
        setTranslationError(
          String(err?.message || tx(language, 'Unable to translate this notice right now.', 'এই মুহূর্তে নোটিশটি অনুবাদ করা যাচ্ছে না।'))
        );
      } finally {
        if (!controller.signal.aborted) {
          setTranslating(false);
        }
      }
    },
    [notice, language]
  );

  if (!notice) return null;

  const attachmentRef = String((notice as any).Attachment_File_ID || notice.Attachment || '').trim();
  const activeOption = findNoticeLanguageOption(selectedLangCode) || ORIGINAL_NOTICE_LANGUAGE_OPTION;
  const isShowingTranslation = Boolean(
    selectedLangCode !== 'original' &&
      translatedNotice &&
      translatedNotice.targetLanguage === selectedLangCode
  );

  const displayedCategory = isShowingTranslation
    ? translatedNotice?.translatedCategory || notice.Notice_Category || 'General'
    : notice.Notice_Category || 'General';
  const displayedTitle = isShowingTranslation
    ? translatedNotice?.translatedTitle || notice.Notice_Title
    : notice.Notice_Title;
  const displayedDescription = isShowingTranslation
    ? translatedNotice?.translatedDescription || notice.Notice_Description
    : notice.Notice_Description;

  const handleDownload = async () => {
    if (!attachmentRef || !onDownloadAttachment) return;
    setDownloading(true);
    try {
      await onDownloadAttachment(attachmentRef, notice.Notice_Title || 'notice-attachment');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="notice-detail-modal-title"
      data-testid="notice-detail-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs no-print"
    >
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-[#E8E1D4] bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="shrink-0 flex items-start justify-between gap-4 border-b border-[#E8E1D4] bg-[#F7F4EC] px-6 py-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-[#536B4D]/15 text-[#536B4D]">
                {displayedCategory}
              </span>
              {notice.Notice_Number && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-white border border-[#E8E1D4] text-gray-600">
                  {notice.Notice_Number}
                </span>
              )}
              {notice.Visibility && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white border border-[#E8E1D4] text-[#29352D]/80">
                  {notice.Visibility}
                </span>
              )}
            </div>
            <h2 id="notice-detail-modal-title" className="text-base md:text-lg font-bold text-[#29352D] break-words">
              {displayedTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tx(language, 'Close notice', 'নোটিশ বন্ধ করুন')}
            className="shrink-0 rounded-lg p-1.5 text-[#29352D]/70 hover:bg-[#E8E1D4] hover:text-[#29352D] transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Dates, Issuer & Language Switcher Strip */}
        <div className="shrink-0 border-b border-[#E8E1D4] bg-white px-6 py-2.5 space-y-2.5 text-xs text-gray-600">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#536B4D]" />
                <span>
                  {tx(language, 'Published:', 'প্রকাশিত:')} <strong className="text-[#29352D]">{formatDateDisplay(notice.Publish_Date, '—')}</strong>
                </span>
              </span>
              <span>
                {tx(language, 'Valid Till:', 'মেয়াদ:')}{' '}
                <strong className="text-[#29352D]">
                  {notice.Expiry_Date ? formatDateDisplay(notice.Expiry_Date, '—') : tx(language, 'No Expiry', 'মেয়াদহীন')}
                </strong>
              </span>
            </div>
            {notice.Created_By && (
              <span className="inline-flex items-center gap-1 text-[11px] text-gray-500">
                <FileText className="h-3.5 w-3.5 text-[#536B4D]" />
                {tx(language, 'Issued by:', 'প্রদানকারী:')} <strong className="text-[#29352D]">{notice.Created_By}</strong>
              </span>
            )}
          </div>

          {/* Constitutional Language Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E8E1D4]/70">
            <label
              htmlFor="notice-language-select"
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#29352D]"
            >
              <Languages className="h-3.5 w-3.5 text-[#536B4D]" />
              <span>{tx(language, 'Read Notice Language:', 'নোটিশের ভাষা পরিবর্তন করুন:')}</span>
            </label>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                id="notice-language-select"
                data-testid="notice-language-select"
                aria-label={tx(language, 'Select notice language (Indian Constitutional languages)', 'নোটিশের ভাষা নির্বাচন করুন (ভারতীয় সংবিধান স্বীকৃত ভাষাসমূহ)')}
                value={selectedLangCode}
                disabled={translating}
                onChange={(e) => void runTranslation(e.target.value)}
                className="w-full sm:w-72 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3 py-1.5 text-xs font-semibold text-[#29352D] focus:border-[#536B4D] focus:outline-hidden disabled:opacity-60 cursor-pointer"
              >
                <option value={ORIGINAL_NOTICE_LANGUAGE_OPTION.code}>
                  {formatNoticeLanguageOptionLabel(ORIGINAL_NOTICE_LANGUAGE_OPTION)}
                </option>
                <option value={ENGLISH_NOTICE_LANGUAGE_OPTION.code}>
                  {formatNoticeLanguageOptionLabel(ENGLISH_NOTICE_LANGUAGE_OPTION)}
                </option>
                <optgroup
                  label={tx(
                    language,
                    'Indian Constitution — 8th Schedule (22 Languages)',
                    'ভারতীয় সংবিধানের অষ্টম তফসিল স্বীকৃত (২২টি ভাষা)'
                  )}
                >
                  {INDIAN_CONSTITUTIONAL_LANGUAGES.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {formatNoticeLanguageOptionLabel(opt)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>
        </div>

        {/* Full Notice Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-3.5">
          {downloadError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{downloadError}</span>
            </div>
          )}

          {translating && (
            <div
              role="status"
              data-testid="notice-translation-loading"
              className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] px-3.5 py-2.5 text-xs font-semibold text-[#536B4D] flex items-center gap-2"
            >
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>
                {tx(
                  language,
                  `Translating notice into ${formatNoticeLanguageOptionLabel(activeOption)}…`,
                  `${formatNoticeLanguageOptionLabel(activeOption)} ভাষায় অনুবাদ হচ্ছে…`
                )}
              </span>
            </div>
          )}

          {translationError && (
            <div
              role="alert"
              data-testid="notice-translation-error"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{translationError}</span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void runTranslation(selectedLangCode)}
                  className="rounded-lg bg-red-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-800 cursor-pointer"
                >
                  {tx(language, 'Retry', 'পুনরায় চেষ্টা')}
                </button>
                <button
                  type="button"
                  onClick={() => void runTranslation('original')}
                  className="rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                >
                  {tx(language, 'View Original', 'মূল নোটিশ দেখুন')}
                </button>
              </div>
            </div>
          )}

          {isShowingTranslation && !translating && !translationError && (
            <div
              data-testid="notice-translated-banner"
              className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-[11px] text-emerald-900 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="font-semibold">
                {tx(
                  language,
                  `Showing notice in ${formatNoticeLanguageOptionLabel(activeOption)}`,
                  `${formatNoticeLanguageOptionLabel(activeOption)} ভাষায় প্রদর্শিত হচ্ছে`
                )}
              </span>
              <button
                type="button"
                onClick={() => void runTranslation('original')}
                className="inline-flex items-center gap-1 font-bold text-emerald-800 hover:underline cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{tx(language, 'View Original', 'মূল নোটিশ দেখুন')}</span>
              </button>
            </div>
          )}

          <div
            data-testid="notice-detail-body"
            className="rounded-xl border border-[#E8E1D4] bg-[#F7F4EC]/50 p-4 md:p-5"
          >
            <p className="text-sm leading-relaxed text-[#29352D] whitespace-pre-wrap break-words">
              {displayedDescription || tx(language, 'No detailed description provided.', 'কোনো বিস্তারিত বিবরণ দেওয়া হয়নি।')}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[#E8E1D4] bg-[#F7F4EC]/70 px-6 py-3.5">
          <div>
            {attachmentRef && onDownloadAttachment && (
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading}
                className="inline-flex items-center gap-2 rounded-xl bg-[#536B4D] px-4 py-2 text-xs font-bold text-white hover:bg-[#3F523A] transition-colors cursor-pointer disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{downloading ? tx(language, 'Downloading…', 'ডাউনলোড হচ্ছে…') : tx(language, 'Download Circular', 'বিজ্ঞপ্তি ডাউনলোড')}</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E8E1D4] bg-white px-4 py-2 text-xs font-bold text-[#29352D] hover:bg-[#E8E1D4]/50 transition-colors cursor-pointer"
          >
            {t.actionClose}
          </button>
        </div>
      </div>
    </div>
  );
};
