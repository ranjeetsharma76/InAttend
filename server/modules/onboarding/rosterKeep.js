import {createHash} from 'node:crypto';
export function rosterFingerprint(r){return createHash('sha256').update(JSON.stringify(['id','employee_id','shift_date','status','shift_start','shift_end','capture_start','capture_end','grace_minutes','shift_master_id','shift_version'].map(k=>r[k]??null))).digest('hex')}
export function activeKeepRevision(revisions,roster,policyId){
 for(const row of revisions){let value;try{value=JSON.parse(row.after_data)}catch{continue}if(value?.kind==='weekly_off_keep'&&value.policyId===policyId&&value.rosterFingerprint===rosterFingerprint(roster))return true;}return false;
}
export async function loadKeepRevisions(q,company,rosterIds){
 const byRoster=new Map();for(let i=0;i<rosterIds.length;i+=500){const ids=rosterIds.slice(i,i+500);if(!ids.length)continue;const rows=await q(`SELECT roster_id,after_data FROM shift_roster_revisions WHERE company_id=? AND roster_id IN (${ids.map(()=>'?').join(',')}) ORDER BY created_at DESC,id DESC`,[company,...ids]);for(const row of rows){if(!byRoster.has(row.roster_id))byRoster.set(row.roster_id,[]);byRoster.get(row.roster_id).push(row)}}return byRoster;
}
