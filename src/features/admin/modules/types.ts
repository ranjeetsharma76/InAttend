import type {
  DeploymentProfileId,
  DeploymentProfileMeta,
  ModuleCatalogItem,
  ModuleCategoryId,
  ModuleCategoryMeta,
  ModuleKey,
  PayrollModeCode,
} from '../../../../shared/modules/moduleCatalog';

export interface ModuleFlagRecord {
  moduleKey: ModuleKey;
  legacyKey: string;
  isEntitled: boolean;
  isEnabled: boolean;
  modeCode: PayrollModeCode | null;
  effectiveFrom: string | null;
  disabledReason: string | null;
  rowVersion: number;
  inheritedFromTenant: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface ModuleAuditEntry {
  id?: string;
  at: string;
  by: string;
  actorRole?: string;
  ipAddress?: string | null;
  scope?: 'tenant' | 'company';
  companyId?: string | null;
  reason: string;
  changes: { feature: string; from: unknown; to: unknown }[];
}

export interface AdminModulesPayload {
  tenantId: string;
  scope: 'tenant' | 'company';
  companyId: string;
  companies: { id: string; name: string }[];
  setupMode: 'simple' | 'advanced';
  catalog: ModuleCatalogItem[];
  categories: ModuleCategoryMeta[];
  profiles: DeploymentProfileMeta[];
  flags: ModuleFlagRecord[];
  rowVersions: Record<string, number>;
  history: ModuleAuditEntry[];
}

export interface DraftFlagState {
  enabled: boolean;
  modeCode: PayrollModeCode | null;
  effectiveFrom: string | null;
}

export interface TransitionImpactItem {
  moduleKey: ModuleKey;
  severity: 'blocking' | 'warning';
  count: number;
  message: string;
}

export interface CutoverRequirement {
  moduleKey: ModuleKey;
  title: string;
  defaultEffectiveFrom: string;
  message: string;
}

export interface ValidationImpactResult {
  ok: boolean;
  blockers: TransitionImpactItem[];
  warnings: TransitionImpactItem[];
  cutoverRequired: CutoverRequirement[];
}

export type {
  DeploymentProfileId,
  DeploymentProfileMeta,
  ModuleCatalogItem,
  ModuleCategoryId,
  ModuleCategoryMeta,
  ModuleKey,
  PayrollModeCode,
};
