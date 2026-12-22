import { Database, HardDrive, RefreshCw, ShieldCheck } from 'lucide-react';
import { loadHealth } from '../dashboards/AdminDashboards';
import { ErrorState, Kpis, Loading, PageHeader, Panel, Pill, useData } from '../components/ui';
import { dateTime } from '../lib/time';
import { notifyToast } from '../components/Toast';

export function DatabaseBackupsPage() {
  const h = useData(loadHealth, []);
  const d = h.data;
  const det = d?.databaseDetails;
  const bk = det?.mssqlBackup;

  const copyCmd = (label: string, cmd: string) => {
    navigator.clipboard
      ?.writeText(cmd)
      .then(() => notifyToast(`${label} copied`))
      .catch(() => notifyToast('Copy failed — select and copy manually'));
  };

  return (
    <div className="stack">
      <PageHeader
        title="Database & Backups"
        sub="Active database engine, restricted SQL identities, lifecycle lock, and backup/recovery status."
        actions={
          <button type="button" className="button sm" onClick={h.reload}>
            <RefreshCw size={13} />
            Refresh
          </button>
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
            label="Database summary"
            items={[
              {
                label: 'Engine',
                value: det?.provider || d.database.provider,
                tone: d.database.reachable ? 'ok' : 'bad',
                sub: `${d.database.latencyMs} ms latency`,
              },
              {
                label: 'Schema version',
                value: d.database.schemaVersion ? `v${d.database.schemaVersion}` : '—',
                tone: 'violet',
                sub: `${d.database.migrations.length} migrations applied`,
              },
              {
                label: 'RLS policies',
                value: det?.rlsPolicies ?? '—',
                tone: 'info',
                sub: det?.trustedTenantRouting ? 'Trusted routing active' : 'Standard mode',
              },
              {
                label: 'Setup lock',
                value: det?.lifecycle?.locked ? 'Locked' : det?.lifecycle?.state || '—',
                tone: det?.lifecycle?.locked ? 'ok' : 'warn',
                sub: det?.lifecycle?.completedAt ? dateTime(det.lifecycle.completedAt) : 'External lifecycle file',
              },
            ]}
          />

          <div className="health">
            <Panel>
              <h3>
                <span>
                  <Database size={14} /> Connection &amp; engine
                </span>
                <Pill tone={d.database.reachable ? 'ok' : 'bad'}>
                  {d.database.reachable ? 'Connected' : 'Error'}
                </Pill>
              </h3>
              <dl className="kv">
                <dt>Provider</dt>
                <dd className="mono">{det?.provider || d.database.provider}</dd>
                <dt>Database name</dt>
                <dd className="mono">{det?.databaseName || '—'}</dd>
                {det?.server && (
                  <>
                    <dt>Server / port</dt>
                    <dd className="mono">
                      {det.server}
                      {det.port ? `:${det.port}` : ''}
                    </dd>
                  </>
                )}
                {det?.encrypt !== null && det?.encrypt !== undefined && (
                  <>
                    <dt>TLS mode</dt>
                    <dd>
                      {det.encrypt
                        ? det.trustServerCertificate
                          ? 'Encrypted (trust cert · dev only)'
                          : 'Encrypted (CA verified)'
                        : 'Disabled'}
                    </dd>
                  </>
                )}
                {det?.recoveryModel && (
                  <>
                    <dt>Recovery model</dt>
                    <dd className="mono">{det.recoveryModel}</dd>
                  </>
                )}
                <dt>Latency</dt>
                <dd className="mono">{d.database.latencyMs} ms</dd>
              </dl>
            </Panel>

            <Panel>
              <h3>
                <span>
                  <ShieldCheck size={14} /> Restricted SQL identities
                </span>
                <Pill tone={det?.trustedTenantRouting ? 'ok' : 'warn'}>
                  {det?.trustedTenantRouting ? 'Trusted routing' : 'Single identity'}
                </Pill>
              </h3>
              {det?.identities ? (
                <dl className="kv">
                  <dt>Bootstrap login</dt>
                  <dd className="mono">{det.identities.bootstrapLogin || '—'}</dd>
                  <dt>Runtime login</dt>
                  <dd className="mono">{det.identities.runtimeLogin || '—'}</dd>
                  <dt>Company login(s)</dt>
                  <dd className="mono">
                    {det.identities.companyLogins.length
                      ? det.identities.companyLogins.map((x: { companyId: string; login: string }) => x.login).join(', ')
                      : '—'}
                  </dd>
                  <dt>Least privilege</dt>
                  <dd>No db_owner, DDL, or legacy cleanup procs</dd>
                  <dt>Passwords</dt>
                  <dd>
                    Auto-managed in <code>.env.mssql</code>
                  </dd>
                </dl>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Separate SQL identities apply to SQL Server deployments.
                </p>
              )}
            </Panel>

            <Panel>
              <h3>
                <span>
                  <HardDrive size={14} /> Backup &amp; recovery
                </span>
                <Pill tone={bk?.lastFullBackupAt || d.backup.lastBackupAt ? 'ok' : 'warn'}>
                  {bk?.lastFullBackupAt || d.backup.lastBackupAt ? 'Recorded' : 'Action needed'}
                </Pill>
              </h3>
              {bk ? (
                <>
                  <dl className="kv">
                    <dt>Last full backup</dt>
                    <dd>
                      {bk.lastFullBackupAt
                        ? `${dateTime(bk.lastFullBackupAt)}${bk.lastBackupSizeMb ? ` (${bk.lastBackupSizeMb} MB)` : ''}`
                        : bk.accessible
                          ? 'None recorded yet'
                          : 'Restricted (msdb)'}
                    </dd>
                    <dt>Last log backup</dt>
                    <dd>{bk.lastLogBackupAt ? dateTime(bk.lastLogBackupAt) : '—'}</dd>
                    <dt>Backup command</dt>
                    <dd className="mono" style={{ fontSize: 11 }}>
                      {bk.backupCommand}
                    </dd>
                    <dt>Restore check</dt>
                    <dd className="mono" style={{ fontSize: 11 }}>
                      {bk.verifyCommand}
                    </dd>
                  </dl>
                  <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="button sm" onClick={() => copyCmd('Backup command', bk.backupCommand)}>
                      Copy backup cmd
                    </button>
                    <button type="button" className="button sm" onClick={() => copyCmd('Restore check command', bk.verifyCommand)}>
                      Copy restore check
                    </button>
                  </div>
                </>
              ) : (
                <dl className="kv">
                  <dt>Backup schedule</dt>
                  <dd>
                    {d.backup.configured
                      ? `${d.backup.cadence || 'daily'} · ${d.backup.retentionDays || 30}d retention`
                      : 'Not scheduled'}
                  </dd>
                  <dt>Last backup</dt>
                  <dd>{d.backup.lastBackupAt ? dateTime(d.backup.lastBackupAt) : 'None recorded'}</dd>
                  <dt>Verified restore</dt>
                  <dd>{d.backup.lastVerifiedRestore ? dateTime(d.backup.lastVerifiedRestore) : 'Not verified yet'}</dd>
                </dl>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
export default DatabaseBackupsPage;
