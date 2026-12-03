/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { authRequest } from './authClient';
import {
  buildNoticeTranslationCacheKey,
  computeNoticeSourceHash,
  findNoticeLanguageOption,
} from './indianLanguages';

export interface TranslatedNoticePayload {
  targetLanguage: string;
  translatedTitle: string;
  translatedDescription: string;
  translatedCategory: string;
  engine: 'gemini' | 'apps-script';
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
  title: string,
  description: string,
  category = ''
): TranslatedNoticePayload | null {
  const hash = computeNoticeSourceHash(title, description, category);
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
  title: string,
  description: string,
  category: string,
  payload: TranslatedNoticePayload
): void {
  const hash = computeNoticeSourceHash(title, description, category);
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

function resolveApiEndpointPaths(): string[] {
  const base = String((import.meta as any)?.env?.BASE_URL || '/').trim() || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const primary = `${normalizedBase}api/translate-notice`;
  return primary === '/api/translate-notice'
    ? ['/api/translate-notice']
    : [primary, '/api/translate-notice'];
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

  const cached = readCachedNoticeTranslation(
    params.noticeId,
    option.code,
    cleanTitle,
    cleanDescription,
    cleanCategory
  );
  if (cached) return cached;

  let lastServerError = '';
  let shouldTryAppsScript = false;

  for (const endpoint of resolveApiEndpointPaths()) {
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
        shouldTryAppsScript = true;
        continue;
      }

      const data = await response.json();
      if (response.ok && data?.status === 'success') {
        const result: TranslatedNoticePayload = {
          targetLanguage: option.code,
          translatedTitle: String(data.translatedTitle || cleanTitle),
          translatedDescription: String(data.translatedDescription || cleanDescription),
          translatedCategory: String(data.translatedCategory || cleanCategory),
          engine: 'gemini',
        };
        writeCachedNoticeTranslation(
          params.noticeId,
          option.code,
          cleanTitle,
          cleanDescription,
          cleanCategory,
          result
        );
        return result;
      }

      if (response.status === 404 || data?.code === 'GEMINI_NOT_CONFIGURED') {
        shouldTryAppsScript = true;
        lastServerError = String(data?.message || '');
        continue;
      }

      throw new Error(String(data?.message || `Translation failed (HTTP ${response.status}).`));
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      if (err instanceof TypeError) {
        shouldTryAppsScript = true;
        lastServerError = err.message;
        continue;
      }
      if (!shouldTryAppsScript) {
        throw err;
      }
      lastServerError = String(err?.message || lastServerError);
    }
  }

  if (shouldTryAppsScript) {
    let token = '';
    try {
      const saved = JSON.parse(localStorage.getItem('abasSathiSession') || '{}');
      token = String(saved?.token || '').trim();
    } catch {
      token = '';
    }
    if (token) {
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
        translatedTitle: String(res.translatedTitle || cleanTitle),
        translatedDescription: String(res.translatedDescription || cleanDescription),
        translatedCategory: String(res.translatedCategory || cleanCategory),
        engine: 'apps-script',
      };
      writeCachedNoticeTranslation(
        params.noticeId,
        option.code,
        cleanTitle,
        cleanDescription,
        cleanCategory,
        result
      );
      return result;
    }
  }

  throw new Error(
    lastServerError || 'Unable to translate this notice right now. Please try again.'
  );
}
