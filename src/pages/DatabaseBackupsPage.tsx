import { useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  ListChecks,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { api, storedCompany } from '../api';
import { loadHealth } from '../dashboards/AdminDashboards';
import { notifyToast } from '../components/Toast';
import { Dialog, ErrorState, Kpis, Loading, PageHeader, Panel, Pill, useData } from '../components/ui';
import { useApp } from '../lib/context';
import { dateTime } from '../lib/time';
import { triggerBlobDownload } from '../lib/zipBuilder';

type TabId = 'overview' | 'backups' | 'migrations';

type DiagResult = {
  ok: boolean;
  provider: string;
  latencyMs: number;
  schemaVersion: number | null;
  migrationCount: number | null;
  checkedAt: string;
};

export function DatabaseBackupsPage() {
  const { can } = useApp();
  const h = useData(loadHealth, []);
  const d = h.data;
  const det = d?.databaseDetails;
  const bk = det?.mssqlBackup;
  const sqlServer = d?.database.provider === 'mssql';

  const [tab, setTab] = useState<TabId>('overview');
  const [testing, setTesting] = useState(false);
  const [diag, setDiag] = useState<DiagResult | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [schedOpen, setSchedOpen] = useState(false);
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedCadence, setSchedCadence] = useState<'off' | 'daily' | 'weekly'>('daily');
  const [schedRetention, setSchedRetention] = useState(30);
  const [schedEmail, setSchedEmail] = useState('');
  const [migFilter, setMigFilter] = useState('');

  const filteredMigrations = useMemo(() => {
    const list = [...(d?.database.migrations || [])].sort((a, b) => b.version - a.version);
    const q = migFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter(m => String(m.version).includes(q) || m.name.toLowerCase().includes(q));
  }, [d?.database.migrations, migFilter]);

  async function runDiagnostics() {
    setTesting(true);
    try {
      const res = await api<DiagResult>('/system/database/test', { method: 'POST' });
      setDiag(res);
      notifyToast(`Connection healthy (${res.latencyMs} ms)`);
    } catch (err) {
      notifyToast((err as Error)?.message || 'Connection test failed', 'bad');
    } finally {
      setTesting(false);
    }
  }

  async function downloadDbBackup() {
    setBackingUp(true);
    try {
      const cid = storedCompany();
      const res = await fetch('/api/system/maintenance/backup', {
        credentials: 'same-origin',
        headers: cid ? { 'X-Company-Id': cid } : {},
      });
      if (!res.ok) throw new Error('Database backup failed.');
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename="([^"]+)"/);
      triggerBlobDownload(blob, m?.[1] || `inattend-backup-${new Date().toISOString().slice(0, 10)}.db`);
      notifyToast('Database backup downloaded');
      h.reload();
    } catch (err) {
      notifyToast((err as Error)?.message || 'Failed to create backup', 'bad');
    } finally {
      setBackingUp(false);
    }
  }

  async function verifyRestore() {
    setVerifying(true);
    try {
      const res = await api<{ ok: boolean; tableCount?: number; message?: string }>(
        '/system/maintenance/verify-restore',
        { method: 'POST' }
      );
      notifyToast(res.message || `Integrity verified (${res.tableCount || 0} tables checked)`);
      h.reload();
    } catch (err) {
      notifyToast((err as Error)?.message || 'Restore verification failed', 'bad');
    } finally {
      setVerifying(false);
    }
  }

  async function downloadCompanyJson() {
    setExportingJson(true);
    try {
      const cid = storedCompany();
      const res = await fetch('/api/system/maintenance/export-json', {
        credentials: 'same-origin',
        headers: cid ? { 'X-Company-Id': cid } : {},
      });
      if (!res.ok) throw new Error('JSON export failed.');
      const blob = await res.blob();
      const sha = res.headers.get('X-Backup-SHA256') || '';
      triggerBlobDownload(blob, `inattend-export-${new Date().toISOString().slice(0, 10)}.json`);
      notifyToast(`Company data exported${sha ? ` (${sha.slice(0, 8)}…)` : ''}`);
    } catch (err) {
      notifyToast((err as Error)?.message || 'Export failed', 'bad');
    } finally {
      setExportingJson(false);
    }
  }

  function openScheduleDialog() {
    setSchedCadence(
      d?.backup.configured ? ((d.backup.cadence as 'off' | 'daily' | 'weekly') || 'daily') : 'daily'
    );
    setSchedRetention(d?.backup.retentionDays || 30);
    setSchedEmail(d?.backup.notifyEmail || '');
    setSchedOpen(true);
  }

  async function saveSchedule(e: FormEvent) {
    e.preventDefault();
    setSchedSaving(true);
    try {
      const enabled = schedCadence !== 'off';
      await api('/system/maintenance/backup-schedule', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          cadence: enabled ? schedCadence : 'daily',
          retentionDays: Number(schedRetention || 30),
          notifyEmail: schedEmail.trim() || null,
        }),
      });
      setSchedOpen(false);
      notifyToast(enabled ? `Backup schedule saved (${schedCadence}, ${schedRetention}d)` : 'Backup schedule disabled');
      h.reload();
    } catch (err) {
      notifyToast((err as Error)?.message || 'Failed to save schedule', 'bad');
    } finally {
      setSchedSaving(false);
    }
  }

  return (
    <div className="stack">
      <PageHeader
        title="Database & Backups"
        sub="Check your database, manage backups, and view schema history."
        actions={
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="button sm" disabled={testing} onClick={() => void runDiagnostics()}>
              <Activity size={13} />
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
            <button type="button" className="button sm" onClick={h.reload}>
              <RefreshCw size={13} />
              Refresh
            </button>
          </div>
        }
      />

      {h.error ? (
        <Panel>
          <ErrorState error={h.error} retry={h.reload} />
        </Panel>
      ) : h.loading || !d ? (
        <Panel>
          <Loading rows={5} />
        </Panel>
      ) : (
        <>
          <Kpis
            label="Database status"
            items={[
              {
                label: 'Engine',
                value: (det?.provider || d.database.provider).toUpperCase(),
                tone: d.database.reachable ? 'ok' : 'bad',
                sub: `${diag?.latencyMs ?? d.database.latencyMs} ms latency`,
              },
              {
                label: 'Schema version',
                value: d.database.schemaVersion ? `v${d.database.schemaVersion}` : '—',
                tone: 'violet',
                sub: `${d.database.migrations.length} migrations applied`,
              },
              {
                label: 'Isolation mode',
                value: det?.identities?.singleLogin ? 'Application scoped' : det?.trustedTenantRouting ? 'Trusted Routing' : 'Standard',
                tone: det?.trustedTenantRouting ? 'ok' : 'info',
                sub: `Visible RLS policies: ${det?.rlsPolicies ?? 'Unknown'}`,
              },
              {
                label: 'Backup status',
                value: sqlServer ? (bk?.lastFullBackupAt ? 'Full backup recorded' : 'Check SQL Server') : d.backup.lastBackupAt ? 'Recorded' : d.backup.configured ? 'Scheduled' : 'Pending',
                tone: sqlServer ? 'info' : d.backup.lastBackupAt ? 'ok' : 'warn',
                sub: sqlServer && !bk?.lastFullBackupAt ? 'Check backup history in SQL Server' : bk?.lastFullBackupAt
                  ? dateTime(bk.lastFullBackupAt)
                  : d.backup.lastBackupAt
                    ? dateTime(d.backup.lastBackupAt)
                    : 'Configure schedule',
              },
            ]}
          />

          <div className="tabs" role="tablist" aria-label="Database management sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'overview'}
              className={tab === 'overview' ? 'on' : ''}
              onClick={() => setTab('overview')}
            >
              <Database size={14} /> Overview &amp; Diagnostics
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'backups'}
              className={tab === 'backups' ? 'on' : ''}
              onClick={() => setTab('backups')}
            >
              <HardDrive size={14} /> Backups &amp; Recovery
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'migrations'}
              className={tab === 'migrations' ? 'on' : ''}
              onClick={() => setTab('migrations')}
            >
              <ListChecks size={14} /> Migration Ledger ({d.database.migrations.length})
            </button>
          </div>

          {tab === 'overview' && (
            <div className="stack">
              {diag && (
                <div className="info-strip ok" role="status">
                  <CheckCircle2 size={15} />
                  <span>
                    Live diagnostic passed at <strong>{dateTime(diag.checkedAt)}</strong> — {diag.provider.toUpperCase()} responded in{' '}
                    <strong>{diag.latencyMs} ms</strong> ({diag.migrationCount ?? d.database.migrations.length} migrations verified).
                  </span>
                </div>
              )}
              <div className="health">
                <Panel>
                  <h3>
                    <span>
                      <Database size={14} /> Connection &amp; Engine
                    </span>
                    <Pill tone={d.database.reachable ? 'ok' : 'bad'}>
                      {d.database.reachable ? 'Healthy' : 'Unreachable'}
                    </Pill>
                  </h3>
                  <dl className="kv">
                    <dt>Engine</dt>
                    <dd className="mono">{det?.provider || d.database.provider}</dd>
                    <dt>Database</dt>
                    <dd className="mono">{det?.databaseName || '—'}</dd>
                    {det?.server && (
                      <>
                        <dt>Host &amp; port</dt>
                        <dd className="mono">
                          {det.server}
                          {det.port ? `:${det.port}` : ''}
                        </dd>
                      </>
                    )}
                    {det?.encrypt !== null && det?.encrypt !== undefined && (
                      <>
                        <dt>Transport security</dt>
                        <dd>
                          <Pill tone={det.encrypt && !det.trustServerCertificate ? 'ok' : 'warn'}>
                            {det.encrypt
                              ? det.trustServerCertificate
                                ? 'TLS (dev cert trusted)'
                                : 'TLS (CA verified)'
                              : 'Unencrypted'}
                          </Pill>
                        </dd>
                      </>
                    )}
                    {det?.recoveryModel && (
                      <>
                        <dt>Recovery model</dt>
                        <dd className="mono">{det.recoveryModel}</dd>
                      </>
                    )}
                    <dt>Setup lifecycle</dt>
                    <dd>{det?.lifecycle?.locked ? 'Locked (completed)' : det?.lifecycle?.state || '—'}</dd>
                  </dl>
                </Panel>

                <Panel>
                  <h3>
                    <span>
                      <ShieldCheck size={14} /> Database Access
                    </span>
                    <Pill tone="info">
                      {det?.identities?.singleLogin ? 'One SQL login' : det?.trustedTenantRouting ? 'Company routing configured' : 'Standard'}
                    </Pill>
                  </h3>
                  {det?.identities ? (
                    <>
                      <p>{det.identities.singleLogin ? 'InAttend checks company access for each user. All companies use one application login to SQL Server.' : 'Database connections are configured during setup. No separate sign-in is needed for employees.'}</p>
                      <details>
                        <summary>Technical connection details</summary>
                        <dl className="kv">
                          {!det.identities.singleLogin && <><dt>Bootstrap identity</dt><dd className="mono">{det.identities.bootstrapLogin || '—'}</dd></>}
                          <dt>Runtime identity</dt><dd className="mono">{det.identities.runtimeLogin || '—'}</dd>
                          {!det.identities.singleLogin && <><dt>Company identity</dt><dd className="mono">{det.identities.companyLogins.length ? det.identities.companyLogins.map(x => x.login).join(', ') : '—'}</dd></>}
                        </dl>
                      </details>
                    </>
                  ) : (
                    <dl className="kv">
                      <dt>Journal mode</dt>
                      <dd className="mono">{d.database.walMode ? 'WAL' : 'Standard'}</dd>
                      <dt>Isolation</dt>
                      <dd>Company-scoped application layer</dd>
                    </dl>
                  )}
                </Panel>
              </div>
            </div>
          )}

          {tab === 'backups' && (
            <div className="stack">
              <Panel
                title="Backup Policy & Actions"
                sub={sqlServer ? 'Manage schedules in SQL Server Agent. Verify recovery by restoring a full backup and transaction log to an isolated database.' : 'Configure automated backup schedules, verify database integrity, or export a checksummed snapshot.'}
                actions={
                  can('access.admins') ? (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {!sqlServer && <>
                      <button type="button" className="button sm" onClick={openScheduleDialog}>
                        <CalendarDays size={13} /> Configure Schedule
                      </button>
                      <button type="button" className="button sm" disabled={verifying} onClick={() => void verifyRestore()}>
                        <ShieldCheck size={13} /> {verifying ? 'Verifying…' : 'Verify Integrity'}
                      </button>
                      </>}
                      <button type="button" className="button sm" disabled={exportingJson} onClick={() => void downloadCompanyJson()}>
                        <FileSpreadsheet size={13} /> {exportingJson ? 'Exporting…' : 'Export JSON'}
                      </button>
                      {d.backup.supported && (
                        <button type="button" className="button sm primary" disabled={backingUp} onClick={() => void downloadDbBackup()}>
                          <Download size={13} /> {backingUp ? 'Creating…' : 'Download Backup'}
                        </button>
                      )}
                    </div>
                  ) : undefined
                }
              >
                <div className="panel-body">
                  <dl className="kv">
                    <dt>Schedule policy</dt>
                    <dd>
                      {sqlServer ? 'Managed outside InAttend' : <Pill tone={d.backup.configured ? 'ok' : 'warn'}>
                        {d.backup.configured ? `${d.backup.cadence || 'daily'} · ${d.backup.retentionDays || 30}d retention` : 'Not scheduled'}
                      </Pill>}
                    </dd>
                    <dt>Last full backup</dt>
                    <dd>
                      {bk?.lastFullBackupAt
                        ? `${dateTime(bk.lastFullBackupAt)}${bk.lastBackupSizeMb ? ` (${bk.lastBackupSizeMb} MB)` : ''}`
                        : sqlServer ? (bk?.accessible ? 'No record found' : 'Backup history unavailable to this connection') : d.backup.lastBackupAt
                          ? dateTime(d.backup.lastBackupAt)
                          : 'No backup recorded yet'}
                    </dd>
                    {det?.provider === 'mssql' && (
                      <>
                        <dt>Last transaction log</dt>
                        <dd>{bk?.lastLogBackupAt ? dateTime(bk.lastLogBackupAt) : '—'}</dd>
                      </>
                    )}
                    <dt>{sqlServer ? 'Restore verification' : 'Last integrity check'}</dt>
                    <dd>
                      {sqlServer ? (bk?.verifyCommand ? <code>{bk.verifyCommand} -WithAllLogs</code> : 'Check external recovery records') : d.backup.lastVerifiedRestore
                        ? `${dateTime(d.backup.lastVerifiedRestore)}${d.backup.lastChecksum ? ` · SHA ${d.backup.lastChecksum.slice(0, 12)}…` : ''}`
                        : 'Not verified yet'}
                    </dd>
                  </dl>
                </div>
              </Panel>
            </div>
          )}

          {tab === 'migrations' && (
            <Panel
              title="Schema Migration Ledger"
              sub={`Current version v${d.database.schemaVersion ?? '—'} · Migration 0068 remains intentionally deferred.`}
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <Search size={14} className="muted" />
                  <input
                    value={migFilter}
                    onChange={e => setMigFilter(e.target.value)}
                    placeholder="Filter version or name…"
                    aria-label="Filter migrations"
                    style={{ height: 32, minWidth: 200 }}
                  />
                </div>
              }
            >
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 90 }}>Version</th>
                      <th>Name</th>
                      <th style={{ width: 200 }}>Applied At</th>
                      <th style={{ width: 100 }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMigrations.map(m => (
                      <tr key={m.version}>
                        <td className="mono">#{String(m.version).padStart(4, '0')}</td>
                        <td className="mono">{m.name}</td>
                        <td>{dateTime(m.applied_at)}</td>
                        <td>
                          <Pill tone="ok">Applied</Pill>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}

      <Dialog
        open={schedOpen}
        onClose={() => setSchedOpen(false)}
        title="Configure Backup Schedule"
        sub="Set automated backup cadence, retention window, and administrator alert email."
      >
        <form onSubmit={saveSchedule} className="stack">
          <label>
            Backup Cadence
            <select
              value={schedCadence}
              onChange={e => setSchedCadence(e.target.value as 'off' | 'daily' | 'weekly')}
            >
              <option value="off">Off (manual only)</option>
              <option value="daily">Daily snapshot</option>
              <option value="weekly">Weekly snapshot</option>
            </select>
          </label>
          <label>
            Retention Days
            <input
              type="number"
              min={7}
              max={365}
              value={schedRetention}
              onChange={e => setSchedRetention(Number(e.target.value || 30))}
            />
          </label>
          <label>
            Notification Email (optional)
            <input
              type="email"
              value={schedEmail}
              onChange={e => setSchedEmail(e.target.value)}
              placeholder="ops@company.com"
            />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="button" onClick={() => setSchedOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="button primary" disabled={schedSaving}>
              {schedSaving ? 'Saving…' : 'Save Schedule'}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
export default DatabaseBackupsPage;
