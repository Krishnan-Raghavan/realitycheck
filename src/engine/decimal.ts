import { type Paise, paise, signedPaise } from '../shared/money.js';

/**
 * Exact rational number backed by BigInt (`num / den`, with `den > 0n`).
 *
 * Used inside the financial engine for high-precision decimal arithmetic
 * (>= 40 significant digits, exact for all finite decimal inputs) without
 * JavaScript floating-point rounding drift or external dependencies.
 */
export interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

const SCIENTIFIC_DECIMAL_PATTERN = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/**
 * Converts a finite JavaScript `number` (rates and percentages only, never money)
 * to an exact `Rational` by parsing its base-10 string representation.
 *
 * Throws `RangeError` if `value` is not finite.
 */
export function numberToRational(value: number): Rational {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected a finite number, received ${String(value)}`);
  }
  if (value === 0) {
    return { num: 0n, den: 1n };
  }

  const text = value.toString();
  const match = SCIENTIFIC_DECIMAL_PATTERN.exec(text);
  if (match === null) {
    throw new RangeError(`Unable to parse decimal number: "${text}"`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? '';
  const expPart = match[4] !== undefined ? Number.parseInt(match[4], 10) : 0;

  const digits = BigInt(intPart + fracPart);
  const netExponent = expPart - fracPart.length;

  if (netExponent >= 0) {
    return { num: sign * digits * 10n ** BigInt(netExponent), den: 1n };
  }
  return { num: sign * digits, den: 10n ** BigInt(-netExponent) };
}

/**
 * Converts an annual percentage rate (e.g. `9` for 9% p.a.) to its exact monthly
 * rate rational `r = annualRatePercent / 12 / 100`.
 */
export function annualRateToMonthlyRational(annualRatePercent: number): Rational {
  const rate = numberToRational(annualRatePercent);
  return { num: rate.num, den: rate.den * 1_200n };
}

/**
 * Divides `num` by `den` (`den > 0n`) and rounds to the nearest integer,
 * half away from zero (`0.5 -> 1`, `-0.5 -> -1`).
 */
export function divRoundHalfAwayFromZero(num: bigint, den: bigint): bigint {
  if (den <= 0n) {
    throw new RangeError('Denominator must be positive');
  }
  const isNegative = num < 0n;
  const absNum = isNegative ? -num : num;
  const quotient = absNum / den;
  const remainder = absNum % den;
  const rounded = remainder * 2n >= den ? quotient + 1n : quotient;
  return isNegative ? -rounded : rounded;
}

/**
 * Rounds a non-negative `Rational` (in paise) to `Paise`, half away from zero.
 */
export function roundRatioToPaise(num: bigint, den: bigint): Paise {
  return paise(divRoundHalfAwayFromZero(num, den));
}

/**
 * Rounds a signed `Rational` (in paise) to `Paise`, half away from zero.
 */
export function roundSignedRatioToPaise(num: bigint, den: bigint): Paise {
  return signedPaise(divRoundHalfAwayFromZero(num, den));
}

/**
 * Multiplies a `Paise` amount by `percent / 100` and rounds to integer paise,
 * half away from zero. Uses exact BigInt rational arithmetic.
 */
export function mulPercentRound(amount: Paise, percent: number): Paise {
  const pct = numberToRational(percent);
  return roundSignedRatioToPaise(amount * pct.num, pct.den * 100n);
}

/**
 * Divides a non-negative `Paise` amount by a positive integer divisor and rounds
 * to integer paise, half away from zero.
 */
export function divIntRound(amount: Paise, divisor: number | bigint): Paise {
  const den = typeof divisor === 'bigint' ? divisor : BigInt(divisor);
  if (den <= 0n) {
    throw new RangeError('Divisor must be positive');
  }
  return roundRatioToPaise(amount, den);
}
