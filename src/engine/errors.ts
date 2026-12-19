/**
 * Typed error codes returned by the deterministic financial engine.
 */
export type EngineErrorCode =
  | 'INVALID_PRINCIPAL'
  | 'INVALID_TENURE'
  | 'TENURE_OUT_OF_RANGE'
  | 'INVALID_RATE'
  | 'BUDGET_NOT_CONFIRMED'
  | 'INVALID_BUDGET'
  | 'PROFILE_NOT_CONFIRMED'
  | 'MISSING_PROFILE_FIELD'
  | 'MISSING_SCENARIO_INPUT'
  | 'INVALID_DISCRETIONARY_REDUCTION'
  | 'INVALID_INCOME_PAUSE'
  | 'INVALID_INCOME_CHANGE'
  | 'INVALID_HORIZON'
  | 'INVALID_MONTHS_COVERED'
  | 'INVALID_ONE_OFF';

/**
 * Structured error returned by engine functions instead of throwing or returning NaN/Infinity.
 */
export interface EngineError {
  code: EngineErrorCode;
  message: string;
  field?: string;
}

/**
 * Discriminated result wrapper for pure engine calculations.
 */
export type EngineResult<T> = { ok: true; value: T } | { ok: false; error: EngineError };

/** Creates a successful `EngineResult`. */
export function ok<T>(value: T): EngineResult<T> {
  return { ok: true, value };
}

/** Creates a failed `EngineResult` with a typed error code and optional field name. */
export function err<T>(code: EngineErrorCode, message: string, field?: string): EngineResult<T> {
  return {
    ok: false,
    error: field === undefined ? { code, message } : { code, message, field },
  };
}
