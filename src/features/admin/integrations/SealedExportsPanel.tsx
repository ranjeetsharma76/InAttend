import { useEffect, useState } from 'react';
import { Download, Eye, Info, Send } from 'lucide-react';
import { EXPORT_TEMPLATE_META, EXPORT_TEMPLATE_TYPES, type ExportTemplateType } from '../../../../shared/integrations/constants';
import { api } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { Panel } from '../../../components/ui';
import { ExportPreview } from './ExportPreview';
import { useApp } from '../../../lib/context';
import type { ExportPreviewResult, IntegrationConnection } from './types';

interface PeriodItem {
  id?: string;
  period: string;
  state: string;
}

interface Props {
  periods?: PeriodItem[];
  connections?: IntegrationConnection[];
  onExported?: () => void;
}

function downloadCsvText(csvText: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SealedExportsPanel({ periods: propPeriods, connections: propConnections, onExported }: Props) {
  const { moduleOn } = useApp();
  const [periods, setPeriods] = useState<PeriodItem[]>(propPeriods || []);
  const [connections, setConnections] = useState<IntegrationConnection[]>(propConnections || []);
  const [periodKey, setPeriodKey] = useState('');
  const [templateType, setTemplateType] = useState<ExportTemplateType>('PAYROLL_LOP_SUMMARY');
  const [retroDelta, setRetroDelta] = useState(false);
  const [connectionId, setConnectionId] = useState('');
  const [preview, setPreview] = useState<ExportPreviewResult | null>(null);
  const [exportNote, setExportNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [sealedVersion,setSealedVersion]=useState<number|null>(null);
  const selectedPeriod=periods.find(p=>p.period===periodKey);
  const isSealed=selectedPeriod?.state==='Sealed';
  const canRetro=!!isSealed && sealedVersion!==null && sealedVersion>=2;

  useEffect(()=>{let active=true;setSealedVersion(null);setRetroDelta(false);if(isSealed&&selectedPeriod?.id){api<{version:number}[]>(`/payroll/drafts/${selectedPeriod.id}/sealed`).then(rows=>{if(active)setSealedVersion(Math.max(0,...rows.map(r=>Number(r.version)||0)))}).catch(()=>{if(active)setSealedVersion(null)})}return()=>{active=false}},[periodKey,isSealed,selectedPeriod?.id]);

  useEffect(() => {
    if (propPeriods) {
      setPeriods(propPeriods);
      const firstSealed = propPeriods.find(p => p.state === 'Sealed') || propPeriods[0];
      if (!periodKey && firstSealed) setPeriodKey(firstSealed.period);
      return;
    }
    if (!moduleOn('period_close')) return;
    api<PeriodItem[]>('/payroll/periods/overview').then(rows => {
      setPeriods(rows || []);
      const firstSealed = (rows || []).find(p => p.state === 'Sealed') || rows?.[0];
      if (firstSealed) setPeriodKey(firstSealed.period);
    }).catch(() => {});
  }, [propPeriods]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (propConnections) {
      setConnections(propConnections);
      return;
    }
    if (!moduleOn('hris_sync')) return;
    api<{ connections: IntegrationConnection[] }>('/integrations/connections')
      .then(res => setConnections(res.connections || []))
      .catch(() => {});
  }, [propConnections]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = EXPORT_TEMPLATE_META[templateType];
  const outboundConns = connections.filter(c => c.isEnabled && c.transport === 'SFTP' && c.direction !== 'INBOUND');

  async function runPreview() {
    if (!periodKey || !isSealed || busy) return;
    setBusy(true);
    try {
      const res = await api<ExportPreviewResult>('/integrations/exports/preview', {
        method: 'POST',
        body: JSON.stringify({ periodKey, templateType, retroDelta: meta.supportsRetroDelta && canRetro && retroDelta }),
      });
      setPreview(res);
    } catch (e) {
      setPreview(null);
      notifyToast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function pushOrDownload() {
    if (!periodKey || !isSealed || busy) return;
    setBusy(true);
    setExportNote('');
    try {
      const res = await api<{
        deliveredTransport: string;
        rowCount: number;
        filename: string;
        csvText?: string;
        checksumSha256: string;
        adminNote: string | null;
      }>('/integrations/exports/push', {
        method: 'POST',
        headers: { 'Idempotency-Key': `exp-${periodKey}-${templateType}-${Date.now()}` },
        body: JSON.stringify({
          periodKey,
          templateType,
          retroDelta: meta.supportsRetroDelta && canRetro && retroDelta,
          connectionId: connectionId || null,
        }),
      });
      if (res.csvText) downloadCsvText(res.csvText, res.filename);
      setExportNote(res.adminNote || '');
      notifyToast(
        connectionId
          ? `Delivered ${res.rowCount} rows (${res.filename}) via SFTP.`
          : `Downloaded sealed export ${res.filename} (${res.rowCount} rows).`,
        'ok'
      );
      onExported?.();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      className="block"
      title="Sealed Outbound Connector Exports (SF / Workday / ERP)"
      sub="Generate deterministic payroll & time extracts strictly from Sealed period snapshots with external code mapping."
    >
      <div className="integration-export-grid">
        <label className="field">
          <span>Payroll Period (Sealed Only)</span>
          <select value={periodKey} onChange={e => { setPeriodKey(e.target.value); setSealedVersion(null); setRetroDelta(false); setPreview(null); }}>
            <option value="">Select period...</option>
            {periods.map(p => (
              <option key={p.period} value={p.period}>{p.period} ({p.state})</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Outbound Connector Template</span>
          <select value={templateType} onChange={e => { setTemplateType(e.target.value as ExportTemplateType); setPreview(null); }}>
            {EXPORT_TEMPLATE_TYPES.map(id => (
              <option key={id} value={id}>{EXPORT_TEMPLATE_META[id].label}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Delivery Target</span>
          <select value={connectionId} onChange={e => setConnectionId(e.target.value)}>
            <option value="">Manual Local CSV Download</option>
            {outboundConns.map(c => (
              <option key={c.id} value={c.id}>SFTP: {c.name}{c.pgpEnabled ? ' (PGP)' : ''}</option>
            ))}
          </select>
        </label>
      </div>

      {selectedPeriod && !isSealed && <div className="alert warn" role="status">This period is {selectedPeriod.state}. Seal it before previewing or exporting payroll data.</div>}
      <div className="integration-export-options">
        <div className="flex items-center gap-4 text-xs text-slate-600">
          {meta.supportsRetroDelta && (
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
              <input type="checkbox" checked={retroDelta && canRetro} disabled={!canRetro} onChange={e => { setRetroDelta(e.target.checked); setPreview(null); }} />
              RETRO_DELTA (vN minus previous sealed snapshot)
            </label>
          )}
          <span>{meta.desc}</span>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="button whitespace-nowrap shrink-0" disabled={!periodKey || !isSealed || busy} onClick={() => void runPreview()}>
            <Eye size={14} /> Preview Sealed Export
          </button>
          <button type="button" className="button primary whitespace-nowrap shrink-0" disabled={!periodKey || !isSealed || busy} onClick={() => void pushOrDownload()}>
            {connectionId ? <><Send size={14} /> Push via SFTP</> : <><Download size={14} /> Download Sealed CSV</>}
          </button>
        </div>
      </div>

      {meta.adminNote && (
        <div className="info-strip mb-3 text-xs">
          <Info size={14} /> <span>{meta.adminNote}</span>
        </div>
      )}

      {(templateType === 'GENERIC_CA_MUSTER' || templateType === 'TALLY_ZOHO_SUMMARY') && (
        <div className="info-strip mb-3 text-xs" role="note">
          <Info size={14} /> <span>Payroll totals come from the sealed snapshot. Employee details, custom fields and supplementary leave, duty and late counts are read when you export. Present days remain blank when the snapshot does not contain them.</span>
        </div>
      )}

      {exportNote && <div className="alert warn" role="status">{exportNote}</div>}
      {preview && <ExportPreview preview={preview} />}
    </Panel>
  );
}
