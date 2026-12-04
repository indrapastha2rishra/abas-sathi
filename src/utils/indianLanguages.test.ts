/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INDIAN_CONSTITUTIONAL_LANGUAGES,
  NOTICE_LANGUAGE_OPTIONS,
  buildNoticeTranslationCacheKey,
  computeNoticeDescriptionHash,
  computeNoticeSourceHash,
  detectNoticeTextLanguage,
  findNoticeLanguageOption,
  formatNoticeLanguageOptionLabel,
  isTranslatableNoticeLanguage,
} from './indianLanguages.ts';

const EXPECTED_EIGHTH_SCHEDULE_NAMES = [
  'Assamese',
  'Bengali',
  'Bodo',
  'Dogri',
  'Gujarati',
  'Hindi',
  'Kannada',
  'Kashmiri',
  'Konkani',
  'Maithili',
  'Malayalam',
  'Manipuri (Meitei)',
  'Marathi',
  'Nepali',
  'Odia',
  'Punjabi',
  'Sanskrit',
  'Santali',
  'Sindhi',
  'Tamil',
  'Telugu',
  'Urdu',
];

test('INDIAN_CONSTITUTIONAL_LANGUAGES contains all 22 Eighth Schedule languages with unique codes', () => {
  assert.equal(INDIAN_CONSTITUTIONAL_LANGUAGES.length, 22);
  const codes = new Set(INDIAN_CONSTITUTIONAL_LANGUAGES.map((l) => l.code));
  assert.equal(codes.size, 22);
  const names = INDIAN_CONSTITUTIONAL_LANGUAGES.map((l) => l.englishName);
  assert.deepEqual(names, EXPECTED_EIGHTH_SCHEDULE_NAMES);
  for (const lang of INDIAN_CONSTITUTIONAL_LANGUAGES) {
    assert.ok(lang.nativeName.trim().length > 0, `${lang.englishName} must have native script label`);
    assert.ok(lang.appsScriptCode.trim().length > 0, `${lang.englishName} must have Apps Script code`);
    assert.equal(lang.isConstitutionalSchedule8, true);
  }
});

test('NOTICE_LANGUAGE_OPTIONS exposes Original, English, and all 22 Constitutional languages', () => {
  assert.equal(NOTICE_LANGUAGE_OPTIONS.length, 24);
  assert.equal(NOTICE_LANGUAGE_OPTIONS[0].code, 'original');
  assert.equal(NOTICE_LANGUAGE_OPTIONS[1].code, 'en');
});

test('findNoticeLanguageOption and isTranslatableNoticeLanguage resolve options safely', () => {
  assert.equal(findNoticeLanguageOption('HI')?.englishName, 'Hindi');
  assert.equal(findNoticeLanguageOption('sat')?.englishName, 'Santali');
  assert.equal(findNoticeLanguageOption('unknown'), undefined);

  assert.equal(isTranslatableNoticeLanguage('original'), false);
  assert.equal(isTranslatableNoticeLanguage(''), false);
  assert.equal(isTranslatableNoticeLanguage('en'), true);
  assert.equal(isTranslatableNoticeLanguage('bn'), true);
  assert.equal(isTranslatableNoticeLanguage('ta'), true);
});

test('formatNoticeLanguageOptionLabel includes native script for Indian Constitutional languages', () => {
  const hi = findNoticeLanguageOption('hi')!;
  const bn = findNoticeLanguageOption('bn')!;
  const orig = findNoticeLanguageOption('original')!;
  assert.equal(formatNoticeLanguageOptionLabel(hi), 'Hindi (हिन्दी)');
  assert.equal(formatNoticeLanguageOptionLabel(bn), 'Bengali (বাংলা)');
  assert.equal(formatNoticeLanguageOptionLabel(orig), 'Original (As Published)');
});

test('buildNoticeTranslationCacheKey changes when notice ID, target language, or description changes', () => {
  const h1 = computeNoticeSourceHash('Water Tank Cleaning', 'Tomorrow 10 AM to 2 PM', 'Maintenance');
  const h2 = computeNoticeSourceHash('Water Tank Cleaning', 'Tomorrow 11 AM to 3 PM', 'Maintenance');
  assert.notEqual(h1, h2);

  assert.equal(computeNoticeDescriptionHash('Tomorrow 10 AM to 2 PM'), computeNoticeDescriptionHash('Tomorrow 10 AM to 2 PM'));
  assert.notEqual(computeNoticeDescriptionHash('Tomorrow 10 AM to 2 PM'), computeNoticeDescriptionHash('Tomorrow 11 AM to 3 PM'));

  const k1 = buildNoticeTranslationCacheKey('NOT-001', 'hi', h1);
  const k2 = buildNoticeTranslationCacheKey('NOT-001', 'bn', h1);
  const k3 = buildNoticeTranslationCacheKey('NOT-001', 'hi', h2);
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(k1, buildNoticeTranslationCacheKey('NOT-001', 'HI', h1));
});

test('detectNoticeTextLanguage detects script accurately for Indian scripts and English', () => {
  assert.equal(detectNoticeTextLanguage('Water supply will remain suspended tomorrow.'), 'en');
  assert.equal(detectNoticeTextLanguage('শনিবার সকাল ৯টা থেকে জল সরবরাহ বন্ধ থাকবে।'), 'bn');
  assert.equal(detectNoticeTextLanguage('शनिवार को पानी की सप्लाई बंद रहेगी।'), 'hi');
  assert.equal(detectNoticeTextLanguage('சனிக்கிழமை குடிநீர் விநியோகம் நிறுத்தப்படும்.'), 'ta');
});
