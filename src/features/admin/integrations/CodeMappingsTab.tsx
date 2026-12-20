import { useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';
import { CODE_MAPPING_CATEGORIES, EXTERNAL_SOURCES } from '../../../../shared/integrations/constants';
import { api } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { DataGrid, Dialog, Panel, Pill } from '../../../components/ui';
import type { CodeMapping, UnmappedCandidate } from './types';

interface Props {
  mappings: CodeMapping[];
  unmapped: UnmappedCandidate[];
  onReload: () => void;
}

export function CodeMappingsTab({ mappings, unmapped, onReload }: Props) {
  const [sourceFilter, setSourceFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CodeMapping | null>(null);

  const [extSource, setExtSource] = useState<(typeof EXTERNAL_SOURCES)[number]>('SUCCESSFACTORS');
  const [category, setCategory] = useState<(typeof CODE_MAPPING_CATEGORIES)[number]>('COST_CENTER');
  const [externalCode, setExternalCode] = useState('');
  const [internalCode, setInternalCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const filtered = mappings.filter(m => {
    if (sourceFilter && m.externalSource !== sourceFilter) return false;
    if (catFilter && m.category !== catFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return `${m.externalCode} ${m.internalCode} ${m.category}`.toLowerCase().includes(q);
    }
    return true;
  });

  function openNew(prefill?: Partial<UnmappedCandidate>) {
    setEditing(null);
    setExtSource(prefill?.externalSource || 'SUCCESSFACTORS');
    setCategory(prefill?.category || 'COST_CENTER');
    setExternalCode(prefill?.direction === 'INBOUND' ? (prefill.code || '') : '');
    setInternalCode(prefill?.direction === 'OUTBOUND' ? (prefill.code || '') : '');
    setErr('');
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const payload = {
        externalSource: extSource,
        category,
        externalCode,
        internalCode,
        isActive: true,
        rowVersion: editing?.rowVersion,
      };
      if (editing) {
        await api(`/integrations/code-mappings/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await api('/integrations/code-mappings', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      notifyToast('External code mapping saved.', 'ok');
      onReload();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api(`/integrations/code-mappings/${id}`, { method: 'DELETE' });
      notifyToast('Mapping deleted.', 'info');
      onReload();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    }
  }

  return (
    <div className="space-y-4">
      {unmapped.length > 0 && (
        <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <AlertTriangle size={14} /> Unmapped Codes Detected ({unmapped.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {unmapped.slice(0, 8).map(u => (
              <button
                key={`${u.externalSource}-${u.category}-${u.code}`}
                type="button"
                className="button sm bg-white border border-amber-300 text-amber-950 whitespace-nowrap"
                onClick={() => openNew(u)}
              >
                <span className="mono">{u.code}</span> · {u.category} ({u.externalSource}) · <strong>Map Code</strong>
              </button>
            ))}
          </div>
        </div>
      )}

      <Panel className="block" title="External Code Crosswalk" sub="Map external ERP / HRIS identifiers (Cost Centers, OT Pay Components, Sites, Leave & OD Types) to internal codes.">
        <div className="toolbar integration-mapping-toolbar">
            <div className="search"><Search size={14} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search codes..." /></div>
            <select className="text-xs border border-slate-200 rounded px-2 py-1.5" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}>
              <option value="">All Sources</option>
              {EXTERNAL_SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="text-xs border border-slate-200 rounded px-2 py-1.5" value={catFilter} onChange={e => setCatFilter(e.target.value)}>
              <option value="">All Categories</option>
              {CODE_MAPPING_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          <button type="button" className="button primary whitespace-nowrap shrink-0" onClick={() => openNew()}>
            <Plus size={14} /> Add Code Mapping
          </button>
        </div>

        <DataGrid
          label="External code mappings"
          rows={filtered}
          rowKey={r => r.id}
          empty="No code mappings configured yet."
          columns={[
            { id: 'source', label: 'Source', render: r => <Pill tone="info">{r.externalSource}</Pill> },
            { id: 'cat', label: 'Category', render: r => <span className="mono text-xs">{r.category}</span> },
            { id: 'ext', label: 'External Code', render: r => <strong className="mono">{r.externalCode}</strong> },
            { id: 'int', label: 'Internal Code', render: r => <span className="mono text-teal-800">{r.internalCode}</span> },
            { id: 'ver', label: 'Ver', render: r => <span className="mono text-xs text-slate-500">v{r.rowVersion}</span> },
            {
              id: 'actions',
              label: '',
              exportExclude: true,
              render: r => (
                <div className="flex items-center gap-1.5">
                  <button type="button" className="button sm" onClick={() => {
                    setEditing(r); setExtSource(r.externalSource); setCategory(r.category);
                    setExternalCode(r.externalCode); setInternalCode(r.internalCode); setErr(''); setModalOpen(true);
                  }}>Edit</button>
                  <button type="button" className="button sm" onClick={() => void handleDelete(r.id)}><Trash2 size={12} /></button>
                </div>
              ),
            },
          ]}
        />
      </Panel>

      <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit Code Mapping' : 'Map External Code'}>
        <form onSubmit={handleSave} className="space-y-3">
          <label className="field"><span>External Source</span>
            <select value={extSource} onChange={e => setExtSource(e.target.value as typeof extSource)}>
              {EXTERNAL_SOURCES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field"><span>Category</span>
            <select value={category} onChange={e => setCategory(e.target.value as typeof category)}>
              {CODE_MAPPING_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="field"><span>External System Code</span><input required className="mono" value={externalCode} onChange={e => setExternalCode(e.target.value)} placeholder="e.g. SF-CC-1001" /></label>
          <label className="field"><span>Internal inAttend Code</span><input required className="mono" value={internalCode} onChange={e => setInternalCode(e.target.value)} placeholder="e.g. CC-ENG" /></label>
          {err && <div className="alert error text-xs">{err}</div>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="button" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Save Mapping'}</button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
