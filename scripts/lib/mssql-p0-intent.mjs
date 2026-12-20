// An intent is written before any DDL and contains no passwords or tokens.
import {open,readFile,lstat} from 'node:fs/promises';
import {win32} from 'node:path';
import {randomBytes} from 'node:crypto';
import {assertFixtureNames} from './mssql-p0-harness.mjs';

const keys=['version','server','names','marker','files','loginSids'];
const fields=['migration','bootstrap','runtime'];
const exact=(value,wanted)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===wanted.length&&wanted.every(key=>Object.hasOwn(value,key));
export function newP0Intent({server,names,files}){
 const loginSids=Object.fromEntries(fields.map(key=>[key,'0x'+randomBytes(16).toString('hex')]));
 return validateP0Intent({version:1,server,names,marker:randomBytes(24).toString('hex'),files,loginSids});
}
export function validateP0Intent(value){
 if(!exact(value,keys)||value.version!==1)throw new Error('Invalid fixture intent format.');
 assertFixtureNames(value.names);
 if(!exact(value.names,['database',...fields])||!exact(value.loginSids,fields)||typeof value.server!=='string'||!/^[-A-Za-z0-9_]+$/.test(value.server)||typeof value.marker!=='string'||!/^[a-f0-9]{48}$/.test(value.marker))throw new Error('Invalid fixture intent identity.');
 const sids=fields.map(key=>value.loginSids[key]);
 if(sids.some(s=>typeof s!=='string'||!/^0x[0-9a-f]{32}$/i.test(s))||new Set(sids.map(s=>s.toLowerCase())).size!==3)throw new Error('Invalid fixture intent SIDs.');
 if(!Array.isArray(value.files)||value.files.length!==2||value.files.some(p=>typeof p!=='string'||!/^[A-Za-z]:\\/.test(p)||p.includes('\0')||p.split(/[\\/]+/).includes('..')))throw new Error('Invalid fixture intent files.');
 const expected=[`${value.names.database}.mdf`,`${value.names.database}_log.ldf`];
 if(value.files.some((p,i)=>win32.basename(p).toLowerCase()!==expected[i].toLowerCase())||win32.normalize(value.files[0]).toLowerCase()===win32.normalize(value.files[1]).toLowerCase())throw new Error('Fixture intent file names mismatch.');
 return value;
}
// An absent login is allowed after a partial creation; a present one must have
// the preassigned SID. An absent or unstamped database is not owned evidence.
export function assertPartialP0Identity(intent,observed){
 validateP0Intent(intent);
 if(!observed||observed.metadataVisible!==true||observed.server!==intent.server||observed.database!==intent.names.database||!Number.isSafeInteger(observed.databaseId)||observed.databaseId<=4||typeof observed.createdAt!=='string'||!observed.createdAt||observed.owner!=='mssql-p0-harness'||observed.runId!==intent.names.database.slice('inattend_p0_'.length)||observed.marker!==intent.marker)throw new Error('Partial fixture ownership is not proven.');
 if(!Array.isArray(observed.files)||observed.files.length!==2||observed.files.some((p,i)=>p!==intent.files[i]))throw new Error('Partial fixture files do not match the intent.');
 if(!exact(observed.loginSids,fields))throw new Error('Partial fixture login metadata is incomplete.');
 for(const key of fields){const sid=observed.loginSids[key];if(sid!==null&&(typeof sid!=='string'||sid.toLowerCase()!==intent.loginSids[key].toLowerCase()))throw new Error('Partial fixture login identity mismatch.');}
 return true;
}
export async function writeP0Intent(path,intent){
 validateP0Intent(intent);const file=await open(path,'wx',0o600);
 try{await file.writeFile(JSON.stringify(intent,null,2)+'\n','utf8');await file.sync()}finally{await file.close()}
}
export async function readP0Intent(path){
 const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>16384)throw new Error('Invalid fixture intent file.');
 return validateP0Intent(JSON.parse(await readFile(path,'utf8')));
}
