import { describe, expect, it } from 'vitest';
import {
  addP,
  formatINR,
  fromRupeesString,
  mulBpsRound,
  paise,
  serializePaise,
  signedPaise,
  subP,
  sumP,
} from '../../src/shared/money';
import {
  ApiErrorSchema,
  InsightSchema,
  PaiseSchema,
  ProfileSchema,
  ProjectionResultSchema,
  ScenarioSchema,
  SignedPaiseSchema,
  StatementSummarySchema,
  TransactionSchema,
  type Profile,
  type ProjectionResult,
  type Scenario,
  type Transaction,
} from '../../src/shared/types';

describe('money module (MON-01 to MON-10)', () => {
  it('MON-01: parses "45,000" into 4500000 paise', () => {
    expect(fromRupeesString('45,000')).toBe(paise(4_500_000n));
  });

  it('MON-02: parses "₹ 1,20,000.50" into 12000050 paise', () => {
    expect(fromRupeesString('₹ 1,20,000.50')).toBe(paise(12_000_050n));
  });

  it('MON-03: rejects more than 2 decimal places', () => {
    expect(() => fromRupeesString('45000.123')).toThrow(RangeError);
  });

  it('MON-04: returns null for empty or whitespace-only input', () => {
    expect(fromRupeesString('')).toBeNull();
    expect(fromRupeesString('   ')).toBeNull();
  });

  it('MON-05: rejects negative rupee strings', () => {
    expect(() => fromRupeesString('-500')).toThrow(RangeError);
    expect(() => fromRupeesString('₹ -500')).toThrow(RangeError);
    expect(() => fromRupeesString('₹-500.00')).toThrow(RangeError);
  });

  it('MON-06: formats 12000050 paise as "₹1,20,000.50"', () => {
    expect(formatINR(paise(12_000_050n))).toBe('₹1,20,000.50');
  });

  it('MON-07: formats negative paise with a leading minus and Indian grouping', () => {
    expect(formatINR(signedPaise(-12_000_050n))).toBe('-₹1,20,000.50');
    expect(formatINR(signedPaise(-50n))).toBe('-₹0.50');
  });

  it('MON-08: paise(-1n) throws', () => {
    expect(() => paise(-1n)).toThrow(RangeError);
  });

  it('MON-09: mulBpsRound rounds half away from zero', () => {
    // 1 * 5000 / 10000 = 0.5 -> 1
    expect(mulBpsRound(paise(1n), 5_000)).toBe(1n);
    // -1 * 5000 / 10000 = -0.5 -> -1
    expect(mulBpsRound(signedPaise(-1n), 5_000)).toBe(-1n);
    // 3 * 5000 / 10000 = 1.5 -> 2
    expect(mulBpsRound(paise(3n), 5_000)).toBe(2n);
    // -3 * 5000 / 10000 = -1.5 -> -2
    expect(mulBpsRound(signedPaise(-3n), 5_000)).toBe(-2n);
    // Negative basis points also round half away from zero
    expect(mulBpsRound(paise(3n), -5_000)).toBe(-2n);
    // Just below half rounds toward zero
    expect(mulBpsRound(paise(1n), 4_999)).toBe(0n);
    expect(mulBpsRound(signedPaise(-1n), 4_999)).toBe(0n);
    // Exact percentage with bigint bps
    expect(mulBpsRound(paise(100_000n), 1_500n)).toBe(15_000n);
    // Non-integer bps is rejected
    expect(() => mulBpsRound(paise(100n), 12.5)).toThrow(RangeError);
  });

  it('MON-10: serialises and parses Paise through the API schema with exact round-trip', () => {
    const amount = paise(4_500_000n);
    const encoded = PaiseSchema.encode(amount);
    expect(encoded).toBe('4500000');
    expect(typeof encoded).toBe('string');

    const decoded = PaiseSchema.parse(encoded);
    expect(decoded).toBe(amount);

    const negative = signedPaise(-12_345_678_901_234_567_890n);
    const encodedNeg = SignedPaiseSchema.encode(negative);
    expect(encodedNeg).toBe('-12345678901234567890');
    expect(SignedPaiseSchema.parse(encodedNeg)).toBe(negative);

    // Rejects numeric JSON values and negative unsigned strings
    expect(PaiseSchema.safeParse(4500000).success).toBe(false);
    expect(PaiseSchema.safeParse('-1').success).toBe(false);
    expect(PaiseSchema.safeParse('45000.00').success).toBe(false);
    expect(serializePaise(paise(0n))).toBe('0');
  });

  it('handles additional rupee string formats and rejects malformed inputs', () => {
    expect(fromRupeesString('45000.00')).toBe(paise(4_500_000n));
    expect(fromRupeesString('45000.5')).toBe(paise(4_500_050n));
    expect(fromRupeesString('₹ 1,20,000')).toBe(paise(12_000_000n));
    expect(fromRupeesString('120,000')).toBe(paise(12_000_000n));
    expect(fromRupeesString('0')).toBe(paise(0n));

    expect(() => fromRupeesString('4500000 paise')).toThrow(RangeError);
    expect(() => fromRupeesString('₹')).toThrow(RangeError);
    expect(() => fromRupeesString('45,,000')).toThrow(RangeError);
    expect(() => fromRupeesString('45000.')).toThrow(RangeError);
    expect(() => fromRupeesString('.50')).toThrow(RangeError);
    expect(() => fromRupeesString('$100')).toThrow(RangeError);
  });

  it('supports exact integer arithmetic via addP, subP, and sumP', () => {
    expect(addP(paise(150n), paise(250n))).toBe(400n);
    expect(subP(paise(100n), paise(350n))).toBe(-250n);
    expect(sumP([])).toBe(0n);
    expect(sumP([paise(100n), paise(200n), signedPaise(-50n)])).toBe(250n);
  });

  it('formats arbitrarily large Paise values without floating-point loss', () => {
    const huge = paise(9_999_999_999_999_999_999_999_999n);
    expect(formatINR(huge)).toBe('₹99,99,99,99,99,99,99,99,99,99,999.99');
  });
});

describe('shared API Zod schemas', () => {
  it('round-trips Transaction, Profile, Scenario, StatementSummary, Insight, ProjectionResult, and ApiError', () => {
    const tx: Transaction = {
      id: 'tx-1',
      accountLabel: 'Primary Checking',
      date: '2026-10-03',
      description: 'UPI-GROCERIES',
      merchant: 'Fresh Mart',
      amount: paise(125_000n),
      direction: 'debit',
      currency: 'INR',
      category: 'groceries',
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
      source: { fileName: 'sample.csv', row: 2 },
    };
    const txWire = TransactionSchema.encode(tx);
    expect(txWire.amount).toBe('125000');
    expect(TransactionSchema.parse(txWire)).toEqual(tx);

    const profile: Profile = {
      takeHomeMonthly: paise(8_000_000n),
      liquidSavings: paise(50_000_000n),
      existingEmisMonthly: null,
      fixedCommitmentsMonthly: paise(1_500_000n),
      reserveTarget: null,
      confirmed: true,
      detectedFields: ['takeHomeMonthly'],
    };
    expect(ProfileSchema.parse(ProfileSchema.encode(profile))).toEqual(profile);

    const scenario: Scenario = {
      type: 'home_loan',
      emiMonthly: paise(4_500_000n),
      loanAmount: null,
      annualRatePercent: 9,
      tenureMonths: 240,
      downPayment: null,
      incomePauseMonths: 0,
      incomeChangePercent: 0,
      discretionaryReductionPercent: 15,
      oneOffExpense: { month: 5, amount: paise(1_000_000n) },
      missingInputs: ['loanAmount'],
      userConfirmed: false,
    };
    expect(ScenarioSchema.parse(ScenarioSchema.encode(scenario))).toEqual(scenario);

    const summary = {
      fileName: 'sample.csv',
      accountLabel: 'Primary Checking',
      rowsRead: 10,
      rowsAccepted: 9,
      rowsRejected: [{ row: 4, reason: 'Date could not be read.' }],
      dateRange: { from: '2026-08-01', to: '2026-10-31' },
      monthsCovered: 3,
    };
    expect(StatementSummarySchema.parse(summary)).toEqual(summary);

    const insight = {
      id: 'ins-1',
      kind: 'weekend_concentration',
      title: 'Weekend concentration',
      observation: 'Discretionary spending averages 1.8× per day on Fridays to Sundays.',
      metric: { label: 'Ratio', value: '1.8× per day' },
      dateRange: { from: '2026-08-01', to: '2026-10-31' },
      transactionCount: 24,
      confidence: 'strong',
      transactionIds: ['tx-1'],
    };
    expect(InsightSchema.parse(insight)).toEqual(insight);

    const projection: ProjectionResult = {
      path: 'observed',
      horizonMonths: 12,
      startingBalance: paise(10_000_000n),
      points: [
        {
          month: 1,
          income: paise(8_000_000n),
          emi: paise(4_500_000n),
          recurring: paise(1_500_000n),
          variable: paise(2_500_000n),
          oneOff: paise(0n),
          net: signedPaise(-500_000n),
          balance: signedPaise(9_500_000n),
        },
      ],
      lowestBalance: { month: 1, amount: signedPaise(9_500_000n) },
      cashDepletionMonth: null,
      monthsBelowReserve: null,
      runwayMonths: null,
      assumptions: ['Take-home income of ₹80,000.00 per month, as confirmed by you.'],
    };
    const projWire = ProjectionResultSchema.encode(projection);
    expect(projWire.points[0]?.net).toBe('-500000');
    expect(ProjectionResultSchema.parse(projWire)).toEqual(projection);

    const err = { code: 'VALIDATION_FAILED', message: 'Invalid field', field: 'takeHomeMonthly' };
    expect(ApiErrorSchema.parse(err)).toEqual(err);
  });

  it('enforces strict fields and domain bounds', () => {
    expect(ApiErrorSchema.safeParse({ code: 'E', message: 'm', extra: true }).success).toBe(false);
    expect(
      ScenarioSchema.safeParse({
        type: 'home_loan',
        emiMonthly: null,
        loanAmount: null,
        annualRatePercent: 9,
        tenureMonths: 240,
        downPayment: null,
        incomePauseMonths: 7,
        incomeChangePercent: 0,
        discretionaryReductionPercent: 0,
        oneOffExpense: null,
        missingInputs: [],
        userConfirmed: false,
      }).success,
    ).toBe(false);
    expect(
      ScenarioSchema.safeParse({
        type: 'home_loan',
        emiMonthly: null,
        loanAmount: null,
        annualRatePercent: 9,
        tenureMonths: 240,
        downPayment: null,
        incomePauseMonths: 0,
        incomeChangePercent: 0,
        discretionaryReductionPercent: 45,
        oneOffExpense: null,
        missingInputs: [],
        userConfirmed: false,
      }).success,
    ).toBe(false);
  });
});
