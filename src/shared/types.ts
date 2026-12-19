import { z } from 'zod';
import {
  type Paise,
  parsePaiseString,
  parseSignedPaiseString,
  serializePaise,
} from './money.js';

export type { Paise };

/**
 * Zod codec for non-negative `Paise` serialised as a base-10 integer string.
 * `parse` / `decode`: `"4500000"` -> `4500000n` (`Paise`).
 * `encode`: `4500000n` (`Paise`) -> `"4500000"`.
 */
export const PaiseSchema = z.codec(
  z.string().regex(/^\d+$/, 'Amount must be a non-negative integer paise string'),
  z.custom<Paise>((value) => typeof value === 'bigint' && value >= 0n, {
    message: 'Expected a non-negative bigint Paise value',
  }),
  {
    decode: (value) => parsePaiseString(value),
    encode: (value) => serializePaise(value),
  },
);

/**
 * Zod codec for signed `Paise` (balances, net cash flows) serialised as a base-10 integer string.
 * `parse` / `decode`: `"-500000"` -> `-500000n` (`Paise`).
 * `encode`: `-500000n` (`Paise`) -> `"-500000"`.
 */
export const SignedPaiseSchema = z.codec(
  z.string().regex(/^-?\d+$/, 'Amount must be an integer paise string'),
  z.custom<Paise>((value) => typeof value === 'bigint', {
    message: 'Expected a bigint Paise value',
  }),
  {
    decode: (value) => parseSignedPaiseString(value),
    encode: (value) => serializePaise(value),
  },
);

/** ISO calendar date (`yyyy-mm-dd`) with no time component. */
export const IsoDateSchema = z.iso.date();

export const DirectionSchema = z.enum(['debit', 'credit']);
export type Direction = z.infer<typeof DirectionSchema>;

export const CategorySchema = z.enum([
  'income',
  'housing',
  'utilities',
  'groceries',
  'dining',
  'transport',
  'healthcare',
  'education',
  'shopping',
  'entertainment',
  'insurance',
  'debt_repayment',
  'transfers',
  'cash_withdrawal',
  'fees',
  'other',
]);
export type Category = z.infer<typeof CategorySchema>;

export const DiscretionaryCategorySchema = z.enum(['dining', 'shopping', 'entertainment']);
export type DiscretionaryCategory = z.infer<typeof DiscretionaryCategorySchema>;

export const CategorySourceSchema = z.enum(['rule', 'user', 'gemini', 'unknown']);
export type CategorySource = z.infer<typeof CategorySourceSchema>;

export const TransactionFlagsSchema = z.strictObject({
  isTransfer: z.boolean(),
  isRefundOrReversal: z.boolean(),
  isCardRepayment: z.boolean(),
  isDuplicate: z.boolean(),
  isExcluded: z.boolean(),
  needsReview: z.boolean(),
});

export const TransactionSourceSchema = z.strictObject({
  fileName: z.string(),
  row: z.number().int().positive(),
});

export const TransactionSchema = z.strictObject({
  id: z.string(),
  accountLabel: z.string(),
  date: IsoDateSchema,
  description: z.string(),
  merchant: z.string().nullable(),
  amount: PaiseSchema,
  direction: DirectionSchema,
  currency: z.literal('INR'),
  category: CategorySchema,
  categorySource: CategorySourceSchema,
  flags: TransactionFlagsSchema,
  recurringGroupId: z.string().nullable(),
  source: TransactionSourceSchema,
});

export interface Transaction {
  id: string;
  accountLabel: string;
  date: string;
  description: string;
  merchant: string | null;
  amount: Paise;
  direction: Direction;
  currency: 'INR';
  category: Category;
  categorySource: CategorySource;
  flags: {
    isTransfer: boolean;
    isRefundOrReversal: boolean;
    isCardRepayment: boolean;
    isDuplicate: boolean;
    isExcluded: boolean;
    needsReview: boolean;
  };
  recurringGroupId: string | null;
  source: { fileName: string; row: number };
}

export const RejectedRowSchema = z.strictObject({
  row: z.number().int().positive(),
  reason: z.string(),
});

export const DateRangeSchema = z.strictObject({
  from: IsoDateSchema,
  to: IsoDateSchema,
});

export const StatementSummarySchema = z.strictObject({
  fileName: z.string(),
  accountLabel: z.string(),
  rowsRead: z.number().int().nonnegative(),
  rowsAccepted: z.number().int().nonnegative(),
  rowsRejected: z.array(RejectedRowSchema),
  dateRange: DateRangeSchema,
  monthsCovered: z.number().int().nonnegative(),
});

export interface StatementSummary {
  fileName: string;
  accountLabel: string;
  rowsRead: number;
  rowsAccepted: number;
  rowsRejected: { row: number; reason: string }[];
  dateRange: { from: string; to: string };
  monthsCovered: number;
}

export const ProfileDetectedFieldSchema = z.enum([
  'takeHomeMonthly',
  'existingEmisMonthly',
  'fixedCommitmentsMonthly',
]);
export type ProfileDetectedField = z.infer<typeof ProfileDetectedFieldSchema>;

export const ProfileSchema = z.strictObject({
  takeHomeMonthly: PaiseSchema.nullable(),
  liquidSavings: PaiseSchema.nullable(),
  existingEmisMonthly: PaiseSchema.nullable(),
  fixedCommitmentsMonthly: PaiseSchema.nullable(),
  reserveTarget: PaiseSchema.nullable(),
  confirmed: z.boolean(),
  detectedFields: z.array(ProfileDetectedFieldSchema),
});

export interface Profile {
  takeHomeMonthly: Paise | null;
  liquidSavings: Paise | null;
  existingEmisMonthly: Paise | null;
  fixedCommitmentsMonthly: Paise | null;
  reserveTarget: Paise | null;
  confirmed: boolean;
  detectedFields: ProfileDetectedField[];
}

export const ScenarioTypeSchema = z.enum(['home_loan', 'car_purchase', 'income_drop']);
export type ScenarioType = z.infer<typeof ScenarioTypeSchema>;

export const OneOffExpenseSchema = z.strictObject({
  month: z.number().int().min(1),
  amount: PaiseSchema,
});

export const ScenarioSchema = z.strictObject({
  type: ScenarioTypeSchema,
  emiMonthly: PaiseSchema.nullable(),
  loanAmount: PaiseSchema.nullable(),
  annualRatePercent: z.number().min(0).max(30).nullable(),
  tenureMonths: z.number().int().min(1).max(480).nullable(),
  downPayment: PaiseSchema.nullable(),
  incomePauseMonths: z.number().int().min(0).max(6),
  incomeChangePercent: z.number().min(-50).max(0),
  discretionaryReductionPercent: z.number().min(0).max(40),
  oneOffExpense: OneOffExpenseSchema.nullable(),
  missingInputs: z.array(z.string()),
  userConfirmed: z.boolean(),
});

export interface Scenario {
  type: ScenarioType;
  emiMonthly: Paise | null;
  loanAmount: Paise | null;
  annualRatePercent: number | null;
  tenureMonths: number | null;
  downPayment: Paise | null;
  incomePauseMonths: number;
  incomeChangePercent: number;
  discretionaryReductionPercent: number;
  oneOffExpense: { month: number; amount: Paise } | null;
  missingInputs: string[];
  userConfirmed: boolean;
}

export const InsightKindSchema = z.enum([
  'weekend_concentration',
  'post_income_variation',
  'recurring_payment',
  'category_concentration',
]);
export type InsightKind = z.infer<typeof InsightKindSchema>;

export const ConfidenceSchema = z.enum(['strong', 'some', 'limited']);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const InsightMetricSchema = z.strictObject({
  label: z.string(),
  value: z.string(),
});

export const InsightSchema = z.strictObject({
  id: z.string(),
  kind: InsightKindSchema,
  title: z.string(),
  observation: z.string(),
  metric: InsightMetricSchema,
  dateRange: DateRangeSchema,
  transactionCount: z.number().int().nonnegative(),
  confidence: ConfidenceSchema,
  transactionIds: z.array(z.string()),
});

export interface Insight {
  id: string;
  kind: InsightKind;
  title: string;
  observation: string;
  metric: { label: string; value: string };
  dateRange: { from: string; to: string };
  transactionCount: number;
  confidence: Confidence;
  transactionIds: string[];
}

export const ProjectionPathSchema = z.enum(['planned', 'observed']);
export type ProjectionPath = z.infer<typeof ProjectionPathSchema>;

export const HorizonMonthsSchema = z.union([z.literal(12), z.literal(36)]);
export type HorizonMonths = z.infer<typeof HorizonMonthsSchema>;

export const ProjectionPointSchema = z.strictObject({
  month: z.number().int().min(1),
  income: PaiseSchema,
  emi: PaiseSchema,
  recurring: PaiseSchema,
  variable: PaiseSchema,
  oneOff: PaiseSchema,
  net: SignedPaiseSchema,
  balance: SignedPaiseSchema,
});

export interface ProjectionPoint {
  month: number;
  income: Paise;
  emi: Paise;
  recurring: Paise;
  variable: Paise;
  oneOff: Paise;
  net: Paise;
  balance: Paise;
}

export const LowestBalanceSchema = z.strictObject({
  month: z.number().int().min(1),
  amount: SignedPaiseSchema,
});

export const ProjectionResultSchema = z.strictObject({
  path: ProjectionPathSchema,
  horizonMonths: HorizonMonthsSchema,
  startingBalance: PaiseSchema,
  points: z.array(ProjectionPointSchema),
  lowestBalance: LowestBalanceSchema,
  cashDepletionMonth: z.number().int().min(1).nullable(),
  monthsBelowReserve: z.number().int().nonnegative().nullable(),
  runwayMonths: z.number().int().nonnegative().nullable(),
  assumptions: z.array(z.string()),
});

export interface ProjectionResult {
  path: ProjectionPath;
  horizonMonths: HorizonMonths;
  startingBalance: Paise;
  points: ProjectionPoint[];
  lowestBalance: { month: number; amount: Paise };
  cashDepletionMonth: number | null;
  /** `null` when `reserveTarget` is not set (per section 5.3 and PRJ-09). */
  monthsBelowReserve: number | null;
  runwayMonths: number | null;
  assumptions: string[];
}

export const ApiErrorSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  field: z.string().optional(),
});

export type ApiError = { code: string; message: string; field?: string };
