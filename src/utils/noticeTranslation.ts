/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { authRequest, BackendRequestError } from './authClient';
import {
  buildNoticeTranslationCacheKey,
  computeNoticeDescriptionHash,
  detectNoticeTextLanguage,
  findNoticeLanguageOption,
} from './indianLanguages';

export interface TranslatedNoticePayload {
  targetLanguage: string;
  translatedTitle: string;
  translatedDescription: string;
  translatedCategory: string;
  engine: 'gemini' | 'apps-script' | 'browser' | 'mymemory';
}

export interface TranslateNoticeParams {
  noticeId: string;
  title: string;
  description: string;
  category?: string;
  targetLanguage: string;
  signal?: AbortSignal;
}

const memoryTranslationCache = new Map<string, TranslatedNoticePayload>();

export function readCachedNoticeTranslation(
  noticeId: string,
  targetLangCode: string,
  _title: string,
  description: string,
  _category = ''
): TranslatedNoticePayload | null {
  const hash = computeNoticeDescriptionHash(description);
  const key = buildNoticeTranslationCacheKey(noticeId, targetLangCode, hash);
  const inMem = memoryTranslationCache.get(key);
  if (inMem) return inMem;
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TranslatedNoticePayload;
    if (parsed && typeof parsed.translatedDescription === 'string') {
      memoryTranslationCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedNoticeTranslation(
  noticeId: string,
  targetLangCode: string,
  description: string,
  payload: TranslatedNoticePayload
): void {
  const hash = computeNoticeDescriptionHash(description);
  const key = buildNoticeTranslationCacheKey(noticeId, targetLangCode, hash);
  memoryTranslationCache.set(key, payload);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, JSON.stringify(payload));
    }
  } catch {
    // ignore storage quota errors
  }
}

function resolveApiEndpointPaths(pathSuffix = 'api/translate-notice'): string[] {
  const base = String((import.meta as any)?.env?.BASE_URL || '/').trim() || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const primary = `${normalizedBase}${pathSuffix}`;
  const rootPath = `/${pathSuffix}`;
  return primary === rootPath ? [rootPath] : [primary, rootPath];
}

async function tryBrowserTranslator(
  description: string,
  targetCode: string
): Promise<string | null> {
  try {
    const TranslatorCtor = (globalThis as any)?.Translator;
    if (!TranslatorCtor || typeof TranslatorCtor.create !== 'function') return null;
    const sourceLanguage = detectNoticeTextLanguage(description);
    if (sourceLanguage === targetCode) return description;
    const translationPromise = (async () => {
      const availability =
        typeof TranslatorCtor.availability === 'function'
          ? await TranslatorCtor.availability({ sourceLanguage, targetLanguage: targetCode })
          : 'unavailable';
      if (availability !== 'available' && availability !== 'readily') return null;
      const translator = await TranslatorCtor.create({ sourceLanguage, targetLanguage: targetCode });
      const out = await translator.translate(description);
      return typeof out === 'string' && out.trim() ? out.trim() : null;
    })();
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000));
    return await Promise.race([translationPromise, timeoutPromise]);
  } catch {
    return null;
  }
}

async function tryMyMemoryDirect(
  description: string,
  targetCode: string,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const sourceLanguage = detectNoticeTextLanguage(description);
    const normalizedTarget = targetCode === 'kok' ? 'gom' : targetCode === 'mni' ? 'mni-Mtei' : targetCode;
    if (sourceLanguage.toLowerCase() === normalizedTarget.toLowerCase()) return description;

    const lines = String(description || '').split(/\r?\n/);
    const outLines: string[] = [];
    for (const line of lines) {
      if (!line.trim()) {
        outLines.push('');
        continue;
      }
      const chunks = line.match(/.{1,400}(?:\s+|$)/g) || [line];
      const translatedChunks: string[] = [];
      for (const chunk of chunks) {
        const trimmed = chunk.trim();
        if (!trimmed) continue;
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed)}&langpair=${encodeURIComponent(`${sourceLanguage}|${normalizedTarget}`)}&mt=1`;
        const resp = await fetch(url, { headers: { Accept: 'application/json' }, signal });
        if (!resp.ok) return null;
        const data = await resp.json();
        const text = String(data?.responseData?.translatedText || '').trim();
        if (
          Number(data?.responseStatus || 200) !== 200 ||
          !text ||
          /MYMEMORY WARNING|INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(text)
        ) {
          return null;
        }
        translatedChunks.push(text);
      }
      outLines.push(translatedChunks.join(' '));
    }
    return outLines.join('\n');
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    return null;
  }
}

export async function translateNoticeContent(
  params: TranslateNoticeParams
): Promise<TranslatedNoticePayload> {
  const option = findNoticeLanguageOption(params.targetLanguage);
  if (!option || option.code === 'original') {
    throw new Error('Select English or an Indian Constitutional language to translate.');
  }

  const cleanTitle = String(params.title || '').trim();
  const cleanDescription = String(params.description || '').trim();
  const cleanCategory = String(params.category || '').trim();

  if (!cleanDescription) {
    throw new Error('Notice description is empty.');
  }

  const cached = readCachedNoticeTranslation(
    params.noticeId,
    option.code,
    cleanTitle,
    cleanDescription,
    cleanCategory
  );
  if (cached) return cached;

  // If the notice description is already in the selected script/language, return it directly.
  if (detectNoticeTextLanguage(cleanDescription) === option.code) {
    const sameLang: TranslatedNoticePayload = {
      targetLanguage: option.code,
      translatedTitle: cleanTitle,
      translatedDescription: cleanDescription,
      translatedCategory: cleanCategory,
      engine: 'browser',
    };
    writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, sameLang);
    return sameLang;
  }

  let lastServerError = '';
  let shouldTryFallback = false;

  // 1. Primary: server-side Gemini API (@google/genai)
  for (const endpoint of resolveApiEndpointPaths('api/translate-notice')) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          title: cleanTitle,
          description: cleanDescription,
          category: cleanCategory,
          targetLanguage: option.code,
        }),
        signal: params.signal,
      });

      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        shouldTryFallback = true;
        continue;
      }

      const data = await response.json();
      if (response.ok && data?.status === 'success') {
        const result: TranslatedNoticePayload = {
          targetLanguage: option.code,
          translatedTitle: cleanTitle,
          translatedDescription: String(data.translatedDescription || cleanDescription),
          translatedCategory: cleanCategory,
          engine: 'gemini',
        };
        writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, result);
        return result;
      }

      if (data?.code === 'GEMINI_NOT_CONFIGURED') {
        shouldTryFallback = true;
        lastServerError = String(data?.message || '');
        break;
      }

      if (response.status === 404) {
        shouldTryFallback = true;
        lastServerError = String(data?.message || '');
        continue;
      }

      throw new Error(String(data?.message || `Translation failed (HTTP ${response.status}).`));
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      if (err instanceof TypeError) {
        shouldTryFallback = true;
        lastServerError = err.message;
        continue;
      }
      if (!shouldTryFallback) {
        throw err;
      }
      lastServerError = String(err?.message || lastServerError);
    }
  }

  // 2. Secondary: Google Apps Script LanguageApp (if deployed with translateNotice)
  let appsScriptError = '';
  if (shouldTryFallback) {
    let token = '';
    try {
      const saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}');
      token = String(saved?.token || '').trim();
    } catch {
      token = '';
    }
    if (token) {
      try {
        const res = await authRequest<any>({
          action: 'translateNotice',
          token,
          title: cleanTitle,
          description: cleanDescription,
          category: cleanCategory,
          targetLanguage: option.appsScriptCode || option.code,
        });
        const result: TranslatedNoticePayload = {
          targetLanguage: option.code,
          translatedTitle: cleanTitle,
          translatedDescription: String(res.translatedDescription || cleanDescription),
          translatedCategory: cleanCategory,
          engine: 'apps-script',
        };
        writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, result);
        return result;
      } catch (err: any) {
        const msg = String(err?.message || '');
        const code = err instanceof BackendRequestError ? String(err.code || '') : '';
        if (code !== 'UNSUPPORTED_ACTION' && !/unsupported action/i.test(msg)) {
          appsScriptError = msg;
        }
      }
    }

    // 3. Tertiary: Browser built-in Translator API or Server/Direct translation fallback
    const browserTranslated = await tryBrowserTranslator(cleanDescription, option.code);
    if (browserTranslated) {
      const result: TranslatedNoticePayload = {
        targetLanguage: option.code,
        translatedTitle: cleanTitle,
        translatedDescription: browserTranslated,
        translatedCategory: cleanCategory,
        engine: 'browser',
      };
      writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, result);
      return result;
    }

    for (const endpoint of resolveApiEndpointPaths('api/translate-notice-fallback')) {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            title: cleanTitle,
            description: cleanDescription,
            category: cleanCategory,
            targetLanguage: option.code,
          }),
          signal: params.signal,
        });
        const contentType = String(response.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/json')) continue;
        const data = await response.json();
        if (response.ok && data?.status === 'success' && data?.translatedDescription) {
          const result: TranslatedNoticePayload = {
            targetLanguage: option.code,
            translatedTitle: cleanTitle,
            translatedDescription: String(data.translatedDescription),
            translatedCategory: cleanCategory,
            engine: 'mymemory',
          };
          writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, result);
          return result;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    const directTranslated = await tryMyMemoryDirect(cleanDescription, option.code, params.signal);
    if (directTranslated) {
      const result: TranslatedNoticePayload = {
        targetLanguage: option.code,
        translatedTitle: cleanTitle,
        translatedDescription: directTranslated,
        translatedCategory: cleanCategory,
        engine: 'mymemory',
      };
      writeCachedNoticeTranslation(params.noticeId, option.code, cleanDescription, result);
      return result;
    }
  }

  throw new Error(
    appsScriptError ||
      lastServerError ||
      `Translation for ${option.englishName} requires configuring the server Gemini API key or updating your Google Apps Script deployment.`
  );
}
