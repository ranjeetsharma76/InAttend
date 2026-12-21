import { useState } from 'react';
import { BellRing, FileUp, Pencil, Play, Plus, Server } from 'lucide-react';
import { api } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { DataGrid, Panel, Pill } from '../../../components/ui';
import { go } from '../../../lib/router';
import { useApp } from '../../../lib/context';
import { dateTime } from '../../../lib/time';
import { ConnectionEditorModal } from './ConnectionEditorModal';
import type { IntegrationConnection } from './types';
import {ArchiveDialog} from './ArchiveDialog';

interface Props {
  connections: IntegrationConnection[];
  onReload: () => void;
  archiveSupported: boolean;
}

export function ConnectionsTab({ connections, onReload, archiveSupported }: Props) {
  const { can } = useApp();
  const canEdit = can('company.configure');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationConnection | null>(null);
  const [archiveTarget,setArchiveTarget]=useState<IntegrationConnection|null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [checkingMissing, setCheckingMissing] = useState(false);

  async function handleRunSync(conn: IntegrationConnection) {
    if (syncingId) return;
    setSyncingId(conn.id);
    try {
      const idemKey = `sync-${conn.id}-${Date.now()}`;
      const res = await api<{ processedFiles: number; skippedDuplicates: number; message?: string }>(
        `/integrations/connections/${conn.id}/run-sync`,
        { method: 'POST', headers: { 'Idempotency-Key': idemKey }, body: JSON.stringify({ auditNote: `Manual UI sync (${conn.name})` }) }
      );
      notifyToast(res.message || `Synced ${res.processedFiles} file(s), ${res.skippedDuplicates} duplicate(s) skipped.`, 'ok');
      onReload();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setSyncingId(null);
    }
  }

  async function handleCheckMissing() {
    setCheckingMissing(true);
    try {
      const res = await api<{ alerts: { name: string; overdueMinutes: number }[] }>('/integrations/connections/check-missing', { method: 'POST' });
      notifyToast(
        res.alerts.length
          ? `Flagged ${res.alerts.length} overdue SFTP connection(s).`
          : 'All enabled inbound SFTP connections are within expected schedule windows.',
        res.alerts.length ? 'warn' : 'ok'
      );
      onReload();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setCheckingMissing(false);
    }
  }

  return (
    <div className="space-y-4">
      <Panel
        className="block"
        title="SFTP Endpoints & Manual Pilot Fallback"
        sub="Automate inbound HRIS master & outbound sealed payroll feeds, or use Manual Pilot Upload prior to SFTP cutover."
      >
        <div className="toolbar integration-actions-row">
            {canEdit && (
              <button type="button" className="button primary whitespace-nowrap shrink-0" onClick={() => { setEditing(null); setModalOpen(true); }}>
                <Plus size={14} /> New SFTP Connection
              </button>
            )}
            <button type="button" className="button whitespace-nowrap shrink-0" disabled={checkingMissing} onClick={handleCheckMissing}>
              <BellRing size={14} /> {checkingMissing ? 'Checking...' : 'Run Missing-File Check'}
            </button>
          <button type="button" className="button whitespace-nowrap shrink-0" onClick={() => go('hr', 'imports')}>
            <FileUp size={14} /> Manual Pilot CSV Upload
          </button>
        </div>
        <p className="integration-helper">New connections belong to the current company. Organization-wide changes are currently unavailable.{!archiveSupported && ' Archiving is unavailable for this database.'}</p>
        <p className="integration-helper">Manual Pilot CSV Upload opens Bulk CSV Import, where you can preview and map a file before committing it. Use it to test a feed before enabling SFTP.</p>

        <DataGrid
          label="Integration connections"
          rows={connections}
          rowKey={r => r.id}
          empty="No SFTP connections configured yet. Add an endpoint or use Manual Pilot CSV Upload."
          columns={[
            {
              id: 'name',
              label: 'Connection',
              render: r => (
                <div>
                  <strong className="flex items-center gap-1.5"><Server size={13} className="text-teal-700 shrink-0" /> {r.name}</strong>
                  <small className="text-slate-500">{r.externalSource} · <strong>{r.direction}</strong> · {r.transport} · {r.companyId ? 'Company' : 'Organization'}</small>
                </div>
              ),
            },
            {
              id: 'endpoint',
              label: 'Host & Security',
              render: r => (
                <div className="text-xs">
                  <div className="mono">{r.host ? `${r.host}:${r.port}` : 'Manual Fallback'}</div>
                  <small className="text-slate-500">
                    {r.authMethod} · {r.hasSecret ? 'Secret Configured' : 'No Secret'}
                    {r.pgpEnabled ? ' · PGP Active' : ''}
                  </small>
                </div>
              ),
            },
            {
              id: 'schedule',
              label: 'Last Success & Window',
              render: r => (
                <div className="text-xs tabular-nums">
                  <div>{r.lastSuccessAt ? dateTime(r.lastSuccessAt) : 'Never synced'}</div>
                  <small className="text-slate-500">Alert after {r.expectedIntervalMinutes}m{r.requireReadyMarker ? ' · .ready gate' : ''}</small>
                </div>
              ),
            },
            {
              id: 'status',
              label: 'Status',
              render: r => (
                <div className="flex items-center gap-1.5">
                  <Pill tone={r.isEnabled ? 'ok' : 'neutral'}>{r.archivedAt ? 'Archived' : r.isEnabled ? 'Enabled' : 'Paused'}</Pill>
                  {r.lastMissingAlertAt && (!r.lastSuccessAt || r.lastMissingAlertAt >= r.lastSuccessAt) && (
                    <Pill tone="warn">Missing File</Pill>
                  )}
                </div>
              ),
            },
            {
              id: 'actions',
              label: 'Actions',
              exportExclude: true,
              render: r => (
                <div className="flex items-center gap-1.5">
                  {r.transport === 'SFTP' && r.direction !== 'OUTBOUND' && (
                    <button type="button" className="button sm primary whitespace-nowrap shrink-0" disabled={!r.isEnabled || syncingId === r.id} onClick={() => void handleRunSync(r)}>
                      <Play size={12} /> {syncingId === r.id ? 'Syncing...' : 'Run Sync Now'}
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <button type="button" className="button sm" disabled={!r.companyId||!!r.archivedAt} onClick={() => { setEditing(r); setModalOpen(true); }} title={r.companyId ? 'Edit' : 'Organization-wide changes are unavailable.'}><Pencil size={12} /></button>
                      {archiveSupported&&r.companyId&&<button type="button" className="button sm" onClick={()=>setArchiveTarget(r)}>{r.archivedAt?'Restore':'Archive'}</button>}
                    </>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Panel>

      <ArchiveDialog target={archiveTarget} base="/integrations/connections" onClose={()=>setArchiveTarget(null)} onSaved={()=>{setArchiveTarget(null);onReload()}} />

      <ConnectionEditorModal
        open={modalOpen}
        connection={editing}
        onClose={() => setModalOpen(false)}
        onSaved={() => { setModalOpen(false); onReload(); }}
      />
    </div>
  );
}
