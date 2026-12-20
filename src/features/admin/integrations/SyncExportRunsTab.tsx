import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { DataGrid, Panel, Pill } from '../../../components/ui';
import { dateTime } from '../../../lib/time';
import type { InboundSyncRun, SealedExportRun } from './types';

interface Props {
  inbound: InboundSyncRun[];
  outbound: SealedExportRun[];
}

export function SyncExportRunsTab({ inbound, outbound }: Props) {
  const [view, setView] = useState<'ALL' | 'INBOUND' | 'OUTBOUND'>('ALL');

  const combined = [
    ...(view !== 'OUTBOUND'
      ? inbound.map(r => ({
          id: `in-${r.id}`,
          direction: 'INBOUND' as const,
          timestamp: r.created_at,
          source: r.source_system,
          dataset: r.dataset_type,
          filename: r.remote_filename || r.source_filename || '—',
          transport: `${r.transport}${r.pgp_encrypted ? ' + PGP' : ''}`,
          status: r.status,
          checksum: r.source_checksum_sha256,
          summary: `${r.created_count} created · ${r.updated_count} updated · ${r.skipped_count} skipped · ${r.dlq_count} DLQ`,
          note: r.audit_note || '',
        }))
      : []),
    ...(view !== 'INBOUND'
      ? outbound.map(r => ({
          id: `out-${r.id}`,
          direction: 'OUTBOUND' as const,
          timestamp: r.exported_at,
          source: r.template_type,
          dataset: `${r.period_key} v${r.snapshot_version}${r.is_retro_delta ? ` (Δ vs v${r.previous_snapshot_version})` : ''}`,
          filename: `${r.template_type}-${r.period_key}`,
          transport: r.delivered_transport,
          status: r.delivery_status,
          checksum: r.checksum_sha256,
          summary: `${r.row_count} row(s)${r.unmapped_warning_count ? ` · ${r.unmapped_warning_count} unmapped warning(s)` : ''}`,
          note: r.is_retro_delta ? 'RETRO_DELTA' : '',
        }))
      : []),
  ].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));

  const statusTone = (s: string) => {
    if (s === 'COMPLETED' || s === 'DELIVERED' || s === 'READY') return 'ok';
    if (s === 'MISSING_FILE' || s === 'COMPLETED_WITH_ERRORS') return 'warn';
    if (s === 'FAILED') return 'bad';
    if (s === 'DUPLICATE_SKIPPED') return 'info';
    return 'neutral';
  };

  return (
    <Panel className="block" title="Inbound Sync & Outbound Export Ledger" sub="Unified immutable audit trail of SFTP/manual HRIS ingests and sealed payroll deliveries.">
      <div className="toolbar">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'INBOUND', 'OUTBOUND'] as const).map(k => (
            <button
              key={k}
              type="button"
              className={`button sm ${view === k ? 'primary' : ''}`}
              onClick={() => setView(k)}
            >
              {k === 'ALL' ? `All Runs (${inbound.length + outbound.length})` : k === 'INBOUND' ? `Inbound Sync (${inbound.length})` : `Sealed Exports (${outbound.length})`}
            </button>
          ))}
        </div>
      </div>

      <DataGrid
        label="Integration sync and export runs"
        rows={combined}
        rowKey={r => r.id}
        empty="No integration sync or sealed export runs recorded yet."
        columns={[
          {
            id: 'dir',
            label: 'Direction',
            render: r => (
              <span className="inline-flex items-center gap-1 text-xs font-medium">
                {r.direction === 'INBOUND'
                  ? <><ArrowDownLeft size={13} className="text-teal-700" /> Inbound</>
                  : <><ArrowUpRight size={13} className="text-slate-700" /> Outbound</>}
              </span>
            ),
          },
          {
            id: 'time',
            label: 'Timestamp',
            render: r => <span className="mono text-xs tabular-nums">{dateTime(r.timestamp)}</span>,
          },
          {
            id: 'feed',
            label: 'Feed & File',
            render: r => (
              <div>
                <div className="font-medium text-xs">{r.source} · <span className="mono">{r.dataset}</span></div>
                <small className="mono text-slate-500">{r.filename}</small>
              </div>
            ),
          },
          {
            id: 'transport',
            label: 'Transport & SHA-256',
            render: r => (
              <div className="text-xs">
                <div>{r.transport}</div>
                <small className="mono text-slate-500">{r.checksum ? `${r.checksum.slice(0, 14)}...` : '—'}</small>
              </div>
            ),
          },
          {
            id: 'counts',
            label: 'Counts',
            render: r => <span className="text-xs tabular-nums">{r.summary}</span>,
          },
          {
            id: 'status',
            label: 'Status',
            render: r => (
              <div className="flex items-center gap-1.5">
                <Pill tone={statusTone(r.status)}>{r.status}</Pill>
                {r.note === 'RETRO_DELTA' && <Pill tone="info">RETRO_DELTA</Pill>}
              </div>
            ),
          },
        ]}
      />
    </Panel>
  );
}
