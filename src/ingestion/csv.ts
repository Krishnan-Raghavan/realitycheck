import { createHash } from 'node:crypto';
import { fromRupeesString, type Paise } from '../shared/money.js';
import type { Direction, StatementSummary, Transaction } from '../shared/types.js';
import {
  CARD_REPAYMENT_PATTERN,
  classifyDescription,
  inferMerchant,
  isTransferDescription,
  normaliseDescription,
  REFUND_DESCRIPTION_PATTERN,
} from './rules.js';

/** Maximum accepted CSV file size: 2 MB. */
export const MAX_CSV_BYTES = 2 * 1024 * 1024;

/** Maximum accepted CSV data rows per file (excluding header and empty rows). */
export const MAX_CSV_ROWS = 5_000;

/** Earliest accepted calendar date. */
export const MIN_DATE_ISO = '2000-01-01';

export type CsvErrorCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'ROW_LIMIT_EXCEEDED'
  | 'UNSUPPORTED_ENCODING'
  | 'MISSING_HEADER'
  | 'MISSING_COLUMN'
  | 'AMBIGUOUS_DATE_FORMAT'
  | 'NO_VALID_ROWS';

export interface CsvParseError {
  code: CsvErrorCode;
  message: string;
  field?: string;
}

export interface ColumnMap {
  date?: string;
  description?: string;
  debit?: string;
  credit?: string;
  amount?: string;
  balance?: string;
  reference?: string;
  category?: string;
}

export interface ParseCsvOptions {
  fileName: string;
  accountLabel?: string;
  columnMap?: ColumnMap;
  /** Override for today's ISO date (`yyyy-mm-dd`) to keep tests deterministic. */
  today?: string;
  /** Explicit numeric date order override when known. */
  dateFormat?: 'dd/mm/yyyy' | 'mm/dd/yyyy';
}

export type ParseCsvResult =
  | {
      ok: true;
      summary: StatementSummary;
      transactions: Transaction[];
    }
  | {
      ok: false;
      error: CsvParseError;
      rowsRejected?: { row: number; reason: string }[];
    };

const MONTH_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASH_OR_DASH_DATE_PATTERN = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/;
const DD_MMM_YY_PATTERN = /^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/;

const HEADER_KEYWORDS = new Set([
  'date',
  'txn date',
  'transaction date',
  'description',
  'narration',
  'particulars',
  'debit',
  'credit',
  'amount',
  'balance',
  'reference',
  'ref',
  'category',
]);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day
  );
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

function defaultTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Decodes raw CSV bytes as UTF-8 (stripping BOM if present) or falls back to Windows-1252.
 * Rejects binary/non-text buffers containing NUL bytes or excessive control characters.
 */
export function decodeCsvBuffer(
  input: Buffer | Uint8Array | string,
): { ok: true; text: string } | { ok: false; error: CsvParseError } {
  if (typeof input === 'string') {
    if (input.includes('\0')) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_ENCODING',
          message: 'File appears to be binary, not a CSV text file.',
        },
      };
    }
    const stripped = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    return { ok: true, text: stripped };
  }

  if (input.byteLength > MAX_CSV_BYTES) {
    return {
      ok: false,
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'File exceeds the 2 MB size limit.',
      },
    };
  }

  // Content sniffing: reject NUL bytes and high ratio of non-whitespace control bytes.
  let controlCount = 0;
  for (let i = 0; i < input.byteLength; i++) {
    const byte = input[i];
    if (byte === undefined) continue;
    if (byte === 0) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_ENCODING',
          message: 'File appears to be binary, not a CSV text file.',
        },
      };
    }
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      controlCount++;
    }
  }
  if (input.byteLength > 0 && controlCount / input.byteLength > 0.05) {
    return {
      ok: false,
      error: {
        code: 'UNSUPPORTED_ENCODING',
        message: 'File contains non-text control bytes and is not a valid CSV.',
      },
    };
  }

  // Decode UTF-8 (fatal) first; fall back to Windows-1252 if UTF-8 fails.
  let text: string;
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    text = utf8.decode(input);
  } catch {
    try {
      const win1252 = new TextDecoder('windows-1252', { fatal: false });
      text = win1252.decode(input);
    } catch {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_ENCODING',
          message: 'Could not decode file as UTF-8 or Windows-1252 text.',
        },
      };
    }
  }

  // Strip UTF-8 BOM if present.
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  return { ok: true, text };
}

/**
 * Detects delimiter: comma by default, or semicolon if the first non-empty line
 * contains semicolons and no commas.
 */
function detectDelimiter(text: string): ',' | ';' {
  const lines = text.split(/\r\n|\n|\r/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.includes(';') && !trimmed.includes(',')) {
      return ';';
    }
    return ',';
  }
  return ',';
}

/**
 * RFC-4180-compatible CSV parser supporting quoted fields, escaped quotes (`""`),
 * and CRLF/LF/CR line endings. Tracks 1-based source row numbers.
 */
function splitCsvRows(text: string, delimiter: ',' | ';'): { row: number; cells: string[] }[] {
  const rows: { row: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  const pushRow = (): void => {
    cells.push(field);
    field = '';
    const isEmpty = cells.length === 1 && cells[0]?.trim() === '';
    if (!isEmpty && cells.some((c) => c.trim().length > 0)) {
      rows.push({ row: rowStartLine, cells });
    }
    cells = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === undefined) break;

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') {
          lineNumber++;
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          lineNumber++;
        }
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(field);
      field = '';
    } else if (ch === '\r') {
      pushRow();
      if (text[i + 1] === '\n') i++;
      lineNumber++;
      rowStartLine = lineNumber;
    } else if (ch === '\n') {
      pushRow();
      lineNumber++;
      rowStartLine = lineNumber;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || cells.length > 0) {
    pushRow();
  }

  return rows;
}

/**
 * Parses a single date token according to section 6.3.
 * Preference order: `yyyy-mm-dd`, `dd/mm/yyyy`, `dd-mm-yyyy`, `dd-MMM-yy`.
 * For numeric slash/dash dates, a value > 12 settles the day/month order.
 */
export function parseDateString(
  raw: string,
  preferredFormat: 'dd/mm/yyyy' | 'mm/dd/yyyy' = 'dd/mm/yyyy',
): { ok: true; iso: string; unambiguous: boolean } | { ok: false; reason: string } {
  const value = raw.trim();
  if (value.length === 0) {
    return { ok: false, reason: 'Date is missing' };
  }

  const isoMatch = ISO_DATE_PATTERN.exec(value);
  if (isoMatch !== null) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const iso = toIsoDate(year, month, day);
    if (iso === null) {
      return { ok: false, reason: 'Date could not be read' };
    }
    return { ok: true, iso, unambiguous: true };
  }

  const mmmMatch = DD_MMM_YY_PATTERN.exec(value);
  if (mmmMatch !== null) {
    const day = Number(mmmMatch[1]);
    const monthKey = (mmmMatch[2] ?? '').toLowerCase();
    const month = MONTH_ABBR[monthKey];
    const year = 2000 + Number(mmmMatch[3]);
    if (month === undefined) {
      return { ok: false, reason: 'Date could not be read' };
    }
    const iso = toIsoDate(year, month, day);
    if (iso === null) {
      return { ok: false, reason: 'Date could not be read' };
    }
    return { ok: true, iso, unambiguous: true };
  }

  const numericMatch = SLASH_OR_DASH_DATE_PATTERN.exec(value);
  if (numericMatch !== null) {
    const first = Number(numericMatch[1]);
    const second = Number(numericMatch[3]);
    const year = Number(numericMatch[4]);

    let day: number;
    let month: number;
    let unambiguous = false;

    if (first > 12 && second <= 12) {
      day = first;
      month = second;
      unambiguous = true;
    } else if (second > 12 && first <= 12) {
      month = first;
      day = second;
      unambiguous = true;
    } else if (first > 12 && second > 12) {
      return { ok: false, reason: 'Date could not be read' };
    } else if (preferredFormat === 'mm/dd/yyyy') {
      month = first;
      day = second;
    } else {
      day = first;
      month = second;
    }

    const iso = toIsoDate(year, month, day);
    if (iso === null) {
      return { ok: false, reason: 'Date could not be read' };
    }
    return { ok: true, iso, unambiguous };
  }

  return { ok: false, reason: 'Date could not be read' };
}

/**
 * Strips `₹`, `INR`, and surrounding whitespace from an amount cell, then parses
 * via `fromRupeesString` without floating-point arithmetic.
 */
function parseUnsignedRupeeCell(
  raw: string,
): { ok: true; amount: Paise | null } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, amount: null };
  }

  const cleaned = trimmed.replace(/\bINR\b/gi, '').replace(/₹/g, '').trim();
  if (cleaned === '') {
    return { ok: false, reason: 'Amount could not be read' };
  }
  if (cleaned.startsWith('-')) {
    return { ok: false, reason: 'Negative amounts are not allowed in debit or credit columns' };
  }

  try {
    const parsed = fromRupeesString(cleaned);
    return { ok: true, amount: parsed };
  } catch {
    return { ok: false, reason: 'Amount could not be read' };
  }
}

/**
 * Parses a single `Amount` column cell with `Dr`/`Cr` suffix or leading `+/-` sign.
 */
function parseSignedAmountCell(
  raw: string,
): { ok: true; amount: Paise; direction: Direction } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: false, reason: 'Amount is missing' };
  }

  let working = trimmed.replace(/\bINR\b/gi, '').replace(/₹/g, '').trim();
  let direction: Direction | null = null;

  const suffixMatch = /\s*(DR|CR)\.?$/i.exec(working);
  if (suffixMatch !== null) {
    direction = suffixMatch[1]?.toUpperCase() === 'DR' ? 'debit' : 'credit';
    working = working.slice(0, suffixMatch.index).trim();
  }

  if (working.startsWith('-')) {
    if (direction !== null) {
      return { ok: false, reason: 'Amount cannot have both a negative sign and a Dr/Cr suffix' };
    }
    direction = 'debit';
    working = working.slice(1).trim();
  } else if (working.startsWith('+')) {
    if (direction !== null) {
      return { ok: false, reason: 'Amount cannot have both a sign and a Dr/Cr suffix' };
    }
    direction = 'credit';
    working = working.slice(1).trim();
  }

  if (direction === null) {
    return { ok: false, reason: 'Amount is missing Dr/Cr suffix or sign' };
  }

  try {
    const parsed = fromRupeesString(working);
    if (parsed === null || parsed === 0n) {
      return { ok: false, reason: 'Amount must be greater than zero' };
    }
    return { ok: true, amount: parsed, direction };
  } catch {
    return { ok: false, reason: 'Amount could not be read' };
  }
}

function buildHeaderIndex(headerCells: string[]): Map<string, number> {
  const map = new Map<string, number>();
  headerCells.forEach((cell, index) => {
    const key = cell.trim().toLowerCase();
    if (key.length > 0 && !map.has(key)) {
      map.set(key, index);
    }
  });
  return map;
}

function findColumnIndex(
  headerMap: Map<string, number>,
  overrideName: string | undefined,
  defaults: string[],
): number | undefined {
  if (overrideName !== undefined) {
    return headerMap.get(overrideName.trim().toLowerCase());
  }
  for (const name of defaults) {
    const idx = headerMap.get(name);
    if (idx !== undefined) {
      return idx;
    }
  }
  return undefined;
}

function makeTransactionId(fileName: string, row: number): string {
  const hash = createHash('sha256').update(`${fileName}:${row}`).digest('hex').slice(0, 12);
  return `tx-${hash}`;
}

/**
 * Parses and validates a CSV bank statement buffer/string according to section 6
 * and applies row-level normalisation rules from section 6.5 (steps 1–6).
 * Cross-row duplicate flagging, refund linking, and recurring detection are
 * performed by `normaliseTransactions` in `src/ingestion/normalise.ts`.
 */
export function parseStatementCsv(
  input: Buffer | Uint8Array | string,
  options: ParseCsvOptions,
): ParseCsvResult {
  if (typeof input === 'string' && Buffer.byteLength(input, 'utf8') > MAX_CSV_BYTES) {
    return {
      ok: false,
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'File exceeds the 2 MB size limit.',
      },
    };
  }

  const decoded = decodeCsvBuffer(input);
  if (!decoded.ok) {
    return decoded;
  }

  const text = decoded.text;
  if (text.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_FILE',
        message: 'The uploaded file is empty.',
      },
    };
  }

  const delimiter = detectDelimiter(text);
  const allRows = splitCsvRows(text, delimiter);
  const headerRow = allRows[0];
  if (headerRow === undefined) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_FILE',
        message: 'The uploaded file is empty.',
      },
    };
  }

  const headerCells = headerRow.cells.map((c) => c.trim());
  const looksLikeHeader = headerCells.some((cell) => HEADER_KEYWORDS.has(cell.toLowerCase()));
  if (!looksLikeHeader) {
    return {
      ok: false,
      error: {
        code: 'MISSING_HEADER',
        message: 'CSV file is missing a header row.',
      },
    };
  }

  const headerMap = buildHeaderIndex(headerCells);
  const dateIdx = findColumnIndex(headerMap, options.columnMap?.date, ['date']);
  if (dateIdx === undefined) {
    return {
      ok: false,
      error: {
        code: 'MISSING_COLUMN',
        message: 'Missing required column: Date.',
        field: 'Date',
      },
    };
  }

  const descIdx = findColumnIndex(headerMap, options.columnMap?.description, ['description']);
  if (descIdx === undefined) {
    return {
      ok: false,
      error: {
        code: 'MISSING_COLUMN',
        message: 'Missing required column: Description.',
        field: 'Description',
      },
    };
  }

  const debitIdx = findColumnIndex(headerMap, options.columnMap?.debit, ['debit']);
  const creditIdx = findColumnIndex(headerMap, options.columnMap?.credit, ['credit']);
  const amountIdx = findColumnIndex(headerMap, options.columnMap?.amount, ['amount']);

  const useSingleAmount =
    amountIdx !== undefined && (debitIdx === undefined || creditIdx === undefined);
  if (!useSingleAmount && (debitIdx === undefined || creditIdx === undefined)) {
    const missing = debitIdx === undefined ? 'Debit' : 'Credit';
    return {
      ok: false,
      error: {
        code: 'MISSING_COLUMN',
        message: `Missing required column: ${missing}.`,
        field: missing,
      },
    };
  }

  const dataRows = allRows.slice(1);
  if (dataRows.length > MAX_CSV_ROWS) {
    return {
      ok: false,
      error: {
        code: 'ROW_LIMIT_EXCEEDED',
        message: `File exceeds the ${MAX_CSV_ROWS.toLocaleString('en-IN')} row limit.`,
      },
    };
  }

  // First pass: detect whether numeric slash/dash dates can be disambiguated.
  let hasNumericSlashOrDash = false;
  let hasUnambiguousDate = false;
  let inferredNumericFormat: 'dd/mm/yyyy' | 'mm/dd/yyyy' = options.dateFormat ?? 'dd/mm/yyyy';

  if (options.dateFormat !== undefined) {
    hasUnambiguousDate = true;
  }

  for (const dataRow of dataRows) {
    const rawDate = (dataRow.cells[dateIdx] ?? '').trim();
    if (rawDate.length === 0) continue;

    if (ISO_DATE_PATTERN.test(rawDate) || DD_MMM_YY_PATTERN.test(rawDate)) {
      hasUnambiguousDate = true;
      continue;
    }

    const numericMatch = SLASH_OR_DASH_DATE_PATTERN.exec(rawDate);
    if (numericMatch !== null) {
      hasNumericSlashOrDash = true;
      const first = Number(numericMatch[1]);
      const second = Number(numericMatch[3]);
      if (first > 12 && second <= 12) {
        hasUnambiguousDate = true;
        inferredNumericFormat = 'dd/mm/yyyy';
      } else if (second > 12 && first <= 12) {
        hasUnambiguousDate = true;
        inferredNumericFormat = 'mm/dd/yyyy';
      }
    }
  }

  if (hasNumericSlashOrDash && !hasUnambiguousDate) {
    return {
      ok: false,
      error: {
        code: 'AMBIGUOUS_DATE_FORMAT',
        message: 'Could not confirm the date format. Please use yyyy-mm-dd.',
        field: 'Date',
      },
    };
  }

  const todayIso = options.today ?? defaultTodayIso();
  const accountLabel = options.accountLabel ?? options.fileName;
  const rowsRejected: { row: number; reason: string }[] = [];
  const transactions: Transaction[] = [];
  const monthsSet = new Set<string>();
  let minDate = '';
  let maxDate = '';

  for (const dataRow of dataRows) {
    const rawDate = (dataRow.cells[dateIdx] ?? '').trim();
    const rawDesc = (dataRow.cells[descIdx] ?? '').trim();

    const parsedDate = parseDateString(rawDate, inferredNumericFormat);
    if (!parsedDate.ok) {
      rowsRejected.push({ row: dataRow.row, reason: parsedDate.reason });
      continue;
    }

    if (parsedDate.iso < MIN_DATE_ISO) {
      rowsRejected.push({ row: dataRow.row, reason: 'Date is before 2000-01-01' });
      continue;
    }

    if (parsedDate.iso > todayIso) {
      rowsRejected.push({ row: dataRow.row, reason: 'Date is in the future' });
      continue;
    }

    let amount: Paise;
    let direction: Direction;

    if (useSingleAmount && amountIdx !== undefined) {
      const parsedAmount = parseSignedAmountCell(dataRow.cells[amountIdx] ?? '');
      if (!parsedAmount.ok) {
        rowsRejected.push({ row: dataRow.row, reason: parsedAmount.reason });
        continue;
      }
      amount = parsedAmount.amount;
      direction = parsedAmount.direction;
    } else {
      const rawDebit = (debitIdx !== undefined ? (dataRow.cells[debitIdx] ?? '') : '').trim();
      const rawCredit = (creditIdx !== undefined ? (dataRow.cells[creditIdx] ?? '') : '').trim();

      if (rawDebit.length > 0 && rawCredit.length > 0) {
        rowsRejected.push({ row: dataRow.row, reason: 'Debit and credit both populated' });
        continue;
      }
      if (rawDebit.length === 0 && rawCredit.length === 0) {
        rowsRejected.push({ row: dataRow.row, reason: 'Neither debit nor credit populated' });
        continue;
      }

      if (rawDebit.length > 0) {
        const parsedDebit = parseUnsignedRupeeCell(rawDebit);
        if (!parsedDebit.ok) {
          rowsRejected.push({ row: dataRow.row, reason: parsedDebit.reason });
          continue;
        }
        if (parsedDebit.amount === null || parsedDebit.amount === 0n) {
          rowsRejected.push({ row: dataRow.row, reason: 'Debit amount must be greater than zero' });
          continue;
        }
        amount = parsedDebit.amount;
        direction = 'debit';
      } else {
        const parsedCredit = parseUnsignedRupeeCell(rawCredit);
        if (!parsedCredit.ok) {
          rowsRejected.push({ row: dataRow.row, reason: parsedCredit.reason });
          continue;
        }
        if (parsedCredit.amount === null || parsedCredit.amount === 0n) {
          rowsRejected.push({ row: dataRow.row, reason: 'Credit amount must be greater than zero' });
          continue;
        }
        amount = parsedCredit.amount;
        direction = 'credit';
      }
    }

    const normalised = normaliseDescription(rawDesc);
    const merchant = inferMerchant(normalised);
    const isCardRepayment = CARD_REPAYMENT_PATTERN.test(normalised);
    const isTransfer = isTransferDescription(normalised, accountLabel);
    const isRefundOrReversal =
      direction === 'credit' && REFUND_DESCRIPTION_PATTERN.test(normalised);

    const classified = classifyDescription(normalised);
    const category = isCardRepayment
      ? 'debt_repayment'
      : isTransfer && !classified.matched
        ? 'transfers'
        : classified.category;
    const categorySource =
      isCardRepayment || isTransfer || classified.matched ? 'rule' : 'unknown';
    const needsReview = category === 'other' && categorySource === 'unknown';

    const tx: Transaction = {
      id: makeTransactionId(options.fileName, dataRow.row),
      accountLabel,
      date: parsedDate.iso,
      description: normalised,
      merchant,
      amount,
      direction,
      currency: 'INR',
      category,
      categorySource,
      flags: {
        isTransfer,
        isRefundOrReversal,
        isCardRepayment,
        isDuplicate: false,
        isExcluded: false,
        needsReview,
      },
      recurringGroupId: null,
      source: {
        fileName: options.fileName,
        row: dataRow.row,
      },
    };

    transactions.push(tx);
    monthsSet.add(parsedDate.iso.slice(0, 7));
    if (minDate === '' || parsedDate.iso < minDate) {
      minDate = parsedDate.iso;
    }
    if (maxDate === '' || parsedDate.iso > maxDate) {
      maxDate = parsedDate.iso;
    }
  }

  if (transactions.length === 0) {
    return {
      ok: false,
      error: {
        code: 'NO_VALID_ROWS',
        message: 'That file has no readable rows. Check the date and amount columns.',
      },
      rowsRejected,
    };
  }

  return {
    ok: true,
    summary: {
      fileName: options.fileName,
      accountLabel,
      rowsRead: dataRows.length,
      rowsAccepted: transactions.length,
      rowsRejected,
      dateRange: {
        from: minDate,
        to: maxDate,
      },
      monthsCovered: monthsSet.size,
    },
    transactions,
  };
}
