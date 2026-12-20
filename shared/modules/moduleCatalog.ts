import {
  DEPLOYMENT_PROFILES,
  MODULE_BY_KEY,
  MODULE_BY_LEGACY,
  MODULE_CATALOG,
  MODULE_CATEGORIES,
  PAYROLL_MODE_CODES,
} from './catalogData.js';

export type ModuleCategoryId =
  | 'CORE_PLATFORM'
  | 'TIME_SCHEDULING'
  | 'CLOSING_PAYROLL'
  | 'DEVICES_CAPTURE'
  | 'INTEGRATIONS_IDENTITY'
  | 'EXPERIENCE_ANALYTICS'
  | 'ADDON_MODULES';

export type PayrollModeCode = 'NONE' | 'BASIC_NON_STAT' | 'FULL_STATUTORY';
export type ImplementationStatus = 'READY' | 'PLANNED';

export type ModuleKey =
  | 'CORE_PEOPLE'
  | 'CORE_ATTENDANCE_REG'
  | 'MOD_SHIFTS_ROSTER'
  | 'MOD_LEAVE'
  | 'MOD_OVERTIME'
  | 'MOD_ON_DUTY'
  | 'MOD_PERIOD_CLOSE'
  | 'MOD_PAYROLL'
  | 'MOD_EXPENSES_LOANS'
  | 'MOD_BIOMETRIC_HW'
  | 'MOD_QR_KIOSK'
  | 'INT_PAYROLL_CONNECTOR'
  | 'INT_HRIS_SYNC'
  | 'AUTH_SSO_SAML'
  | 'MOD_ALERTS_DIGEST'
  | 'MOD_ANALYTICS'
  | 'MOD_ORG_CHART'
  | 'MOD_DOCUMENTS'
  | 'MOD_NOTICEBOARD'
  | 'MOD_HELPDESK'
  | 'MOD_ESS_I18N'
  | 'MOD_ASSETS';

export type DeploymentProfileId =
  | 'attendance_lite'
  | 'hris_edge'
  | 'external_connector'
  | 'core_payroll'
  | 'full_enterprise';

export interface ModuleCategoryMeta {
  id: ModuleCategoryId;
  title: string;
  subtitle: string;
  lockedBadge?: string;
}

export interface ModuleSubModeOption {
  code: string;
  label: string;
  summary: string;
}

export interface ModuleCatalogItem {
  key: ModuleKey;
  legacyKey: string;
  category: ModuleCategoryId;
  title: string;
  description: string;
  syncNoteWhen?: { key: ModuleKey; note: string };
  softLinkNotes?: { key: ModuleKey; whenOff: string }[];
  isCoreLocked: boolean;
  defaultEntitled: boolean;
  defaultEnabled: boolean;
  defaultMode: PayrollModeCode | null;
  requires: ModuleKey[];
  softLinks: ModuleKey[];
  subModes: ModuleSubModeOption[] | null;
  preDisableCheckKey: string | null;
  implementationStatus: ImplementationStatus;
}

export interface DeploymentProfileMeta {
  id: DeploymentProfileId;
  title: string;
  summary: string;
  payrollModeCode: PayrollModeCode;
  enable: ModuleKey[];
}

export {
  DEPLOYMENT_PROFILES,
  MODULE_BY_KEY,
  MODULE_BY_LEGACY,
  MODULE_CATALOG,
  MODULE_CATEGORIES,
  PAYROLL_MODE_CODES,
};
