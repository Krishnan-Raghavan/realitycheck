import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeStatementTotals,
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
  normaliseTransactions,
  parseStatementCsv,
} from '../../src/ingestion/index.js';
import expectedTotals from '../../src/ingestion/fixtures/expected-totals.json' with { type: 'json' };

const FIXTURES_DIR = resolve(process.cwd(), 'src/ingestion/fixtures');
const TODAY = '2026-12-19';

function checkFixture(fileName: 'sample-a.csv' | 'sample-b.csv'): void {
  const raw = readFileSync(resolve(FIXTURES_DIR, fileName));
  const parsed = parseStatementCsv(raw, {
    fileName,
    accountLabel: fileName,
    today: TODAY,
  });

  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const expected = expectedTotals.files[fileName];
  const { transactions } = normaliseTransactions(parsed.transactions);
  const totals = computeStatementTotals(transactions);
  const totalsWithCard = computeStatementTotals(transactions, { hasCardStatement: true });

  expect(parsed.summary.rowsRead).toBe(expected.rowsRead);
  expect(parsed.summary.rowsAccepted).toBe(expected.rowsAccepted);
  expect(parsed.summary.rowsRejected).toEqual(expected.rowsRejected);
  expect(parsed.summary.dateRange).toEqual(expected.dateRange);
  expect(parsed.summary.monthsCovered).toBe(expected.monthsCovered);

  expect(totals.duplicateCount).toBe(expected.duplicateCount);
  expect(totals.activeCount).toBe(expected.activeCount);
  expect(totals.transferCount).toBe(expected.transferCount);
  expect(totals.cardRepaymentCount).toBe(expected.cardRepaymentCount);
  expect(totals.refundCount).toBe(expected.refundCount);
  expect(totals.totalDebits.toString()).toBe(expected.totalDebitsPaise);
  expect(totals.totalCredits.toString()).toBe(expected.totalCreditsPaise);
  expect(totals.expenseDebits.toString()).toBe(expected.expenseDebitsPaise);
  expect(totalsWithCard.expenseDebits.toString()).toBe(
    expected.expenseDebitsWithCardStatementPaise,
  );

  const byCategoryStrings: Record<string, string> = {};
  for (const [key, value] of Object.entries(totals.byCategory)) {
    if (value !== undefined) {
      byCategoryStrings[key] = value.toString();
    }
  }
  expect(byCategoryStrings).toEqual(expected.byCategoryPaise);
}

describe('CSV ingestion (section 6)', () => {
  it('CSV-01: parses bundled sample file A matching expected-totals.json', () => {
    checkFixture('sample-a.csv');
  });

  it('CSV-02: parses bundled sample file B matching expected-totals.json', () => {
    checkFixture('sample-b.csv');
  });

  it('CSV-03: strips UTF-8 BOM from the first header', () => {
    const csv = Buffer.from(
      '\uFEFFDate,Description,Debit,Credit,Balance\n2026-10-03,UPI-BEAN STREET COFFEE 123456,250.00,,1000.00\n',
      'utf8',
    );
    const result = parseStatementCsv(csv, { fileName: 'bom.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.rowsAccepted).toBe(1);
    expect(result.transactions[0]?.amount).toBe(25000n);
  });

  it('CSV-05: rejects file with missing header row', () => {
    const csv = '2026-10-03,UPI-BEAN STREET COFFEE,250.00,,1000.00\n';
    const result = parseStatementCsv(csv, { fileName: 'no-header.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MISSING_HEADER');
  });

  it('CSV-06: rejects file missing Date column and names it', () => {
    const csv = 'Description,Debit,Credit,Balance\nCOFFEE,250.00,,1000.00\n';
    const result = parseStatementCsv(csv, { fileName: 'no-date.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('MISSING_COLUMN');
    expect(result.error.message).toContain('Date');
  });

  it('CSV-07: rejects row with both Debit and Credit populated', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-03,BAD ROW,100.00,100.00,1000.00',
      '2026-10-04,UPI-BEAN STREET COFFEE,250.00,,750.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'both.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.rowsAccepted).toBe(1);
    expect(result.summary.rowsRejected).toEqual([
      { row: 2, reason: 'Debit and credit both populated' },
    ]);
  });

  it('CSV-08: rejects row with neither Debit nor Credit populated', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-03,EMPTY AMOUNTS,,,1000.00',
      '2026-10-04,UPI-BEAN STREET COFFEE,250.00,,750.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'neither.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.rowsAccepted).toBe(1);
    expect(result.summary.rowsRejected).toEqual([
      { row: 2, reason: 'Neither debit nor credit populated' },
    ]);
  });

  it('CSV-09: parses 03/10/2026 as 2026-10-03 under the dd/mm default', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '03/10/2026,UPI-BEAN STREET COFFEE,250.00,,1000.00',
      '15/10/2026,UPI-NOODLE BAR LUNCH,400.00,,600.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'ddmm.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transactions[0]?.date).toBe('2026-10-03');
  });

  it('CSV-10: parses 10/25/2026 as 2026-10-25 by the day-greater-than-12 rule', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '10/25/2026,UPI-BEAN STREET COFFEE,250.00,,1000.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'mmdd.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transactions[0]?.date).toBe('2026-10-25');
  });

  it('CSV-11: rejects file with only ambiguous dates', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '03/04/2026,UPI-BEAN STREET COFFEE,250.00,,1000.00',
      '05/06/2026,UPI-NOODLE BAR LUNCH,400.00,,600.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'ambiguous.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('AMBIGUOUS_DATE_FORMAT');
    expect(result.error.message).toBe(
      'Could not confirm the date format. Please use yyyy-mm-dd.',
    );
  });

  it('CSV-12: rejects dates before 2000-01-01 or after today', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '1999-12-31,OLD ROW,100.00,,900.00',
      '2026-12-20,FUTURE ROW,100.00,,800.00',
      '2026-10-04,VALID COFFEE,250.00,,550.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'bounds.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.rowsAccepted).toBe(1);
    expect(result.summary.rowsRejected).toHaveLength(2);
    expect(result.summary.rowsRejected[0]?.row).toBe(2);
    expect(result.summary.rowsRejected[1]?.row).toBe(3);
  });

  it('CSV-13: parses 03-Oct-26 as 2026-10-03', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '03-Oct-26,UPI-BEAN STREET COFFEE,250.00,,1000.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'mmm.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transactions[0]?.date).toBe('2026-10-03');
  });

  it('CSV-14: parses Indian-grouped amount 1,20,000.00 as 12000000 paise', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-03,NEFT-ACME LABS SALARY,,"1,20,000.00","1,20,000.00"',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'indian-group.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transactions[0]?.amount).toBe(12_000_000n);
  });

  it('CSV-15: parses Dr suffix in single Amount column as debit', () => {
    const csv = [
      'Date,Description,Amount,Balance',
      '2026-10-03,UPI-BEAN STREET COFFEE,450.50 Dr,1000.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'dr-suffix.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transactions[0]?.direction).toBe('debit');
    expect(result.transactions[0]?.amount).toBe(45050n);
  });

  it('CSV-16: rejects file exceeding 2 MB size limit', () => {
    const oversized = Buffer.alloc(MAX_CSV_BYTES + 100 * 1024, 0x41);
    const result = parseStatementCsv(oversized, { fileName: 'big.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('FILE_TOO_LARGE');
  });

  it('CSV-17: rejects file exceeding 5,000 data rows', () => {
    const lines = ['Date,Description,Debit,Credit,Balance'];
    for (let i = 0; i < MAX_CSV_ROWS + 1; i++) {
      lines.push('2026-10-03,UPI-BEAN STREET COFFEE,100.00,,1000.00');
    }
    const result = parseStatementCsv(lines.join('\n'), { fileName: 'many-rows.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('ROW_LIMIT_EXCEEDED');
  });

  it('CSV-19: rejects non-text binary file renamed to .csv', () => {
    const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const result = parseStatementCsv(binary, { fileName: 'fake.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('UNSUPPORTED_ENCODING');
  });

  it('CSV-20: rejects empty file with EMPTY_FILE', () => {
    const result = parseStatementCsv('', { fileName: 'empty.csv', today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('EMPTY_FILE');
  });

  it('CSV-21: accepts file when at least one valid row exists among bad rows', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      'not-a-date,BAD DATE,100.00,,900.00',
      '2026-10-03,BOTH POPULATED,100.00,50.00,850.00',
      '2026-10-04,NEITHER POPULATED,,,850.00',
      '2026-10-05,UPI-BEAN STREET COFFEE,250.00,,600.00',
    ].join('\n');
    const result = parseStatementCsv(csv, { fileName: 'mixed.csv', today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary.rowsAccepted).toBe(1);
    expect(result.summary.rowsRejected).toHaveLength(3);
  });
});
