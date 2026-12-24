import { AlertTriangle, ArrowLeft, CheckCircle2, FileWarning, RefreshCw, XCircle } from 'lucide-react';
import { Kpis, Panel, Pill } from '../../../components/ui';
import type { PreviewResponse } from './types';

export function ImportStep3Preview({
  preview,
  confirmPurgeDrop,
  auditNote,
  busy,
  onTogglePurgeConfirm,
  onChangeAuditNote,
  onBack,
  onCommit,
}: {
  preview: PreviewResponse;
  confirmPurgeDrop: boolean;
  auditNote: string;
  busy: boolean;
  onTogglePurgeConfirm: (v: boolean) => void;
  onChangeAuditNote: (v: string) => void;
  onBack: () => void;
  onCommit: () => void;
}) {
  const needsPurgeAck = Boolean(preview.purgeDropWarning) && !confirmPurgeDrop;
  const readyCount = preview.createdCount + preview.updatedCount;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Kpis
        label="Dry-run preview breakdown"
        items={[
          { label: 'Will Create', value: preview.createdCount, tone: 'ok', sub: 'New records', icon: CheckCircle2 },
          { label: 'Will Update', value: preview.updatedCount, tone: 'info', sub: 'Existing matched records', icon: RefreshCw },
          { label: 'Skipped (Delta)', value: preview.skippedCount, tone: 'neutral', sub: 'Watermark unchanged', icon: FileWarning },
          { label: 'DLQ Errors', value: preview.dlqCount, tone: preview.dlqCount > 0 ? 'bad' : 'neutral', sub: 'Rows or links skipped', icon: XCircle },
        ]}
      />

      {preview.duplicateBatchId && (
        <div className="alert error" role="alert" style={{ margin: 0 }}>
          <strong>Duplicate file checksum detected:</strong> This exact file was already committed in batch{' '}
          <span className="mono">{preview.duplicateBatchId}</span>. Committing will be rejected (<span className="mono">409 DUPLICATE_IMPORT_FILE</span>).
        </div>
      )}

      {preview.purgeDropWarning && (
        <div className="alert warn" role="alert" style={{ margin: 0, display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} />
            <strong>Purge Safety Guard:</strong> {preview.purgeDropWarning}
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={confirmPurgeDrop}
              onChange={e => onTogglePurgeConfirm(e.target.checked)}
              style={{ width: 'auto' }}
            />
            <span>I verify this headcount drop and confirm committing the purge batch.</span>
          </label>
        </div>
      )}

      <Panel
        title="Step 3 · Dry-Run Validation Grid"
        sub={`Checksum ${preview.checksum.slice(0, 12)}… · Showing up to 200 preview rows before committing.`}
      >
        <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
          <div className="table-scroll" style={{ maxHeight: 340, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>Row #</th>
                  <th>Action</th>
                  <th>Identifier</th>
                  <th>Details / Validation Error</th>
                </tr>
              </thead>
              <tbody>
                {preview.previewRows.map(r => (
                  <tr key={`${r.rowNumber}-${r.identifier}`}>
                    <td className="mono">{r.rowNumber}</td>
                    <td>
                      <Pill tone={r.action === 'CREATE' ? 'ok' : r.action === 'UPDATE' ? 'info' : r.action === 'SKIP_DELTA' ? 'neutral' : 'bad'}>
                        {r.action}
                      </Pill>
                    </td>
                    <td className="mono">{r.identifier}</td>
                    <td style={{ whiteSpace: 'normal' }}>
                      {r.error ? <span style={{ color: 'var(--bad)' }}>{r.action !== 'ERROR' && 'Employee will be saved without the invalid link. '}{r.error}</span> : r.summary || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label style={{ margin: 0 }}>
            Mandatory Audit Note (recorded in immutable Security Audit Trail)
            <input
              required
              minLength={3}
              maxLength={500}
              value={auditNote}
              onChange={e => onChangeAuditNote(e.target.value)}
              placeholder="e.g. Initial HRIS backfill prior to Jan 2026 payroll go-live"
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="button" disabled={busy} onClick={onBack}>
              <ArrowLeft size={14} /> Back to Mapper
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || Boolean(preview.duplicateBatchId) || needsPurgeAck || auditNote.trim().length < 3}
              onClick={onCommit}
            >
              {busy ? 'Committing Batch…' : `Commit Batch (${readyCount} Upserts${preview.dlqCount ? ` · ${preview.dlqCount} DLQ` : ''})`}
            </button>
          </div>
        </div>
      </Panel>
    </div>
  );
}
