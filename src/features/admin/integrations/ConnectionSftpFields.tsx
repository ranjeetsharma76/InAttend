type Props={host:string;port:string;username:string;authMethod:'SSH_KEY'|'PASSWORD';secret:string;fingerprint:string;inbound:string;outbound:string;archive:string;hasSecret:boolean;onChange:(field:string,value:string)=>void};
export function ConnectionSftpFields(p:Props){
 return <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
  <label className="field md:col-span-2"><span>SFTP Hostname (SSRF-guarded)</span><input required value={p.host} onChange={e=>p.onChange('host',e.target.value)} placeholder="sftp.partner-erp.com"/></label>
  <label className="field"><span>Port</span><input type="number" value={p.port} onChange={e=>p.onChange('port',e.target.value)}/></label>
  <label className="field"><span>Username</span><input required value={p.username} onChange={e=>p.onChange('username',e.target.value)}/></label>
  <label className="field"><span>Auth Method</span><select value={p.authMethod} onChange={e=>p.onChange('authMethod',e.target.value)}><option value="SSH_KEY">SSH Private Key</option><option value="PASSWORD">Password</option></select></label>
  <label className="field"><span>{p.authMethod==='SSH_KEY'?'SSH Key':'Password'} {p.hasSecret?'(Configured)':''}</span><input type="password" value={p.secret} onChange={e=>p.onChange('secret',e.target.value)} placeholder={p.hasSecret?'Leave blank to keep existing':'Enter write-only credential'}/></label>
  <label className="field md:col-span-3"><span>SSH host key fingerprint (SHA256)</span><input className="mono" value={p.fingerprint} onChange={e=>p.onChange('fingerprint',e.target.value)} placeholder="SHA256:..." aria-describedby="sftp-host-key-help"/><small id="sftp-host-key-help">Get the fingerprint from your SFTP provider through a trusted channel. Without it, the server's identity is not verified.</small></label>
  <label className="field"><span>Inbound Path</span><input className="mono" value={p.inbound} onChange={e=>p.onChange('inbound',e.target.value)}/></label>
  <label className="field"><span>Outbound Path</span><input className="mono" value={p.outbound} onChange={e=>p.onChange('outbound',e.target.value)}/></label>
  <label className="field"><span>Archive Path</span><input className="mono" value={p.archive} onChange={e=>p.onChange('archive',e.target.value)}/></label>
 </div>;
}
