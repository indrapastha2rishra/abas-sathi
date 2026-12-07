/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Share, PlusSquare, Smartphone, Monitor, X, CheckCircle2 } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

type Language = 'en' | 'bn';

interface PWAInstallButtonProps {
  variant?: 'header' | 'menu' | 'login';
  language?: Language;
  className?: string;
  onAfterAction?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  language = 'en',
  className = '',
  onAfterAction,
}) => {
  const { isInstallable, isInstalled, isIOS, isHttpsOrLocalhost, install } = usePWAInstall();
  const [guideMode, setGuideMode] = useState<'none' | 'ios' | 'manual'>('none');
  const [dismissedNotice, setDismissedNotice] = useState(false);

  if (isInstalled) {
    return null;
  }

  const bn = language === 'bn';
  const label = bn ? 'অ্যাপ ইনস্টল' : 'Install App';

  const handleClick = async () => {
    setDismissedNotice(false);
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setGuideMode(isIOS ? 'ios' : 'manual');
      } else if (outcome === 'dismissed') {
        setDismissedNotice(true);
      }
      if (outcome === 'accepted') {
        onAfterAction?.();
      }
      return;
    }

    if (isIOS) {
      setGuideMode('ios');
      return;
    }

    setGuideMode('manual');
  };

  const buttonClasses = (() => {
    if (variant === 'menu') {
      return `w-full flex items-center justify-center gap-2 rounded-xl bg-[#536B4D] px-3.5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer ${className}`;
    }
    if (variant === 'login') {
      return `inline-flex items-center justify-center gap-2 rounded-xl border border-[#536B4D]/30 bg-[#F7F4EC] px-3.5 py-2 text-xs font-bold text-[#536B4D] hover:bg-[#536B4D] hover:text-white transition-colors cursor-pointer ${className}`;
    }
    return `inline-flex items-center gap-1.5 rounded-xl bg-[#536B4D] px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-bold text-white shadow-xs hover:bg-[#3F523A] transition-colors cursor-pointer shrink-0 ${className}`;
  })();

  const modal =
    guideMode !== 'none' && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
            data-testid="pwa-install-guide-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) setGuideMode('none');
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-2xs print:hidden no-print"
          >
            <div className="w-full max-w-md rounded-2xl border border-[#E8E1D4] bg-white p-5 sm:p-6 shadow-2xl text-[#29352D]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#536B4D] text-white shadow-xs">
                    <Download className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 id="pwa-install-guide-title" className="text-base font-bold text-[#29352D]">
                      {guideMode === 'ios'
                        ? bn
                          ? 'iPhone / iPad-এ ABAS SATHI ইনস্টল করুন'
                          : 'Install ABAS SATHI on iPhone / iPad'
                        : bn
                        ? 'ABAS SATHI অ্যাপ ইনস্টল করুন'
                        : 'Install ABAS SATHI App'}
                    </h3>
                    <p className="text-xs font-semibold text-[#C97958]">
                      ABAS SATHI (আবাসসাথী) · Smart Living. Better Community.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideMode('none')}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-[#F7F4EC] hover:text-[#29352D] cursor-pointer"
                  aria-label={bn ? 'বন্ধ করুন' : 'Close'}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {guideMode === 'ios' ? (
                <div className="mt-4 space-y-3 text-sm">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {bn
                      ? 'iOS Safari-তে অ্যাপটি হোম স্ক্রিনে যোগ করতে নিচের ধাপগুলো অনুসরণ করুন:'
                      : 'Follow these steps in Safari on your iPhone or iPad to install ABAS SATHI:'}
                  </p>
                  <ol className="space-y-2.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3.5 text-xs text-[#29352D]">
                    <li className="flex items-start gap-2.5">
                      <Share className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <span>
                        {bn ? (
                          <>
                            ১. Safari টুলবারে <strong>Share</strong> বোতামে ট্যাপ করুন।
                          </>
                        ) : (
                          <>
                            1. Tap the <strong>Share</strong> button in the Safari toolbar.
                          </>
                        )}
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <PlusSquare className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <span>
                        {bn ? (
                          <>
                            ২. নিচে স্ক্রল করে <strong>Add to Home Screen</strong> নির্বাচন করুন।
                          </>
                        ) : (
                          <>
                            2. Scroll down and tap <strong>Add to Home Screen</strong>.
                          </>
                        )}
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <span>
                        {bn ? (
                          <>
                            ৩. ডানদিকের উপরে <strong>Add</strong>-এ ট্যাপ করুন — অ্যাপটি পূর্ণ স্ক্রিন মোডে খুলবে।
                          </>
                        ) : (
                          <>
                            3. Tap <strong>Add</strong> in the top-right corner to launch as a standalone app.
                          </>
                        )}
                      </span>
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="mt-4 space-y-3 text-sm">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {bn
                      ? 'এই ব্রাউজারে সরাসরি ইনস্টল পপ-আপ উপলব্ধ না হলে আপনি ম্যানুয়ালি অ্যাপটি ইনস্টল করতে পারেন:'
                      : 'Your browser did not expose an automatic install prompt right now. You can still install ABAS SATHI manually:'}
                  </p>
                  <div className="space-y-2.5 rounded-xl border border-[#E8E1D4] bg-[#F7F4EC] p-3.5 text-xs text-[#29352D]">
                    <div className="flex items-start gap-2.5">
                      <Smartphone className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <div>
                        <p className="font-bold">
                          {bn ? 'Android (Chrome / Edge)' : 'Android (Chrome / Edge)'}
                        </p>
                        <p className="text-slate-600">
                          {bn
                            ? 'ব্রাউজার মেনু (⋮) খুলুন এবং "Install app" বা "Add to Home screen"-এ ট্যাপ করুন।'
                            : 'Open the browser menu (⋮) and tap "Install app" or "Add to Home screen".'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Monitor className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <div>
                        <p className="font-bold">
                          {bn ? 'Windows / Desktop (Chrome / Edge)' : 'Windows / Desktop (Chrome / Edge)'}
                        </p>
                        <p className="text-slate-600">
                          {bn
                            ? 'অ্যাড্রেস বারের ডানদিকের Install আইকনে ক্লিক করুন অথবা মেনু → Apps / Cast, save, and share → Install ABAS SATHI নির্বাচন করুন।'
                            : 'Click the Install icon in the address bar, or open the browser menu → "Install ABAS SATHI".'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <Share className="h-4 w-4 mt-0.5 text-[#536B4D] shrink-0" />
                      <div>
                        <p className="font-bold">iPhone / iPad (Safari)</p>
                        <p className="text-slate-600">Share → Add to Home Screen.</p>
                      </div>
                    </div>
                  </div>
                  {!isHttpsOrLocalhost && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                      {bn
                        ? 'দ্রষ্টব্য: PWA ইনস্টলেশনের জন্য ওয়েবসাইটটি অবশ্যই HTTPS সংযোগে চালু থাকতে হবে।'
                        : 'Note: Browser PWA installation requires the site to be served over HTTPS.'}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setGuideMode('none');
                  onAfterAction?.();
                }}
                className="mt-5 w-full rounded-xl bg-[#536B4D] py-2.5 text-xs font-bold text-white hover:bg-[#3F523A] transition-colors cursor-pointer"
              >
                {bn ? 'ঠিক আছে' : 'Got it'}
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        data-testid={`pwa-install-btn-${variant}`}
        className={buttonClasses}
        aria-label={label}
        title={
          isIOS
            ? bn
              ? 'iPhone / iPad-এ ইনস্টল করার নির্দেশিকা দেখুন'
              : 'Install ABAS SATHI (Share → Add to Home Screen)'
            : label
        }
      >
        <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
        <span className={variant === 'header' ? 'hidden sm:inline whitespace-nowrap' : 'whitespace-nowrap'}>
          {label}
        </span>
      </button>
      {dismissedNotice && variant === 'login' && (
        <p className="mt-1.5 text-[11px] text-center text-slate-500">
          {bn
            ? 'ইনস্টল বাতিল হয়েছে। আপনি পরেও উপরে থাকা বোতাম থেকে ইনস্টল করতে পারেন।'
            : 'Installation dismissed. You can install anytime from the Install App button.'}
        </p>
      )}
      {modal}
    </>
  );
};
