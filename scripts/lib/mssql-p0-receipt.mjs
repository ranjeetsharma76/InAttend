// Receipt files contain fixture identities only; credentials never belong here.
import {open,readFile,lstat} from 'node:fs/promises';
import {isAbsolute,win32} from 'node:path';
import {assertFixtureIdentity,assertFixtureNames} from './mssql-p0-harness.mjs';

const keys=['version','server','names','databaseId','createdAt','marker','files','loginSids','tempFiles'];
const exactKeys=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===allowed.length&&allowed.every(key=>Object.hasOwn(value,key));

export function validateP0Receipt(value){
 if(!exactKeys(value,keys)||value.version!==1)throw new Error('Invalid fixture receipt format.');
 assertFixtureNames(value.names);
 if(!exactKeys(value.names,['database','migration','bootstrap','runtime'])||!exactKeys(value.loginSids,['migration','bootstrap','runtime']))throw new Error('Invalid fixture receipt identities.');
 if(!Array.isArray(value.tempFiles)||value.tempFiles.length>20||value.tempFiles.some(p=>typeof p!=='string'||!isAbsolute(p)||p.includes('\0')))throw new Error('Invalid fixture temporary paths.');
 if(typeof value.server!=='string'||!/^[-A-Za-z0-9_]+$/.test(value.server)||typeof value.createdAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(value.createdAt))throw new Error('Invalid fixture server or creation time.');
 if(!Array.isArray(value.files)||value.files.length!==2||value.files.some(p=>typeof p!=='string'||!/^[A-Za-z]:\\/.test(p)||p.split(/[\\/]+/).includes('..')||p.includes('\0'))||win32.normalize(value.files[0]).toLowerCase()===win32.normalize(value.files[1]).toLowerCase())throw new Error('Invalid fixture database files.');
 const observed={server:value.server,database:value.names.database,databaseId:value.databaseId,createdAt:value.createdAt,marker:value.marker,files:[...value.files],loginSids:{...value.loginSids},metadataVisible:true};
 assertFixtureIdentity(value,observed);
 return value;
}

export async function writeP0Receipt(path,receipt){
 validateP0Receipt(receipt);
 const file=await open(path,'wx',0o600);
 try{await file.writeFile(JSON.stringify(receipt,null,2)+'\n','utf8');await file.sync()}finally{await file.close()}
}

export async function readP0Receipt(path){
 const stat=await lstat(path);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size>16384)throw new Error('Invalid fixture receipt file.');
 return validateP0Receipt(JSON.parse(await readFile(path,'utf8')));
}
