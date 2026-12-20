import { ArrowRight, Download, FileSpreadsheet, Upload } from 'lucide-react';
import type { ChangeEvent } from 'react';
import { DATASET_META, DATASET_TYPES } from '../../../../shared/imports/canonicalTemplates';
import { DATE_FORMATS } from '../../../../shared/imports/csvUtils';
import { Panel } from '../../../components/ui';
import type { AttendanceBackfillMode, CsvDateFormat, DatasetType, ImportMode, ImportSetupState } from './types';

export function ImportStep1Setup({
  state,
  payrollEnabled,
  leaveEnabled,
  downloading,
  onChange,
  onDownloadTemplate,
  onNext,
}: {
  state: ImportSetupState;
  payrollEnabled: boolean;
  leaveEnabled: boolean;
  downloading: boolean;
  onChange: (patch: Partial<ImportSetupState>) => void;
  onDownloadTemplate: (profileId?: string) => void;
  onNext: () => void;
}) {
  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onChange({ fileName: file.name, csvText: String(reader.result || '') });
    reader.readAsText(file);
    e.target.value = '';
  }

  const dsMeta = DATASET_META[state.datasetType];
  const datasetAllowed = (ds: DatasetType) => {
    if (ds === 'HISTORICAL_PAYROLL') return payrollEnabled;
    if (ds === 'LEAVE_OPENING_BALANCES') return leaveEnabled;
    return true;
  };

  return (
    <Panel
      title="Step 1 · Dataset, Backfill Safety & Source CSV"
      sub="Choose target dataset, historical cutover rules, date format, and upload or paste CSV data."
      actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="button sm" disabled={downloading} onClick={() => onDownloadTemplate()}>
            <Download size={13} /> Download {dsMeta.label} Template
          </button>
          {state.datasetType === 'EMPLOYEES' && (
            <button type="button" className="button sm" disabled={downloading} onClick={() => onDownloadTemplate('builtin:sf_28')}>
              <FileSpreadsheet size={13} /> SF 28-Col Starter
            </button>
          )}
        </div>
      }
    >
      <div className="panel-body" style={{ display: 'grid', gap: 14 }}>
        <div className="sub-grid-3">
          <label>
            Dataset Type
            <select value={state.datasetType} onChange={e => onChange({ datasetType: e.target.value as DatasetType })}>
              {DATASET_TYPES.map(ds => {
                const ok = datasetAllowed(ds);
                return (
                  <option key={ds} value={ds} disabled={!ok}>
                    {DATASET_META[ds].label}{!ok ? ' (Module Off)' : ''}
                  </option>
                );
              })}
            </select>
          </label>
          <label>
            Import Mode
            <select value={state.importMode} onChange={e => onChange({ importMode: e.target.value as ImportMode })}>
              <option value="LIVE">Live Delta / Master Sync</option>
              <option value="HISTORICAL_BACKFILL">Historical Backfill (Side-Effects Suppressed)</option>
            </select>
          </label>
          <label>
            Source System
            <select value={state.sourceSystem} onChange={e => onChange({ sourceSystem: e.target.value })}>
              <option value="CSV">Standard CSV</option>
              <option value="SUCCESSFACTORS">SAP SuccessFactors (28-Col Master)</option>
              <option value="WORKDAY">Workday HRIS</option>
            </select>
          </label>
        </div>

        <div className="sub-grid-3">
          <label>
            CSV Date Format
            <select value={state.dateFormat} onChange={e => onChange({ dateFormat: e.target.value as CsvDateFormat })}>
              {DATE_FORMATS.map(fmt => (
                <option key={fmt} value={fmt}>{fmt}</option>
              ))}
            </select>
          </label>
          {state.importMode === 'HISTORICAL_BACKFILL' ? (
            <label>
              Mandatory Cutover Date (Go-Live)
              <input type="date" required value={state.cutoverDate} onChange={e => onChange({ cutoverDate: e.target.value })} />
            </label>
          ) : (
            <div />
          )}
          {state.datasetType === 'DAILY_ATTENDANCE' ? (
            <label>
              Attendance Backfill Mode
              <select value={state.attendanceMode} onChange={e => onChange({ attendanceMode: e.target.value as AttendanceBackfillMode })}>
                <option value="AS_IS_SEALED">As-Is Sealed (HISTORICAL_SEALED)</option>
                <option value="RECALCULATE_OPEN">Recalculate Open (Engine Editable)</option>
              </select>
            </label>
          ) : state.datasetType === 'EMPLOYEES' ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 22, cursor: 'pointer' }}>
              <input type="checkbox" checked={state.purgeMode} onChange={e => onChange({ purgeMode: e.target.checked, confirmPurgeDrop: false })} style={{ width: 'auto' }} />
              <span>Full Purge Check (&gt;10% active drop guard)</span>
            </label>
          ) : (
            <div />
          )}
        </div>

        {state.importMode === 'HISTORICAL_BACKFILL' && (
          <div style={{ display: 'grid', gap: 8, padding: 10, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
              <input type="checkbox" checked={state.overrideCutover} onChange={e => onChange({ overrideCutover: e.target.checked })} style={{ width: 'auto' }} />
              <span>Authorize override for rows dated after cutoverDate</span>
            </label>
            {state.overrideCutover && (
              <input
                maxLength={400}
                value={state.overrideReason}
                onChange={e => onChange({ overrideReason: e.target.value })}
                placeholder="Required cutover override justification (min 5 characters)…"
              />
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12 }}>
            {dsMeta.desc} {state.fileName ? `· Loaded: ${state.fileName}` : ''}
          </span>
          <label className="button sm" style={{ cursor: 'pointer', margin: 0 }}>
            <Upload size={13} /> Choose .csv file
            <input type="file" accept=".csv,text/csv" onChange={handleFile} style={{ display: 'none' }} />
          </label>
        </div>

        <textarea
          rows={6}
          value={state.csvText}
          onChange={e => onChange({ csvText: e.target.value })}
          placeholder="Paste CSV text with header row or choose a .csv file above…"
          style={{ fontFamily: 'var(--mono)', fontSize: 12 }}
        />

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="button primary"
            disabled={!state.csvText.trim() || (state.importMode === 'HISTORICAL_BACKFILL' && !state.cutoverDate)}
            onClick={onNext}
          >
            Continue to Column Mapper <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </Panel>
  );
}
