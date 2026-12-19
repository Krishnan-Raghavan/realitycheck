export {
  annualRateToMonthlyRational,
  divIntRound,
  divRoundHalfAwayFromZero,
  mulPercentRound,
  numberToRational,
  roundRatioToPaise,
  roundSignedRatioToPaise,
  type Rational,
} from './decimal.js';

export {
  buildAmortisationSchedule,
  calculateEmi,
  MAX_ANNUAL_RATE_PERCENT,
  MAX_TENURE_MONTHS,
  MIN_ANNUAL_RATE_PERCENT,
  MIN_TENURE_MONTHS,
  type AmortisationResult,
  type AmortisationRow,
  type EmiInput,
} from './emi.js';

export { err, ok, type EngineError, type EngineErrorCode, type EngineResult } from './errors.js';

export {
  MAX_DISCRETIONARY_REDUCTION_PERCENT,
  MAX_INCOME_CHANGE_PERCENT,
  MAX_INCOME_PAUSE_MONTHS,
  MIN_DISCRETIONARY_REDUCTION_PERCENT,
  MIN_INCOME_CHANGE_PERCENT,
  MIN_INCOME_PAUSE_MONTHS,
  runProjection,
  summarizeObservedSpending,
  type ObservedSpendingInput,
  type PlannedBudgetInput,
  type ProjectionInput,
} from './projection.js';

export {
  createScenarioFromTemplate,
  getScenarioMissingInputs,
  resolveScenarioEmi,
  SCENARIO_TEMPLATES,
  type ScenarioTemplate,
} from './scenarios.js';
