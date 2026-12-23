import express from 'express';
import {resolve} from 'node:path';

export function serveProductionAssets(app,distDir){
 app.use('/assets',express.static(resolve(distDir,'assets'),{maxAge:'1y',immutable:true}));
 // A missing hashed bundle must never fall through to the HTML application shell.
 app.use('/assets',(_req,res)=>res.status(404).set('Cache-Control','no-store').end());
 app.use(express.static(distDir,{setHeaders:(res,filePath)=>{
  if(filePath.endsWith('index.html')||filePath.endsWith('sw.js'))res.setHeader('Cache-Control','no-cache, no-store, must-revalidate');
 }}));
 app.get('*',(_req,res)=>{
  res.set('Cache-Control','no-cache, no-store, must-revalidate');
  res.sendFile(resolve(distDir,'index.html'));
 });
}
