import {renderDigest} from '../../../shared/digest/render.js';
import {siteWeeklyOff} from '../onboarding/siteWeeklyOff.js';
import {computeDigest} from './previewRoutes.js';
export async function digestForScope(db,company,siteId,date,moduleState,zone='Asia/Kolkata'){
 if(siteId)return computeDigest(db,company,siteId,date,moduleState);
 const day=date||new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 if(!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Object.assign(new Error('Invalid date.'),{status:400});
 const overlaps=await db.query('SELECT employee_id,COUNT(DISTINCT site_id) AS n FROM employee_assignments WHERE company_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) GROUP BY employee_id HAVING COUNT(DISTINCT site_id)>1',[company,day,day]);
 if(overlaps.length)throw Object.assign(new Error('Company rollup cannot run while employee site assignments overlap.'),{status:409});
 const sites=await db.query("SELECT id FROM sites WHERE company_id=? AND status='Active' ORDER BY name",[company]);
 const details=[];for(const site of sites)details.push(await computeDigest(db,company,site.id,day,moduleState));
 const metrics={};for(const item of details)for(const [key,value] of Object.entries(item.metrics))metrics[key]=(metrics[key]||0)+value;
 const c=(await db.query('SELECT name FROM companies WHERE id=?',[company]))[0];
 return {date:day,site:'Company-wide',timeZone:'Each site’s local time',metrics,sites:details.map(({site,timeZone,metrics})=>({site,timeZone,metrics})),rendered:renderDigest({company:c?.name||'',site:'Company-wide',date:day,metrics}),notice:'Each site uses its own time zone for the selected local date. Outcomes are provisional; absences are confirmed records only.'};
}
export async function shouldSkipDigest(db,company,siteId,date){
 const holidays=await db.query('SELECT id FROM leave_holidays WHERE company_id=? AND holiday_date=?',[company,date]);if(holidays.length)return true;
 const sites=siteId?[{id:siteId}]:await db.query("SELECT id FROM sites WHERE company_id=? AND status='Active'",[company]);if(!sites.length)return true;
 const weekday=new Date(date+'T12:00:00Z').getUTCDay();for(const site of sites){const off=await siteWeeklyOff(db.query,company,site.id,date);if(!off.includes(weekday))return false;}return true;
}
