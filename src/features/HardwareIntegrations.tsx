import {BookOpen,Check,Copy,Cpu,Database,Download,Play,Radio,Server,Terminal} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Panel} from '../components/ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';

export type ConnectionMethod='adms_push'|'mssql_sync'|'vendor_sdk'|'rest_api';

export const HARDWARE_BRANDS=[
  {
    id:'eSSL',
    name:'eSSL',
    models:'X990, K30 Pro, Identix, MB20, eFace990, F22',
    recommended:'adms_push' as ConnectionMethod,
    methods:['adms_push','mssql_sync','vendor_sdk','rest_api'] as ConnectionMethod[],
    summary:'Native ADMS cloud push directly from terminal firmware, or local eTimeTrackLite MS-SQL / SDK sync bridge.'
  },
  {
    id:'ZKTeco',
    name:'ZKTeco',
    models:'uFace800, SpeedFace V5L, K40, MB460, BioTime',
    recommended:'adms_push' as ConnectionMethod,
    methods:['adms_push','mssql_sync','vendor_sdk','rest_api'] as ConnectionMethod[],
    summary:'Built-in ADMS / ICLOCK cloud push, ZKTeco BioTime MS-SQL sync, or Pull/Push SDK service.'
  },
  {
    id:'Matrix COSEC',
    name:'Matrix COSEC',
    models:'COSEC ARGO, VEGA FAX, PATH DCX, CENTRA',
    recommended:'rest_api' as ConnectionMethod,
    methods:['rest_api','vendor_sdk','mssql_sync'] as ConnectionMethod[],
    summary:'Direct COSEC HTTP push gateway, COSEC CENTRA REST API, or local Matrix gateway CLI.'
  },
  {
    id:'Hikvision',
    name:'Hikvision',
    models:'DS-K1T341AMF, MinMoe Face, DS-K1T671M, HikCentral',
    recommended:'rest_api' as ConnectionMethod,
    methods:['rest_api','vendor_sdk','mssql_sync'] as ConnectionMethod[],
    summary:'Native ISAPI HTTP Listening webhook, HikCentral REST API, or Hikvision HCNetSDK local bridge.'
  }
];

export const CONNECTION_METHOD_INFO:Record<ConnectionMethod,{label:string;short:string;endpoint:string;summary:string}>={
  adms_push:{
    label:'Direct ADMS Cloud Push',
    short:'ADMS Push',
    endpoint:'/api/devices/adms/iclock/cdata',
    summary:'Real-time cloud push directly from eSSL / ZKTeco firmware over HTTPS without a local PC.'
  },
  mssql_sync:{
    label:'MS-SQL Sync Bridge',
    short:'MS-SQL Sync',
    endpoint:'/api/devices/ingest',
    summary:'Polls local eTimeTrackLite / BioTime / COSEC SQL Server tables and pushes batches over HTTPS.'
  },
  vendor_sdk:{
    label:'Vendor SDK Bridge',
    short:'Vendor SDK',
    endpoint:'/api/devices/ingest',
    summary:'Local Windows/Linux service using eSSL, ZKTeco, Matrix, or Hikvision SDK pushing normalized JSON.'
  },
  rest_api:{
    label:'REST API / Webhook',
    short:'REST / ISAPI',
    endpoint:'/api/devices/ingest',
    summary:'Direct HTTPS JSON push (Universal Batch API, Matrix COSEC Push, or Hikvision ISAPI Listening).'
  }
};

export function recommendedMethodForBrand(vendor:string):ConnectionMethod{
  const found=HARDWARE_BRANDS.find(b=>b.id.toLowerCase()===vendor.toLowerCase());
  return found?found.recommended:'rest_api';
}

export function buildConnectionSnippet({
  origin,
  vendor,
  method,
  serialNumber,
  code,
  token,
  mssqlTable
}:{
  origin:string;
  vendor:string;
  method:ConnectionMethod;
  serialNumber?:string|null;
  code:string;
  token:string;
  mssqlTable?:string;
}){
  const sn=serialNumber||code;
  const tok=token||'<DEVICE_BEARER_TOKEN>';
  if(method==='adms_push'){
    return {
      title:`${vendor} Direct ADMS Cloud Push URL`,
      endpoint:`POST ${origin}/api/devices/adms/iclock/cdata?SN=${encodeURIComponent(sn)}&table=ATTLOG&token=${tok}`,
      code:`# 1) Test ADMS Handshake (GET)\ncurl "${origin}/api/devices/adms/iclock/cdata?SN=${encodeURIComponent(sn)}&options=all&token=${tok}"\n\n# 2) Test ADMS Punch Push (POST ATTLOG)\ncurl -X POST "${origin}/api/devices/adms/iclock/cdata?SN=${encodeURIComponent(sn)}&table=ATTLOG&token=${tok}" \\\n  -H "Content-Type: text/plain" \\\n  --data-binary $'1042\\t2026-04-01 09:02:15\\t0\\t1\\n1042\\t2026-04-01 18:10:05\\t1\\t1'`
    };
  }
  if(vendor==='Hikvision'&&method==='rest_api'){
    return {
      title:'Hikvision ISAPI HTTP Listening Webhook',
      endpoint:`POST ${origin}/api/devices/hikvision/event`,
      code:`curl -X POST "${origin}/api/devices/hikvision/event" \\\n  -H "Authorization: Bearer ${tok}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"dateTime":"2026-04-01T09:02:15+05:30","AccessControllerEvent":{"employeeNoString":"1042","attendanceStatus":"checkIn","serialNo":9001}}'`
    };
  }
  if(method==='mssql_sync'){
    const tbl=mssqlTable||'dbo.DeviceLogs_4_2026';
    return {
      title:`${vendor} MS-SQL Sync Bridge (.env + Batch Push)`,
      endpoint:`POST ${origin}/api/devices/ingest`,
      code:`# Run on the Windows/LAN host beside SQL Server (keeps DB credentials strictly local)\n# .env: MSSQL_URL="mssql://readonly_user:pass@localhost/eTimeTrackLite"\n# .env: INATTEND_URL="${origin}/api/devices/ingest"\n# .env: INATTEND_DEVICE_TOKEN="${tok}"\n# .env: MSSQL_TABLE="${tbl}"\n\ncurl -X POST "${origin}/api/devices/ingest" \\\n  -H "Authorization: Bearer ${tok}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"events":[{"DeviceLogId":5001,"UserId":"1042","LogDate":"2026-04-01 09:02:15","Direction":"IN"}]}'`
    };
  }
  return {
    title:`${vendor} ${CONNECTION_METHOD_INFO[method]?.label||'REST API'} Batch Push`,
    endpoint:`POST ${origin}/api/devices/ingest`,
    code:`curl -X POST "${origin}/api/devices/ingest" \\\n  -H "Authorization: Bearer ${tok}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"events":[{"externalId":"${sn}-001","deviceEmployeeCode":"1042","occurredAt":"2026-04-01T09:02:15+05:30","direction":"IN"}]}'`
  };
}

const SIM_SAMPLES:Record<'adms_push'|'hikvision_isapi'|'mssql_sync'|'rest_api',string>={
  adms_push:'1042\t2026-04-01 09:02:15\t0\t1\n1042\t2026-04-01 18:11:40\t1\t1',
  hikvision_isapi:JSON.stringify({
    dateTime:'2026-04-01T09:02:15+05:30',
    AccessControllerEvent:{employeeNoString:'1042',attendanceStatus:'checkIn',serialNo:90412}
  },null,2),
  mssql_sync:JSON.stringify([
    {DeviceLogId:84101,UserId:'1042',LogDate:'2026-04-01 09:02:15',Direction:'in'},
    {DeviceLogId:84158,UserId:'1042',LogDate:'2026-04-01 18:10:00',Direction:'out'}
  ],null,2),
  rest_api:JSON.stringify({
    events:[
      {externalId:'zk-gate-1001',deviceEmployeeCode:'1042',occurredAt:'2026-04-01T09:02:15+05:30',direction:'IN'}
    ]
  },null,2)
};

export function buildMssqlBridgeScript(origin:string){
  return `// InAttend Local MS-SQL Sync Bridge (eSSL eTimeTrackLite / ZKTeco BioTime / COSEC SQL)
// Keeps your SQL Server credentials strictly on your local LAN — pushes HTTPS batches only.
// Install once: npm install mssql
// Run with env: MSSQL_URL=... INATTEND_URL=${origin}/api/devices/ingest INATTEND_DEVICE_TOKEN=... node inattend-mssql-sync.mjs

import sql from 'mssql';

const MSSQL_URL = process.env.MSSQL_URL;
const INATTEND_URL = process.env.INATTEND_URL || '${origin}/api/devices/ingest';
const DEVICE_TOKEN = process.env.INATTEND_DEVICE_TOKEN;
const TABLE_NAME = process.env.MSSQL_TABLE || 'dbo.DeviceLogs_4_2026'; // or dbo.iclock_transaction
const POLL_MS = Number(process.env.POLL_MS || 60000);

if (!MSSQL_URL || !DEVICE_TOKEN) {
  console.error('Set MSSQL_URL and INATTEND_DEVICE_TOKEN in your local environment.');
  process.exit(1);
}
if (!/^[A-Za-z_][A-Za-z0-9_.\\[\\]]{0,120}$/.test(TABLE_NAME)) {
  console.error('Invalid MSSQL_TABLE identifier.');
  process.exit(1);
}

let lastId = Number(process.env.START_WATERMARK || 0);

async function syncOnce(pool) {
  const req = pool.request();
  req.input('lastId', sql.BigInt, lastId);
  const res = await req.query(
    \`SELECT TOP (150) DeviceLogId, UserId, LogDate, Direction FROM \${TABLE_NAME} WHERE DeviceLogId > @lastId ORDER BY DeviceLogId ASC\`
  );
  if (!res.recordset.length) return;
  const push = await fetch(INATTEND_URL, {
    method: 'POST',
    headers: {
      'Authorization': \`Bearer \${DEVICE_TOKEN}\`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ events: res.recordset })
  });
  if (!push.ok) throw new Error(\`InAttend push failed: \${push.status} \${await push.text()}\`);
  const summary = await push.json();
  lastId = Number(res.recordset[res.recordset.length - 1].DeviceLogId);
  console.log(\`Synced \${summary.received} rows (accepted=\${summary.accepted}, held=\${summary.held}, replayed=\${summary.replayed}); watermark=\${lastId}\`);
}

const pool = await sql.connect(MSSQL_URL);
console.log('Connected to local MS-SQL. Polling every', POLL_MS, 'ms...');
await syncOnce(pool);
setInterval(() => syncOnce(pool).catch(err => console.error('Sync error:', err.message)), POLL_MS);
`;
}

export function HardwareProtocolCenter(){
  const {workspace}=useApp();
  const [proto,setProto]=useState<'adms_push'|'hikvision_isapi'|'mssql_sync'|'rest_api'>('adms_push');
  const [sn,setSn]=useState('ESSL-BLR-01');
  const [tzOffset,setTzOffset]=useState('+05:30');
  const [payload,setPayload]=useState(SIM_SAMPLES.adms_push);
  const [result,setResult]=useState('');
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [copiedBridge,setCopiedBridge]=useState(false);

  const origin=typeof window!=='undefined'?window.location.origin:'https://your-inattend-host';
  const bridgeScript=buildMssqlBridgeScript(origin);

  function switchProto(next:'adms_push'|'hikvision_isapi'|'mssql_sync'|'rest_api'){
    setProto(next);
    setPayload(SIM_SAMPLES[next]);
    setResult('');
    setErr('');
  }

  async function runSim(e:FormEvent){
    e.preventDefault();
    setBusy(true);setErr('');setResult('');
    try{
      const out=await api<{count:number;events:unknown[];note:string}>('/devices/protocol/simulate',{
        method:'POST',
        body:JSON.stringify({protocol:proto,serialNumber:sn.trim()||'DEV-01',tzOffset:tzOffset.trim()||'+05:30',payload})
      });
      setResult(JSON.stringify(out,null,2));
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  function downloadBridge(){
    const blob=new Blob([bridgeScript],{type:'text/javascript;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download='inattend-mssql-sync.mjs';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function copyBridge(){
    try{await navigator.clipboard.writeText(bridgeScript);setCopiedBridge(true);setTimeout(()=>setCopiedBridge(false),2400)}catch{}
  }

  return <div className="stack">
    <Panel
      title="Supported hardware brands & connection matrix"
      sub="All four biometric brands and connection protocols normalize into InAttend’s single lossless, site-aware event pipeline."
      actions={<button type="button" className="button sm primary" onClick={()=>go(workspace,'help',{topic:'hardware'})}><BookOpen size={13}/>Open Step-by-Step Hardware Guide</button>}
    >
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Hardware Brand</th>
              <th>Popular Models</th>
              <th>Primary Connection Methods</th>
              <th>Recommended Path</th>
            </tr>
          </thead>
          <tbody>
            {HARDWARE_BRANDS.map(b=><tr key={b.id}>
              <td><strong>{b.name}</strong></td>
              <td style={{whiteSpace:'normal'}}><small className="muted">{b.models}</small></td>
              <td style={{whiteSpace:'normal'}}>
                <span style={{fontSize:12,color:'var(--text-2)'}}>
                  {b.methods.map(m=>CONNECTION_METHOD_INFO[m].short).join(' · ')}
                </span>
              </td>
              <td>
                <strong style={{fontSize:12.5}}>{CONNECTION_METHOD_INFO[b.recommended].label}</strong>
                <div className="mono muted" style={{fontSize:11}}>{CONNECTION_METHOD_INFO[b.recommended].endpoint}</div>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </Panel>

    <div className="grid g-2">
      <Panel
        title="Multi-brand protocol dry-run simulator"
        sub="Test raw eSSL / ZKTeco ADMS lines, Hikvision ISAPI JSON, MS-SQL rows, or REST payloads before connecting a live machine."
      >
        <form className="panel-body stack" style={{gap:10}} onSubmit={runSim}>
          <div className="seg-filter" role="group" aria-label="Select hardware protocol to simulate">
            <button type="button" className={proto==='adms_push'?'active':''} onClick={()=>switchProto('adms_push')}><Radio size={12}/> ADMS (eSSL/ZK)</button>
            <button type="button" className={proto==='hikvision_isapi'?'active':''} onClick={()=>switchProto('hikvision_isapi')}><Cpu size={12}/> Hikvision ISAPI</button>
            <button type="button" className={proto==='mssql_sync'?'active':''} onClick={()=>switchProto('mssql_sync')}><Database size={12}/> MS-SQL Row</button>
            <button type="button" className={proto==='rest_api'?'active':''} onClick={()=>switchProto('rest_api')}><Server size={12}/> REST Batch</button>
          </div>
          <div className="sub-grid-2">
            <label>Serial number / code<input value={sn} onChange={e=>setSn(e.target.value)} maxLength={100}/></label>
            <label>Device UTC offset<input value={tzOffset} onChange={e=>setTzOffset(e.target.value)} placeholder="+05:30" maxLength={12}/></label>
          </div>
          <label>Sample raw payload
            <textarea rows={5} className="mono" style={{fontSize:11.5}} value={payload} onChange={e=>setPayload(e.target.value)}/>
          </label>
          <div className="inline-actions">
            <button type="submit" className="button primary sm" disabled={busy}><Play size={13}/>{busy?'Simulating…':'Simulate normalization'}</button>
            <span className="muted" style={{fontSize:11.5}}>Preview only — never records punches</span>
          </div>
          {err&&<div className="alert error" role="alert">{err}</div>}
          {result&&<pre className="code-block mono">{result}</pre>}
        </form>
      </Panel>

      <Panel
        title="Local MS-SQL & Vendor SDK sync bridge"
        sub="Run on your on-premise Windows/Linux host beside eTimeTrackLite, BioTime, or HikCentral SQL Server. Never expose SQL port 1433 to the internet."
        actions={<span className="inline-actions">
          <button type="button" className="button sm" onClick={()=>void copyBridge()}>{copiedBridge?<><Check size={12}/>Copied</>:<><Copy size={12}/>Copy</>}</button>
          <button type="button" className="button sm primary" onClick={downloadBridge}><Download size={12}/>Download .mjs</button>
        </span>}
      >
        <div className="panel-body stack" style={{gap:10}}>
          <div className="info-strip" style={{margin:0}}>
            <Terminal size={15}/>
            <span>Authenticate with a per-device Bearer token from <strong>Tokens &amp; User Mapping</strong>. Replays and duplicates are deduplicated automatically.</span>
          </div>
          <pre className="code-block mono" style={{maxHeight:290}}>{bridgeScript}</pre>
        </div>
      </Panel>
    </div>
  </div>;
}
