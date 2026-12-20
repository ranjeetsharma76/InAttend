import { useMemo, useState } from 'react';
import { autoSuggestMapping } from '../../../../shared/imports/canonicalTemplates';
import { parseCsv } from '../../../../shared/imports/csvUtils';
import { api, apiText } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { Tabs, useData } from '../../../components/ui';
import { useApp } from '../../../lib/context';
import { triggerFileDownload } from '../../../lib/money';
import { CustomFieldEditorModal } from '../customFields/CustomFieldEditorModal';
import type { CustomFieldDef } from '../customFields/types';
import { ImportStep1Setup } from './ImportStep1Setup';
import { ImportStep2Mapper } from './ImportStep2Mapper';
import { ImportStep3Preview } from './ImportStep3Preview';
import { ImportStep4History } from './ImportStep4History';
import type { ColumnMapping, CommitResponse, ImportSetupState, MappingProfile, PreviewResponse } from './types';

const INIT_STATE: ImportSetupState = {
  datasetType: 'EMPLOYEES',
  importMode: 'LIVE',
  sourceSystem: 'CSV',
  dateFormat: 'YYYY-MM-DD',
  cutoverDate: '',
  overrideCutover: false,
  overrideReason: '',
  attendanceMode: 'AS_IS_SEALED',
  purgeMode: false,
  confirmPurgeDrop: false,
  fileName: 'upload.csv',
  csvText: '',
};

export function BulkImportWizard() {
  const { moduleOn, features } = useApp();
  const payrollEnabled = moduleOn('payroll') && ['basic', 'full'].includes(features.payrollMode);
  const leaveEnabled = moduleOn('leave');

  const [step, setStep] = useState<'1' | '2' | '3' | '4'>('1');
  const [setup, setSetup] = useState<ImportSetupState>(INIT_STATE);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [auditNote, setAuditNote] = useState('');
  const [lastCommit, setLastCommit] = useState<CommitResponse | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [editingCf, setEditingCf] = useState<CustomFieldDef | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const cfRes = useData(() => api<{ slots: CustomFieldDef[] }>('/custom-fields'), []);
  const profRes = useData(
    () => api<{ profiles: MappingProfile[] }>(`/imports/profiles?datasetType=${setup.datasetType}`),
    [setup.datasetType]
  );

  const parsedCsv = useMemo(() => (setup.csvText.trim() ? parseCsv(setup.csvText) : { headers: [], records: [] }), [setup.csvText]);
  const sampleRows = useMemo(() => parsedCsv.records.slice(0, 3).map(r => r.data), [parsedCsv]);

  function updateSetup(patch: Partial<ImportSetupState>) {
    setSetup(prev => ({ ...prev, ...patch }));
    if (patch.csvText !== undefined || patch.datasetType !== undefined) {
      setPreview(null);
      setErr('');
    }
  }

  function enterMapperStep() {
    if (!parsedCsv.headers.length) {
      setErr('CSV must contain a header row and at least one data row.');
      return;
    }
    const suggested = autoSuggestMapping(
      parsedCsv.headers,
      setup.datasetType,
      (cfRes.data?.slots || []).filter(s => s.isEnabled).map(s => ({ slotKey: s.slotKey, label: s.label }))
    );
    setMapping(suggested);
    setErr('');
    setStep('2');
  }

  function applyProfile(profileId: string) {
    const prof = (profRes.data?.profiles || []).find(p => p.id === profileId);
    if (!prof) return;
    const next: ColumnMapping = { ...mapping };
    for (const hdr of parsedCsv.headers) {
      if (prof.mapping[hdr]) next[hdr] = prof.mapping[hdr];
    }
    setMapping(next);
    if (prof.dateFormat) updateSetup({ dateFormat: prof.dateFormat, sourceSystem: prof.sourceSystem || setup.sourceSystem });
    notifyToast(`Applied mapping profile "${prof.name}".`, 'ok');
  }

  async function saveProfile(name: string) {
    await api('/imports/profiles', {
      method: 'POST',
      body: JSON.stringify({
        name,
        datasetType: setup.datasetType,
        sourceSystem: setup.sourceSystem,
        dateFormat: setup.dateFormat,
        mapping,
      }),
    });
    notifyToast(`Saved mapping profile "${name}".`, 'ok');
    await profRes.reload();
  }

  async function runPreview() {
    setBusy(true);
    setErr('');
    try {
      const res = await api<PreviewResponse>('/imports/mapper/preview', {
        method: 'POST',
        body: JSON.stringify({ ...setup, cutoverDate: setup.cutoverDate || null, mapping }),
      });
      setPreview(res);
      setStep('3');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runCommit() {
    if (!preview) return;
    setBusy(true);
    setErr('');
    const idemKey = `imp-${preview.checksum.slice(0, 16)}-${setup.datasetType}-${setup.importMode}-${Date.now()}`;
    try {
      const res = await api<CommitResponse>('/imports/mapper/commit', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          ...setup,
          cutoverDate: setup.cutoverDate || null,
          mapping,
          auditNote: auditNote.trim(),
        }),
      });
      setLastCommit(res);
      setHistoryRefresh(v => v + 1);
      setStep('4');
      notifyToast(`Committed batch ${res.batchId.slice(0, 8)} successfully.`, 'ok');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadTemplate(profileId?: string) {
    setDownloading(true);
    try {
      const q = profileId ? `datasetType=${setup.datasetType}&profileId=${profileId}` : `datasetType=${setup.datasetType}`;
      const csv = await apiText(`/imports/mapper/template.csv?${q}`);
      triggerFileDownload(csv, `inattend-${(profileId || setup.datasetType).toLowerCase()}-template.csv`, 'text/csv;charset=utf-8');
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setDownloading(false);
    }
  }

  function openNextCfEditor() {
    const slots = cfRes.data?.slots || [];
    const target = slots.find(s => !s.isEnabled) || slots[0] || null;
    setEditingCf(target);
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Tabs
        label="Import wizard steps"
        value={step}
        onChange={v => {
          if (v === '2' && !parsedCsv.headers.length) return;
          if (v === '3' && !preview) return;
          setStep(v);
        }}
        items={[
          { id: '1', label: '1. Setup & CSV' },
          { id: '2', label: '2. Column Mapper' },
          { id: '3', label: '3. Dry-Run Preview' },
          { id: '4', label: '4. Batch History & DLQ' },
        ]}
      />

      {err && <div className="alert error" role="alert" style={{ margin: 0 }}>{err}</div>}

      {step === '1' && (
        <ImportStep1Setup
          state={setup}
          payrollEnabled={payrollEnabled}
          leaveEnabled={leaveEnabled}
          downloading={downloading}
          onChange={updateSetup}
          onDownloadTemplate={id => void downloadTemplate(id)}
          onNext={enterMapperStep}
        />
      )}

      {step === '2' && (
        <ImportStep2Mapper
          datasetType={setup.datasetType}
          headers={parsedCsv.headers}
          sampleRows={sampleRows}
          mapping={mapping}
          customFields={cfRes.data?.slots || []}
          profiles={profRes.data?.profiles || []}
          onChangeMapping={setMapping}
          onApplyProfile={applyProfile}
          onSaveProfile={saveProfile}
          onOpenConfigureCf={openNextCfEditor}
          onBack={() => setStep('1')}
          onRunPreview={() => void runPreview()}
          busy={busy}
        />
      )}

      {step === '3' && preview && (
        <ImportStep3Preview
          preview={preview}
          confirmPurgeDrop={setup.confirmPurgeDrop}
          auditNote={auditNote}
          busy={busy}
          onTogglePurgeConfirm={v => updateSetup({ confirmPurgeDrop: v })}
          onChangeAuditNote={setAuditNote}
          onBack={() => setStep('2')}
          onCommit={() => void runCommit()}
        />
      )}

      {step === '4' && <ImportStep4History lastCommit={lastCommit} refreshKey={historyRefresh} />}

      <CustomFieldEditorModal
        field={editingCf}
        onClose={() => setEditingCf(null)}
        onSaved={() => {
          setEditingCf(null);
          void cfRes.reload();
        }}
      />
    </div>
  );
}
