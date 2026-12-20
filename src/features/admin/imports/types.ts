import type {
  ColumnMapping,
  DatasetType,
  MappingProfile,
} from '../../../../shared/imports/canonicalTemplates';
import type { CsvDateFormat } from '../../../../shared/imports/csvUtils';

export type ImportMode = 'LIVE' | 'HISTORICAL_BACKFILL';
export type AttendanceBackfillMode = 'AS_IS_SEALED' | 'RECALCULATE_OPEN';

export interface ImportSetupState {
  datasetType: DatasetType;
  importMode: ImportMode;
  sourceSystem: string;
  dateFormat: CsvDateFormat;
  cutoverDate: string;
  overrideCutover: boolean;
  overrideReason: string;
  attendanceMode: AttendanceBackfillMode;
  purgeMode: boolean;
  confirmPurgeDrop: boolean;
  fileName: string;
  csvText: string;
}

export interface PreviewRowItem {
  rowNumber: number;
  action: 'CREATE' | 'UPDATE' | 'SKIP_DELTA' | 'ERROR';
  identifier: string;
  summary?: string;
  error?: string;
}

export interface PreviewDlqItem {
  rowNumber: number;
  errorCode: string;
  errorMessage: string;
  identifier: string;
}

export interface PreviewResponse {
  checksum: string;
  duplicateBatchId: string | null;
  headers: string[];
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  dlqCount: number;
  dlq: PreviewDlqItem[];
  previewRows: PreviewRowItem[];
  purgeDropWarning: string | null;
}

export interface CommitResponse {
  batchId: string;
  checksum: string;
  status: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  dlqCount: number;
}

export interface SyncRunBatch {
  id: string;
  dataset_type: DatasetType;
  import_mode: ImportMode;
  source_system: string;
  source_filename: string;
  cutover_date: string | null;
  date_format: CsvDateFormat;
  attendance_mode: AttendanceBackfillMode;
  status: 'COMMITTED' | 'ROLLED_BACK';
  total_rows: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  dlq_count: number;
  audit_note: string;
  rollback_note: string | null;
  rolled_back_at: string | null;
  created_at: string;
}

export interface StoredDlqRow {
  id: string;
  row_number: number;
  error_code: string;
  error_message: string;
  identifier: string | null;
  raw_row_json: string;
  created_at: string;
}

export type { ColumnMapping, CsvDateFormat, DatasetType, MappingProfile };
