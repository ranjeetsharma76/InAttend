import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {resolve,dirname} from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

// Transpile the actual component in memory; replace only its image and unrelated
// local dependencies. No build output, browser or server is started.
function loadComponent(path){
 const filename=resolve(path);
 const source=readFileSync(filename,'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod=new Module(filename);mod.filename=filename;mod.paths=Module._nodeModulePaths(dirname(filename));
 const require=createRequire(filename);
 mod.require=id=>{
  if(id==='../components/brand/InAttendLogo')return {InAttendLogo:()=>null};
  if(id==='../components/brand/CompanyBrandMark')return {CompanyBrandMark:()=>null};
  if(id==='../api')return {api:()=>{throw Error('UI render must not call API')}};
  if(id==='./SetupWizard')return {SetupWizard:loadComponent('src/features/SetupWizard.tsx')};
  if(id.endsWith('.jpg'))return 'synthetic-image';
  return require(id);
 };
 mod._compile(compiled,filename);return mod.exports.Auth||mod.exports.SetupWizard;
}
const loadAuth=()=>loadComponent('src/features/Auth.tsx');

test('recovery state renders guidance without a setup, sign-in or preview form',()=>{
 const Auth=loadAuth();
 const html=renderToStaticMarkup(React.createElement(Auth,{setupRequired:true,setupRecoveryRequired:true,setupEnabled:true,previewData:true,onLogin:()=>{}}));
 assert.match(html,/Setup needs attention/);assert.match(html,/Contact your system administrator/);
 assert.doesNotMatch(html,/<form\b|name="setupKey"|name="username"|Create organization|Quick workspace sign-in/);
});

test('normal empty-installation and sign-in states retain their forms',()=>{
 const Auth=loadAuth();
 const setup=renderToStaticMarkup(React.createElement(Auth,{setupRequired:true,setupEnabled:true,dbProvider:'sqlite',onLogin:()=>{}}));
 const login=renderToStaticMarkup(React.createElement(Auth,{setupRequired:false,setupEnabled:true,onLogin:()=>{}}));
 assert.match(setup,/Choose a database/);assert.match(setup,/SQLite/);assert.match(setup,/Continue/);
 assert.match(login,/name="username"/);assert.match(login,/Sign in to inAttend/);
});

test('guided setup fails closed when the server database is not SQLite',()=>{
 const Wizard=loadComponent('src/features/SetupWizard.tsx');
 for(const dbProvider of ['mssql','postgres',undefined]){
  const html=renderToStaticMarkup(React.createElement(Wizard,{setupEnabled:true,dbProvider,onComplete:()=>{}}));
  assert.match(html,/requires a server configured with SQLite/);
  assert.match(html,/<button[^>]*disabled[^>]*>Continue<\/button>/);
 }
 const mssqlHtml=renderToStaticMarkup(React.createElement(Wizard,{setupEnabled:true,dbProvider:'mssql',onComplete:()=>{}}));
 assert.match(mssqlHtml,/Microsoft SQL Server — not yet available/);
 assert.match(mssqlHtml,/never enter database passwords in the browser/i);
 assert.doesNotMatch(mssqlHtml,/verified through migration 0081/i);
});
