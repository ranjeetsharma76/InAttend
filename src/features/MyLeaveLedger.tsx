import {api} from '../api';
import {ErrorState,Loading,Panel,Pill,useData} from '../components/ui';
import {dateTime} from '../lib/time';
type Entry={id:string;days:number;reason:string;created_at:string;entry_type:string;effective_date:string;leave_type:string};
const tone=(t:string)=>t==='debit'||t==='lapse'?'bad':t==='reversal'?'info':'ok';
export function MyLeaveLedger(){
 const l=useData(()=>api<Entry[]>('/self/leave-ledger'),[]);
 return <Panel title="Balance ledger" sub="Latest 100 credits, accruals, deductions, reversals and year-end lapses.">{l.loading?<Loading/>:l.error?<ErrorState error={l.error}/>:<div className="table-scroll" role="region" aria-label="Leave balance ledger" tabIndex={0}><table><thead><tr><th>Effective</th><th>Leave type</th><th>Entry</th><th>Days</th><th>Reason</th><th>Recorded</th></tr></thead><tbody>{(l.data||[]).map(x=><tr key={x.id}><td className="mono">{x.effective_date}</td><td>{x.leave_type}</td><td><Pill tone={tone(x.entry_type) as 'ok'}>{x.entry_type}</Pill></td><td className={`mono ${Number(x.days)<0?'tone-bad':'tone-ok'}`}>{Number(x.days)>0?'+':''}{Number(x.days)}</td><td style={{whiteSpace:'normal'}}>{x.reason}</td><td className="mono">{dateTime(x.created_at)}</td></tr>)}{!l.data?.length&&<tr><td colSpan={6} className="empty">No balance activity.</td></tr>}</tbody></table></div>}</Panel>;
}
