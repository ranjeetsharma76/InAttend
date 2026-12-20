type Props={sftp:boolean;testing:boolean;canTest:boolean;busy:boolean;onTest:()=>void;onClose:()=>void};
export function ConnectionEditorActions({sftp,testing,canTest,busy,onTest,onClose}:Props){
 return <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
  {sftp?<button type="button" className="button" disabled={testing||!canTest} onClick={onTest}>{testing?'Testing...':'Test Connection'}</button>:<span/>}
  <div className="flex items-center gap-2"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button primary" disabled={busy}>{busy?'Saving...':'Save Connection'}</button></div>
 </div>;
}
