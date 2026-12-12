import {GatewayQueue} from './domain/gateway-queue.js';
import {createMatrixPushGateway} from './matrix-push-gateway.js';
import {readFileSync} from 'node:fs';

// Loopback by default; a non-loopback listener requires an explicitly provided TLS certificate.
const env=process.env,queue=new GatewayQueue(env.INATTEND_GATEWAY_DB||'.data/matrix-outbox.db');
let server,timer;
try{
 const host=env.MATRIX_BIND||'127.0.0.1',loopback=['127.0.0.1','localhost','::1'].includes(host),hasTls=!!env.MATRIX_TLS_CERT&&!!env.MATRIX_TLS_KEY;
 if(Boolean(env.MATRIX_TLS_CERT)!==Boolean(env.MATRIX_TLS_KEY))throw new Error('Both MATRIX_TLS_CERT and MATRIX_TLS_KEY are required.');
 if(!loopback&&!hasTls)throw new Error('Non-loopback binding requires TLS.');
 if(!loopback&&(env.MATRIX_PASSWORD||'').length<16)throw new Error('Network gateway password must contain at least 16 characters.');
 const tls=hasTls?{cert:readFileSync(env.MATRIX_TLS_CERT),key:readFileSync(env.MATRIX_TLS_KEY)}:undefined;
 let lastHeartbeat=0;const onPoll=()=>{if(Date.now()-lastHeartbeat<30000)return;lastHeartbeat=Date.now();void queue.heartbeat({baseUrl:env.INATTEND_GATEWAY_URL||'http://127.0.0.1:5100',token:env.INATTEND_DEVICE_TOKEN}).catch(()=>console.error('Gateway check-in failed.'))};
 server=createMatrixPushGateway({queue,serial:env.MATRIX_SERIAL,deviceType:env.MATRIX_DEVICE_TYPE,username:env.MATRIX_USER,password:env.MATRIX_PASSWORD,config:{offset:env.MATRIX_UTC_OFFSET,entryCode:env.MATRIX_ENTRY_CODE,exitCode:env.MATRIX_EXIT_CODE,sequenceEpoch:env.MATRIX_SEQUENCE_EPOCH},tls,onPoll});
 if(!env.INATTEND_DEVICE_TOKEN)throw new Error('INATTEND_DEVICE_TOKEN is required.');
 const port=Number(env.MATRIX_PORT||5101);if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid Matrix gateway port.');
 server.listen(port,host,()=>console.log(`Matrix PUSH gateway listening with ${hasTls?'TLS':'loopback HTTP'}.`));
 let flushing=null;timer=setInterval(()=>{if(flushing)return;flushing=queue.flush({baseUrl:env.INATTEND_GATEWAY_URL||'http://127.0.0.1:5100',token:env.INATTEND_DEVICE_TOKEN}).catch(()=>console.error('Gateway delivery failed; events remain queued.')).finally(()=>{flushing=null})},5000);
 let stopping=false;const stop=()=>{if(stopping)return;stopping=true;clearInterval(timer);server.close(async()=>{if(flushing)await flushing;queue.close();process.exit(0)})};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}catch(e){console.error(e.message);queue.close();process.exitCode=1}
