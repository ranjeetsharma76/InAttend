import {useEffect,useState} from 'react';
import {api} from '../../api';
import {Panel} from '../../components/ui';
import {OutcomeReview} from './OutcomeReview';
type Site={id:string;name:string};
export function OutcomeReviewWorkspace(){
 const [sites,setSites]=useState<Site[]>([]),[site,setSite]=useState(''),[date,setDate]=useState(''),[error,setError]=useState('');
 useEffect(()=>{void api<Site[]>('/org/sites').then(setSites).catch(e=>setError((e as Error).message))},[]);
 return <Panel title="Attendance outcome review" sub="Confirm completed shifts for the owner digest."><div className="panel-body"><div className="toolbar"><label>Site<select value={site} onChange={e=>setSite(e.target.value)}><option value="">Select site</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Attendance date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label></div>{error&&<p role="alert">{error}</p>}<OutcomeReview site={site} date={date} onConfirmed={()=>{}}/></div></Panel>;
}
