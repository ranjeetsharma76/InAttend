import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {z} from 'zod'
import nodemailer from 'nodemailer'

const profile = z.object({
  host:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/),
  port:z.union([z.literal(465),z.literal(587),z.literal(25)]),
  from:z.string().email(), to:z.string().email(),
  user:z.string().min(1).optional()
}).strict()

export function transport(config, password) {
  const {host,port,user}=profile.parse(config)
  if(user && !password)throw Error('SMTP password missing')
  return nodemailer.createTransport({
    host,port,secure:port===465,requireTLS:true,tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},
    auth:user?{user,pass:password}:undefined,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000,
    disableFileAccess:true,disableUrlAccess:true
  })
}

export async function notify({issues,renewal}, file, {from,to}, mail) {
  const lines=[...issues].sort()
  if(renewal)lines.push('HTTPS certificate renewal window in days — '+renewal.window)
  const state=JSON.stringify({lines,to})
  let previous
  try{previous=JSON.parse(readFileSync(file,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
  if(previous && JSON.stringify(previous)===state)return false
  if(lines.length || (previous?.lines.length && previous.to===to)){
    const subject=lines.length?'InAttend needs attention':'InAttend monitoring recovered'
    const result=await mail.sendMail({from,to,subject,text:lines.join('\n')||'All monitored checks are clear.'})
    if(!result.accepted?.length)throw Error('Message rejected')
  }
  writeFileSync(file+'.tmp',state,{mode:0o600})
  renameSync(file+'.tmp',file)
  return true
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const config=JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''))
    const mail=transport(config,process.env.INATTEND_MONITOR_PASSWORD)
    await notify(JSON.parse(readFileSync(0,'utf8')),process.argv[3],config,mail)
  }catch{
    console.error('InAttend alert delivery failed. Check SMTP settings and monitor account access.')
    process.exitCode=1
  }
}
