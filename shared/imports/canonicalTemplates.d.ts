import type { CsvDateFormat } from './csvUtils';
import type { EmployeeCustomFieldValue } from './customFieldValidator';

export type DatasetType =
  | 'EMPLOYEES'
  | 'DAILY_ATTENDANCE'
  | 'RAW_PUNCHES'
  | 'LEAVE_OPENING_BALANCES'
  | 'OT_OD_RECORDS'
  | 'HISTORICAL_PAYROLL';

export interface CanonicalFieldDef {
  key: string;
  label: string;
  required: boolean;
}

export interface ColumnMappingEntry {
  target: string;
  isMultiValue?: boolean;
  delimiter?: string;
}

export type ColumnMapping = Record<string, ColumnMappingEntry>;

export interface MappingProfile {
  id: string;
  name: string;
  datasetType: DatasetType;
  sourceSystem: string;
  dateFormat: CsvDateFormat;
  isSystemTemplate: boolean;
  rowVersion?: number;
  mapping: ColumnMapping;
}

export const DATASET_TYPES: DatasetType[];
export const DATASET_META: Record<DatasetType, {
  id: DatasetType;
  label: string;
  desc: string;
  moduleGate: string | null;
  fields: CanonicalFieldDef[];
}>;
export const BUILTIN_MAPPING_PROFILES: MappingProfile[];

export function autoSuggestMapping(
  headers: string[],
  datasetType: DatasetType,
  customFields?: Pick<EmployeeCustomFieldValue, 'slotKey' | 'label'>[]
): ColumnMapping;
