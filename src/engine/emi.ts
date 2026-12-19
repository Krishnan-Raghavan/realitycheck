import { type Paise, paise } from '../shared/money.js';
import {
  annualRateToMonthlyRational,
  divRoundHalfAwayFromZero,
  roundRatioToPaise,
} from './decimal.js';
import { type EngineResult, err, ok } from './errors.js';

/** Minimum allowed loan tenure in months. */
export const MIN_TENURE_MONTHS = 1;
/** Maximum allowed loan tenure in months (40 years). */
export const MAX_TENURE_MONTHS = 480;
/** Minimum allowed annual interest rate percent. */
export const MIN_ANNUAL_RATE_PERCENT = 0;
/** Maximum allowed annual interest rate percent. */
export const MAX_ANNUAL_RATE_PERCENT = 30;

/**
 * Input parameters for reducing-balance EMI and amortisation calculations.
 *
 * Units:
 * - `principal`: integer paise (`> 0`).
 * - `annualRatePercent`: annual percentage rate in `[0, 30]` (e.g. `9` means 9% p.a.).
 * - `tenureMonths`: positive integer in `[1, 480]`.
 */
export interface EmiInput {
  principal: Paise;
  annualRatePercent: number;
  tenureMonths: number;
}

/**
 * One monthly row of a reducing-balance loan amortisation schedule.
 * All monetary amounts are integer paise.
 */
export interface AmortisationRow {
  month: number;
  openingBalance: Paise;
  emi: Paise;
  interest: Paise;
  principal: Paise;
  closingBalance: Paise;
}

/**
 * Full amortisation schedule and summary totals for a loan.
 * All monetary amounts are integer paise.
 */
export interface AmortisationResult {
  emi: Paise;
  principal: Paise;
  annualRatePercent: number;
  tenureMonths: number;
  totalRepayment: Paise;
  totalInterest: Paise;
  schedule: AmortisationRow[];
}

function validateEmiInput(input: EmiInput): EngineResult<EmiInput> {
  if (input.principal <= 0n) {
    return err('INVALID_PRINCIPAL', 'Loan principal must be greater than zero.', 'principal');
  }

  if (
    !Number.isFinite(input.tenureMonths) ||
    !Number.isInteger(input.tenureMonths) ||
    input.tenureMonths < MIN_TENURE_MONTHS
  ) {
    return err('INVALID_TENURE', 'Tenure must be a positive integer number of months.', 'tenureMonths');
  }

  if (input.tenureMonths > MAX_TENURE_MONTHS) {
    return err(
      'TENURE_OUT_OF_RANGE',
      `Tenure must not exceed ${MAX_TENURE_MONTHS} months.`,
      'tenureMonths',
    );
  }

  if (
    !Number.isFinite(input.annualRatePercent) ||
    input.annualRatePercent < MIN_ANNUAL_RATE_PERCENT ||
    input.annualRatePercent > MAX_ANNUAL_RATE_PERCENT
  ) {
    return err(
      'INVALID_RATE',
      `Annual interest rate must be between ${MIN_ANNUAL_RATE_PERCENT}% and ${MAX_ANNUAL_RATE_PERCENT}%.`,
      'annualRatePercent',
    );
  }

  return ok(input);
}

/**
 * Computes the fixed monthly reducing-balance EMI for a loan.
 *
 * Units:
 * - Input `principal` and returned EMI are integer paise.
 * - `annualRatePercent` is percentage per annum in `[0, 30]`.
 * - `tenureMonths` is integer months in `[1, 480]`.
 *
 * Rounding:
 * - Computed with exact BigInt rational arithmetic (no floating point; exceeds
 *   40-digit decimal precision) and rounded to integer paise half away from zero.
 * - For `annualRatePercent === 0`, returns `round(P / n)` half away from zero;
 *   the amortisation schedule adjusts the final instalment to clear residue.
 */
export function calculateEmi(input: EmiInput): EngineResult<Paise> {
  const validated = validateEmiInput(input);
  if (!validated.ok) {
    return validated;
  }

  const { principal, annualRatePercent, tenureMonths } = validated.value;
  const n = BigInt(tenureMonths);

  if (annualRatePercent === 0) {
    return ok(roundRatioToPaise(principal, n));
  }

  // r = rNum / rDen = annualRatePercent / 12 / 100
  const { num: rNum, den: rDen } = annualRateToMonthlyRational(annualRatePercent);

  // (1 + r)^n = ((rDen + rNum) / rDen)^n
  const onePlusRNumPow = (rDen + rNum) ** n;
  const rDenPow = rDen ** n;

  // EMI = P * r * (1 + r)^n / ((1 + r)^n - 1)
  //     = (P * rNum * (rDen + rNum)^n) / (rDen * ((rDen + rNum)^n - rDen^n))
  const numerator = principal * rNum * onePlusRNumPow;
  const denominator = rDen * (onePlusRNumPow - rDenPow);

  return ok(roundRatioToPaise(numerator, denominator));
}

/**
 * Builds the month-by-month reducing-balance amortisation schedule for a loan.
 *
 * Units:
 * - All monetary fields are integer paise.
 * - `annualRatePercent` is percentage per annum in `[0, 30]`.
 * - `tenureMonths` is integer months in `[1, 480]`.
 *
 * Rounding:
 * - Each month's interest is `round(outstanding * r)` to integer paise, half away
 *   from zero, using exact BigInt rational arithmetic.
 * - For zero-rate loans, months `1..n-1` pay `round(P / n)` and the final month
 *   pays `P - (n - 1) * instalment`.
 * - In the final month, principal clears the entire remaining balance so the
 *   closing balance is exactly `0n`, the sum of principal parts equals `principal`
 *   exactly, and `totalInterest === totalRepayment - principal`.
 */
export function buildAmortisationSchedule(input: EmiInput): EngineResult<AmortisationResult> {
  const validated = validateEmiInput(input);
  if (!validated.ok) {
    return validated;
  }

  const emiResult = calculateEmi(validated.value);
  if (!emiResult.ok) {
    return emiResult;
  }

  const { principal, annualRatePercent, tenureMonths } = validated.value;
  const emi = emiResult.value;
  const { num: rNum, den: rDen } = annualRateToMonthlyRational(annualRatePercent);

  const schedule: AmortisationRow[] = [];
  let outstanding: bigint = principal;
  let totalRepayment = 0n;
  let totalInterest = 0n;

  for (let month = 1; month <= tenureMonths; month++) {
    const openingBalance = paise(outstanding);
    const interestBig =
      annualRatePercent === 0 ? 0n : divRoundHalfAwayFromZero(outstanding * rNum, rDen);
    const isFinalMonth = month === tenureMonths;

    let principalBig: bigint;
    let instalmentBig: bigint;
    let closingBig: bigint;

    if (isFinalMonth) {
      principalBig = outstanding;
      instalmentBig = principalBig + interestBig;
      closingBig = 0n;
    } else {
      const candidatePrincipal = emi - interestBig;
      if (candidatePrincipal >= outstanding) {
        principalBig = outstanding;
        instalmentBig = principalBig + interestBig;
        closingBig = 0n;
      } else {
        principalBig = candidatePrincipal;
        instalmentBig = emi;
        closingBig = outstanding - principalBig;
      }
    }

    schedule.push({
      month,
      openingBalance,
      emi: paise(instalmentBig),
      interest: paise(interestBig),
      principal: paise(principalBig),
      closingBalance: paise(closingBig),
    });

    outstanding = closingBig;
    totalRepayment += instalmentBig;
    totalInterest += interestBig;
  }

  return ok({
    emi,
    principal,
    annualRatePercent,
    tenureMonths,
    totalRepayment: paise(totalRepayment),
    totalInterest: paise(totalInterest),
    schedule,
  });
}
