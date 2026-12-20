import type {
  DeploymentProfileMeta,
  ModuleCatalogItem,
  ModuleCategoryMeta,
  ModuleKey,
  PayrollModeCode,
} from './moduleCatalog';

export declare const MODULE_CATEGORIES: ModuleCategoryMeta[];
export declare const PAYROLL_MODE_CODES: readonly PayrollModeCode[];
export declare const MODULE_CATALOG: ModuleCatalogItem[];
export declare const DEPLOYMENT_PROFILES: DeploymentProfileMeta[];
export declare const MODULE_BY_KEY: Record<ModuleKey, ModuleCatalogItem>;
export declare const MODULE_BY_LEGACY: Record<string, ModuleCatalogItem>;
