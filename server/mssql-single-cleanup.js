import {readFileSync} from 'node:fs'

// Provisioning DDL is stored separately from all runtime SQL.
const definition=readFileSync(new URL('./single-identity-cleanup.sql',import.meta.url),'utf8')
const targets=new Set(Array.from(definition.matchAll(/IF @operation=N'([a-z_]+)'/g),m=>m[1]))
if(targets.size!==20)throw Error('Incomplete cleanup definition')

export function singleCleanupSql(tenant){
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(tenant))throw Error('Invalid cleanup tenant')
  return definition.replace('__TENANT_ID__',tenant)
}

export function sharedCompanyQuery(query,company){
  return (sql,args=[])=>{
    const match=/^EXEC dbo\.inattend_scoped_delete_([a-z_]+)\s+\?,\s*\?$/i.exec(sql)
    if(!match||!targets.has(match[1]))return query(sql,args)
    if(args.length!==2||args[1]!==company||typeof args[0]!=='string'||!args[0]||args[0].length>400)
      throw Error('Invalid cleanup target or company')
    return query('EXEC dbo.inattend_single_identity_cleanup ?, ?, ?',[match[1],...args])
  }
}
