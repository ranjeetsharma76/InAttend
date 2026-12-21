import {BlockList,isIPv4} from 'node:net'
import {createServer} from 'node:https'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

export function lanPolicy({address,hostname,network,prefix}) {
  if (!isIPv4(address) || !isIPv4(network) || !Number.isInteger(prefix) || prefix<8 || prefix>32 ||
      typeof hostname!=='string' || !/^[a-z0-9-]{1,63}$/i.test(hostname)) throw Error('Invalid LAN configuration')
  const local=new BlockList()
  local.addSubnet('10.0.0.0',8)
  local.addSubnet('172.16.0.0',12)
  local.addSubnet('192.168.0.0',16)
  const subnet=new BlockList()
  subnet.addSubnet(network,prefix)
  if (!local.check(address) || !subnet.check(address)) throw Error('Expected private address on the configured subnet')
  const hosts=new Set([hostname.toLowerCase(),address])
  return (ip,host,origin)=>{
    const authority=String(host||'').toLowerCase().replace(/:443$/,'')
    return isIPv4(ip) && local.check(ip) && subnet.check(ip) && hosts.has(authority)
      && (origin===undefined || origin==='https://'+authority)
  }
}

export function startLan(app,folder) {
  const config=JSON.parse(readFileSync(join(folder,'config.json'),'utf8').replace(/^\uFEFF/,''))
  const allowed=lanPolicy(config)
  const listener=createServer({
    pfx:readFileSync(join(folder,'server.pfx')),passphrase:config.passphrase,minVersion:'TLSv1.2',
    headersTimeout:15000,requestTimeout:60000
  },(req,res)=>{
    if(!allowed(req.socket.remoteAddress,req.headers.host,req.headers.origin)){
      res.writeHead(403);res.end();return
    }
    // Direct TLS only. Never use client-provided forwarding metadata.
    for (const key of Object.keys(req.headers)) {
      if(key==='forwarded'||key.startsWith('x-forwarded-'))delete req.headers[key]
    }
    if(req.headers.host.endsWith(':443'))req.headers.host=req.headers.host.slice(0,-4)
    req.headers.host=req.headers.host.toLowerCase()
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Content-Security-Policy','frame-ancestors none')
    app(req,res)
  })
  listener.on('error',error=>console.error('LAN HTTPS unavailable:',error.code))
  listener.listen(443,config.address)
  return listener
}
