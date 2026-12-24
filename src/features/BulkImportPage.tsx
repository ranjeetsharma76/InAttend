import { ExcelOnboarding } from './admin/imports/ExcelOnboarding';
import { CheckCircle2, Download, FileSpreadsheet, Upload, XCircle } from 'lucide-react';
import { useMemo, useState, type ChangeEvent } from 'react';
import { api, apiText } from '../api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { notifyToast } from '../components/Toast';
import { DataGrid, Kpis, PageHeader, Panel, Pill, Tabs } from '../components/ui';
import { useApp } from '../lib/context';
import { triggerFileDownload } from '../lib/money';
import { BulkImportWizard } from './admin/imports/BulkImportWizard';

type ImportKind = 'employees' | 'leave_balances' | 'device_mappings' | 'rosters' | 'salaries';
type PreviewRow = { row: number; status: 'valid' | 'error'; errors: string[]; summary: string };
type PreviewResp = { kind: ImportKind; headers: string[]; totalRows: number; validCount: number; errorCount: number; rows: PreviewRow[] };
type ApplyResp = { kind: ImportKind; imported: number; skipped: number; batchId: string };

const KINDS: { id: ImportKind; label: string; needs: string[]; desc: string; columns: string }[] = [
  { id: 'employees', label: 'Employees', needs: ['people.write'], desc: 'Create active employees with site, department, designation, hire date, and pre-boarding items.', columns: 'employee_number, first_name, last_name, email, phone, site_code, department, designation, hire_date, work_mode' },
  { id: 'leave_balances', label: 'Leave Balances', needs: ['leave.admin'], desc: 'Credit or adjust opening leave balances directly into the immutable leave ledger.', columns: 'employee_number, leave_type_code, days, effective_date, reason' },
  { id: 'device_mappings', label: 'Biometric Mappings', needs: ['devices.manage'], desc: 'Map biometric machine badge/enroll IDs to active employees with mapping history audit.', columns: 'device_code, device_employee_code, employee_number' },
  { id: 'rosters', label: 'Shift Rosters', needs: ['attendance.write'], desc: 'Bulk-assign shift masters to employees by date using each employee site timezone.', columns: 'employee_number, shift_date, shift_code' },
  { id: 'salaries', label: 'Salary Structures', needs: ['payroll.prepare', 'payroll.close'], desc: 'Bulk-assign annual CTC, tax regime, statutory flags, bank IFSC, PAN, and UAN.', columns: 'employee_number, annual_ctc, effective_from, tax_regime, pf_enabled, esi_enabled, pt_enabled, bank_name, bank_ifsc, pan_number, uan_number' },
];

function LegacyQuickImport() {
  const { can } = useApp();
  const allowed = useMemo(() => KINDS.filter(k => k.needs.some(p => can(p))), [can]);
  const [kind, setKind] = useState<ImportKind>(allowed[0]?.id || 'employees');
  const active = allowed.find(k => k.id === kind) || allowed[0];
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PreviewResp | null>(null);
  const [skipErrors, setSkipErrors] = useState(true);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<ApplyResp | null>(null);

  if (!active) return <Panel><div className="panel-body"><p className="muted">Your roles do not include bulk import permissions.</p></div></Panel>;

  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name); setPreview(null); setDone(null); setErr('');
    const reader = new FileReader();
    reader.onload = () => setCsvText(String(reader.result || ''));
    reader.readAsText(file);
    e.target.value = '';
  }

  async function runPreview() {
    if (!csvText.trim()) { setErr('Upload or paste CSV rows first.'); return; }
    setBusy(true); setErr(''); setDone(null);
    try { setPreview(await api<PreviewResp>(`/imports/${active.id}/preview`, { method: 'POST', body: JSON.stringify({ csvText }) })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  async function runApply() {
    if (!csvText.trim()) return;
    setBusy(true); setErr('');
    try {
      const res = await api<ApplyResp>(`/imports/${active.id}/apply`, { method: 'POST', body: JSON.stringify({ csvText, skipErrors }) });
      setDone(res);
      notifyToast(`Imported ${res.imported} row(s).`, 'ok');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  async function downloadTemplate() {
    setDownloading(true);
    try {
      const csv = await apiText(`/imports/templates/${active.id}.csv`);
      triggerFileDownload(csv, `${active.id}-template.csv`, 'text/csv;charset=utf-8');
    } catch (e) { notifyToast((e as Error).message, 'bad'); }
    finally { setDownloading(false); }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Tabs
        label="Legacy quick import categories"
        value={active.id}
        onChange={next => { setKind(next as ImportKind); setCsvText(''); setFileName(''); setPreview(null); setErr(''); setDone(null); }}
        items={allowed.map(k => ({ id: k.id, label: k.label }))}
      />
      <Kpis label="Quick import summary" items={[
        { label: 'Target', value: active.label, tone: 'accent', icon: FileSpreadsheet },
        { label: 'Parsed', value: preview ? preview.totalRows : '—', tone: 'neutral', sub: fileName || 'Paste or upload CSV', icon: Upload },
        { label: 'Valid', value: preview ? preview.validCount : '—', tone: 'ok', icon: CheckCircle2 },
        { label: 'Errors', value: preview ? preview.errorCount : '—', tone: preview && preview.errorCount > 0 ? 'bad' : 'neutral', icon: XCircle },
      ]} />
      <Panel
        title={`Quick Upload · ${active.label}`}
        sub={active.desc}
        actions={
          <button type="button" className="button sm" disabled={downloading} onClick={() => void downloadTemplate()}>
            <Download size={13} /> Download Template
          </button>
        }
      >
        <div className="panel-body" style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="muted mono" style={{ fontSize: 11.5 }}>{active.columns}</span>
            <label className="button sm" style={{ cursor: 'pointer', margin: 0 }}>
              <Upload size={13} /> Choose .csv file
              <input type="file" accept=".csv,text/csv" onChange={handleFile} style={{ display: 'none' }} />
            </label>
          </div>
          <textarea rows={5} value={csvText} onChange={e => { setCsvText(e.target.value); setPreview(null); setDone(null); }} style={{ fontFamily: 'var(--mono)', fontSize: 12 }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <input type="checkbox" checked={skipErrors} onChange={e => setSkipErrors(e.target.checked)} style={{ width: 'auto' }} /> Skip invalid rows
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="button" disabled={busy || !csvText.trim()} onClick={() => void runPreview()}>Validate</button>
              <button type="button" className="button primary" disabled={busy || !preview || preview.validCount === 0 || (!skipErrors && preview.errorCount > 0)} onClick={() => void runApply()}>Import</button>
            </div>
          </div>
          {err && <div className="alert error" role="alert">{err}</div>}
          {done && <div className="alert" role="status">Imported {done.imported} row(s).</div>}
        </div>
      </Panel>
      {preview && (
        <Panel title="Quick Validation Preview">
          <DataGrid label="Quick CSV validation" rows={preview.rows} rowKey={r => String(r.row)} empty="No rows." columns={[
            { id: 'row', label: 'Row #', render: r => <span className="mono">{r.row}</span> },
            { id: 'status', label: 'Status', render: r => <Pill tone={r.status === 'valid' ? 'ok' : 'bad'}>{r.status}</Pill> },
            { id: 'summary', label: 'Summary', render: r => <span>{r.summary}</span> },
            { id: 'errors', label: 'Errors', render: r => <span>{r.errors.join('; ') || 'Ready'}</span> },
          ]} />
        </Panel>
      )}
    </div>
  );
}

export function BulkImportPage() {
  const {can,moduleOn,companyId}=useApp();
  const excel=can('people.write')&&can('attendance.write')&&can('access.employees')&&moduleOn('shifts');
  const [modeTab, setModeTab] = useState<'excel' | 'wizard' | 'legacy'>(excel?'excel':'wizard');
  return (
    <ErrorBoundary>
      <div className="w-full px-6" style={{ paddingBottom: 24 }}>
        <PageHeader
          title="Bulk Import & Historical Backfill"
          tag="Imports"
          sub="Review employee onboarding, map CSV files or import historical records."
        />
        <Tabs
          label="Import experience mode"
          value={modeTab}
          onChange={setModeTab}
          items={[
            ...(excel?[{id:'excel' as const,label:'Excel onboarding'}]:[]),
            { id: 'wizard', label: 'Guided Mapper & Historical Backfill' },
            { id: 'legacy', label: 'Quick Canonical CSV (Legacy)' },
          ]}
        />
        {excel && modeTab === 'excel' ? <ExcelOnboarding key={companyId}/> : modeTab === 'legacy' ? <LegacyQuickImport /> : <BulkImportWizard />}
      </div>
    </ErrorBoundary>
  );
}
