import http from 'node:http';
import https from 'node:https';
import {timingSafeEqual} from 'node:crypto';
import {previewMatrixEvent} from './domain/matrix-cosec.js';

const eq=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)};

// Matrix PUSH text-mode subset for one explicitly configured device. Local prototype only.
// Non-attendance events are retained for review; sequence rollover requires intervention.
export function createMatrixPushGateway({queue,serial,deviceType,username,password,config,tls,onPoll=()=>{}}){
 if(!queue||!serial||!['0','1','2','3','5','7'].includes(deviceType)||!username||!password||username.includes(':'))throw new Error('Complete Matrix device configuration is required.');
 const expectedSerial=serial.toUpperCase();if(!/^[A-Z0-9]{1,12}$/.test(expectedSerial))throw new Error('Invalid Matrix serial.');
 previewMatrixEvent({'serial-no':expectedSerial,'device-type':deviceType,'seq-no':'1',evt_id:'101','field-1':'1','field-3':config?.entryCode,'date-yyyy':'2026','date-mm':'01','date-dd':'01','time-hh':'00','time-mm':'00','time-ss':'00'},config||{});
 const handler=(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'});res.end(body)};
  const auth=(req.headers.authorization||'').match(/^Basic ([A-Za-z0-9+/=]+)$/);let pair='';try{pair=auth?Buffer.from(auth[1],'base64').toString('utf8'):''}catch{}
  if(!auth||!eq(pair,`${username}:${password}`)){res.setHeader('www-authenticate','Basic realm="Matrix gateway"');return reply(401,'status=0')}
  if(req.method!=='GET'||!req.url||req.url.length>8192)return reply(400,'status=0');
  let url;try{url=new URL(req.url,'http://127.0.0.1')}catch{return reply(400,'status=0')}
  const params={};for(const [k,v] of url.searchParams){if(Object.hasOwn(params,k))return reply(400,'status=0');params[k]=v}
  if(params['serial-no']?.toUpperCase()!==expectedSerial||params['device-type']!==deviceType)return reply(403,'status=0');
  if(url.pathname==='/login')return reply(200,'poll-interval=15 poll-duration=10 poll-count=3 status=1 format=0');
  if(url.pathname==='/poll'){try{onPoll()}catch{}return reply(200,'cmd-avlbl=0 cnfg-avlbl=0 status=1')}
  if(url.pathname==='/setevent'){
   try{if(params.evt_id==='101')queue.enqueueMatrix(params,config);else{if(params.evt_id==='452'&&queue.rolloverAcknowledged(params,config.sequenceEpoch))return reply(200,'status=1');queue.quarantineMatrix(params,config);if(params.evt_id==='452')return reply(409,'status=0')}return reply(200,'status=1')}catch{return reply(400,'status=0')}
  }
  return reply(404,'status=0');
 };
 const server=tls?https.createServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2'},handler):http.createServer(handler);
 server.requestTimeout=15000;server.headersTimeout=10000;return server;
}
