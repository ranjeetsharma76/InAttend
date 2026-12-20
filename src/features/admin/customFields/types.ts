import type {
  CustomFieldDataType,
  CustomFieldSlotKey,
  EmployeeCustomFieldValue,
} from '../../../../shared/imports/customFieldValidator';

export type { CustomFieldDataType, CustomFieldSlotKey, EmployeeCustomFieldValue };

export interface CustomFieldDef {
  id?: string;
  slotKey: CustomFieldSlotKey;
  label: string;
  dataType: CustomFieldDataType;
  selectOptions: string[];
  isEnabled: boolean;
  isRequired: boolean;
  showInHeatmapFilter: boolean;
  showInManagerWorkspace: boolean;
  isSensitiveMasked: boolean;
  includeInExport: boolean;
  rowVersion: number;
  updatedAt: string | null;
}

export interface PersonRelationship {
  id: string;
  relationship_type: 'PRIMARY' | 'LOCAL_SITE' | 'PR_ESCALATION' | 'MATRIX';
  source: string;
  effective_from: string;
  manager_employee_id: string;
  manager_name: string;
  manager_email: string;
  manager_code: string;
}

export interface ExternalSourceMeta {
  source: string;
  idType: string | null;
  externalPersonId: string | null;
  syncedAt: string | null;
  payrollCode: string | null;
  workerType: string | null;
  baseSiteCode: string | null;
  workSiteCode: string | null;
  costCenterCode: string | null;
  isExternallyMastered: boolean;
}
