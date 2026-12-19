declare const PaiseBrand: unique symbol;

/**
 * Monetary amount stored as integer paise (1 INR = 100 paise) using BigInt.
 * Construct values only through helpers exported from this module.
 */
export type Paise = bigint & { readonly [PaiseBrand]: 'Paise' };

const BPS_DENOMINATOR = 10_000n;
const HALF_BPS_DENOMINATOR = 5_000n;

// Matches optional leading "₹" (with optional whitespace) followed by:
// - ungrouped digits: "45000"
// - Indian grouping: "1,20,000", "45,000", "12,34,56,789"
// - Western grouping: "120,000", "1,234,567"
// and an optional fractional part with digits (checked separately for <= 2 decimals).
const RUPEES_PATTERN =
  /^(?:₹\s*)?(\d+|\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/;

const UNSIGNED_PAISE_STRING_PATTERN = /^\d+$/;
const SIGNED_PAISE_STRING_PATTERN = /^-?\d+$/;

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Brands a non-negative bigint as `Paise`.
 * Throws a `RangeError` if `n` is negative.
 */
export function paise(n: bigint): Paise {
  if (n < 0n) {
    throw new RangeError('Paise amount cannot be negative');
  }
  return n as Paise;
}

/**
 * Brands any integer bigint (positive, zero, or negative) as `Paise`.
 * Intended for balances, net cash flows, and deserialising signed API values.
 */
export function signedPaise(n: bigint): Paise {
  return n as Paise;
}

/**
 * Parses a decimal string of integer paise (non-negative) into `Paise`.
 * Throws a `RangeError` for malformed or negative strings.
 */
export function parsePaiseString(s: string): Paise {
  if (!UNSIGNED_PAISE_STRING_PATTERN.test(s)) {
    throw new RangeError(`Invalid non-negative paise string: "${s}"`);
  }
  return paise(BigInt(s));
}

/**
 * Parses a decimal string of integer paise (may be negative) into `Paise`.
 * Throws a `RangeError` for malformed strings.
 */
export function parseSignedPaiseString(s: string): Paise {
  if (!SIGNED_PAISE_STRING_PATTERN.test(s)) {
    throw new RangeError(`Invalid paise string: "${s}"`);
  }
  return signedPaise(BigInt(s));
}

/**
 * Serialises `Paise` as a base-10 integer string for JSON transport.
 */
export function serializePaise(p: Paise): string {
  return p.toString(10);
}

/**
 * Parses a rupee string into non-negative `Paise` without floating-point arithmetic.
 *
 * Accepts `"45,000"`, `"45000.00"`, `"₹ 1,20,000"`, and `"₹ 1,20,000.50"`.
 * Returns `null` for empty or whitespace-only input.
 * Rejects negative values, more than 2 decimal places, units such as `"paise"`,
 * and malformed grouping by throwing a `RangeError`.
 */
export function fromRupeesString(s: string): Paise | null {
  const trimmed = s.trim();
  if (trimmed === '') {
    return null;
  }

  if (trimmed.startsWith('-') || trimmed.startsWith('₹-') || /^₹\s*-/.test(trimmed)) {
    throw new RangeError('Negative rupee amounts are not accepted');
  }

  const match = RUPEES_PATTERN.exec(trimmed);
  if (match === null) {
    throw new RangeError(`Invalid rupee amount: "${s}"`);
  }

  const integerPart = match[1];
  const fractionPart = match[2];

  if (integerPart === undefined) {
    throw new RangeError(`Invalid rupee amount: "${s}"`);
  }

  if (fractionPart !== undefined && fractionPart.length > 2) {
    throw new RangeError('Rupee amount cannot have more than 2 decimal places');
  }

  const wholeRupees = BigInt(integerPart.replaceAll(',', ''));
  const subRupeePaise = fractionPart !== undefined ? BigInt(fractionPart.padEnd(2, '0')) : 0n;

  return paise(wholeRupees * 100n + subRupeePaise);
}

/**
 * Formats `Paise` as an Indian rupee currency string for display only.
 * Uses `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`
 * with exact integer-to-decimal-string conversion (no floating-point division).
 * Shows a leading minus sign for negative balances.
 */
export function formatINR(p: Paise): string {
  const isNegative = p < 0n;
  const abs = isNegative ? -p : p;
  const rupees = abs / 100n;
  const frac = (abs % 100n).toString(10).padStart(2, '0');
  const formatted = inrFormatter
    .formatToParts(rupees)
    .map((part) => (part.type === 'fraction' ? frac : part.value))
    .join('');

  return isNegative ? `-${formatted}` : formatted;
}

/** Adds two `Paise` values using exact integer arithmetic. */
export function addP(a: Paise, b: Paise): Paise {
  return (a + b) as Paise;
}

/** Subtracts `b` from `a` using exact integer arithmetic. May return a negative `Paise`. */
export function subP(a: Paise, b: Paise): Paise {
  return (a - b) as Paise;
}

/** Sums an array of `Paise` values using exact integer arithmetic. Empty input returns `0n`. */
export function sumP(values: readonly Paise[]): Paise {
  let total = 0n;
  for (const value of values) {
    total += value;
  }
  return total as Paise;
}

/**
 * Multiplies `p` by basis points (`1 bps = 0.01% = 1 / 10,000`) and rounds
 * half away from zero using exact BigInt arithmetic.
 *
 * Accepts integer `bigint` or safe integer `number` for `bps`.
 */
export function mulBpsRound(p: Paise, bps: number | bigint): Paise {
  let bpsBig: bigint;
  if (typeof bps === 'bigint') {
    bpsBig = bps;
  } else {
    if (!Number.isSafeInteger(bps)) {
      throw new RangeError(`Basis points must be a safe integer: ${bps}`);
    }
    bpsBig = BigInt(bps);
  }

  const product = p * bpsBig;
  const isNegative = product < 0n;
  const absProduct = isNegative ? -product : product;
  const quotient = absProduct / BPS_DENOMINATOR;
  const remainder = absProduct % BPS_DENOMINATOR;
  const rounded = remainder >= HALF_BPS_DENOMINATOR ? quotient + 1n : quotient;

  return (isNegative ? -rounded : rounded) as Paise;
}
