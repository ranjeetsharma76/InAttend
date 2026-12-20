import { useState, type FormEvent } from 'react';
import { Download, Eye, RotateCcw, XCircle } from 'lucide-react';
import { api, apiText } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { DataGrid, Panel, Pill } from '../../../components/ui';
import { DlqDialogs } from './DlqDialogs';
import { dateTime } from '../../../lib/time';
import type { DlqItem } from './types';

interface Props {
  items: DlqItem[];
  onReload: () => void;
}

export function DlqQuarantineTab({ items, onReload }: Props) {
  const [statusFilter, setStatusFilter] = useState<'OPEN' | 'RETRIED' | 'DISMISSED' | 'ALL'>('OPEN');
  const [errFilter, setErrFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [inspectItem, setInspectItem] = useState<DlqItem | null>(null);
  const [dismissItem, setDismissItem] = useState<DlqItem | null>(null);
  const [dismissReason, setDismissReason] = useState('');

  const errorCodes = [...new Set(items.map(i => i.error_code))].sort();
  const visible = items.filter(i => {
    if (statusFilter === 'OPEN' && i.resolved) return false;
    if (statusFilter === 'RETRIED' && i.resolution_status !== 'RETRIED') return false;
    if (statusFilter === 'DISMISSED' && i.resolution_status !== 'DISMISSED') return false;
    if (errFilter && i.error_code !== errFilter) return false;
    if (search.trim() && !`${i.identifier || ''} ${i.error_message} ${i.error_code} ${i.sync_run_id} ${i.row_number}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });
  const readyIds = visible.filter(i => !i.resolved).map(i => i.id);
  const selectedReady = selectedIds.filter(id => readyIds.includes(id));

  function toggleId(id: string) {
    setSelectedIds(cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]));
  }

  async function retrySelected() {
    if (!selectedReady.length || busy) return;
    setBusy(true);
    try {
      let resolved=0,failed=0;
      for(let offset=0;offset<selectedReady.length;offset+=200){const res=await api<{resolvedCount:number;failedCount:number}>('/integrations/dlq/retry-selected',{method:'POST',body:JSON.stringify({ids:selectedReady.slice(offset,offset+200)})});resolved+=res.resolvedCount;failed+=res.failedCount;}
      notifyToast(`Retried selection: ${resolved} resolved, ${failed} still failing.`, failed ? 'warn' : 'ok');
      setSelectedIds([]);
      onReload();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function retryOne(id:string) {
    if(busy)return;setBusy(true);
    try{const result=await api<{resolvedCount:number;failedCount:number}>('/integrations/dlq/retry-selected',{method:'POST',body:JSON.stringify({ids:[id]})});notifyToast(result.resolvedCount?'Row resolved on retry.':'Row still needs attention.',result.failedCount?'warn':'ok');setSelectedIds([]);onReload();}
    catch(e){notifyToast((e as Error).message,'bad')}finally{setBusy(false)}
  }

  async function retryAll() {
    if (busy || !readyIds.length) return;
    setBusy(true);
    try {
      let resolved=0,failed=0,attempted=0;
      for(let offset=0;offset<readyIds.length;offset+=200){const res=await api<{resolvedCount:number;failedCount:number;totalAttempted:number}>('/integrations/dlq/retry-selected',{method:'POST',body:JSON.stringify({ids:readyIds.slice(offset,offset+200)})});resolved+=res.resolvedCount;failed+=res.failedCount;attempted+=res.totalAttempted;}
      notifyToast(`Retried ${attempted} visible open item(s): ${resolved} resolved, ${failed} remaining.`, failed ? 'warn' : 'ok');
      setSelectedIds([]);
      onReload();
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function downloadCsv() {
    try {
      const csv = await apiText('/integrations/dlq.csv');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'inattend-integration-dlq.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    }
  }

  async function submitDismiss(e: FormEvent) {
    e.preventDefault();
    if (!dismissItem) return;
    setBusy(true);
    try {
      await api(`/integrations/dlq/${dismissItem.id}/dismiss`, {
        method: 'POST',
        body: JSON.stringify({ reason: dismissReason }),
      });
      notifyToast('DLQ row dismissed.', 'info');
      setDismissItem(null);
      setDismissReason('');
      onReload();
    } catch (e2) {
      notifyToast((e2 as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Panel className="block" title="Dead-Letter Quarantine (DLQ)" sub="Fix missing external code mappings or parent records, then retry failed rows individually or in bulk.">
        <div className="toolbar integration-dlq-toolbar">
            <select className="text-xs border border-slate-200 rounded px-2 py-1.5" value={statusFilter} onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="OPEN">Open Only</option>
              <option value="RETRIED">Resolved (Retried)</option>
              <option value="DISMISSED">Dismissed</option>
              <option value="ALL">All Items</option>
            </select>
            <select className="text-xs border border-slate-200 rounded px-2 py-1.5" value={errFilter} onChange={e => setErrFilter(e.target.value)}>
              <option value="">All Error Codes</option>
              {errorCodes.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <input type="search" aria-label="Search quarantine rows" placeholder="Search quarantine" value={search} onChange={e=>setSearch(e.target.value)} />
            <button type="button" className="button sm whitespace-nowrap" disabled={busy || !visible.length} onClick={() => void downloadCsv()} title="Downloads the company quarantine export">
              <Download size={13} /> Download Error CSV
            </button>
            <button type="button" className="button sm whitespace-nowrap" disabled={busy || !selectedReady.length} onClick={() => void retrySelected()}>
              <RotateCcw size={13} /> Retry Selected ({selectedReady.length})
            </button>
            <button type="button" className="button sm primary whitespace-nowrap" disabled={busy || !readyIds.length} onClick={() => void retryAll()} title="Retry visible open rows">
              <RotateCcw size={13} /> Retry All Ready
            </button>
        </div>

        <DataGrid
          label="DLQ quarantine queue"
          rows={visible}
          rowKey={r => r.id}
          empty="No quarantined rows match the active filter."
          columns={[
            {
              id: 'sel',
              label: '',
              exportExclude: true,
              render: r => !r.resolved ? (
                <input type="checkbox" checked={selectedIds.includes(r.id)} onChange={() => toggleId(r.id)} aria-label={`Select row ${r.row_number}`} />
              ) : null,
            },
            {
              id: 'row',
              label: 'Row & Identifier',
              render: r => (
                <div className="text-xs">
                  <div className="mono font-semibold">Row #{r.row_number} · {r.identifier || '—'}</div>
                  <small className="text-slate-500">{r.source_system} · {r.dataset_type} · {dateTime(r.created_at)} · Run {r.sync_run_id}</small>
                </div>
              ),
            },
            {
              id: 'err',
              label: 'Error',
              render: r => (
                <div className="text-xs">
                  <Pill tone={r.resolved ? 'ok' : 'bad'}>{r.error_code}</Pill>
                  <div className="text-slate-700 mt-1">{r.error_message}</div>
                </div>
              ),
            },
            {
              id: 'state',
              label: 'Resolution',
              render: r => (
                <div className="text-xs tabular-nums">
                  <Pill tone={r.resolution_status === 'RETRIED' ? 'ok' : r.resolution_status === 'DISMISSED' ? 'neutral' : 'warn'}>
                    {r.resolution_status || 'OPEN'}
                  </Pill>
                  <small className="block text-slate-500 mt-0.5">Retries: {r.retry_count || 0}</small>
                </div>
              ),
            },
            {
              id: 'actions',
              label: '',
              exportExclude: true,
              render: r => (
                <div className="flex items-center gap-1.5">
                  <button type="button" className="button sm" onClick={() => setInspectItem(r)}><Eye size={12} /> Inspect</button>
                  {!r.resolved && <button type="button" className="button sm" disabled={busy} onClick={()=>void retryOne(r.id)}><RotateCcw size={12}/> Retry</button>}
                  {!r.resolved && (
                    <button type="button" className="button sm" onClick={() => { setDismissItem(r); setDismissReason(''); }}>
                      <XCircle size={12} /> Dismiss
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Panel>

      <DlqDialogs inspect={inspectItem} dismiss={dismissItem} reason={dismissReason} busy={busy} onCloseInspect={()=>setInspectItem(null)} onCloseDismiss={()=>setDismissItem(null)} onReason={setDismissReason} onDismiss={submitDismiss}/>
    </div>
  );
}
