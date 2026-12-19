import { addP, paise, type Paise } from '../shared/money.js';
import type { Category, Transaction } from '../shared/types.js';
import {
  CARD_REPAYMENT_PATTERN,
  isTransferDescription,
  normaliseDescription,
  REFUND_DESCRIPTION_PATTERN,
} from './rules.js';

/** Fixed tolerance for recurring-payment amount matching: ₹50 (5,000 paise). */
const RECURRING_FIXED_TOLERANCE_PAISE = 5_000n;

/** Minimum and maximum gap in days between consecutive recurring occurrences. */
const RECURRING_MIN_GAP_DAYS = 25;
const RECURRING_MAX_GAP_DAYS = 35;

/** Maximum window in days between a debit and its matching refund credit. */
const REFUND_MATCH_WINDOW_DAYS = 30;

export interface RefundLink {
  refundTransactionId: string;
  debitTransactionId: string;
  amount: Paise;
  daysBetween: number;
}

export interface RecurringGroup {
  id: string;
  merchant: string;
  transactionIds: string[];
  averageAmount: Paise;
  distinctMonths: number;
}

export interface NormaliseResult {
  transactions: Transaction[];
  refundLinks: RefundLink[];
  recurringGroups: RecurringGroup[];
}

export interface NormaliseOptions {
  /**
   * When true, card repayment transactions are tracked for exclusion from expenses
   * because the corresponding card statement is also uploaded (section 6.5 rule 5).
   */
  hasCardStatement?: boolean;
}

export interface UserTransactionPatch {
  category?: Category;
  isExcluded?: boolean;
  isTransfer?: boolean;
}

export interface TransactionTotals {
  totalAccepted: number;
  activeCount: number;
  duplicateCount: number;
  excludedCount: number;
  transferCount: number;
  cardRepaymentCount: number;
  refundCount: number;
  totalDebits: Paise;
  totalCredits: Paise;
  expenseDebits: Paise;
  byCategory: Partial<Record<Category, Paise>>;
}

function isoDateToEpochDay(iso: string): number {
  const parts = iso.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function duplicateKey(tx: Transaction): string {
  const normDesc = normaliseDescription(tx.description);
  return `${tx.date}|${tx.amount.toString(10)}|${tx.direction}|${normDesc}|${tx.accountLabel.trim().toLowerCase()}`;
}

function amountsWithinRecurringTolerance(a: bigint, b: bigint): boolean {
  const diff = a >= b ? a - b : b - a;
  if (diff <= RECURRING_FIXED_TOLERANCE_PAISE) {
    return true;
  }
  const larger = a >= b ? a : b;
  // diff / larger <= 0.01  <==>  diff * 100 <= larger
  return diff * 100n <= larger;
}

function slugifyMerchant(merchant: string): string {
  return merchant
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/**
 * Applies section 6.5 normalisation across one or more statements:
 * - Normalises descriptions and ensures transfer / card-repayment / refund flags
 * - Flags duplicate rows within a file and across files (first occurrence kept)
 * - Links refund credits to matching debits (same merchant & amount within 30 days)
 * - Groups recurring debit candidates (same merchant, ±1% or ±₹50, ≥2 months, 25–35 day gaps)
 */
export function normaliseTransactions(input: readonly Transaction[]): NormaliseResult {
  // Clone without mutating caller inputs.
  const transactions: Transaction[] = input.map((tx) => {
    const normDesc = normaliseDescription(tx.description);
    const isCardRepayment = tx.flags.isCardRepayment || CARD_REPAYMENT_PATTERN.test(normDesc);
    const isTransfer =
      tx.flags.isTransfer || isTransferDescription(normDesc, tx.accountLabel);
    const isRefundOrReversal =
      tx.flags.isRefundOrReversal ||
      (tx.direction === 'credit' && REFUND_DESCRIPTION_PATTERN.test(normDesc));

    const category =
      tx.categorySource === 'user'
        ? tx.category
        : isCardRepayment
          ? 'debt_repayment'
          : isTransfer && tx.category === 'other'
            ? 'transfers'
            : tx.category;

    return {
      ...tx,
      description: normDesc,
      category,
      flags: {
        ...tx.flags,
        isTransfer,
        isCardRepayment,
        isRefundOrReversal,
        isDuplicate: false,
      },
      recurringGroupId: null,
    };
  });

  // 1. Duplicate flagging (within one file and across files).
  const seenKeys = new Set<string>();
  for (const tx of transactions) {
    const key = duplicateKey(tx);
    if (seenKeys.has(key)) {
      tx.flags.isDuplicate = true;
    } else {
      seenKeys.add(key);
    }
  }

  // 2. Refund linking (credit refund -> debit with same merchant & amount within 30 days).
  const refundLinks: RefundLink[] = [];
  const usedDebitIds = new Set<string>();
  const activeDebits = transactions.filter(
    (tx) =>
      tx.direction === 'debit' &&
      !tx.flags.isDuplicate &&
      !tx.flags.isExcluded &&
      tx.merchant !== null,
  );

  for (const tx of transactions) {
    if (
      tx.direction !== 'credit' ||
      !tx.flags.isRefundOrReversal ||
      tx.flags.isDuplicate ||
      tx.flags.isExcluded ||
      tx.merchant === null
    ) {
      continue;
    }

    const refundDay = isoDateToEpochDay(tx.date);
    let bestMatch: { tx: Transaction; daysBetween: number } | null = null;

    for (const debit of activeDebits) {
      if (usedDebitIds.has(debit.id)) continue;
      if (debit.merchant !== tx.merchant) continue;
      if (debit.amount !== tx.amount) continue;

      const debitDay = isoDateToEpochDay(debit.date);
      const diff = refundDay - debitDay;
      if (diff >= 0 && diff <= REFUND_MATCH_WINDOW_DAYS) {
        if (bestMatch === null || diff < bestMatch.daysBetween) {
          bestMatch = { tx: debit, daysBetween: diff };
        }
      }
    }

    if (bestMatch !== null) {
      usedDebitIds.add(bestMatch.tx.id);
      refundLinks.push({
        refundTransactionId: tx.id,
        debitTransactionId: bestMatch.tx.id,
        amount: tx.amount,
        daysBetween: bestMatch.daysBetween,
      });
    }
  }

  // 3. Recurring candidates (section 6.5 rule 8).
  const candidatesByMerchant = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (
      tx.direction !== 'debit' ||
      tx.flags.isDuplicate ||
      tx.flags.isExcluded ||
      tx.flags.isTransfer ||
      tx.flags.isCardRepayment ||
      tx.merchant === null
    ) {
      continue;
    }
    const existing = candidatesByMerchant.get(tx.merchant);
    if (existing === undefined) {
      candidatesByMerchant.set(tx.merchant, [tx]);
    } else {
      existing.push(tx);
    }
  }

  const recurringGroups: RecurringGroup[] = [];
  for (const [merchant, txs] of candidatesByMerchant.entries()) {
    const clusters: Transaction[][] = [];
    const sorted = [...txs].sort((a, b) => a.date.localeCompare(b.date));

    for (const tx of sorted) {
      let placed = false;
      for (const cluster of clusters) {
        const anchor = cluster[0];
        if (anchor !== undefined && amountsWithinRecurringTolerance(tx.amount, anchor.amount)) {
          cluster.push(tx);
          placed = true;
          break;
        }
      }
      if (!placed) {
        clusters.push([tx]);
      }
    }

    clusters.forEach((cluster, index) => {
      const distinctMonths = new Set(cluster.map((c) => c.date.slice(0, 7)));
      if (distinctMonths.size < 2 || cluster.length < 2) {
        return;
      }

      let hasValidGaps = true;
      for (let i = 1; i < cluster.length; i++) {
        const prev = cluster[i - 1];
        const curr = cluster[i];
        if (prev === undefined || curr === undefined) {
          hasValidGaps = false;
          break;
        }
        const gapDays = isoDateToEpochDay(curr.date) - isoDateToEpochDay(prev.date);
        if (gapDays < RECURRING_MIN_GAP_DAYS || gapDays > RECURRING_MAX_GAP_DAYS) {
          hasValidGaps = false;
          break;
        }
      }

      if (!hasValidGaps) {
        return;
      }

      const suffix = clusters.length > 1 ? `-${index + 1}` : '';
      const groupId = `rec-${slugifyMerchant(merchant)}${suffix}`;
      let total = 0n;
      const ids: string[] = [];

      for (const tx of cluster) {
        tx.recurringGroupId = groupId;
        total += tx.amount;
        ids.push(tx.id);
      }

      const countBig = BigInt(cluster.length);
      const average = paise((total + countBig / 2n) / countBig);

      recurringGroups.push({
        id: groupId,
        merchant,
        transactionIds: ids,
        averageAmount: average,
        distinctMonths: distinctMonths.size,
      });
    });
  }

  return {
    transactions,
    refundLinks,
    recurringGroups,
  };
}

/**
 * Applies a user edit (category, exclude flag, or transfer confirmation) to a transaction.
 * Changing `category` sets `categorySource` to `'user'` and clears `needsReview`.
 */
export function applyUserUpdate(tx: Transaction, patch: UserTransactionPatch): Transaction {
  const nextCategory = patch.category ?? tx.category;
  const categoryChanged = patch.category !== undefined;

  return {
    ...tx,
    category: nextCategory,
    categorySource: categoryChanged ? 'user' : tx.categorySource,
    flags: {
      ...tx.flags,
      isExcluded: patch.isExcluded ?? tx.flags.isExcluded,
      isTransfer: patch.isTransfer ?? tx.flags.isTransfer,
      needsReview: categoryChanged ? false : tx.flags.needsReview,
    },
  };
}

/**
 * Computes exact integer-paise totals for a list of normalised transactions.
 * Excludes duplicates and user-excluded rows from every total.
 * Transfers are excluded from `expenseDebits` and `byCategory`.
 * When `hasCardStatement` is true, card repayments are also excluded from expenses.
 */
export function computeStatementTotals(
  transactions: readonly Transaction[],
  options: NormaliseOptions = {},
): TransactionTotals {
  const hasCardStatement = options.hasCardStatement ?? false;

  let activeCount = 0;
  let duplicateCount = 0;
  let excludedCount = 0;
  let transferCount = 0;
  let cardRepaymentCount = 0;
  let refundCount = 0;

  let totalDebits: Paise = paise(0n);
  let totalCredits: Paise = paise(0n);
  let expenseDebits: Paise = paise(0n);
  const byCategory: Partial<Record<Category, Paise>> = {};

  for (const tx of transactions) {
    if (tx.flags.isDuplicate) {
      duplicateCount++;
      continue;
    }
    if (tx.flags.isExcluded) {
      excludedCount++;
      continue;
    }

    activeCount++;
    if (tx.flags.isTransfer) {
      transferCount++;
    }
    if (tx.flags.isCardRepayment) {
      cardRepaymentCount++;
    }
    if (tx.flags.isRefundOrReversal) {
      refundCount++;
    }

    if (tx.direction === 'credit') {
      if (!tx.flags.isTransfer) {
        totalCredits = addP(totalCredits, tx.amount);
      }
      continue;
    }

    // Debit
    totalDebits = addP(totalDebits, tx.amount);

    const excludedFromExpenses =
      tx.flags.isTransfer || (hasCardStatement && tx.flags.isCardRepayment);
    if (!excludedFromExpenses) {
      expenseDebits = addP(expenseDebits, tx.amount);
      const prev = byCategory[tx.category] ?? paise(0n);
      byCategory[tx.category] = addP(prev, tx.amount);
    }
  }

  return {
    totalAccepted: transactions.length,
    activeCount,
    duplicateCount,
    excludedCount,
    transferCount,
    cardRepaymentCount,
    refundCount,
    totalDebits,
    totalCredits,
    expenseDebits,
    byCategory,
  };
}
