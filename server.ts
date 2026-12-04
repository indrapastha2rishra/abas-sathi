/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { detectNoticeTextLanguage, findNoticeLanguageOption } from './src/utils/indianLanguages.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

interface TranslateNoticeBody {
  title?: unknown;
  description?: unknown;
  category?: unknown;
  targetLanguage?: unknown;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function splitTextForTranslation(text: string, maxChunkLen = 400): string[] {
  const lines = String(text || '').split(/\r?\n/);
  const chunks: string[] = [];
  let current = '';
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= maxChunkLen) {
      current = candidate;
      continue;
    }
    if (current) {
      chunks.push(current);
      current = '';
    }
    if (line.length <= maxChunkLen) {
      current = line;
    } else {
      const sentences = line.match(/[^.!?।]+[.!?।]*\s*/g) || [line];
      let sentenceBuf = '';
      for (const part of sentences) {
        if ((sentenceBuf + part).length <= maxChunkLen) {
          sentenceBuf += part;
        } else {
          if (sentenceBuf) chunks.push(sentenceBuf);
          if (part.length <= maxChunkLen) {
            sentenceBuf = part;
          } else {
            for (let k = 0; k < part.length; k += maxChunkLen) {
              chunks.push(part.slice(k, k + maxChunkLen));
            }
            sentenceBuf = '';
          }
        }
      }
      if (sentenceBuf) chunks.push(sentenceBuf);
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

async function translateDescriptionViaMyMemory(description: string, targetCode: string): Promise<string> {
  const sourceCode = detectNoticeTextLanguage(description);
  const normalizedTarget = targetCode === 'kok' ? 'gom' : targetCode === 'mni' ? 'mni-Mtei' : targetCode;
  if (sourceCode.toLowerCase() === normalizedTarget.toLowerCase()) {
    return description;
  }

  const lines = String(description || '').split(/\r?\n/);
  const translatedLines: string[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      translatedLines.push('');
      continue;
    }
    const parts = splitTextForTranslation(line, 400);
    const outParts: string[] = [];
    for (const part of parts) {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(part)}&langpair=${encodeURIComponent(`${sourceCode}|${normalizedTarget}`)}&mt=1`;
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) {
        throw new Error(`Translation service returned HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        responseStatus?: number;
        responseDetails?: string;
        responseData?: { translatedText?: string };
      };
      const text = String(data?.responseData?.translatedText || '').trim();
      if (
        Number(data?.responseStatus || 200) !== 200 ||
        !text ||
        /MYMEMORY WARNING|INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(text)
      ) {
        throw new Error(String(data?.responseDetails || 'Selected language is not supported by fallback translator.'));
      }
      outParts.push(text);
    }
    translatedLines.push(outParts.join(' '));
  }

  return translatedLines.join('\n');
}

async function handleTranslateNotice(req: Request, res: Response) {
  try {
    const body = (req.body || {}) as TranslateNoticeBody;
    const rawTarget = String(body.targetLanguage || '').trim();
    const targetOption = findNoticeLanguageOption(rawTarget);
    if (!targetOption || targetOption.code === 'original') {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_LANGUAGE',
        message: 'Please select English or one of the 22 Indian Constitutional languages.',
      });
    }

    const title = String(body.title ?? '').trim().slice(0, 500);
    const description = String(body.description ?? '').trim().slice(0, 8000);
    const category = String(body.category ?? '').trim().slice(0, 120);

    if (!description) {
      return res.status(400).json({
        status: 'error',
        code: 'EMPTY_NOTICE',
        message: 'Notice description is empty.',
      });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(200).json({
        status: 'fallback_required',
        code: 'GEMINI_NOT_CONFIGURED',
        message: 'Translation API key is not configured on the server; using fallback translator.',
      });
    }

    const languageLabel =
      targetOption.code === 'en'
        ? 'English'
        : `${targetOption.englishName} (${targetOption.nativeName})`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: JSON.stringify({
        description,
      }),
      config: {
        systemInstruction:
          `You are a precise translator for official residential housing society notices in India. ` +
          `Translate ONLY the provided notice description into ${languageLabel}. ` +
          `Preserve all notice numbers, dates, flat/apartment numbers, Indian Rupee (₹) amounts, URLs, phone numbers, email addresses, and line breaks verbatim. ` +
          `Return only valid JSON matching the requested schema.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translatedDescription: { type: Type.STRING },
          },
          required: ['translatedDescription'],
        },
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      translatedDescription?: string;
    };

    return res.json({
      status: 'success',
      engine: 'gemini',
      targetLanguage: targetOption.code,
      translatedTitle: title,
      translatedDescription: String(parsed.translatedDescription || description),
      translatedCategory: category,
    });
  } catch (err: unknown) {
    const message = String((err as { message?: string })?.message || err || 'Notice translation failed.');
    const lower = message.toLowerCase();
    if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
      return res.status(403).json({
        status: 'error',
        code: 'GEMINI_AUTH_ERROR',
        message: 'Please check the attached API key in Settings > Secrets and try again.',
      });
    }
    if (lower.includes('resource_exhausted') || lower.includes('429')) {
      return res.status(429).json({
        status: 'error',
        code: 'GEMINI_RATE_LIMIT',
        message: 'Translation quota is temporarily busy. Please try again in a moment.',
      });
    }
    return res.status(502).json({
      status: 'error',
      code: 'TRANSLATION_FAILED',
      message: 'Unable to translate this notice right now. Please try again.',
    });
  }
}

async function handleTranslateNoticeFallback(req: Request, res: Response) {
  try {
    const body = (req.body || {}) as TranslateNoticeBody;
    const rawTarget = String(body.targetLanguage || '').trim();
    const targetOption = findNoticeLanguageOption(rawTarget);
    if (!targetOption || targetOption.code === 'original') {
      return res.status(400).json({
        status: 'error',
        code: 'INVALID_LANGUAGE',
        message: 'Please select English or one of the 22 Indian Constitutional languages.',
      });
    }

    const title = String(body.title ?? '').trim().slice(0, 500);
    const description = String(body.description ?? '').trim().slice(0, 8000);
    const category = String(body.category ?? '').trim().slice(0, 120);
    if (!description) {
      return res.status(400).json({
        status: 'error',
        code: 'EMPTY_NOTICE',
        message: 'Notice description is empty.',
      });
    }

    const translatedDescription = await translateDescriptionViaMyMemory(description, targetOption.code);
    return res.json({
      status: 'success',
      engine: 'mymemory',
      targetLanguage: targetOption.code,
      translatedTitle: title,
      translatedDescription,
      translatedCategory: category,
    });
  } catch (err: unknown) {
    return res.status(502).json({
      status: 'error',
      code: 'TRANSLATION_UNAVAILABLE',
      message:
        String((err as { message?: string })?.message || '') ||
        'Translation is currently unavailable for this language.',
    });
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post(['/api/translate-notice', '/abas-sathi/api/translate-notice'], handleTranslateNotice);
  app.post(['/api/translate-notice-fallback', '/abas-sathi/api/translate-notice-fallback'], handleTranslateNoticeFallback);

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use('/abas-sathi', express.static(distDir));
    app.use('/', express.static(distDir));
    app.get(/^\/abas-sathi(\/.*)?$/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
    app.get(/^\/(?!api\/).*$/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ABAS SATHI server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
