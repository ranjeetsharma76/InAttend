import {requestScopedDb} from './db-scoped-view.js';
import { z } from 'zod';

// Per-user UI preferences. These are presentation choices only: they never grant access.
// Scope "global" holds shell preferences; "workspace:<id>" holds dashboard preferences for that workspace.
const workspaceId = z.enum(['my','manager','hr','ops','system','site']);
const widgetId = z.string().regex(/^[a-z0-9-]{1,40}$/);
const scopeSchema = z.string().regex(/^(global|workspace:(my|manager|hr|ops|system))$/);
const globalSchema = z.object({
  theme: z.enum(['light','dark','system']).optional(),
  palette: z.enum(['classic','midnight','executive','sapphire','graphite','oxford','indigo','ocean','platinum']).optional(),
  density: z.enum(['compact','comfortable']).optional(),
  workspace: workspaceId.optional(),
  companyId: z.string().uuid().optional(),
  sidebarCollapsed: z.boolean().optional(),
  pageSize: z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)]).optional(),
  numberFormat: z.enum(['indian','international']).optional(),
  highlightExceptions: z.boolean().optional()
}).strict();
const workspaceSchema = z.object({
  tab: z.enum(['attendance','leave']).optional(),
  hiddenWidgets: z.array(widgetId).max(40).optional(),
  widgetOrder: z.array(widgetId).max(40).optional()
}).strict();

export function registerPreferences(app,{db,auth,wrap}) {
  app.get('/api/preferences',auth,wrap(async(req,res)=>{
    const rows=await requestScopedDb(db,req.user).query('SELECT scope,data FROM company_user_preferences WHERE user_id=? AND company_id=?',[req.user.id,req.user.company_id]);
    const result={};
    for(const row of rows){try{result[row.scope]=JSON.parse(row.data)}catch{result[row.scope]={}}}
    res.json(result);
  }));
  app.put('/api/preferences/:scope',auth,wrap(async(req,res)=>{
    const scope=scopeSchema.parse(req.params.scope);
    const data=(scope==='global'?globalSchema:workspaceSchema).parse(req.body);
    const text=JSON.stringify(data),now=new Date().toISOString();
    await db.scopedTransaction(req.user,async q=>{
      const rows=await q('SELECT scope FROM company_user_preferences WHERE user_id=? AND scope=? AND company_id=?',[req.user.id,scope,req.user.company_id]);
      if(rows.length)await q('UPDATE company_user_preferences SET data=?,updated_at=? WHERE user_id=? AND scope=? AND company_id=?',[text,now,req.user.id,scope,req.user.company_id]);
      else await q('INSERT INTO company_user_preferences(user_id,company_id,scope,data,updated_at) VALUES(?,?,?,?,?)',[req.user.id,req.user.company_id,scope,text,now]);
    });
    res.status(204).end();
  }));
}
