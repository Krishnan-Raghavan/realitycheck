import type { Category } from '../shared/types.js';

export interface CategoryRule {
  category: Category;
  pattern: RegExp;
}

/**
 * Payment-mode prefixes stripped before extracting the merchant name (section 6.5 rule 2).
 */
export const PAYMENT_MODE_PREFIX_PATTERN =
  /^(?:UPI[-/\s]+|POS[-/\s]+|NEFT[-/\s]+|IMPS[-/\s]+|RTGS[-/\s]+|ATM[-/\s]+|ACH[-/\s]+|ECS[-/\s]+|NACH[-/\s]+|CARD[-/\s]+)/;

/** Matches descriptions indicating a self/own-account transfer (section 6.5 rule 4). */
export const TRANSFER_DESCRIPTION_PATTERN = /\b(?:SELF|OWN ACCOUNT|TRANSFER TO)\b/;

/** Matches descriptions indicating a credit card repayment (section 6.5 rule 5). */
export const CARD_REPAYMENT_PATTERN = /\b(?:CARD PAYMENT|CC PAYMENT|CREDIT CARD BILL)\b/;

/** Matches credit descriptions indicating a refund or reversal (section 6.5 rule 6). */
export const REFUND_DESCRIPTION_PATTERN = /\b(?:REFUND|REVERSAL)\b|\bREV[-/\s]/;

/**
 * Ordered category rules evaluated against the normalised (uppercase) description.
 * First match wins. Unmatched descriptions fall back to `other` with `needsReview: true`.
 */
export const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    category: 'debt_repayment',
    pattern: /\b(?:CARD PAYMENT|CC PAYMENT|CREDIT CARD BILL|HOME LOAN EMI|LOAN EMI|EMI DEBIT)\b/,
  },
  {
    category: 'income',
    pattern: /\b(?:SALARY|PAYROLL|STIPEND|EMPLOYER CREDIT|FREELANCE PAYOUT|DIVIDEND)\b/,
  },
  {
    category: 'transfers',
    pattern: /\b(?:SELF|OWN ACCOUNT|TRANSFER TO)\b/,
  },
  {
    category: 'housing',
    pattern: /\b(?:RENT|MAINTENANCE|SOCIETY|APARTMENT|HOUSING)\b/,
  },
  {
    category: 'utilities',
    pattern: /\b(?:ELECTRICITY|WATER BILL|BROADBAND|INTERNET|MOBILE RECHARGE|GAS BILL|POWER|TELECOM|FIBERNET)\b/,
  },
  {
    category: 'groceries',
    pattern: /\b(?:GROCERY|GROCERIES|FRESH MART|SUPERMARKET|VEGETABLE|DAIRY|ORGANIC STORE|PANTRY)\b/,
  },
  {
    category: 'dining',
    pattern: /\b(?:CAFE|COFFEE|RESTAURANT|BISTRO|BAKERY|DINER|KITCHEN|EATERY|PIZZA|BURGER|NOODLE|TEA HOUSE|SPICE)\b/,
  },
  {
    category: 'transport',
    pattern: /\b(?:METRO|FUEL|PETROL|DIESEL|CAB|TAXI|AUTO|PARKING|TOLL|AIRLINES|RAILWAY|TRANSIT|COMMUTE)\b/,
  },
  {
    category: 'healthcare',
    pattern: /\b(?:PHARMACY|CLINIC|HOSPITAL|DIAGNOSTIC|MEDICAL|DOCTOR|DENTAL|HEALTH)\b/,
  },
  {
    category: 'education',
    pattern: /\b(?:TUITION|COURSE|SCHOOL|COLLEGE|UNIVERSITY|BOOKS|ACADEMY|TRAINING)\b/,
  },
  {
    category: 'insurance',
    pattern: /\b(?:INSURANCE|POLICY|PREMIUM|HEALTH COVER|TERM PLAN)\b/,
  },
  {
    category: 'entertainment',
    pattern: /\b(?:CINEMA|MOVIE|STREAMING|SUBSCRIPTION|MUSIC|CONCERT|THEATRE|GAME|PASS|CLOUDPLAY|SOUNDWAVE|STREAMBOX)\b/,
  },
  {
    category: 'shopping',
    pattern: /\b(?:MART|STORE|APPAREL|CLOTHING|ELECTRONICS|HOME GOODS|FASHION|BOOKSTORE|BAZAAR|SHOP|RETAIL|MARKETPLACE)\b/,
  },
  {
    category: 'cash_withdrawal',
    pattern: /\b(?:ATM WITHDRAWAL|CASH WITHDRAWAL|ATM WDL)\b/,
  },
  {
    category: 'fees',
    pattern: /\b(?:SERVICE CHARGE|LATE FEE|PENALTY|BANK FEE|ANNUAL FEE|SMS CHARGE|GST CHARGE)\b/,
  },
];

/**
 * Normalises a raw transaction description:
 * uppercase, collapses whitespace, and removes reference numbers of 6 or more digits.
 */
export function normaliseDescription(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\d{6,}/g, ' ')
    .replace(/[-/]{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Infers a merchant name from a normalised description as the first 3 to 5 words
 * after a payment-mode prefix (e.g. `UPI-`, `POS`, `NEFT-`, `ATM`).
 * Returns `null` when no payment-mode prefix is present.
 */
export function inferMerchant(normalisedDescription: string): string | null {
  const match = PAYMENT_MODE_PREFIX_PATTERN.exec(normalisedDescription);
  if (match === null) {
    return null;
  }

  const remainder = normalisedDescription.slice(match[0].length);
  const words = remainder
    .replace(/[-/]+/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !/^[A-Z0-9]{1,2}$/.test(word));

  if (words.length === 0) {
    return null;
  }

  const take = Math.min(Math.max(words.length, 0), 5);
  return words.slice(0, take).join(' ');
}

/**
 * Classifies a normalised description using `CATEGORY_RULES` (first match wins).
 */
export function classifyDescription(normalisedDescription: string): {
  category: Category;
  matched: boolean;
} {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(normalisedDescription)) {
      return { category: rule.category, matched: true };
    }
  }
  return { category: 'other', matched: false };
}

/**
 * Checks whether a normalised description represents a self or own-account transfer.
 * Also checks `TRANSFER TO <accountLabel>` when an account label is provided.
 */
export function isTransferDescription(
  normalisedDescription: string,
  accountLabel?: string,
): boolean {
  if (TRANSFER_DESCRIPTION_PATTERN.test(normalisedDescription)) {
    return true;
  }
  if (accountLabel !== undefined && accountLabel.trim().length > 0) {
    const labelNorm = accountLabel.toUpperCase().replace(/\s+/g, ' ').trim();
    if (normalisedDescription.includes(`TRANSFER TO ${labelNorm}`)) {
      return true;
    }
  }
  return false;
}
