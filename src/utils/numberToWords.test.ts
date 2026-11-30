import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRupeesInFigures, formatRupeesInWords } from './numberToWords';

test('formatRupeesInFigures handles numbers, formatted currency strings, and edge values', () => {
  assert.equal(formatRupeesInFigures(2000), '₹2,000.00');
  assert.equal(formatRupeesInFigures('₹12,500.5'), '₹12,500.50');
  assert.equal(formatRupeesInFigures(0), '₹0.00');
  assert.equal(formatRupeesInFigures(undefined), '₹0.00');
});

test('formatRupeesInWords converts amounts using Indian numbering system accurately', () => {
  assert.equal(formatRupeesInWords(0), 'Rupees Zero Only');
  assert.equal(formatRupeesInWords(2000), 'Rupees Two Thousand Only');
  assert.equal(formatRupeesInWords(2500.5), 'Rupees Two Thousand Five Hundred and Fifty Paise Only');
  assert.equal(formatRupeesInWords(125450), 'Rupees One Lakh Twenty Five Thousand Four Hundred Fifty Only');
  assert.equal(formatRupeesInWords(10000000), 'Rupees One Crore Only');
  assert.equal(formatRupeesInWords(0.75), 'Seventy Five Paise Only');
  assert.equal(formatRupeesInWords('₹3,700.00'), 'Rupees Three Thousand Seven Hundred Only');
});
