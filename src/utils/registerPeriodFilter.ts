/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FinancialYearMaster } from '../types/database';
import { toReportDateKey } from './reportHelpers';

export interface MonthOption {
  value: number;
  label: string;
  bnLabel: string;
  shortLabel: string;
}

export const MONTH_OPTIONS: MonthOption[] = [
  { value: 1, label: 'January', bnLabel: 'জানুয়ারি', shortLabel: 'Jan' },
  { value: 2, label: 'February', bnLabel: 'ফেব্রুয়ারি', shortLabel: 'Feb' },
  { value: 3, label: 'March', bnLabel: 'মার্চ', shortLabel: 'Mar' },
  { value: 4, label: 'April', bnLabel: 'এপ্রিল', shortLabel: 'Apr' },
  { value: 5, label: 'May', bnLabel: 'মে', shortLabel: 'May' },
  { value: 6, label: 'June', bnLabel: 'জুন', shortLabel: 'Jun' },
  { value: 7, label: 'July', bnLabel: 'জুলাই', shortLabel: 'Jul' },
  { value: 8, label: 'August', bnLabel: 'আগস্ট', shortLabel: 'Aug' },
  { value: 9, label: 'September', bnLabel: 'সেপ্টেম্বর', shortLabel: 'Sep' },
  { value: 10, label: 'October', bnLabel: 'অক্টোবর', shortLabel: 'Oct' },
  { value: 11, label: 'November', bnLabel: 'নভেম্বর', shortLabel: 'Nov' },
  { value: 12, label: 'December', bnLabel: 'ডিসেম্বর', shortLabel: 'Dec' },
];

export interface FinancialYearOption {
  fyId: string;
  label: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export function formatLocalDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatFinancialYearLabel(fy: {
  Start_Date?: unknown;
  End_Date?: unknown;
  FY_Name?: unknown;
  FY_ID?: unknown;
}): string {
  const startKey = toReportDateKey(fy.Start_Date);
  const endKey = toReportDateKey(fy.End_Date);
  if (/^\d{4}-\d{2}-\d{2}$/.test(startKey) && /^\d{4}-\d{2}-\d{2}$/.test(endKey)) {
    return `${startKey.slice(0, 4)}-${endKey.slice(2, 4)}`;
  }
  const rawName = String(fy.FY_Name || fy.FY_ID || '').trim();
  const fourTwo = rawName.match(/(\d{4})\s*[-–/]\s*(\d{2,4})/);
  if (fourTwo) {
    return `${fourTwo[1]}-${fourTwo[2].slice(-2)}`;
  }
  return rawName.replace(/^FY\s+/i, '').trim() || 'Current FY';
}

export function getFallbackFinancialYear(referenceDate: Date = new Date()): FinancialYearOption {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth() + 1;
  const fyStartYear = month >= 4 ? year : year - 1;
  const fyEndYear = fyStartYear + 1;
  const label = `${fyStartYear}-${String(fyEndYear).slice(-2)}`;
  return {
    fyId: `FY-${label}`,
    label,
    startDate: `${fyStartYear}-04-01`,
    endDate: `${fyEndYear}-03-31`,
    isCurrent: true,
  };
}

export function buildFinancialYearOptions(
  financialYears: FinancialYearMaster[] = [],
  referenceDate: Date = new Date()
): FinancialYearOption[] {
  const todayKey = formatLocalDateKey(referenceDate);
  const valid = (financialYears || [])
    .map((fy) => {
      const startDate = toReportDateKey(fy.Start_Date);
      const endDate = toReportDateKey(fy.End_Date);
      const fyId = String(fy.FY_ID || formatFinancialYearLabel(fy));
      const inRange = Boolean(startDate && endDate && todayKey >= startDate && todayKey <= endDate);
      const flaggedCurrent = String(fy.Is_Current ?? '').trim().toLowerCase() === 'true';
      return {
        fyId,
        label: formatFinancialYearLabel(fy),
        startDate,
        endDate,
        isCurrent: inRange || flaggedCurrent,
      };
    })
    .filter((opt) => opt.fyId && opt.startDate && opt.endDate);

  if (valid.length === 0) {
    return [getFallbackFinancialYear(referenceDate)];
  }

  return valid.sort((a, b) => b.startDate.localeCompare(a.startDate));
}

export function resolveDefaultFinancialYearId(
  options: FinancialYearOption[],
  referenceDate: Date = new Date()
): string {
  if (!options.length) return '';
  const todayKey = formatLocalDateKey(referenceDate);
  const byDate = options.find((opt) => opt.startDate && opt.endDate && todayKey >= opt.startDate && todayKey <= opt.endDate);
  if (byDate) return byDate.fyId;
  const byFlag = options.find((opt) => opt.isCurrent);
  if (byFlag) return byFlag.fyId;
  return options[0].fyId;
}

export function resolveActiveFinancialYearOption(
  financialYears: FinancialYearMaster[] = [],
  referenceDate: Date = new Date(),
  serverActiveFy?: { fyId?: string; fyName?: string; startDate?: string; endDate?: string } | null
): FinancialYearOption {
  const options = buildFinancialYearOptions(financialYears, referenceDate);
  if (serverActiveFy && serverActiveFy.startDate && serverActiveFy.endDate) {
    const srvStart = toReportDateKey(serverActiveFy.startDate);
    const srvEnd = toReportDateKey(serverActiveFy.endDate);
    const matched = options.find(
      (opt) =>
        (serverActiveFy.fyId && opt.fyId === serverActiveFy.fyId) ||
        (srvStart && srvEnd && opt.startDate === srvStart && opt.endDate === srvEnd)
    );
    if (matched) return matched;
    if (srvStart && srvEnd) {
      return {
        fyId: String(serverActiveFy.fyId || `${srvStart.slice(0, 4)}-${srvEnd.slice(2, 4)}`),
        label: formatFinancialYearLabel({
          Start_Date: srvStart,
          End_Date: srvEnd,
          FY_Name: serverActiveFy.fyName,
          FY_ID: serverActiveFy.fyId,
        }),
        startDate: srvStart,
        endDate: srvEnd,
        isCurrent: true,
      };
    }
  }
  const isTrueFlag = (v: unknown) => ['true', '1', 'yes'].includes(String(v ?? '').trim().toLowerCase());
  const statusOf = (fy: FinancialYearMaster) =>
    String((fy as any).FY_Status ?? (fy as any).Status ?? '').trim().toLowerCase();
  const activeRow =
    (financialYears || []).find((fy) => isTrueFlag(fy.Is_Current) && statusOf(fy) !== 'closed') ||
    (financialYears || []).find((fy) => statusOf(fy) === 'active') ||
    (financialYears || []).find((fy) => isTrueFlag(fy.Is_Current));
  if (activeRow) {
    const activeId = String(activeRow.FY_ID || formatFinancialYearLabel(activeRow));
    const matchedActive = options.find((opt) => opt.fyId === activeId);
    if (matchedActive) return matchedActive;
  }
  const todayKey = formatLocalDateKey(referenceDate);
  const byDate = options.find((opt) => opt.startDate && opt.endDate && todayKey >= opt.startDate && todayKey <= opt.endDate);
  if (byDate) return byDate;
  const byFlag = options.find((opt) => opt.isCurrent);
  if (byFlag) return byFlag;
  return options[0] || getFallbackFinancialYear(referenceDate);
}

export function resolveDefaultMonth(referenceDate: Date = new Date()): number {
  return referenceDate.getMonth() + 1;
}

export function getMonthLabel(month: number, language: 'en' | 'bn' = 'en'): string {
  if (month === 0) {
    return language === 'bn' ? 'সকল মাস' : 'All Months';
  }
  const found = MONTH_OPTIONS.find((m) => m.value === month);
  if (!found) return '';
  return language === 'bn' ? found.bnLabel : found.label;
}

export function resolveEffectiveMonthRangeInFY(
  fyStartDate: string,
  fyEndDate: string,
  month: number
): { fromDate: string; toDate: string } {
  const start = toReportDateKey(fyStartDate);
  const end = toReportDateKey(fyEndDate);
  if (!start || !end || !Number.isInteger(month) || month < 1 || month > 12) {
    return { fromDate: start, toDate: end };
  }

  const startYear = Number(start.slice(0, 4));
  const endYear = Number(end.slice(0, 4));
  const matchingRanges: Array<{ fromDate: string; toDate: string }> = [];

  for (let year = startYear; year <= endYear; year++) {
    const mm = String(month).padStart(2, '0');
    const lastDay = String(new Date(year, month, 0).getDate()).padStart(2, '0');
    const mStart = `${year}-${mm}-01`;
    const mEnd = `${year}-${mm}-${lastDay}`;
    if (mEnd >= start && mStart <= end) {
      matchingRanges.push({
        fromDate: mStart > start ? mStart : start,
        toDate: mEnd < end ? mEnd : end,
      });
    }
  }

  if (matchingRanges.length === 1) {
    return matchingRanges[0];
  }

  return { fromDate: start, toDate: end };
}

export function matchesFinancialYearAndMonth(
  dateValue: unknown,
  fyStartDate: string,
  fyEndDate: string,
  month: number
): boolean {
  const dateKey = toReportDateKey(dateValue);
  if (!dateKey || dateKey.length < 10) return false;
  const start = toReportDateKey(fyStartDate);
  const end = toReportDateKey(fyEndDate);
  if (start && dateKey < start) return false;
  if (end && dateKey > end) return false;
  if (Number.isInteger(month) && month >= 1 && month <= 12) {
    return Number(dateKey.slice(5, 7)) === month;
  }
  return true;
}

export interface FinancialYearMonthOption {
  month: number;
  year: number;
  yearMonth: string;
  label: string;
  bnLabel: string;
  shortLabel: string;
  fromDate: string;
  toDate: string;
}

export function buildFinancialYearMonthOptions(
  fyStartDate: string,
  fyEndDate: string,
  referenceDate: Date = new Date()
): FinancialYearMonthOption[] {
  const fallback = getFallbackFinancialYear(referenceDate);
  const start = toReportDateKey(fyStartDate) || fallback.startDate;
  const end = toReportDateKey(fyEndDate) || fallback.endDate;

  const startYear = Number(start.slice(0, 4));
  const startMonth = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));

  if (
    !Number.isInteger(startYear) ||
    !Number.isInteger(startMonth) ||
    !Number.isInteger(endYear) ||
    !Number.isInteger(endMonth) ||
    start > end
  ) {
    return buildFinancialYearMonthOptions(fallback.startDate, fallback.endDate, referenceDate);
  }

  const result: FinancialYearMonthOption[] = [];
  let year = startYear;
  let month = startMonth;
  let guard = 0;

  while ((year < endYear || (year === endYear && month <= endMonth)) && guard < 36) {
    guard += 1;
    const mm = String(month).padStart(2, '0');
    const yearMonth = `${year}-${mm}`;
    const lastDay = String(new Date(year, month, 0).getDate()).padStart(2, '0');
    const mStart = `${yearMonth}-01`;
    const mEnd = `${yearMonth}-${lastDay}`;
    const monthMeta = MONTH_OPTIONS.find((m) => m.value === month);
    result.push({
      month,
      year,
      yearMonth,
      label: `${monthMeta?.label || mm} ${year}`,
      bnLabel: `${monthMeta?.bnLabel || mm} ${year}`,
      shortLabel: `${monthMeta?.shortLabel || mm} ${year}`,
      fromDate: mStart > start ? mStart : start,
      toDate: mEnd < end ? mEnd : end,
    });

    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return result;
}

export function resolveYearMonthForFyChange(params: {
  nextFyStartDate: string;
  nextFyEndDate: string;
  preferredMonth?: number;
  referenceDate?: Date;
}): string {
  const { nextFyStartDate, nextFyEndDate, preferredMonth, referenceDate = new Date() } = params;
  const options = buildFinancialYearMonthOptions(nextFyStartDate, nextFyEndDate, referenceDate);
  if (options.length === 0) {
    return `${referenceDate.getFullYear()}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}`;
  }
  if (Number.isInteger(preferredMonth) && preferredMonth! >= 1 && preferredMonth! <= 12) {
    const matchedPreferred = options.find((opt) => opt.month === preferredMonth);
    if (matchedPreferred) return matchedPreferred.yearMonth;
  }
  const currentYm = `${referenceDate.getFullYear()}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}`;
  const matchedCurrent = options.find((opt) => opt.yearMonth === currentYm);
  if (matchedCurrent) return matchedCurrent.yearMonth;
  return options[0].yearMonth;
}

