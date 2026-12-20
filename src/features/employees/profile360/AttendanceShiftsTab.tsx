import {Pill} from '../../../components/ui';
import {dateTime,shortDate} from '../../../lib/time';
import type {Profile360} from '../../employee360/types';

export function AttendanceShiftsTab({attendance}:{attendance:Profile360['attendance']}){
  const onTime=attendance.onTimePct!==null&&attendance.onTimePct!==undefined?`${attendance.onTimePct}%`:'—';
  const avgHrs=attendance.avgDailyHours!==null&&attendance.avgDailyHours!==undefined?`${attendance.avgDailyHours} hrs`:'—';

  return <div className="stack" style={{gap:12}}>
    <div className="e360-kpi-3" role="group" aria-label="Attendance performance KPIs">
      <div className="e360-kpi-card">
        <small>On-time punctuality (30d)</small>
        <strong className="mono tabular-nums tone-ok">{onTime}</strong>
        <span>{attendance.punchesCount} punch(es) across {attendance.shiftsCount} rostered shift(s)</span>
      </div>
      <div className="e360-kpi-card">
        <small>Avg daily hours</small>
        <strong className="mono tabular-nums">{avgHrs}</strong>
        <span>Based on paired IN/OUT punches</span>
      </div>
      <div className="e360-kpi-card">
        <small>Pending regularizations</small>
        <strong className={`mono tabular-nums ${attendance.pendingRegularizations?'tone-warn':''}`}>{attendance.pendingRegularizations}</strong>
        <span>{attendance.pendingWorkModes} pending WFH / OD request(s)</span>
      </div>
    </div>

    <div className="form-section">
      <h4>Recent rostered shifts</h4>
      {attendance.recentShifts.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No rostered shifts in the last 30 days.</p>:
        <div className="table-scroll">
          <table>
            <thead><tr><th>Date</th><th>Shift</th><th>Window</th><th>Status</th></tr></thead>
            <tbody>
              {attendance.recentShifts.map(s=><tr key={s.id}>
                <td className="mono tabular-nums"><strong>{shortDate(s.shift_date)}</strong></td>
                <td>{s.shift_name||'Dated shift'}{s.shift_code&&<small className="mono"> ({s.shift_code})</small>}</td>
                <td className="mono tabular-nums">{s.start_time&&s.end_time?`${s.start_time} – ${s.end_time}`:`${dateTime(s.shift_start)}`}</td>
                <td><Pill tone={s.status==='Published'?'ok':'neutral'}>{s.status}</Pill></td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </div>

    <div className="form-section" style={{marginBottom:0}}>
      <h4>Recent raw punches</h4>
      {attendance.recentPunches.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No punches recorded in the last 30 days.</p>:
        <div className="table-scroll">
          <table>
            <thead><tr><th>Timestamp</th><th>Direction</th><th>Work mode</th><th>Source</th></tr></thead>
            <tbody>
              {attendance.recentPunches.map(x=><tr key={x.id}>
                <td className="mono tabular-nums">{dateTime(x.occurred_at)}</td>
                <td><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill></td>
                <td>{x.work_mode?<Pill tone={x.work_mode==='WFH'?'violet':'info'}>{x.work_mode}</Pill>:'—'}</td>
                <td>{x.source}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </div>
  </div>;
}
