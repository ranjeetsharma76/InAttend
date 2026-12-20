export type CustomFieldSlotKey = 'cf_01'|'cf_02'|'cf_03'|'cf_04'|'cf_05'|'cf_06'|'cf_07'|'cf_08'|'cf_09'|'cf_10';
export type CustomFieldDataType = 'TEXT'|'NUMBER'|'DATE'|'BOOLEAN'|'SELECT';

export const CF_SLOTS: CustomFieldSlotKey[];
export const CF_DATA_TYPES: CustomFieldDataType[];

export interface EmployeeCustomFieldValue {
  slotKey: CustomFieldSlotKey;
  label: string;
  dataType: CustomFieldDataType;
  selectOptions: string[];
  isRequired: boolean;
  showInHeatmapFilter: boolean;
  showInManagerWorkspace: boolean;
  isSensitiveMasked: boolean;
  includeInExport: boolean;
  value: string | null;
  hasValue: boolean;
  isMasked: boolean;
}

export function parseSelectOptions(raw: unknown): string[];
export function validateCustomFieldValue(
  def: Record<string, unknown>,
  rawValue: unknown,
  dateFormat?: 'YYYY-MM-DD' | 'DD-MM-YYYY' | 'MM/DD/YYYY'
): { ok: boolean; value: string | null; error: string | null };
export function maskSensitiveValue(value: unknown): string | null;
export function filterCustomFieldsForWorkspace(
  defs: Record<string, unknown>[],
  employeeRow: Record<string, unknown> | null | undefined,
  opts?: { isManagerWorkspace?: boolean; revealAllowed?: boolean }
): EmployeeCustomFieldValue[];
