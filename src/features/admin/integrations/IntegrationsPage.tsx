import { useCallback, useEffect, useRef, useState } from 'react';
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
  const { moduleOn, can, companyId } = useApp();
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
  const overviewRequest = useRef(0);
  const [connections, setConnections] = useState<IntegrationConnection[]>([]);
  const [mappings, setMappings] = useState<CodeMapping[]>([]);
  const [connectionArchiveSupported,setConnectionArchiveSupported]=useState(false);
  const [mappingArchiveSupported,setMappingArchiveSupported]=useState(false);
  const [mappingTotal,setMappingTotal]=useState(0);
  const [mappingPage,setMappingPage]=useState(1);
  const [mappingSearch,setMappingSearch]=useState('');
  const [debouncedSearch,setDebouncedSearch]=useState('');
  const [mappingSource,setMappingSource]=useState('');
  const [mappingCategory,setMappingCategory]=useState('');
  const [mappingLoading,setMappingLoading]=useState(false);
  const [mappingError,setMappingError]=useState('');
  const mappingRequest=useRef(0);
  const [unmapped, setUnmapped] = useState<UnmappedCandidate[]>([]);
  const [unmappedError, setUnmappedError] = useState('');
  const unmappedRequest = useRef(0);
  const [inbound, setInbound] = useState<InboundSyncRun[]>([]);
  const [outbound, setOutbound] = useState<SealedExportRun[]>([]);
  const [dlq, setDlq] = useState<DlqItem[]>([]);

  useEffect(()=>{
    overviewRequest.current++;mappingRequest.current++;unmappedRequest.current++;
    setConnections([]);setConnectionArchiveSupported(false);setMappings([]);setMappingTotal(0);
    setMappingArchiveSupported(false);setUnmapped([]);setInbound([]);setOutbound([]);setDlq([]);
    setError('');setMappingError('');setUnmappedError('');setMappingPage(1);
  },[companyId]);

  const loadAll = useCallback(async () => {
    const request = ++overviewRequest.current;
    setLoading(true);
    setError('');
      const [cRes, rRes, dRes] = await Promise.allSettled([
        hrisOn && canConnections ? api<{ connections: IntegrationConnection[];archiveSupported:boolean }>('/integrations/connections') : Promise.resolve({ connections: [],archiveSupported:false }),
        hrisOn && canConnections ? api<{ inbound: InboundSyncRun[]; outbound: SealedExportRun[] }>('/integrations/runs') : Promise.resolve({ inbound: [], outbound: [] }),
        hrisOn && canDlq ? api<{ items: DlqItem[] }>('/integrations/dlq?status=ALL') : Promise.resolve({ items: [] }),
      ]);
      if (request !== overviewRequest.current) return;
      setConnections(cRes.status === 'fulfilled' ? cRes.value.connections || [] : []);
      setConnectionArchiveSupported(cRes.status === 'fulfilled' && cRes.value.archiveSupported);
      setInbound(rRes.status === 'fulfilled' ? rRes.value.inbound || [] : []);
      setOutbound(rRes.status === 'fulfilled' ? rRes.value.outbound || [] : []);
      setDlq(dRes.status === 'fulfilled' ? dRes.value.items || [] : []);
      const failures = [[cRes,'Connections'],[rRes,'Sync and export runs'],[dRes,'Quarantine']] as const;
      setError(failures.filter(([result]) => result.status === 'rejected').map(([result,label]) => `${label}: ${result.status === 'rejected' && result.reason instanceof Error ? result.reason.message : 'Unavailable'}`).join(' · '));
      setLoading(false);
  }, [hrisOn, canConnections, canDlq, companyId]);

  const loadUnmapped=useCallback(async()=>{
    const request=++unmappedRequest.current;
    if(!(hrisOn||connectorOn)||!canMappings){setUnmapped([]);setUnmappedError('');return}
    try{
      const result=await api<{unmapped:UnmappedCandidate[]}>('/integrations/code-mappings/unmapped');
      if(request!==unmappedRequest.current)return;
      setUnmapped(result.unmapped||[]);setUnmappedError('');
    }catch(e){if(request===unmappedRequest.current){setUnmapped([]);setUnmappedError((e as Error).message)}}
  },[hrisOn,connectorOn,canMappings,companyId]);
  useEffect(()=>{void loadUnmapped()},[loadUnmapped]);

  useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedSearch(mappingSearch),300);return()=>window.clearTimeout(timer)},[mappingSearch]);
  const loadMappings=useCallback(async()=>{
    const request=++mappingRequest.current;
    if(!(hrisOn||connectorOn)||!canMappings){setMappings([]);setMappingTotal(0);setMappingArchiveSupported(false);setMappingLoading(false);return}
    setMappingLoading(true);setMappingError('');
    const params=new URLSearchParams({page:String(mappingPage),pageSize:'25',search:debouncedSearch,sortBy:'externalCode',sortDir:'asc',externalSource:mappingSource,category:mappingCategory});
    try{
      const result=await api<{mappings:CodeMapping[];total:number;page:number;archiveSupported:boolean}>(`/integrations/code-mappings?${params}`);
      if(request!==mappingRequest.current)return;
      setMappings(result.mappings||[]);setMappingTotal(result.total);setMappingArchiveSupported(result.archiveSupported);
      if(result.page>1&&(result.page-1)*25>=result.total)setMappingPage(Math.max(1,Math.ceil(result.total/25)));
    }catch(e){if(request===mappingRequest.current){setMappings([]);setMappingTotal(0);setMappingError((e as Error).message)}}
    finally{if(request===mappingRequest.current)setMappingLoading(false)}
  },[hrisOn,connectorOn,canMappings,mappingPage,debouncedSearch,mappingSource,mappingCategory,companyId]);
  useEffect(()=>{void loadMappings()},[loadMappings]);
  const refreshAll=()=>{void loadAll();void loadMappings();void loadUnmapped()};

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
            <button type="button" className="button whitespace-nowrap shrink-0" onClick={refreshAll}>
              <RefreshCw size={14} /> Refresh
            </button>
          }
        />

        <Kpis
          items={[
            ...(hrisOn && canConnections ? [{ label: 'Active SFTP Endpoints', value: activeConns, sub: `${connections.length} total configured`, tone: 'info' as const, icon: Cable }] : []),
            ...((hrisOn || connectorOn) && canMappings ? [{ label: mappingSearch || mappingSource || mappingCategory ? 'Matching Code Mappings' : 'External Code Mappings', value: mappingError ? '—' : mappingTotal, sub: unmappedError ? 'Unmapped candidates unavailable' : `${unmapped.length} unmapped candidate(s)`, tone: unmapped.length || unmappedError ? 'warn' as const : 'ok' as const, icon: FileKey2 }] : []),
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
            { id: 'mappings', label: `Code Mappings (${mappingTotal})` },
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
            {tab === 'connections' && hrisOn && (canConnections ? <ConnectionsTab connections={connections} archiveSupported={connectionArchiveSupported} onReload={refreshAll} /> : <div className="alert warn">System administration permission is required.</div>)}
            {tab === 'mappings' && (canMappings && (hrisOn || connectorOn) ? <><CodeMappingsTab mappings={mappings} unmapped={unmapped} archiveSupported={mappingArchiveSupported} onReload={refreshAll} page={mappingPage} pageSize={25} total={mappingTotal} loading={mappingLoading} error={mappingError} sourceFilter={mappingSource} categoryFilter={mappingCategory} search={mappingSearch} onPageChange={setMappingPage} onSourceChange={v=>{setMappingPage(1);setMappingSource(v)}} onCategoryChange={v=>{setMappingPage(1);setMappingCategory(v)}} onSearchChange={v=>{setMappingPage(1);setMappingSearch(v)}} />{unmappedError && <div className="alert warn" role="alert">Unmapped candidates unavailable: {unmappedError}</div>}</> : <div className="alert warn">Code mappings require integration entitlement and configuration permission.</div>)}
            {tab === 'runs' && hrisOn && (canConnections ? <SyncExportRunsTab inbound={inbound} outbound={outbound} /> : <div className="alert warn">System administration permission is required.</div>)}
            {tab === 'dlq' && hrisOn && (canDlq ? <DlqQuarantineTab items={dlq} onReload={() => void loadAll()} /> : <div className="alert warn">Attendance, people or configuration permission is required.</div>)}
            {tab === 'exports' && exportOn && (canExport ? <SealedExportsPanel connections={connections} onExported={() => void loadAll()} /> : <div className="alert warn">Payroll or configuration permission is required.</div>)}
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
