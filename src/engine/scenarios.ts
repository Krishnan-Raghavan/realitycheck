import { type Paise, paise } from '../shared/money.js';
import type { Profile, Scenario, ScenarioType } from '../shared/types.js';
import { calculateEmi } from './emi.js';
import { type EngineResult, err, ok } from './errors.js';

/**
 * Declarative definition of a supported scenario template (section 5.4).
 */
export interface ScenarioTemplate {
  type: ScenarioType;
  label: string;
  requiredProfileFields: readonly ('takeHomeMonthly' | 'liquidSavings')[];
  requiredScenarioFields: readonly string[];
  description: string;
}

/** Built-in scenario templates from section 5.4. */
export const SCENARIO_TEMPLATES: Record<ScenarioType, ScenarioTemplate> = {
  home_loan: {
    type: 'home_loan',
    label: 'Home loan',
    requiredProfileFields: ['takeHomeMonthly', 'liquidSavings'],
    requiredScenarioFields: ['emiMonthly'],
    description: 'Adds a monthly home-loan EMI to outflows starting in month 1.',
  },
  car_purchase: {
    type: 'car_purchase',
    label: 'Car purchase',
    requiredProfileFields: ['takeHomeMonthly', 'liquidSavings'],
    requiredScenarioFields: ['loanAmountOrEmi', 'downPayment'],
    description: 'Adds a monthly car-loan EMI from month 1 and deducts the down payment in month 1.',
  },
  income_drop: {
    type: 'income_drop',
    label: 'Income drop',
    requiredProfileFields: ['takeHomeMonthly', 'liquidSavings'],
    requiredScenarioFields: ['incomeChangePercent'],
    description: 'Reduces monthly take-home income by the specified percentage.',
  },
};

/**
 * Creates a blank `Scenario` for a given template with missing numeric inputs kept `null`.
 * Units: monetary amounts are integer paise when supplied. Rounding: none.
 */
export function createScenarioFromTemplate(
  type: ScenarioType,
  overrides: Partial<Scenario> = {},
): Scenario {
  return {
    type,
    emiMonthly: null,
    loanAmount: null,
    annualRatePercent: null,
    tenureMonths: null,
    downPayment: null,
    incomePauseMonths: 0,
    incomeChangePercent: 0,
    discretionaryReductionPercent: 0,
    oneOffExpense: null,
    missingInputs: [],
    userConfirmed: false,
    ...overrides,
  };
}

/**
 * Lists missing required inputs for a scenario template given the user's profile.
 * Never invents or defaults missing values.
 *
 * Units: monetary amounts are integer paise. Rounding: none.
 */
export function getScenarioMissingInputs(scenario: Scenario, profile: Profile): string[] {
  const missing: string[] = [];

  if (profile.takeHomeMonthly === null) {
    missing.push('takeHomeMonthly');
  }
  if (profile.liquidSavings === null) {
    missing.push('liquidSavings');
  }

  const hasLoanParams =
    scenario.loanAmount !== null &&
    scenario.annualRatePercent !== null &&
    scenario.tenureMonths !== null;

  if (scenario.type === 'home_loan') {
    if (scenario.emiMonthly === null && !hasLoanParams) {
      missing.push('emiMonthly');
    }
  } else if (scenario.type === 'car_purchase') {
    if (scenario.emiMonthly === null && !hasLoanParams) {
      missing.push('loanAmountOrEmi');
    }
    if (scenario.downPayment === null) {
      missing.push('downPayment');
    }
  }

  return missing;
}

/**
 * Resolves the monthly EMI (in integer paise) for a scenario.
 *
 * Resolution order:
 * 1. If `scenario.emiMonthly` is supplied, return it directly.
 * 2. Else if `loanAmount`, `annualRatePercent`, and `tenureMonths` are all supplied,
 *    compute EMI via `calculateEmi` (exact rational, half away from zero).
 * 3. Else if `scenario.type === 'income_drop'`, return `0n` paise (no new loan).
 * 4. Else return `MISSING_SCENARIO_INPUT`.
 */
export function resolveScenarioEmi(scenario: Scenario): EngineResult<Paise> {
  if (scenario.emiMonthly !== null) {
    if (scenario.emiMonthly < 0n) {
      return err('INVALID_PRINCIPAL', 'Monthly EMI cannot be negative.', 'emiMonthly');
    }
    return ok(scenario.emiMonthly);
  }

  if (
    scenario.loanAmount !== null &&
    scenario.annualRatePercent !== null &&
    scenario.tenureMonths !== null
  ) {
    return calculateEmi({
      principal: scenario.loanAmount,
      annualRatePercent: scenario.annualRatePercent,
      tenureMonths: scenario.tenureMonths,
    });
  }

  if (scenario.type === 'income_drop') {
    return ok(paise(0n));
  }

  return err(
    'MISSING_SCENARIO_INPUT',
    'Provide a monthly EMI or complete loan amount, annual rate, and tenure.',
    'emiMonthly',
  );
}
