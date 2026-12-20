// Guarded local-only smoke and synthetic setup. Never prints credentials.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import mssql from 'mssql';

const config = JSON.parse(readFileSync('.data/local-mssql/env.json', 'utf8'));
const loginText = readFileSync('.data/local-mssql/admin-login.txt', 'utf8');
const username = loginText.match(/^Username:\s*(.+)$/im)?.[1].trim();
const password = loginText.match(/^Password:\s*(.+)$/im)?.[1].trim();
if (username !== 'admin' || !password) throw new Error('Unexpected local test account.');
for (const [key, principal] of [['DATABASE_URL','inattend_local_run'],['INATTEND_BOOTSTRAP_DATABASE_URL','inattend_local_boot']]) {
  const parsed = mssql.ConnectionPool.parseConnectionString(config[key]);
  if (parsed.server !== '127.0.0.1' || parsed.database !== 'inattend_local' || parsed.user !== principal)
    throw new Error('Local fixture database identity mismatch.');
}
const pool = await new mssql.ConnectionPool(config.DATABASE_URL).connect();
try {
  const [identity] = (await pool.request().query("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() db_name,USER_NAME() principal,IS_ROLEMEMBER('db_owner') is_owner,HAS_PERMS_BY_NAME(N'dbo.companies',N'OBJECT',N'SELECT') company_read")).recordset;
  const {company_read,...identityGuard}=identity;
  assert.deepEqual(identityGuard, { server_name: 'DESKTOP-RANBAN', db_name: 'inattend_local', principal: 'inattend_local_run', is_owner: 0 });
  console.log(JSON.stringify({runtimeCompanyRead:company_read}));
} finally { await pool.close(); }
const reserved = createServer();
await new Promise((resolve, reject) => reserved.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = reserved.address().port;
await new Promise(resolve => reserved.close(resolve));
const env = { ...process.env, ...config, DATABASE_URL: config.DATABASE_URL, INATTEND_SCHEMA_MODE:'verify', INATTEND_SETUP_KEY:'', HOST:'127.0.0.1', PORT:String(port) };
const child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore','pipe','pipe'], windowsHide: true });
let diagnostics = '';
child.stderr.on('data', chunk => { diagnostics += chunk.toString().slice(0, 4000); });
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Restricted test server startup timed out.')), 30000);
    child.once('exit', () => { clearTimeout(timer); reject(new Error('Restricted test server exited during startup.')); });
    child.stdout.on('data', chunk => { if (chunk.toString().includes(`InAttend server listening at http://127.0.0.1:${port}`)) { clearTimeout(timer); resolve(); } });
  });
  const base = `http://127.0.0.1:${port}`;
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.setupEnabled, false);
  if (status.activeCompany && status.activeCompany.name !== 'InAttend Local Test') throw new Error('Active company mismatch.');
  const response = await fetch(`${base}/api/login`, { method:'POST', headers:{'content-type':'application/json',origin:base}, body:JSON.stringify({username,password}) });
  if(response.status!==200){console.log(JSON.stringify({loginStatus:response.status, response:await response.json().catch(()=>null)}));throw new Error('Restricted server could not sign in.');}
  const session = response.headers.getSetCookie().find(value => value.startsWith('inattend_session='))?.split(';')[0];
  if (!session) throw new Error('Test session cookie was not returned.');
  const get = async path => {
    const res = await fetch(`${base}${path}`, {headers:{cookie:session,origin:base}});
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  const me = await get('/api/me');
  assert.equal(me.company?.name, 'InAttend Local Test');
  const [sites, employees, calendar, shifts, leaveTypes] = await Promise.all([
    get('/api/org/sites'), get('/api/employees'), get('/api/leave/calendar'), get('/api/shifts/masters'), get('/api/leave/types'),
  ]);
  console.log(JSON.stringify({ restrictedStartup:true, setupDisabled:true, company:me.company.name, siteCount:sites.length,
    employees:Array.isArray(employees)?employees.length:null, weeklyOffConfigured:calendar.weeklyOffDays!==null,
    shiftMasters:shifts.length, leaveTypes:leaveTypes.length }));
} finally {
  child.kill();
}
