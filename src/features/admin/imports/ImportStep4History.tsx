import { AlertTriangle, Download, Eye, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { api, apiText } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { DataGrid, Dialog, ErrorState, Loading, Panel, Pill, useData } from '../../../components/ui';
import { triggerFileDownload } from '../../../lib/money';
import type { CommitResponse, StoredDlqRow, SyncRunBatch } from './types';

export function ImportStep4History({
  lastCommit,
  refreshKey,
}: {
  lastCommit: CommitResponse | null;
  refreshKey: number;
}) {
  const batches = useData(() => api<{ batches: SyncRunBatch[] }>('/imports/batches'), [refreshKey]);
  const [dlqBatch, setDlqBatch] = useState<SyncRunBatch | null>(null);
  const [dlqRows, setDlqRows] = useState<StoredDlqRow[]>([]);
  const [dlqLoading, setDlqLoading] = useState(false);

  const [rbBatch, setRbBatch] = useState<SyncRunBatch | null>(null);
  const [rbReason, setRbReason] = useState('');
  const [rbBusy, setRbBusy] = useState(false);
  const [rbErr, setRbErr] = useState('');

  async function openDlq(batch: SyncRunBatch) {
    setDlqBatch(batch);
    setDlqLoading(true);
    try {
      const res = await api<{ items: StoredDlqRow[] }>(`/imports/batches/${batch.id}/dlq`);
      setDlqRows(res.items || []);
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setDlqLoading(false);
    }
  }

  async function downloadDlqCsv(batchId: string) {
    try {
      const csv = await apiText(`/imports/batches/${batchId}/dlq.csv`);
      triggerFileDownload(csv, `inattend-import-dlq-${batchId.slice(0, 8)}.csv`, 'text/csv;charset=utf-8');
      notifyToast('Downloaded DLQ error report CSV.', 'ok');
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    }
  }

  async function executeRollback() {
    if (!rbBatch || rbReason.trim().length < 3 || rbBusy) return;
    setRbBusy(true);
    setRbErr('');
    try {
      await api(`/imports/batches/${rbBatch.id}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ rollbackNote: rbReason.trim() }),
      });
      notifyToast(`Batch ${rbBatch.id.slice(0, 8)} rolled back cleanly.`, 'ok');
      setRbBatch(null);
      setRbReason('');
      void batches.reload();
    } catch (e) {
      setRbErr((e as Error).message || 'Rollback rejected.');
    } finally {
      setRbBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {lastCommit && (
        <div className="alert" role="status" style={{ margin: 0 }}>
          <strong>Batch Committed ({lastCommit.batchId.slice(0, 8)}):</strong>{' '}
          {lastCommit.createdCount} created · {lastCommit.updatedCount} updated · {lastCommit.skippedCount} delta-skipped · {lastCommit.dlqCount} quarantined in DLQ.
        </div>
      )}

      <Panel
        title="Step 4 · Import Batch History, DLQ Inspection & Guarded Rollback"
        sub="Audit every committed backfill/sync batch, export formula-safe DLQ error CSVs, or reverse unsealed batches."
      >
        {batches.loading ? (
          <Loading rows={5} cols={6} />
        ) : batches.error ? (
          <ErrorState error={batches.error} retry={batches.reload} />
        ) : (
          <DataGrid
            label="Import batch history"
            rows={batches.data?.batches || []}
            rowKey={b => b.id}
            empty="No mapped import batches recorded yet."
            columns={[
              {
                id: 'batch',
                label: 'Batch & Dataset',
                render: b => (
                  <div>
                    <strong className="mono">{b.id.slice(0, 8)}</strong> · {b.dataset_type}
                    <small>{b.import_mode} · {b.source_system} · {b.source_filename}</small>
                  </div>
                ),
              },
              {
                id: 'counts',
                label: 'Counts',
                render: b => (
                  <span className="mono">
                    +{b.created_count} / ~{b.updated_count} / ⏭{b.skipped_count} / ⚠{b.dlq_count}
                  </span>
                ),
              },
              {
                id: 'status',
                label: 'Status',
                render: b => (
                  <Pill tone={b.status === 'COMMITTED' ? 'ok' : 'warn'}>{b.status}</Pill>
                ),
              },
              {
                id: 'note',
                label: 'Audit Note',
                render: b => (
                  <div style={{ whiteSpace: 'normal', maxWidth: 260 }}>
                    <span>{b.audit_note}</span>
                    {b.rollback_note && <small>Rollback: {b.rollback_note}</small>}
                  </div>
                ),
              },
              {
                id: 'actions',
                label: 'Inspect / Rollback',
                exportExclude: true,
                render: b => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {b.dlq_count > 0 && (
                      <button type="button" className="button sm" onClick={() => void openDlq(b)}>
                        <Eye size={12} /> DLQ ({b.dlq_count})
                      </button>
                    )}
                    {b.status === 'COMMITTED' && (
                      <button
                        type="button"
                        className="button sm danger"
                        onClick={() => { setRbBatch(b); setRbReason(''); setRbErr(''); }}
                      >
                        <RotateCcw size={12} /> Rollback
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Panel>

      <Dialog
        open={Boolean(dlqBatch)}
        onClose={() => setDlqBatch(null)}
        wide
        title={dlqBatch ? `DLQ Quarantine · Batch ${dlqBatch.id.slice(0, 8)}` : 'DLQ Rows'}
        sub="Failed or unmatched manager rows preserved for auditing and clean formula-safe CSV export."
        footer={
          <>
            {dlqBatch && (
              <button type="button" className="button" onClick={() => void downloadDlqCsv(dlqBatch.id)}>
                <Download size={13} /> Download Formula-Safe Error CSV
              </button>
            )}
            <button type="button" className="button primary" onClick={() => setDlqBatch(null)}>
              Close
            </button>
          </>
        }
      >
        {dlqLoading ? (
          <Loading rows={4} cols={4} />
        ) : (
          <DataGrid
            label="DLQ quarantine rows"
            rows={dlqRows}
            rowKey={r => r.id}
            empty="No DLQ rows found for this batch."
            columns={[
              { id: 'row', label: 'Row #', render: r => <span className="mono">{r.row_number}</span> },
              { id: 'code', label: 'Error Code', render: r => <Pill tone="bad">{r.error_code}</Pill> },
              { id: 'ident', label: 'Identifier', render: r => <span className="mono">{r.identifier || '—'}</span> },
              { id: 'msg', label: 'Message', render: r => <span style={{ whiteSpace: 'normal' }}>{r.error_message}</span> },
            ]}
          />
        )}
      </Dialog>

      <Dialog
        open={Boolean(rbBatch)}
        onClose={() => setRbBatch(null)}
        title="Rollback Import Batch"
        sub="Deletes created records for this batch and posts compensating leave reversals. Blocked if a Sealed payroll period follows it."
        footer={
          <>
            <button type="button" className="button" disabled={rbBusy} onClick={() => setRbBatch(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="button danger"
              disabled={rbBusy || rbReason.trim().length < 3}
              onClick={() => void executeRollback()}
            >
              <RotateCcw size={13} /> {rbBusy ? 'Rolling Back…' : 'Confirm Rollback'}
            </button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="alert warn" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} />
            <span>
              Rolling back batch <strong className="mono">{rbBatch?.id.slice(0, 8)}</strong> ({rbBatch?.dataset_type}).
            </span>
          </div>
          <label>
            Mandatory Rollback Reason
            <input
              required
              minLength={3}
              maxLength={500}
              value={rbReason}
              onChange={e => setRbReason(e.target.value)}
              placeholder="Explain why this batch is being rolled back…"
            />
          </label>
          {rbErr && <div className="alert error" role="alert" style={{ margin: 0 }}>{rbErr}</div>}
        </div>
      </Dialog>
    </div>
  );
}
