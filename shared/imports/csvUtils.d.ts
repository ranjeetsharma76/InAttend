export type CsvDateFormat = 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY';
export const DATE_FORMATS: CsvDateFormat[];

export interface ParsedCsvRecord {
  rowNumber: number;
  raw: string[];
  data: Record<string, string>;
}

export function neutralizeCsvCell(value: unknown): string;
export function buildCsv(headers: string[], rows: unknown[][]): string;
export function parseCsv(text: string): { headers: string[]; rows: string[][]; records: ParsedCsvRecord[] };
export function parseDateWithFormat(rawValue: unknown, dateFormat?: CsvDateFormat): string | null;
export function parseTimestampWatermark(rawValue: unknown): string | null;
export function splitDelimitedList(rawValue: unknown, delimiter?: RegExp | string): string[];
