import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Dialog } from '../../components/ui';
import { shortDate } from '../../lib/time';

type TeamMember = { id: string; employee_number: string; display_name: string };
type LeaveType = { id: string; code: string; name: string };
type RosterItem = {
  id: string;
  employee_id: string;
  shift_date: string;
  shift_start: string;
  shift_end: string;
  shift_code?: string | null;
  shift_name?: string | null;
  display_name: string;
  employee_number: string;
};
type ActionContext = { members: TeamMember[]; leaveTypes: LeaveType[]; rosters: RosterItem[] };

const fmtShiftOpt = (r: RosterItem) => {
  const s = new Date(r.shift_start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const e = new Date(r.shift_end).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return `${r.display_name} (${r.employee_number}) · ${shortDate(r.shift_date)} · ${r.shift_name || r.shift_code || 'Shift'} ${s}–${e}`;
};

export function SwapShiftModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [ctx, setCtx] = useState<ActionContext | null>(null);
  const [rosterAId, setRosterAId] = useState('');
  const [rosterBId, setRosterBId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setReason('');
    api<ActionContext>('/team/action-context')
      .then(data => {
        setCtx(data);
        const first = data.rosters[0]?.id || '';
        const firstEmp = data.rosters[0]?.employee_id || '';
        const second = data.rosters.find(r => r.employee_id !== firstEmp)?.id || '';
        setRosterAId(first);
        setRosterBId(second);
      })
      .catch(e => setErr((e as Error).message));
  }, [open]);

  async function submit() {
    if (!rosterAId || !rosterBId || !reason.trim()) return;
    setBusy(true);
    setErr('');
    try {
      await api('/team/swaps/direct', {
        method: 'POST',
        body: JSON.stringify({ rosterAId, rosterBId, reason: reason.trim() }),
      });
      onDone('Team shift swap completed and audited.');
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const rosters = ctx?.rosters || [];
  const selectedA = rosters.find(r => r.id === rosterAId);
  const secondOptions = rosters.filter(r => !selectedA || r.employee_id !== selectedA.employee_id);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Swap team shifts"
      sub="Reassign two published rosters across active direct or extended team members."
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !rosterAId || !rosterBId || reason.trim().length < 3}
            onClick={() => void submit()}
          >
            {busy ? 'Swapping…' : 'Confirm shift swap'}
          </button>
        </>
      }
    >
      <div className="stack">
        <label>
          First employee shift
          <select value={rosterAId} onChange={e => {
            const nextA = e.target.value;
            setRosterAId(nextA);
            const empA = rosters.find(r => r.id === nextA)?.employee_id;
            if (empA && rosters.find(r => r.id === rosterBId)?.employee_id === empA) {
              setRosterBId(rosters.find(r => r.employee_id !== empA)?.id || '');
            }
          }}>
            {rosters.map(r => <option key={r.id} value={r.id}>{fmtShiftOpt(r)}</option>)}
            {!rosters.length && <option value="">No upcoming published shifts</option>}
          </select>
        </label>
        <label>
          Swap with employee shift
          <select value={rosterBId} onChange={e => setRosterBId(e.target.value)}>
            {secondOptions.map(r => <option key={r.id} value={r.id}>{fmtShiftOpt(r)}</option>)}
            {!secondOptions.length && <option value="">No eligible second employee shift</option>}
          </select>
        </label>
        <label>
          Operational reason
          <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="e.g. Shift coverage handoff requested by site lead" required />
        </label>
        {err && <div className="alert error" role="alert">{err}</div>}
      </div>
    </Dialog>
  );
}

export function RequestOnBehalfModal({
  open,
  defaultDate,
  leaveOn = true,
  onClose,
  onDone,
}: {
  open: boolean;
  defaultDate: string;
  leaveOn?: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [ctx, setCtx] = useState<ActionContext | null>(null);
  const [kind, setKind] = useState<'leave' | 'work_mode' | 'regularization'>(leaveOn ? 'leave' : 'regularization');
  const [employeeId, setEmployeeId] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [from, setFrom] = useState(defaultDate);
  const [to, setTo] = useState(defaultDate);
  const [mode, setMode] = useState<'WFH' | 'OnDuty'>('WFH');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [punchTime, setPunchTime] = useState('09:30');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setReason('');
    setFrom(defaultDate);
    setTo(defaultDate);
    api<ActionContext>('/team/action-context')
      .then(data => {
        setCtx(data);
        setEmployeeId(prev => prev || data.members[0]?.id || '');
        setLeaveTypeId(prev => prev || data.leaveTypes[0]?.id || '');
      })
      .catch(e => setErr((e as Error).message));
  }, [open, defaultDate]);

  async function submit() {
    if (!employeeId || reason.trim().length < 3) return;
    setBusy(true);
    setErr('');
    try {
      const occurredAt = kind === 'regularization'
        ? new Date(`${from}T${punchTime}:00+05:30`).toISOString()
        : undefined;
      await api('/team/requests/on-behalf', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          employeeId,
          reason: reason.trim(),
          from,
          to: kind === 'regularization' ? undefined : to,
          ...(kind === 'leave' && leaveTypeId ? { leaveTypeId } : {}),
          ...(kind === 'work_mode' ? { mode } : {}),
          ...(kind === 'regularization' ? { occurredAt, direction } : {}),
        }),
      });
      window.dispatchEvent(new Event('inattend:approvals-changed'));
      onDone('Request submitted on employee’s behalf.');
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Submit request on behalf"
      sub="Create a pending leave, WFH / On-Duty, or punch regularization request for a team member."
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !employeeId || reason.trim().length < 3}
            onClick={() => void submit()}
          >
            {busy ? 'Submitting…' : 'Submit request'}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="grid g-2">
          <label>
            Team member
            <select value={employeeId} onChange={e => setEmployeeId(e.target.value)}>
              {(ctx?.members || []).map(m => (
                <option key={m.id} value={m.id}>{m.display_name} ({m.employee_number})</option>
              ))}
            </select>
          </label>
          <label>
            Request category
            <select value={kind} onChange={e => setKind(e.target.value as 'leave' | 'work_mode' | 'regularization')}>
              {leaveOn && <option value="leave">Leave request</option>}
              <option value="work_mode">WFH / On-Duty</option>
              <option value="regularization">Punch regularization</option>
            </select>
          </label>
        </div>

        {kind === 'leave' && (
          <label>
            Leave type
            <select value={leaveTypeId} onChange={e => setLeaveTypeId(e.target.value)}>
              {(ctx?.leaveTypes || []).map(t => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
            </select>
          </label>
        )}

        {kind === 'work_mode' && (
          <label>
            Work mode
            <select value={mode} onChange={e => setMode(e.target.value as 'WFH' | 'OnDuty')}>
              <option value="WFH">Work From Home (WFH)</option>
              <option value="OnDuty">On-Duty / Client Site</option>
            </select>
          </label>
        )}

        <div className="grid g-2">
          <label>
            {kind === 'regularization' ? 'Attendance date' : 'From date'}
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} />
          </label>
          {kind === 'regularization' ? (
            <div className="grid g-2">
              <label>
                Direction
                <select value={direction} onChange={e => setDirection(e.target.value as 'IN' | 'OUT')}>
                  <option value="IN">IN punch</option>
                  <option value="OUT">OUT punch</option>
                </select>
              </label>
              <label>
                Local time
                <input type="time" value={punchTime} onChange={e => setPunchTime(e.target.value)} />
              </label>
            </div>
          ) : (
            <label>
              To date
              <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} />
            </label>
          )}
        </div>

        <label>
          Reason
          <textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="Enter supporting reason for audit trail" required />
        </label>
        {err && <div className="alert error" role="alert">{err}</div>}
      </div>
    </Dialog>
  );
}
