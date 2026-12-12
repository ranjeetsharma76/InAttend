import { openDatabase } from './database.js';
import { createApp } from './app.js';
import {basename} from 'node:path';
if(process.env.NODE_ENV==='production')throw new Error('Production deployment is not enabled until security, database-provider and operational reviews are complete.');
const db=await openDatabase({provider:process.env.DB_PROVIDER||'sqlite',url:process.env.DATABASE_URL,sqlitePath:process.env.SQLITE_PATH||'.data/inattend.db'});
const app=createApp(db,{setupKey:process.env.INATTEND_SETUP_KEY||'',previewData:process.env.INATTEND_PREVIEW==='1'||(db.provider==='sqlite'&&basename(process.env.SQLITE_PATH||'').toLowerCase()==='inattend-india-demo.db')});
const server=app.listen(5100,'127.0.0.1',()=>console.log('InAttend API listening at http://127.0.0.1:5100'));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await db.close();process.exit(0)}));
