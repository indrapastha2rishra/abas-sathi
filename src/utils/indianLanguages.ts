/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ConstitutionalLanguageOption {
  code: string;
  englishName: string;
  nativeName: string;
  appsScriptCode: string;
  isConstitutionalSchedule8: boolean;
}

/**
 * All 22 official languages recognized under the Eighth Schedule
 * of the Constitution of India (alphabetical by English name).
 */
export const INDIAN_CONSTITUTIONAL_LANGUAGES: readonly ConstitutionalLanguageOption[] = [
  { code: 'as', englishName: 'Assamese', nativeName: 'অসমীয়া', appsScriptCode: 'as', isConstitutionalSchedule8: true },
  { code: 'bn', englishName: 'Bengali', nativeName: 'বাংলা', appsScriptCode: 'bn', isConstitutionalSchedule8: true },
  { code: 'brx', englishName: 'Bodo', nativeName: 'बड़ो', appsScriptCode: 'brx', isConstitutionalSchedule8: true },
  { code: 'doi', englishName: 'Dogri', nativeName: 'डोगरी', appsScriptCode: 'doi', isConstitutionalSchedule8: true },
  { code: 'gu', englishName: 'Gujarati', nativeName: 'ગુજરાતી', appsScriptCode: 'gu', isConstitutionalSchedule8: true },
  { code: 'hi', englishName: 'Hindi', nativeName: 'हिन्दी', appsScriptCode: 'hi', isConstitutionalSchedule8: true },
  { code: 'kn', englishName: 'Kannada', nativeName: 'ಕನ್ನಡ', appsScriptCode: 'kn', isConstitutionalSchedule8: true },
  { code: 'ks', englishName: 'Kashmiri', nativeName: 'कॉशुर / کٲشُر', appsScriptCode: 'ks', isConstitutionalSchedule8: true },
  { code: 'kok', englishName: 'Konkani', nativeName: 'कोंकणी', appsScriptCode: 'gom', isConstitutionalSchedule8: true },
  { code: 'mai', englishName: 'Maithili', nativeName: 'मैथिली', appsScriptCode: 'mai', isConstitutionalSchedule8: true },
  { code: 'ml', englishName: 'Malayalam', nativeName: 'മലയാളം', appsScriptCode: 'ml', isConstitutionalSchedule8: true },
  { code: 'mni', englishName: 'Manipuri (Meitei)', nativeName: 'মৈতৈলোন্ / ꯃꯩꯇꯩꯂꯣꯟ', appsScriptCode: 'mni-Mtei', isConstitutionalSchedule8: true },
  { code: 'mr', englishName: 'Marathi', nativeName: 'मराठी', appsScriptCode: 'mr', isConstitutionalSchedule8: true },
  { code: 'ne', englishName: 'Nepali', nativeName: 'नेपाली', appsScriptCode: 'ne', isConstitutionalSchedule8: true },
  { code: 'or', englishName: 'Odia', nativeName: 'ଓଡ଼ିଆ', appsScriptCode: 'or', isConstitutionalSchedule8: true },
  { code: 'pa', englishName: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', appsScriptCode: 'pa', isConstitutionalSchedule8: true },
  { code: 'sa', englishName: 'Sanskrit', nativeName: 'संस्कृतम्', appsScriptCode: 'sa', isConstitutionalSchedule8: true },
  { code: 'sat', englishName: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', appsScriptCode: 'sat', isConstitutionalSchedule8: true },
  { code: 'sd', englishName: 'Sindhi', nativeName: 'سنڌي / सिन्धी', appsScriptCode: 'sd', isConstitutionalSchedule8: true },
  { code: 'ta', englishName: 'Tamil', nativeName: 'தமிழ்', appsScriptCode: 'ta', isConstitutionalSchedule8: true },
  { code: 'te', englishName: 'Telugu', nativeName: 'తెలుగు', appsScriptCode: 'te', isConstitutionalSchedule8: true },
  { code: 'ur', englishName: 'Urdu', nativeName: 'اُردُو', appsScriptCode: 'ur', isConstitutionalSchedule8: true },
] as const;

export const ORIGINAL_NOTICE_LANGUAGE_OPTION: ConstitutionalLanguageOption = {
  code: 'original',
  englishName: 'Original (As Published)',
  nativeName: 'Original',
  appsScriptCode: '',
  isConstitutionalSchedule8: false,
};

export const ENGLISH_NOTICE_LANGUAGE_OPTION: ConstitutionalLanguageOption = {
  code: 'en',
  englishName: 'English',
  nativeName: 'English',
  appsScriptCode: 'en',
  isConstitutionalSchedule8: false,
};

export const NOTICE_LANGUAGE_OPTIONS: readonly ConstitutionalLanguageOption[] = [
  ORIGINAL_NOTICE_LANGUAGE_OPTION,
  ENGLISH_NOTICE_LANGUAGE_OPTION,
  ...INDIAN_CONSTITUTIONAL_LANGUAGES,
];

export function findNoticeLanguageOption(code: string): ConstitutionalLanguageOption | undefined {
  const normalized = String(code || '').trim().toLowerCase();
  if (!normalized) return undefined;
  return NOTICE_LANGUAGE_OPTIONS.find((opt) => opt.code.toLowerCase() === normalized);
}

export function isTranslatableNoticeLanguage(code: string): boolean {
  const opt = findNoticeLanguageOption(code);
  return Boolean(opt && opt.code !== 'original');
}

export function formatNoticeLanguageOptionLabel(option: ConstitutionalLanguageOption): string {
  if (option.code === 'original' || option.code === 'en') {
    return option.englishName;
  }
  return `${option.englishName} (${option.nativeName})`;
}

export function computeNoticeSourceHash(title: string, description: string, category = ''): string {
  const input = `${title || ''}\u0000${description || ''}\u0000${category || ''}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function computeNoticeDescriptionHash(description: string): string {
  return computeNoticeSourceHash('', String(description || ''), '');
}

export function detectNoticeTextLanguage(text: string): string {
  const sample = String(text || '');
  const counts: Record<string, number> = {
    bn: (sample.match(/[\u0980-\u09FF]/g) || []).length,
    hi: (sample.match(/[\u0900-\u097F]/g) || []).length,
    gu: (sample.match(/[\u0A80-\u0AFF]/g) || []).length,
    pa: (sample.match(/[\u0A00-\u0A7F]/g) || []).length,
    or: (sample.match(/[\u0B00-\u0B7F]/g) || []).length,
    ta: (sample.match(/[\u0B80-\u0BFF]/g) || []).length,
    te: (sample.match(/[\u0C00-\u0C7F]/g) || []).length,
    kn: (sample.match(/[\u0C80-\u0CFF]/g) || []).length,
    ml: (sample.match(/[\u0D00-\u0D7F]/g) || []).length,
    ur: (sample.match(/[\u0600-\u06FF]/g) || []).length,
    sat: (sample.match(/[\u1C50-\u1C7F]/g) || []).length,
    en: (sample.match(/[A-Za-z]/g) || []).length,
  };
  let best = 'en';
  let bestCount = 0;
  for (const [code, count] of Object.entries(counts)) {
    if (count > bestCount) {
      best = code;
      bestCount = count;
    }
  }
  return best;
}

export function buildNoticeTranslationCacheKey(
  noticeId: string,
  targetLangCode: string,
  sourceHash: string
): string {
  const cleanId = String(noticeId || 'notice').trim() || 'notice';
  const cleanCode = String(targetLangCode || 'original').trim().toLowerCase() || 'original';
  return `abasNoticeTr:desc:${cleanId}:${cleanCode}:${sourceHash}`;
}

