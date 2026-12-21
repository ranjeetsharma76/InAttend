import type { CodeMappingCategory, ExportTemplateType, ExternalSource } from '../../../../shared/integrations/constants';

export interface IntegrationConnection {
  id: string;
  tenantId: string;
  companyId: string | null;
  name: string;
  externalSource: ExternalSource;
  direction: 'INBOUND' | 'OUTBOUND' | 'BIDIRECTIONAL';
  transport: 'SFTP' | 'MANUAL_ONLY';
  host: string;
  port: number;
  username: string;
  authMethod: 'SSH_KEY' | 'PASSWORD';
  hasSecret: boolean;
  knownHostFingerprint: string;
  inboundPath: string;
  outboundPath: string;
  archivePath: string;
  requireReadyMarker: boolean;
  pgpEnabled: boolean;
  hasPgpPublicKey: boolean;
  pgpPrivateKeyRef: string;
  mappingProfileId: string;
  scheduleCron: string;
  expectedIntervalMinutes: number;
  isEnabled: boolean;
  archivedAt: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastMissingAlertAt: string | null;
  rowVersion: number;
  updatedAt: string;
}

export interface CodeMapping {
  id: string;
  tenantId: string;
  companyId: string | null;
  externalSource: ExternalSource;
  category: CodeMappingCategory;
  externalCode: string;
  internalCode: string;
  isActive: boolean;
  archivedAt: string | null;
  rowVersion: number;
  updatedAt: string;
}

export interface UnmappedCandidate {
  externalSource: ExternalSource;
  category: CodeMappingCategory;
  code: string;
  direction: 'INBOUND' | 'OUTBOUND';
  sourceLabel: string;
}

export interface InboundSyncRun {
  id: string;
  connection_id: string | null;
  transport: string;
  remote_filename: string | null;
  pgp_encrypted: number;
  dataset_type: string;
  source_system: string;
  source_filename: string | null;
  source_checksum_sha256: string;
  status: string;
  total_rows: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  dlq_count: number;
  audit_note: string;
  created_at: string;
}

export interface SealedExportRun {
  id: string;
  connection_id: string | null;
  period_key: string;
  template_type: ExportTemplateType;
  snapshot_version: number;
  previous_snapshot_version: number | null;
  is_retro_delta: number;
  row_count: number;
  unmapped_warning_count: number;
  checksum_sha256: string;
  delivered_transport: string;
  delivery_status: string;
  exported_at: string;
}

export interface DlqItem {
  id: string;
  sync_run_id: string;
  row_number: number;
  error_code: string;
  error_message: string;
  identifier: string | null;
  raw_row_json: string;
  resolved: number;
  resolution_status: string;
  resolution_reason: string | null;
  retry_count: number;
  source_system: string;
  dataset_type: string;
  source_filename: string | null;
  created_at: string;
}

export interface ExportPreviewResult {
  periodKey: string;
  templateType: ExportTemplateType;
  snapshotVersion: number;
  previousSnapshotVersion: number | null;
  isRetroDelta: boolean;
  headers: string[];
  previewRows: (string | number)[][];
  rowCount: number;
  unmappedWarnings: { category: string; internalCode: string; count: number }[];
  unmappedWarningCount: number;
  adminNote: string | null;
  checksumSha256: string;
  filename: string;
}
