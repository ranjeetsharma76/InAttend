import {AlertTriangle} from 'lucide-react';
import {Pill} from '../../../components/ui';
import type {ExportPreviewResult} from './types';

export function ExportPreview({preview}:{preview:ExportPreviewResult}){
 return <div className="space-y-3 mt-3 border-t border-slate-200 pt-3">
  {preview.adminNote&&<div className="alert warn" role="status">{preview.adminNote}</div>}
  {preview.unmappedWarnings.length>0&&<div className="border border-amber-200 bg-amber-50 rounded p-2.5 text-xs text-amber-950 flex items-start gap-2"><AlertTriangle size={14} className="shrink-0 mt-0.5"/><div><strong>Unmapped External Code Warnings ({preview.unmappedWarningCount}):</strong> {preview.unmappedWarnings.map(w=>`${w.category}:${w.internalCode} (${w.count})`).join(', ')}</div></div>}
  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 tabular-nums"><Pill tone="ok">Sealed v{preview.snapshotVersion}</Pill>{preview.isRetroDelta&&<Pill tone="info">RETRO_DELTA vs v{preview.previousSnapshotVersion}</Pill>}<span><strong>{preview.rowCount}</strong> row(s)</span><span className="mono">SHA-256: {preview.checksumSha256.slice(0,16)}...</span></div>
  <div className="overflow-x-auto border border-slate-200 rounded max-h-72"><table className="w-full text-xs border-collapse"><thead className="bg-slate-900 text-white sticky top-0"><tr>{preview.headers.map(h=><th key={h} className="text-left px-2.5 py-1.5 font-medium whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-200">{preview.previewRows.slice(0,25).map((r,idx)=><tr key={idx} className="hover:bg-slate-50">{r.map((cell,ci)=><td key={ci} className="px-2.5 py-1.5 mono tabular-nums whitespace-nowrap">{String(cell)}</td>)}</tr>)}</tbody></table></div>
 </div>;
}
