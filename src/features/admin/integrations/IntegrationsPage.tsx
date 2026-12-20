import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Cable, CheckCircle2, FileKey2, RefreshCw, Send } from 'lucide-react';
import { api } from '../../../api';
import { ErrorBoundary } from '../../../components/ErrorBoundary';
import { Kpis, Loading, PageHeader, Tabs } from '../../../components/ui';
import { useApp } from '../../../lib/context';
import { go } from '../../../lib/router';
import { CodeMappingsTab } from './CodeMappingsTab';
import { ConnectionsTab } from './ConnectionsTab';
import { DlqQuarantineTab } from './DlqQuarantineTab';
import { SealedExportsPanel } from './SealedExportsPanel';
import { SyncExportRunsTab } from './SyncExportRunsTab';
import type { CodeMapping, DlqItem, InboundSyncRun, IntegrationConnection, SealedExportRun, UnmappedCandidate } from './types';

type TabId = 'connections' | 'mappings' | 'runs' | 'dlq' | 'exports';

export function IntegrationsPage() {
  const { moduleOn, can } = useApp();
  const hrisOn = moduleOn('hris_sync');
  const connectorOn = moduleOn('payroll_connector');
  const exportOn = connectorOn && moduleOn('period_close');
  const canConnections = can('company.configure') || can('system.read');
  const canMappings = can('company.configure') || can('people.write') || can('payroll.prepare');
  const canDlq = can('company.configure') || can('people.write') || can('attendance.write');
  const canExport = can('payroll.read') || can('payroll.prepare') || can('payroll.close') || can('company.configure');

  const [tab, setTab] = useState<TabId>(hrisOn ? 'connections' : 'mappings');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connections, setConnections] = useState<IntegrationConnection[]>([]);
  const [mappings, setMappings] = useState<CodeMapping[]>([]);
  const [unmapped, setUnmapped] = useState<UnmappedCandidate[]>([]);
  const [inbound, setInbound] = useState<InboundSyncRun[]>([]);
  const [outbound, setOutbound] = useState<SealedExportRun[]>([]);
  const [dlq, setDlq] = useState<DlqItem[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cRes, mRes, uRes, rRes, dRes] = await Promise.all([
        hrisOn && canConnections ? api<{ connections: IntegrationConnection[] }>('/integrations/connections') : Promise.resolve({ connections: [] }),
        (hrisOn || connectorOn) && canMappings ? api<{ mappings: CodeMapping[] }>('/integrations/code-mappings') : Promise.resolve({ mappings: [] }),
        (hrisOn || connectorOn) && canMappings ? api<{ unmapped: UnmappedCandidate[] }>('/integrations/code-mappings/unmapped') : Promise.resolve({ unmapped: [] }),
        hrisOn && canConnections ? api<{ inbound: InboundSyncRun[]; outbound: SealedExportRun[] }>('/integrations/runs') : Promise.resolve({ inbound: [], outbound: [] }),
        hrisOn && canDlq ? api<{ items: DlqItem[] }>('/integrations/dlq?status=ALL') : Promise.resolve({ items: [] }),
      ]);
      setConnections(cRes.connections || []);
      setMappings(mRes.mappings || []);
      setUnmapped(uRes.unmapped || []);
      setInbound(rRes.inbound || []);
      setOutbound(rRes.outbound || []);
      setDlq(dRes.items || []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [hrisOn, connectorOn, canConnections, canMappings, canDlq]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openDlqCount = dlq.filter(d => !d.resolved).length;
  const activeConns = connections.filter(c => c.isEnabled).length;

  return (
    <ErrorBoundary>
      <div className="w-full px-6 space-y-5">
        <PageHeader
          title="Enterprise Integrations & SFTP"
          tag="Enterprise Edge"
          sub="Automated SFTP/PGP HRIS feeds, external code crosswalks, dead-letter quarantine retries, and sealed outbound payroll exports."
          actions={
            <button type="button" className="button whitespace-nowrap shrink-0" onClick={() => void loadAll()}>
              <RefreshCw size={14} /> Refresh
            </button>
          }
        />

        <Kpis
          items={[
            ...(hrisOn && canConnections ? [{ label: 'Active SFTP Endpoints', value: activeConns, sub: `${connections.length} total configured`, tone: 'info' as const, icon: Cable }] : []),
            ...((hrisOn || connectorOn) && canMappings ? [{ label: 'External Code Mappings', value: mappings.length, sub: `${unmapped.length} unmapped candidate(s)`, tone: unmapped.length ? 'warn' as const : 'ok' as const, icon: FileKey2 }] : []),
            ...(hrisOn && canDlq ? [{ label: 'Open DLQ Items', value: openDlqCount, sub: `${dlq.length} total quarantine log`, tone: openDlqCount ? 'bad' as const : 'ok' as const, icon: AlertTriangle }] : []),
            ...(hrisOn && canConnections ? [{ label: 'Sync & Export Runs', value: inbound.length + outbound.length, sub: `${outbound.length} sealed export(s)`, tone: 'accent' as const, icon: exportOn ? Send : CheckCircle2 }] : []),
          ]}
        />

        <Tabs
          label="Enterprise integration sections"
          value={tab}
          onChange={v => setTab(v as TabId)}
          items={[
            { id: 'connections', label: `Connections & Schedule${hrisOn && canConnections ? ` (${connections.length})` : ''}` },
            { id: 'mappings', label: `Code Mappings (${mappings.length})` },
            { id: 'runs', label: `Sync & Export Runs${hrisOn && canConnections ? ` (${inbound.length + outbound.length})` : ''}` },
            { id: 'dlq', label: `DLQ Quarantine${hrisOn && canDlq ? ` (${openDlqCount})` : ''}` },
            ...(exportOn ? [{ id: 'exports', label: 'Sealed Outbound Exports' }] : []),
          ]}
        />

        {error && <div className="alert error" role="alert">{error}</div>}
        {loading ? (
          <Loading />
        ) : (
          <>
            {['connections','runs','dlq'].includes(tab) && !hrisOn && <div className="alert warn" role="status">HRIS Sync is disabled or not entitled. {can('company.configure') || can('system.read') ? <button type="button" className="link" onClick={() => go('system','modules')}>Open Application Modules</button> : 'Contact a System Administrator.'}</div>}
            {tab === 'connections' && hrisOn && (canConnections ? <ConnectionsTab connections={connections} onReload={() => void loadAll()} /> : <div className="alert warn">System administration permission is required.</div>)}
            {tab === 'mappings' && (canMappings && (hrisOn || connectorOn) ? <CodeMappingsTab mappings={mappings} unmapped={unmapped} onReload={() => void loadAll()} /> : <div className="alert warn">Code mappings require integration entitlement and configuration permission.</div>)}
            {tab === 'runs' && hrisOn && (canConnections ? <SyncExportRunsTab inbound={inbound} outbound={outbound} /> : <div className="alert warn">System administration permission is required.</div>)}
            {tab === 'dlq' && hrisOn && (canDlq ? <DlqQuarantineTab items={dlq} onReload={() => void loadAll()} /> : <div className="alert warn">Attendance, people or configuration permission is required.</div>)}
            {tab === 'exports' && exportOn && (canExport ? <SealedExportsPanel connections={connections} onExported={() => void loadAll()} /> : <div className="alert warn">Payroll or configuration permission is required.</div>)}
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
