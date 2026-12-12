/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFinancialYearOptions,
  formatFinancialYearLabel,
  matchesFinancialYearAndMonth,
  MONTH_OPTIONS,
  resolveDefaultFinancialYearId,
  resolveDefaultMonth,
  resolveEffectiveMonthRangeInFY,
} from './registerPeriodFilter';
import type { FinancialYearMaster } from '../types/database';

const SAMPLE_FYS: FinancialYearMaster[] = [
  {
    FY_ID: 'FY-2025-26',
    FY_Name: 'FY 2025-2026',
    Start_Date: '2025-04-01',
    End_Date: '2026-03-31',
    Is_Current: false,
    FY_Status: 'Closed',
    Created_At: '2025-04-01',
  },
  {
    FY_ID: 'FY-2026-27',
    FY_Name: 'FY 2026-27',
    Start_Date: '2026-04-01',
    End_Date: '2027-03-31',
    Is_Current: true,
    FY_Status: 'Active',
    Created_At: '2026-04-01',
  },
  {
    FY_ID: 'FY-2027-28',
    FY_Name: '2027-28',
    Start_Date: '2027-04-01',
    End_Date: '2028-03-31',
    Is_Current: false,
    FY_Status: 'Upcoming',
    Created_At: '2027-04-01',
  },
];

test('MONTH_OPTIONS contains all 12 months January to December', () => {
  assert.equal(MONTH_OPTIONS.length, 12);
  assert.equal(MONTH_OPTIONS[0].label, 'January');
  assert.equal(MONTH_OPTIONS[11].label, 'December');
});

test('formatFinancialYearLabel formats financial years as YYYY-YY', () => {
  assert.equal(formatFinancialYearLabel(SAMPLE_FYS[0]), '2025-26');
  assert.equal(formatFinancialYearLabel(SAMPLE_FYS[1]), '2026-27');
  assert.equal(formatFinancialYearLabel({ FY_Name: 'FY 2028-2029' }), '2028-29');
});

test('resolveDefaultFinancialYearId and resolveDefaultMonth select current FY and month from reference date', () => {
  const refDate = new Date(2026, 10, 29); // Nov 29, 2026
  const options = buildFinancialYearOptions(SAMPLE_FYS, refDate);
  assert.equal(options[0].fyId, 'FY-2027-28');
  assert.equal(resolveDefaultFinancialYearId(options, refDate), 'FY-2026-27');
  assert.equal(resolveDefaultMonth(refDate), 11);

  const febDate = new Date(2027, 1, 15); // Feb 15, 2027 -> still FY 2026-27
  assert.equal(resolveDefaultFinancialYearId(options, febDate), 'FY-2026-27');
  assert.equal(resolveDefaultMonth(febDate), 2);
});

test('resolveEffectiveMonthRangeInFY maps Jan-Mar to the ending calendar year and Apr-Dec to the starting calendar year', () => {
  assert.deepEqual(
    resolveEffectiveMonthRangeInFY('2026-04-01', '2027-03-31', 11),
    { fromDate: '2026-11-01', toDate: '2026-11-30' }
  );
  assert.deepEqual(
    resolveEffectiveMonthRangeInFY('2026-04-01', '2027-03-31', 2),
    { fromDate: '2027-02-01', toDate: '2027-02-28' }
  );
});

test('matchesFinancialYearAndMonth filters strictly by FY Start_Date..End_Date and selected Month', () => {
  assert.equal(matchesFinancialYearAndMonth('2026-11-15', '2026-04-01', '2027-03-31', 11), true);
  assert.equal(matchesFinancialYearAndMonth('2025-11-15', '2026-04-01', '2027-03-31', 11), false);
  assert.equal(matchesFinancialYearAndMonth('2026-10-15', '2026-04-01', '2027-03-31', 11), false);
  assert.equal(matchesFinancialYearAndMonth('15/02/2027', '2026-04-01', '2027-03-31', 2), true);
  assert.equal(matchesFinancialYearAndMonth('15/02/2026', '2026-04-01', '2027-03-31', 2), false);
});

test('getMonthLabel returns bilingual All Months label for month 0', async () => {
  const { getMonthLabel } = await import('./registerPeriodFilter');
  assert.equal(getMonthLabel(0, 'en'), 'All Months');
  assert.equal(getMonthLabel(0, 'bn'), 'সকল মাস');
  assert.equal(getMonthLabel(4, 'en'), 'April');
});

test('buildFinancialYearMonthOptions returns chronological Apr-Mar months within an FY', async () => {
  const { buildFinancialYearMonthOptions } = await import('./registerPeriodFilter');
  const months = buildFinancialYearMonthOptions('2026-04-01', '2027-03-31');
  assert.equal(months.length, 12);
  assert.equal(months[0].yearMonth, '2026-04');
  assert.equal(months[0].label, 'April 2026');
  assert.equal(months[8].yearMonth, '2026-12');
  assert.equal(months[9].yearMonth, '2027-01');
  assert.equal(months[11].yearMonth, '2027-03');
  assert.equal(months[11].label, 'March 2027');
});

test('resolveYearMonthForFyChange preserves selected calendar month across financial years', async () => {
  const { resolveYearMonthForFyChange } = await import('./registerPeriodFilter');
  assert.equal(
    resolveYearMonthForFyChange({
      nextFyStartDate: '2025-04-01',
      nextFyEndDate: '2026-03-31',
      preferredMonth: 12,
    }),
    '2025-12'
  );
  assert.equal(
    resolveYearMonthForFyChange({
      nextFyStartDate: '2025-04-01',
      nextFyEndDate: '2026-03-31',
      preferredMonth: 2,
    }),
    '2026-02'
  );
  assert.equal(
    resolveYearMonthForFyChange({
      nextFyStartDate: '2026-10-01',
      nextFyEndDate: '2027-03-31',
      preferredMonth: 6,
      referenceDate: new Date(2026, 11, 11),
    }),
    '2026-12'
  );
});


