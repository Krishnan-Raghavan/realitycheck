import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createScenarioFromTemplate,
  runProjection,
  type ObservedSpendingInput,
  type PlannedBudgetInput,
} from '../../src/engine/index.js';
import { paise, sumP } from '../../src/shared/money.js';
import type { HorizonMonths, Profile, ProjectionPath, ScenarioType } from '../../src/shared/types.js';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    takeHomeMonthly: paise(8_000_000n), // ₹80,000.00
    liquidSavings: paise(30_000_000n), // ₹3,00,000.00
    existingEmisMonthly: paise(1_000_000n), // ₹10,000.00
    fixedCommitmentsMonthly: paise(2_000_000n), // ₹20,000.00
    reserveTarget: paise(15_000_000n), // ₹1,50,000.00
    confirmed: true,
    detectedFields: [],
    ...overrides,
  };
}

function makeBudget(overrides: Partial<PlannedBudgetInput> = {}): PlannedBudgetInput {
  return {
    confirmed: true,
    monthlyVariableTotal: paise(2_000_000n), // ₹20,000.00
    monthlyDiscretionary: paise(1_000_000n), // ₹10,000.00
    ...overrides,
  };
}

describe('projection engine (PRJ-01 to PRJ-12, PRJ-16)', () => {
  it('PRJ-01: income lower than expenses over 12 months declines monotonically and sets cashDepletionMonth', () => {
    // Income: ₹80,000; recurring: ₹30,000; variable: ₹20,000; new EMI: ₹45,000 -> net: -₹15,000/mo
    // Starting balance: ₹50,000 -> after m1: ₹35k, m2: ₹20k, m3: ₹5k, m4: -₹10k
    const result = runProjection({
      profile: makeProfile({ liquidSavings: paise(5_000_000n) }),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(4_500_000n),
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.points).toHaveLength(12);
      for (let i = 1; i < result.value.points.length; i++) {
        expect(result.value.points[i]!.balance < result.value.points[i - 1]!.balance).toBe(true);
      }
      expect(result.value.cashDepletionMonth).toBe(4);
      expect(result.value.lowestBalance.month).toBe(12);
    }
  });

  it('PRJ-02: income pause for 3 months sets income to zero for months 1..3 and restores from month 4', () => {
    const profile = makeProfile();
    const result = runProjection({
      profile,
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        incomePauseMonths: 3,
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      for (const point of result.value.points) {
        if (point.month <= 3) {
          expect(point.income).toBe(paise(0n));
        } else {
          expect(point.income).toBe(profile.takeHomeMonthly);
        }
      }
    }
  });

  it('PRJ-03: income pause for 6 months over 12 months has six zero-income months with EMI still charged', () => {
    const emi = paise(2_500_000n);
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: emi,
        incomePauseMonths: 6,
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const zeroIncomeMonths = result.value.points.filter((p) => p.income === 0n);
      expect(zeroIncomeMonths).toHaveLength(6);
      expect(zeroIncomeMonths.map((p) => p.month)).toEqual([1, 2, 3, 4, 5, 6]);
      for (const p of zeroIncomeMonths) {
        expect(p.emi).toBe(emi);
      }
    }
  });

  it('PRJ-04: one-off expense in month 5 appears in month 5 outflow only', () => {
    const oneOffAmount = paise(7_500_000n);
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        oneOffExpense: { month: 5, amount: oneOffAmount },
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      for (const point of result.value.points) {
        if (point.month === 5) {
          expect(point.oneOff).toBe(oneOffAmount);
        } else {
          expect(point.oneOff).toBe(paise(0n));
        }
      }
    }
  });

  it('PRJ-05: balance crossing zero sets cashDepletionMonth to the first negative month', () => {
    // Income: ₹80,000; recurring + variable: ₹50,000; EMI: ₹20,000 -> net +₹10,000
    // One-off in month 6: ₹4,00,000 with starting balance ₹3,00,000 -> after m5: ₹3,50,000; m6: -₹40,000
    const result = runProjection({
      profile: makeProfile({ liquidSavings: paise(30_000_000n) }),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        oneOffExpense: { month: 6, amount: paise(40_000_000n) },
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.points[4]!.balance >= 0n).toBe(true);
      expect(result.value.points[5]!.balance < 0n).toBe(true);
      expect(result.value.cashDepletionMonth).toBe(6);
    }
  });

  it('PRJ-06: balance never crossing zero keeps cashDepletionMonth null', () => {
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.points.every((p) => p.balance >= 0n)).toBe(true);
      expect(result.value.cashDepletionMonth).toBeNull();
    }
  });

  it('PRJ-07: discretionary reduction of 20% reduces only the discretionary share by 20%', () => {
    // Total variable: ₹25,000; discretionary: ₹10,000; non-discretionary: ₹15,000
    // 20% reduction -> discretionary drops by ₹2,000 -> total variable becomes ₹23,000
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        discretionaryReductionPercent: 20,
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget({
        monthlyVariableTotal: paise(2_500_000n),
        monthlyDiscretionary: paise(1_000_000n),
      }),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      for (const point of result.value.points) {
        expect(point.variable).toBe(paise(2_300_000n));
      }
    }
  });

  it('PRJ-08: discretionary reduction of 45% is rejected with a typed error', () => {
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        discretionaryReductionPercent: 45,
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_DISCRETIONARY_REDUCTION');
    }
  });

  it('PRJ-09: unset reserveTarget yields monthsBelowReserve = null, not 0', () => {
    const result = runProjection({
      profile: makeProfile({ reserveTarget: null }),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.monthsBelowReserve).toBeNull();
    }
  });

  it('PRJ-10: planned path without a confirmed budget returns typed error BUDGET_NOT_CONFIRMED', () => {
    const resultMissing = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
    });
    expect(resultMissing.ok).toBe(false);
    if (!resultMissing.ok) {
      expect(resultMissing.error.code).toBe('BUDGET_NOT_CONFIRMED');
    }

    const resultUnconfirmed = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget({ confirmed: false }),
    });
    expect(resultUnconfirmed.ok).toBe(false);
    if (!resultUnconfirmed.ok) {
      expect(resultUnconfirmed.error.code).toBe('BUDGET_NOT_CONFIRMED');
    }
  });

  it('PRJ-11: observed path with monthsCovered = 3 sets variable average to total ÷ 3', () => {
    const observedSpending: ObservedSpendingInput = {
      monthsCovered: 3,
      totalVariable: paise(9_000_000n), // ₹90,000 over 3 months -> ₹30,000/mo
      totalDiscretionary: paise(3_000_000n),
      detectedRecurringMonthly: paise(500_000n),
    };

    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: paise(2_000_000n),
        userConfirmed: true,
      }),
      path: 'observed',
      horizonMonths: 12,
      observedSpending,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      for (const point of result.value.points) {
        expect(point.variable).toBe(paise(3_000_000n));
        // recurring = existingEmis (₹10k) + fixedCommitments (₹20k) + detectedRecurring (₹5k)
        expect(point.recurring).toBe(paise(3_500_000n));
      }
    }
  });

  it('PRJ-12: EMI stops after tenureMonths when tenure is shorter than horizon', () => {
    const emi = paise(2_000_000n);
    const result = runProjection({
      profile: makeProfile(),
      scenario: createScenarioFromTemplate('home_loan', {
        emiMonthly: emi,
        tenureMonths: 6,
        userConfirmed: true,
      }),
      path: 'planned',
      horizonMonths: 12,
      plannedBudget: makeBudget(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      for (const point of result.value.points) {
        if (point.month <= 6) {
          expect(point.emi).toBe(emi);
        } else {
          expect(point.emi).toBe(paise(0n));
        }
      }
    }
  });

  it('PRJ-16: property — closing balance equals starting balance + sum of nets across 500 random scenarios', () => {
    const nonNegPaiseArb = (max: bigint) => fc.bigInt({ min: 0n, max }).map((v) => paise(v));
    const horizonArb = fc.constantFrom<HorizonMonths>(12, 36);
    const pathArb = fc.constantFrom<ProjectionPath>('planned', 'observed');
    const scenarioTypeArb = fc.constantFrom<ScenarioType>('home_loan', 'car_purchase', 'income_drop');

    const inputArb = fc
      .record({
        takeHome: nonNegPaiseArb(50_000_000n),
        savings: nonNegPaiseArb(200_000_000n),
        existingEmis: nonNegPaiseArb(10_000_000n),
        fixedCommitments: nonNegPaiseArb(15_000_000n),
        reserveTarget: fc.option(nonNegPaiseArb(100_000_000n), { nil: null }),
        scenarioType: scenarioTypeArb,
        emiMonthly: nonNegPaiseArb(20_000_000n),
        tenureMonths: fc.option(fc.integer({ min: 1, max: 480 }), { nil: null }),
        downPayment: fc.option(nonNegPaiseArb(50_000_000n), { nil: null }),
        incomePauseMonths: fc.integer({ min: 0, max: 6 }),
        incomeChangePercent: fc.integer({ min: -50, max: 0 }),
        discretionaryReductionPercent: fc.integer({ min: 0, max: 40 }),
        oneOffMonth: fc.option(fc.integer({ min: 1, max: 36 }), { nil: null }),
        oneOffAmount: nonNegPaiseArb(20_000_000n),
        path: pathArb,
        horizonMonths: horizonArb,
        totalVariable: nonNegPaiseArb(30_000_000n),
        discretionarySharePercent: fc.integer({ min: 0, max: 100 }),
        monthsCovered: fc.integer({ min: 1, max: 12 }),
        detectedRecurring: nonNegPaiseArb(5_000_000n),
      });

    fc.assert(
      fc.property(inputArb, (cfg) => {
        const totalDiscretionary = paise(
          (cfg.totalVariable * BigInt(cfg.discretionarySharePercent)) / 100n,
        );
        const profile: Profile = {
          takeHomeMonthly: cfg.takeHome,
          liquidSavings: cfg.savings,
          existingEmisMonthly: cfg.existingEmis,
          fixedCommitmentsMonthly: cfg.fixedCommitments,
          reserveTarget: cfg.reserveTarget,
          confirmed: true,
          detectedFields: [],
        };
        const scenario = createScenarioFromTemplate(cfg.scenarioType, {
          emiMonthly: cfg.emiMonthly,
          tenureMonths: cfg.tenureMonths,
          downPayment: cfg.downPayment,
          incomePauseMonths: cfg.incomePauseMonths,
          incomeChangePercent: cfg.incomeChangePercent,
          discretionaryReductionPercent: cfg.discretionaryReductionPercent,
          oneOffExpense:
            cfg.oneOffMonth !== null ? { month: cfg.oneOffMonth, amount: cfg.oneOffAmount } : null,
          userConfirmed: true,
        });

        const result = runProjection({
          profile,
          scenario,
          path: cfg.path,
          horizonMonths: cfg.horizonMonths,
          plannedBudget: {
            confirmed: true,
            monthlyVariableTotal: cfg.totalVariable,
            monthlyDiscretionary: totalDiscretionary,
          },
          observedSpending: {
            monthsCovered: cfg.monthsCovered,
            totalVariable: cfg.totalVariable,
            totalDiscretionary,
            detectedRecurringMonthly: cfg.detectedRecurring,
          },
        });

        expect(result.ok).toBe(true);
        if (result.ok) {
          const sumOfNets = sumP(result.value.points.map((p) => p.net));
          const finalBalance = result.value.points[result.value.points.length - 1]!.balance;
          expect(finalBalance).toBe(result.value.startingBalance + sumOfNets);
        }
      }),
      { numRuns: 500 },
    );
  });
});
