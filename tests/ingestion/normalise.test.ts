import { describe, expect, it } from 'vitest';
import {
  applyUserUpdate,
  computeStatementTotals,
  normaliseTransactions,
  parseStatementCsv,
} from '../../src/ingestion/index.js';
import { paise } from '../../src/shared/money.js';
import type { Transaction } from '../../src/shared/types.js';

const TODAY = '2026-12-19';

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx-1',
    accountLabel: 'acct-a',
    date: '2026-10-03',
    description: 'UPI-BEAN STREET COFFEE',
    merchant: 'BEAN STREET COFFEE',
    amount: paise(50000n),
    direction: 'debit',
    currency: 'INR',
    category: 'dining',
    categorySource: 'rule',
    flags: {
      isTransfer: false,
      isRefundOrReversal: false,
      isCardRepayment: false,
      isDuplicate: false,
      isExcluded: false,
      needsReview: false,
    },
    recurringGroupId: null,
    source: { fileName: 'a.csv', row: 2 },
    ...overrides,
  };
}

describe('Normalisation (section 6.5)', () => {
  it('NRM-01: flags the second of two identical rows in one file as duplicate', () => {
    const first = makeTx({ id: 'tx-1', source: { fileName: 'a.csv', row: 2 } });
    const second = makeTx({ id: 'tx-2', source: { fileName: 'a.csv', row: 3 } });

    const { transactions } = normaliseTransactions([first, second]);
    expect(transactions[0]?.flags.isDuplicate).toBe(false);
    expect(transactions[1]?.flags.isDuplicate).toBe(true);
  });

  it('NRM-02: keeps one and flags one when the same transaction appears in two files', () => {
    const fromA = makeTx({ id: 'tx-a', source: { fileName: 'a.csv', row: 2 } });
    const fromB = makeTx({ id: 'tx-b', source: { fileName: 'b.csv', row: 5 } });

    const { transactions } = normaliseTransactions([fromA, fromB]);
    expect(transactions[0]?.flags.isDuplicate).toBe(false);
    expect(transactions[1]?.flags.isDuplicate).toBe(true);
  });

  it('NRM-03: sets isTransfer true when description contains SELF', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-12,IMPS-SELF TRANSFER SAVINGS 660011,15000.00,,100000.00',
    ].join('\n');
    const parsed = parseStatementCsv(csv, { fileName: 'self.csv', today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { transactions } = normaliseTransactions(parsed.transactions);
    expect(transactions[0]?.flags.isTransfer).toBe(true);
  });

  it('NRM-04: excludes card repayment from expenses when card statement is uploaded', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-18,UPI-CARD PAYMENT CRESTBANK 771122,18450.00,,100000.00',
      '2026-10-19,UPI-BEAN STREET COFFEE 100201,350.00,,99650.00',
    ].join('\n');
    const parsed = parseStatementCsv(csv, { fileName: 'card.csv', today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { transactions } = normaliseTransactions(parsed.transactions);
    const totals = computeStatementTotals(transactions, { hasCardStatement: true });

    expect(transactions[0]?.flags.isCardRepayment).toBe(true);
    expect(totals.expenseDebits).toBe(35000n);
  });

  it('NRM-05: keeps card repayment as debt_repayment without card statement', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-18,UPI-CARD PAYMENT CRESTBANK 771122,18450.00,,100000.00',
    ].join('\n');
    const parsed = parseStatementCsv(csv, { fileName: 'nocard.csv', today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const { transactions } = normaliseTransactions(parsed.transactions);
    const totals = computeStatementTotals(transactions, { hasCardStatement: false });

    expect(transactions[0]?.flags.isCardRepayment).toBe(true);
    expect(transactions[0]?.category).toBe('debt_repayment');
    expect(totals.byCategory.debt_repayment).toBe(1_845_000n);
  });

  it('NRM-06: links refund credit to matching debit 10 days earlier', () => {
    const debit = makeTx({
      id: 'tx-debit',
      date: '2026-10-03',
      description: 'POS-KITEWORKS APPAREL STORE',
      merchant: 'KITEWORKS APPAREL STORE',
      amount: paise(249900n),
      direction: 'debit',
      category: 'shopping',
    });
    const refund = makeTx({
      id: 'tx-refund',
      date: '2026-10-13',
      description: 'UPI-KITEWORKS APPAREL STORE REFUND',
      merchant: 'KITEWORKS APPAREL STORE',
      amount: paise(249900n),
      direction: 'credit',
      category: 'shopping',
    });

    const { transactions, refundLinks } = normaliseTransactions([debit, refund]);
    expect(transactions[1]?.flags.isRefundOrReversal).toBe(true);
    expect(refundLinks).toEqual([
      {
        refundTransactionId: 'tx-refund',
        debitTransactionId: 'tx-debit',
        amount: 249900n,
        daysBetween: 10,
      },
    ]);
  });

  it('NRM-07: keeps unlinked refund as credit and does not net against expenses', () => {
    const debit = makeTx({
      id: 'tx-debit',
      date: '2026-10-03',
      description: 'UPI-BEAN STREET COFFEE',
      merchant: 'BEAN STREET COFFEE',
      amount: paise(50000n),
      direction: 'debit',
    });
    const unlinkedRefund = makeTx({
      id: 'tx-refund',
      date: '2026-10-20',
      description: 'UPI-UNKNOWN SHOP REFUND',
      merchant: 'UNKNOWN SHOP REFUND',
      amount: paise(90000n),
      direction: 'credit',
      category: 'other',
    });

    const { transactions, refundLinks } = normaliseTransactions([debit, unlinkedRefund]);
    const totals = computeStatementTotals(transactions);

    expect(refundLinks).toHaveLength(0);
    expect(transactions[1]?.flags.isRefundOrReversal).toBe(true);
    expect(totals.totalCredits).toBe(90000n);
    expect(totals.expenseDebits).toBe(50000n);
  });

  it('NRM-08: assigns category other and needsReview true for unmatched description', () => {
    const csv = [
      'Date,Description,Debit,Credit,Balance',
      '2026-10-29,MISC VENDOR ALPHA 123456,1200.00,,100000.00',
    ].join('\n');
    const parsed = parseStatementCsv(csv, { fileName: 'unmatched.csv', today: TODAY });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.transactions[0]?.category).toBe('other');
    expect(parsed.transactions[0]?.categorySource).toBe('unknown');
    expect(parsed.transactions[0]?.flags.needsReview).toBe(true);
  });

  it('NRM-10: excludes user-excluded row from every total', () => {
    const kept = makeTx({ id: 'tx-1', amount: paise(50000n) });
    const excluded = applyUserUpdate(makeTx({ id: 'tx-2', amount: paise(75000n) }), {
      isExcluded: true,
    });

    const totals = computeStatementTotals([kept, excluded]);
    expect(totals.activeCount).toBe(1);
    expect(totals.excludedCount).toBe(1);
    expect(totals.totalDebits).toBe(50000n);
    expect(totals.expenseDebits).toBe(50000n);
  });

  it('NRM-11: sets categorySource to user and updates category totals on edit', () => {
    const original = makeTx({
      id: 'tx-1',
      amount: paise(120000n),
      category: 'other',
      categorySource: 'unknown',
      flags: {
        isTransfer: false,
        isRefundOrReversal: false,
        isCardRepayment: false,
        isDuplicate: false,
        isExcluded: false,
        needsReview: true,
      },
    });
    const updated = applyUserUpdate(original, { category: 'groceries' });
    const totals = computeStatementTotals([updated]);

    expect(updated.category).toBe('groceries');
    expect(updated.categorySource).toBe('user');
    expect(updated.flags.needsReview).toBe(false);
    expect(totals.byCategory.groceries).toBe(120000n);
    expect(totals.byCategory.other).toBeUndefined();
  });

  it('NRM-12: marks transfer confirmed by user and excludes from expenses', () => {
    const original = makeTx({ id: 'tx-1', amount: paise(200000n) });
    const updated = applyUserUpdate(original, { isTransfer: true });
    const totals = computeStatementTotals([updated]);

    expect(updated.flags.isTransfer).toBe(true);
    expect(totals.transferCount).toBe(1);
    expect(totals.expenseDebits).toBe(0n);
  });
});
