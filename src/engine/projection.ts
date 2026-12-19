import { type Paise, addP, formatINR, paise, subP } from '../shared/money.js';
import type {
  DiscretionaryCategory,
  HorizonMonths,
  Profile,
  ProjectionPath,
  ProjectionPoint,
  ProjectionResult,
  Scenario,
  Transaction,
} from '../shared/types.js';
import { divIntRound, mulPercentRound } from './decimal.js';
import { type EngineResult, err, ok } from './errors.js';
import { resolveScenarioEmi } from './scenarios.js';

/** Minimum allowed discretionary spending reduction percentage. */
export const MIN_DISCRETIONARY_REDUCTION_PERCENT = 0;
/** Maximum allowed discretionary spending reduction percentage. */
export const MAX_DISCRETIONARY_REDUCTION_PERCENT = 40;
/** Minimum allowed income pause duration in months. */
export const MIN_INCOME_PAUSE_MONTHS = 0;
/** Maximum allowed income pause duration in months. */
export const MAX_INCOME_PAUSE_MONTHS = 6;
/** Minimum allowed income change percentage (50% drop). */
export const MIN_INCOME_CHANGE_PERCENT = -50;
/** Maximum allowed income change percentage (0% change). */
export const MAX_INCOME_CHANGE_PERCENT = 0;

const DISCRETIONARY_CATEGORIES: ReadonlySet<string> = new Set<DiscretionaryCategory>([
  'dining',
  'shopping',
  'entertainment',
]);

/**
 * User-confirmed monthly budget inputs for the `planned` projection path.
 * All monetary amounts are integer paise.
 */
export interface PlannedBudgetInput {
  confirmed: boolean;
  /** Total monthly variable spending (including discretionary share). */
  monthlyVariableTotal: Paise;
  /** Monthly spending in `dining`, `shopping`, and `entertainment` only. */
  monthlyDiscretionary: Paise;
}

/**
 * Observed variable and recurring spending inputs derived from statement history.
 * All monetary amounts are integer paise.
 */
export interface ObservedSpendingInput {
  /** Number of calendar months covered by the statement window (`>= 1`). */
  monthsCovered: number;
  /** Total non-recurring, non-transfer, non-excluded variable debits in the window. */
  totalVariable: Paise;
  /** Total discretionary variable debits (`dining`, `shopping`, `entertainment`) in the window. */
  totalDiscretionary: Paise;
  /** Sum of the average monthly amount of each qualifying recurring group. */
  detectedRecurringMonthly: Paise;
}

/**
 * Input bundle for `runProjection`.
 * Units: all monetary values are integer paise; percentages are plain numbers.
 */
export interface ProjectionInput {
  profile: Profile;
  scenario: Scenario;
  path: ProjectionPath;
  horizonMonths: HorizonMonths;
  plannedBudget?: PlannedBudgetInput;
  observedSpending?: ObservedSpendingInput;
  /**
   * Optional duration (in months) for `incomeChangePercent` after any income pause.
   * When omitted, `incomeChangePercent` applies to all non-pause months (section 5.3).
   */
  incomeChangeDurationMonths?: number;
}

/**
 * Aggregates non-recurring, non-transfer, non-excluded, non-duplicate debit
 * transactions into an `ObservedSpendingInput` ready for `runProjection`.
 *
 * Units: all monetary amounts are integer paise.
 * Rounding: none (totals are exact sums; averaging happens inside `runProjection`).
 */
export function summarizeObservedSpending(
  transactions: readonly Transaction[],
  monthsCovered: number,
  detectedRecurringMonthly: Paise,
): EngineResult<ObservedSpendingInput> {
  if (!Number.isInteger(monthsCovered) || monthsCovered < 1) {
    return err(
      'INVALID_MONTHS_COVERED',
      'Statement window must cover at least 1 calendar month.',
      'monthsCovered',
    );
  }

  let totalVariable = 0n;
  let totalDiscretionary = 0n;

  for (const tx of transactions) {
    if (tx.direction !== 'debit') {
      continue;
    }
    if (tx.recurringGroupId !== null) {
      continue;
    }
    if (tx.flags.isTransfer || tx.flags.isExcluded || tx.flags.isDuplicate) {
      continue;
    }

    totalVariable += tx.amount;
    if (DISCRETIONARY_CATEGORIES.has(tx.category)) {
      totalDiscretionary += tx.amount;
    }
  }

  return ok({
    monthsCovered,
    totalVariable: paise(totalVariable),
    totalDiscretionary: paise(totalDiscretionary),
    detectedRecurringMonthly,
  });
}

function validateProjectionBasics(input: ProjectionInput): EngineResult<null> {
  const { profile, scenario, horizonMonths, incomeChangeDurationMonths } = input;

  if (horizonMonths !== 12 && horizonMonths !== 36) {
    return err('INVALID_HORIZON', 'Projection horizon must be 12 or 36 months.', 'horizonMonths');
  }

  if (!profile.confirmed) {
    return err(
      'PROFILE_NOT_CONFIRMED',
      'Confirm your profile values before running a projection.',
      'profile.confirmed',
    );
  }

  if (profile.takeHomeMonthly === null) {
    return err(
      'MISSING_PROFILE_FIELD',
      'Monthly take-home income is required before running a projection.',
      'takeHomeMonthly',
    );
  }

  if (profile.liquidSavings === null) {
    return err(
      'MISSING_PROFILE_FIELD',
      'Liquid savings amount is required before running a projection.',
      'liquidSavings',
    );
  }

  if (profile.existingEmisMonthly === null) {
    return err(
      'MISSING_PROFILE_FIELD',
      'Existing monthly EMIs must be provided (enter 0 if none).',
      'existingEmisMonthly',
    );
  }

  if (profile.fixedCommitmentsMonthly === null) {
    return err(
      'MISSING_PROFILE_FIELD',
      'Monthly fixed commitments must be provided (enter 0 if none).',
      'fixedCommitmentsMonthly',
    );
  }

  if (
    !Number.isFinite(scenario.discretionaryReductionPercent) ||
    scenario.discretionaryReductionPercent < MIN_DISCRETIONARY_REDUCTION_PERCENT ||
    scenario.discretionaryReductionPercent > MAX_DISCRETIONARY_REDUCTION_PERCENT
  ) {
    return err(
      'INVALID_DISCRETIONARY_REDUCTION',
      `Discretionary reduction must be between ${MIN_DISCRETIONARY_REDUCTION_PERCENT}% and ${MAX_DISCRETIONARY_REDUCTION_PERCENT}%.`,
      'discretionaryReductionPercent',
    );
  }

  if (
    !Number.isFinite(scenario.incomePauseMonths) ||
    !Number.isInteger(scenario.incomePauseMonths) ||
    scenario.incomePauseMonths < MIN_INCOME_PAUSE_MONTHS ||
    scenario.incomePauseMonths > MAX_INCOME_PAUSE_MONTHS
  ) {
    return err(
      'INVALID_INCOME_PAUSE',
      `Income pause must be an integer between ${MIN_INCOME_PAUSE_MONTHS} and ${MAX_INCOME_PAUSE_MONTHS} months.`,
      'incomePauseMonths',
    );
  }

  if (
    !Number.isFinite(scenario.incomeChangePercent) ||
    scenario.incomeChangePercent < MIN_INCOME_CHANGE_PERCENT ||
    scenario.incomeChangePercent > MAX_INCOME_CHANGE_PERCENT
  ) {
    return err(
      'INVALID_INCOME_CHANGE',
      `Income change must be between ${MIN_INCOME_CHANGE_PERCENT}% and ${MAX_INCOME_CHANGE_PERCENT}%.`,
      'incomeChangePercent',
    );
  }

  if (
    incomeChangeDurationMonths !== undefined &&
    (!Number.isInteger(incomeChangeDurationMonths) || incomeChangeDurationMonths < 0)
  ) {
    return err(
      'INVALID_INCOME_CHANGE',
      'Income change duration must be a non-negative integer number of months.',
      'incomeChangeDurationMonths',
    );
  }

  if (
    scenario.oneOffExpense !== null &&
    (!Number.isInteger(scenario.oneOffExpense.month) || scenario.oneOffExpense.month < 1)
  ) {
    return err(
      'INVALID_ONE_OFF',
      'One-off expense month must be a positive integer.',
      'oneOffExpense.month',
    );
  }

  return ok(null);
}

/**
 * Runs a deterministic monthly cash-flow projection over a 12- or 36-month horizon.
 *
 * Units:
 * - All monetary inputs and outputs are integer paise (`BigInt`).
 * - Percentages (`incomeChangePercent`, `discretionaryReductionPercent`) are plain numbers.
 *
 * Rounding:
 * - Observed monthly variable and discretionary averages are divided by `monthsCovered`
 *   and rounded to integer paise half away from zero.
 * - Percentage adjustments (income change and discretionary reduction) are computed with
 *   exact BigInt rational arithmetic and rounded to integer paise half away from zero.
 * - Discretionary reduction applies strictly to the discretionary share (`dining`,
 *   `shopping`, `entertainment`).
 * - `runwayMonths` uses integer floor division `floor(liquidSavings / outflow_1)` during
 *   an active income pause (`incomePauseMonths > 0`); otherwise `null`.
 */
export function runProjection(input: ProjectionInput): EngineResult<ProjectionResult> {
  const basics = validateProjectionBasics(input);
  if (!basics.ok) {
    return basics;
  }

  const { profile, scenario, path, horizonMonths, incomeChangeDurationMonths } = input;
  const takeHome = profile.takeHomeMonthly as Paise;
  const startingBalance = profile.liquidSavings as Paise;
  const existingEmis = profile.existingEmisMonthly as Paise;
  const fixedCommitments = profile.fixedCommitmentsMonthly as Paise;

  // Validate path-specific spending inputs and compute monthly variable baseline.
  let baseVariableMonthly: Paise;
  let baseDiscretionaryMonthly: Paise;
  let detectedRecurringMonthly: Paise = paise(0n);

  if (path === 'planned') {
    if (!input.plannedBudget || !input.plannedBudget.confirmed) {
      return err(
        'BUDGET_NOT_CONFIRMED',
        'A confirmed planned budget is required before running the planned path.',
        'plannedBudget',
      );
    }
    if (input.plannedBudget.monthlyDiscretionary > input.plannedBudget.monthlyVariableTotal) {
      return err(
        'INVALID_BUDGET',
        'Discretionary spending cannot exceed total variable spending.',
        'plannedBudget.monthlyDiscretionary',
      );
    }
    baseVariableMonthly = input.plannedBudget.monthlyVariableTotal;
    baseDiscretionaryMonthly = input.plannedBudget.monthlyDiscretionary;
  } else {
    if (!input.observedSpending) {
      return err(
        'MISSING_SCENARIO_INPUT',
        'Observed spending summary is required for the observed-spending path.',
        'observedSpending',
      );
    }
    const { monthsCovered, totalVariable, totalDiscretionary, detectedRecurringMonthly: rec } =
      input.observedSpending;
    if (!Number.isInteger(monthsCovered) || monthsCovered < 1) {
      return err(
        'INVALID_MONTHS_COVERED',
        'Statement window must cover at least 1 calendar month.',
        'observedSpending.monthsCovered',
      );
    }
    if (totalDiscretionary > totalVariable) {
      return err(
        'INVALID_BUDGET',
        'Observed discretionary spending cannot exceed total observed variable spending.',
        'observedSpending.totalDiscretionary',
      );
    }
    baseVariableMonthly = divIntRound(totalVariable, monthsCovered);
    baseDiscretionaryMonthly = divIntRound(totalDiscretionary, monthsCovered);
    detectedRecurringMonthly = rec;
  }

  // Resolve scenario EMI (either explicit emiMonthly, computed from loan params, or 0 for income_drop).
  const emiResult = resolveScenarioEmi(scenario);
  if (!emiResult.ok) {
    return emiResult;
  }
  const monthlyEmi = emiResult.value;
  const effectiveTenure = scenario.tenureMonths ?? horizonMonths;

  // Apply discretionary reduction to the discretionary share only.
  const discretionarySaving =
    scenario.discretionaryReductionPercent === 0
      ? paise(0n)
      : mulPercentRound(baseDiscretionaryMonthly, scenario.discretionaryReductionPercent);
  const adjustedVariableMonthly = subP(baseVariableMonthly, discretionarySaving);

  const recurringMonthly = addP(addP(existingEmis, fixedCommitments), detectedRecurringMonthly);
  const reducedIncomeMonthly =
    scenario.incomeChangePercent === 0
      ? takeHome
      : mulPercentRound(takeHome, 100 + scenario.incomeChangePercent);

  const points: ProjectionPoint[] = [];
  let balance: Paise = startingBalance;
  let lowestBalance: { month: number; amount: Paise } | null = null;
  let cashDepletionMonth: number | null = null;
  let monthsBelowReserveCount = 0;

  for (let month = 1; month <= horizonMonths; month++) {
    let income: Paise;
    if (month <= scenario.incomePauseMonths) {
      income = paise(0n);
    } else if (
      incomeChangeDurationMonths !== undefined &&
      month > scenario.incomePauseMonths + incomeChangeDurationMonths
    ) {
      income = takeHome;
    } else {
      income = reducedIncomeMonthly;
    }

    const emi = month <= effectiveTenure ? monthlyEmi : paise(0n);
    const recurring = recurringMonthly;
    const variable = adjustedVariableMonthly;

    let oneOff = 0n;
    if (scenario.oneOffExpense !== null && scenario.oneOffExpense.month === month) {
      oneOff += scenario.oneOffExpense.amount;
    }
    if (scenario.type === 'car_purchase' && scenario.downPayment !== null && month === 1) {
      oneOff += scenario.downPayment;
    }
    const oneOffPaise = paise(oneOff);

    const outflow = addP(addP(addP(emi, recurring), variable), oneOffPaise);
    const net = subP(income, outflow);
    balance = addP(balance, net);

    points.push({
      month,
      income,
      emi,
      recurring,
      variable,
      oneOff: oneOffPaise,
      net,
      balance,
    });

    if (lowestBalance === null || balance < lowestBalance.amount) {
      lowestBalance = { month, amount: balance };
    }

    if (cashDepletionMonth === null && balance < 0n) {
      cashDepletionMonth = month;
    }

    if (profile.reserveTarget !== null && balance < profile.reserveTarget) {
      monthsBelowReserveCount++;
    }
  }

  const monthsBelowReserve = profile.reserveTarget === null ? null : monthsBelowReserveCount;

  // Runway applies when income is paused (income_1 = 0): floor(liquidSavings / outflow_1).
  let runwayMonths: number | null = null;
  if (scenario.incomePauseMonths > 0) {
    const firstMonth = points[0];
    if (firstMonth !== undefined) {
      const firstOutflow = addP(
        addP(addP(firstMonth.emi, firstMonth.recurring), firstMonth.variable),
        firstMonth.oneOff,
      );
      if (firstOutflow > 0n) {
        runwayMonths = Number(startingBalance / firstOutflow);
      }
    }
  }

  const assumptions = buildAssumptions({
    profile,
    scenario,
    path,
    horizonMonths,
    monthlyEmi,
    baseVariableMonthly,
    baseDiscretionaryMonthly,
    detectedRecurringMonthly,
    observedMonthsCovered: input.observedSpending?.monthsCovered,
    incomeChangeDurationMonths,
  });

  return ok({
    path,
    horizonMonths,
    startingBalance,
    points,
    lowestBalance: lowestBalance ?? { month: 1, amount: startingBalance },
    cashDepletionMonth,
    monthsBelowReserve,
    runwayMonths,
    assumptions,
  });
}

interface AssumptionContext {
  profile: Profile;
  scenario: Scenario;
  path: ProjectionPath;
  horizonMonths: HorizonMonths;
  monthlyEmi: Paise;
  baseVariableMonthly: Paise;
  baseDiscretionaryMonthly: Paise;
  detectedRecurringMonthly: Paise;
  observedMonthsCovered: number | undefined;
  incomeChangeDurationMonths: number | undefined;
}

function buildAssumptions(ctx: AssumptionContext): string[] {
  const { profile, scenario, path, horizonMonths, monthlyEmi } = ctx;
  const assumptions: string[] = [];

  if (profile.takeHomeMonthly !== null) {
    assumptions.push(
      `This estimate assumes take-home income of ${formatINR(profile.takeHomeMonthly)} per month, as confirmed by you.`,
    );
  }
  if (profile.liquidSavings !== null) {
    assumptions.push(`Starting liquid savings balance of ${formatINR(profile.liquidSavings)}.`);
  }
  if (profile.existingEmisMonthly !== null && profile.existingEmisMonthly > 0n) {
    assumptions.push(
      `Existing monthly EMIs of ${formatINR(profile.existingEmisMonthly)} continue across the ${horizonMonths}-month horizon.`,
    );
  }
  if (profile.fixedCommitmentsMonthly !== null && profile.fixedCommitmentsMonthly > 0n) {
    assumptions.push(
      `Fixed monthly commitments of ${formatINR(profile.fixedCommitmentsMonthly)} continue across the horizon.`,
    );
  }
  if (profile.reserveTarget !== null) {
    assumptions.push(`Reserve target set to ${formatINR(profile.reserveTarget)}.`);
  }

  if (monthlyEmi > 0n) {
    const tenureText =
      scenario.tenureMonths !== null
        ? `for ${scenario.tenureMonths} months`
        : `across the ${horizonMonths}-month horizon (tenure not specified)`;
    assumptions.push(`Monthly loan EMI of ${formatINR(monthlyEmi)} applies ${tenureText}.`);
  }

  if (scenario.type === 'car_purchase' && scenario.downPayment !== null && scenario.downPayment > 0n) {
    assumptions.push(
      `Down payment of ${formatINR(scenario.downPayment)} is deducted in month 1 as a one-off outflow.`,
    );
  }

  if (path === 'planned') {
    assumptions.push(
      `Planned path uses your confirmed monthly variable budget of ${formatINR(ctx.baseVariableMonthly)}.`,
    );
  } else {
    const windowText =
      ctx.observedMonthsCovered === 1
        ? '1 calendar month'
        : `${ctx.observedMonthsCovered ?? 0} calendar months`;
    assumptions.push(
      `Observed-spending path uses a monthly variable average of ${formatINR(ctx.baseVariableMonthly)} based on the transactions provided across ${windowText}.`,
    );
    if (ctx.detectedRecurringMonthly > 0n) {
      assumptions.push(
        `Detected recurring payments averaging ${formatINR(ctx.detectedRecurringMonthly)} per month are included on the observed-spending path.`,
      );
    }
  }

  if (scenario.discretionaryReductionPercent > 0) {
    assumptions.push(
      `Discretionary spending reduction of ${scenario.discretionaryReductionPercent}% applies only to the ${formatINR(ctx.baseDiscretionaryMonthly)} monthly share for dining, shopping, and entertainment.`,
    );
  }

  if (scenario.incomePauseMonths > 0) {
    assumptions.push(
      `Income pause of ${scenario.incomePauseMonths} month${scenario.incomePauseMonths === 1 ? '' : 's'} sets take-home income to ${formatINR(paise(0n))} starting in month 1.`,
    );
  }

  if (scenario.incomeChangePercent !== 0) {
    const durationText =
      ctx.incomeChangeDurationMonths !== undefined
        ? `for ${ctx.incomeChangeDurationMonths} month${ctx.incomeChangeDurationMonths === 1 ? '' : 's'} after any pause`
        : 'for all non-pause months in the horizon';
    assumptions.push(
      `Income change of ${scenario.incomeChangePercent}% applies ${durationText}.`,
    );
  }

  if (scenario.oneOffExpense !== null) {
    assumptions.push(
      `One-off expense of ${formatINR(scenario.oneOffExpense.amount)} is deducted in month ${scenario.oneOffExpense.month}.`,
    );
  }

  return assumptions;
}
