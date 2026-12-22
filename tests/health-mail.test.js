import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import nodemailer from 'nodemailer'
import {notify,transport} from '../scripts/windows/health-mail.mjs'

test('monitor delivers to loopback SMTP once per change and retries failures',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'inattend-mail-'))
  const messages=[]
  const server=createServer(socket=>{
    socket.write('220 localhost ready\r\n')
    let buffer='',message=null
    socket.on('data',chunk=>{
      buffer+=chunk
      while(buffer.includes('\r\n')){
        const i=buffer.indexOf('\r\n'),line=buffer.slice(0,i)
        buffer=buffer.slice(i+2)
        if(message!==null){
          if(line!=='.'){message+=line+'\n';continue}
          messages.push(message)
          message=null
        }else if(line==='DATA'){message='';socket.write('354 send\r\n');continue}
        else if(line==='QUIT'){socket.end('221 bye\r\n');return}
        socket.write('250 OK\r\n')
      }
    })
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true})})
  const addresses={from:'monitor@example.invalid',to:'ops@example.invalid'}
  const file=join(dir,'state')
  const mail=nodemailer.createTransport({host:'127.0.0.1',port:server.address().port,ignoreTLS:true})
  const send=(issues,client=mail)=>notify({issues},file,addresses,client)
  await send([])
  const failed=['Check job InAttend - Offsite full']
  await assert.rejects(send(failed,{sendMail:async()=>({accepted:[]})}))
  await send(failed)
  await send(failed)
  await send([])
  await send([])
  assert.equal(messages.length,2)
  assert.match(messages[0],/Offsite full/)
  assert.match(messages[1],/monitoring recovered/)
  const config={...addresses,host:'smtp.example.invalid',port:587}
  assert.throws(()=>transport({...config,user:'demo'}))
  assert.throws(()=>transport({...config,ignoreTLS:true}))
  assert.equal(transport(config).options.requireTLS,true)
})
