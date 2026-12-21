// Explicit environment references avoid embedding passwords in the JSON routing map.
// The operating environment must still protect process variables and dumps.
export function resolveSingleOrgCredentials(options,env){
 const entries=options?.configuration?.entries,audit=options?.audit;
 if(!Array.isArray(entries)||!entries.length||!audit||!env)throw new Error('Invalid SQL Server credential configuration.');
 const used=new Set(),values=new Set();
 function resolve(connection){
  if(!connection||typeof connection!=='object'||Object.hasOwn(connection,'password')||typeof connection.passwordEnv!=='string'||!/^INATTEND_SQL_SECRET_[A-Z0-9_]{1,96}$/.test(connection.passwordEnv)||used.has(connection.passwordEnv)||!Object.hasOwn(env,connection.passwordEnv)||typeof env[connection.passwordEnv]!=='string'||!env[connection.passwordEnv]||values.has(env[connection.passwordEnv]))throw new Error('Invalid SQL Server credential configuration.');
  used.add(connection.passwordEnv);values.add(env[connection.passwordEnv]);const {passwordEnv,...rest}=connection;return {...rest,password:env[passwordEnv]};
 }
 return {...options,audit:resolve(audit),configuration:{...options.configuration,entries:entries.map(entry=>({...entry,runtime:resolve(entry?.runtime),bootstrap:resolve(entry?.bootstrap)}))}};
}
