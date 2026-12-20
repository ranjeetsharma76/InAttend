import test from 'node:test';
import assert from 'node:assert/strict';
import {verifySchema,startupSchemaMode} from '../server/db-schema-mode.js';
import {openDatabase} from '../server/database.js';

test('development can request read-only startup without weakening production',()=>{
 assert.equal(startupSchemaMode({provider:'mssql',production:false,requested:'verify'}),'verify');
 assert.equal(startupSchemaMode({provider:'mssql',production:true,requested:'migrate'}),'verify');
 assert.equal(startupSchemaMode({provider:'mssql',production:false}),'migrate');
 assert.throws(()=>startupSchemaMode({provider:'mssql',production:false,requested:'unknown'}),/Invalid/);
});

test('schema verification is read-only and rejects missing, altered and newer migrations',async()=>{
 const migrations=[{version:1,name:'baseline'},{version:3,name:'roles'}],calls=[];
 const query=rows=>async sql=>{calls.push(sql);return rows};
 assert.equal(await verifySchema(query([{version:1,name:'baseline'},{version:3,name:'roles'}]),migrations),3);
 await assert.rejects(verifySchema(query([{version:3,name:'roles'}]),migrations),/missing: 1/);
 await assert.rejects(verifySchema(query([{version:1,name:'wrong'},{version:3,name:'roles'}]),migrations),/mismatched: 1/);
 await assert.rejects(verifySchema(query([{version:1,name:'baseline'},{version:3,name:'roles'},{version:4,name:'future'}]),migrations),/newer: 4/);
 await assert.rejects(verifySchema(async()=>{throw Error('table absent')},migrations),/dedicated migration command/);
 assert.ok(calls.every(sql=>sql==='SELECT version,name FROM schema_migrations'));
});

test('verify mode does not create a schema in an empty SQLite database',async()=>{
 await assert.rejects(openDatabase({provider:'sqlite',sqlitePath:':memory:',schemaMode:'verify'}),/dedicated migration command/);
 await assert.rejects(openDatabase({provider:'sqlite',sqlitePath:':memory:',schemaMode:'invalid'}),/schema mode/);
});
