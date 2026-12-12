// Local adapter outbox tooling. This is not a Matrix PUSH server or hardware driver.
import {GatewayQueue} from './domain/gateway-queue.js';

const command=process.argv[2],path=process.env.INATTEND_GATEWAY_DB;
if(!path||!['enqueue','flush','status','quarantine','ack-rollover'].includes(command)){
 console.error('Set INATTEND_GATEWAY_DB and choose enqueue, flush, status, quarantine or ack-rollover.');process.exitCode=2;
}else{
 const queue=new GatewayQueue(path);
 try{
  if(command==='status')console.log(JSON.stringify(queue.list()));
  else if(command==='quarantine')console.log(JSON.stringify(queue.listQuarantine()));
  else if(command==='ack-rollover')console.log(JSON.stringify(queue.acknowledgeRollover(process.argv[3],process.argv[4],process.argv.slice(5).join(' '))));
  else if(command==='flush')console.log(JSON.stringify(await queue.flush({baseUrl:process.env.INATTEND_GATEWAY_URL||'http://127.0.0.1:5100',token:process.env.INATTEND_DEVICE_TOKEN||''})));
  else{let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>32768)throw new Error('Input too large.')}const data=JSON.parse(input);console.log(JSON.stringify(queue.enqueueMatrix(data.event,data.config)))}
 }catch(e){console.error(e instanceof SyntaxError?'Invalid JSON input.':e.message);process.exitCode=1}finally{queue.close()}
}
