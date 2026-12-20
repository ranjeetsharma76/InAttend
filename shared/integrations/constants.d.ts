export declare const EXTERNAL_SOURCES: readonly [
  'SUCCESSFACTORS',
  'WORKDAY',
  'TALLY',
  'ZOHO',
  'GREYTHR',
  'GENERIC',
];
export type ExternalSource = typeof EXTERNAL_SOURCES[number];

export declare const CODE_MAPPING_CATEGORIES: readonly [
  'SITE',
  'COST_CENTER',
  'DEPARTMENT',
  'WORKER_TYPE',
  'EMPLOYMENT_STATUS',
  'LEAVE_TYPE',
  'OD_TYPE',
  'OT_PAY_COMPONENT',
];
export type CodeMappingCategory = typeof CODE_MAPPING_CATEGORIES[number];

export declare const EXPORT_TEMPLATE_TYPES: readonly [
  'PAYROLL_LOP_SUMMARY',
  'SF_OT_NON_RECURRING',
  'SF_EXTERNAL_TIME_DATA',
  'TALLY_ZOHO_SUMMARY',
  'GENERIC_CA_MUSTER',
];
export type ExportTemplateType = typeof EXPORT_TEMPLATE_TYPES[number];

export declare const EXPORT_TEMPLATE_META: Record<ExportTemplateType, {
  id: ExportTemplateType;
  label: string;
  source: ExternalSource;
  desc: string;
  adminNote?: string;
  supportsRetroDelta: boolean;
}>;
