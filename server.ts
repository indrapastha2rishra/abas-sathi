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
import { findNoticeLanguageOption } from './src/utils/indianLanguages.ts';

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

    if (!title && !description) {
      return res.status(400).json({
        status: 'error',
        code: 'EMPTY_NOTICE',
        message: 'Notice content is empty.',
      });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        status: 'error',
        code: 'GEMINI_NOT_CONFIGURED',
        message: 'Translation API key is not configured on the server.',
      });
    }

    const languageLabel =
      targetOption.code === 'en'
        ? 'English'
        : `${targetOption.englishName} (${targetOption.nativeName})`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: JSON.stringify({
        title,
        description,
        category,
      }),
      config: {
        systemInstruction:
          `You are a precise translator for official residential housing society notices in India. ` +
          `Translate the provided JSON fields (title, description, category) accurately and naturally into ${languageLabel}. ` +
          `Preserve all notice numbers, dates, flat/apartment numbers, Indian Rupee (₹) amounts, URLs, phone numbers, email addresses, and line breaks verbatim. ` +
          `Return only valid JSON matching the requested schema.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translatedTitle: { type: Type.STRING },
            translatedDescription: { type: Type.STRING },
            translatedCategory: { type: Type.STRING },
          },
          required: ['translatedTitle', 'translatedDescription', 'translatedCategory'],
        },
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      translatedTitle?: string;
      translatedDescription?: string;
      translatedCategory?: string;
    };

    return res.json({
      status: 'success',
      engine: 'gemini',
      targetLanguage: targetOption.code,
      translatedTitle: String(parsed.translatedTitle || title),
      translatedDescription: String(parsed.translatedDescription || description),
      translatedCategory: String(parsed.translatedCategory || category),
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post(['/api/translate-notice', '/abas-sathi/api/translate-notice'], handleTranslateNotice);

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
