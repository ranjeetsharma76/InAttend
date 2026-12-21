import {X509Certificate} from 'node:crypto'
import {readFileSync} from 'node:fs'
import https from 'node:https'
import assert from 'node:assert/strict'
import {hostname} from 'node:os'
import {join} from 'node:path'

const cert = new X509Certificate(readFileSync(process.argv[2] || join(process.env.ProgramFiles,'InAttend','InAttend-LAN.cer')))
const address=cert.subjectAltName.match(/IP Address:([0-9.]+)/)?.[1]
const name=hostname().split('.')[0].toLowerCase()
assert.ok(cert.checkHost(name) && cert.checkIP(address))
if(!process.argv.includes('--allow-renewal-window')){
  assert.ok(Date.parse(cert.validTo)>Date.now()+30*86400000,'Renew LAN certificate')
}
for(const host of [name,address]){
  const data=await new Promise((resolve,reject)=>{
    const req=https.get({host,path:'/api/health',ca:cert.toString(),minVersion:'TLSv1.2',family:4,
      lookup:(_host,_options,cb)=>cb(null,address,4),timeout:5000},res=>{
      let body=''
      res.on('data',chunk=>body+=chunk)
      res.on('end',()=>resolve({status:res.statusCode,body,headers:res.headers}))
    })
    req.on('timeout',()=>req.destroy(Error('HTTPS timeout')))
    req.on('error',reject)
  })
  assert.equal(data.status,200)
  assert.ok(JSON.parse(data.body).ok)
  assert.ok(data.headers['strict-transport-security'])
  assert.equal(data.headers['x-frame-options'],'DENY')
}
console.log('Verified HTTPS for',name,address,'SHA256',cert.fingerprint256)
