import {createHash, randomUUID} from 'node:crypto';
import {requestScopedDb} from '../../db-scoped-view.js';
import {withLeaveSourceGuard} from './leaveSourceGuard.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const conflict = message => Object.assign(new Error(message), {status: 409, code: 'IDEMPOTENCY_CONFLICT'});

// The company row lock serializes the lookup, domain write, and saved response.
// A rollback therefore cannot leave a successful replay for a failed write.
export async function runLeaveWrite({db, req, action, payload, status}, work) {
  const raw = req.get('Idempotency-Key');
  if ((!raw || !raw.trim()) && db.provider === 'mssql') {
    throw Object.assign(new Error('Idempotency-Key is required for this action.'), {status: 400});
  }
  if (raw && (raw.length > 128 || !/^[\x21-\x7e]+$/.test(raw))) {
    throw Object.assign(new Error('Idempotency-Key must contain 1–128 visible ASCII characters.'), {status: 400});
  }
  const key = raw ? digest(JSON.stringify([req.user.id, raw])) : null;
  const endpoint = `leave-write:${digest(action)}`;
  const payloadHash = digest(JSON.stringify(payload));
  return withLeaveSourceGuard(() => requestScopedDb(db, req.user).transaction(async q => {
    const company = req.user.company_id;
    await q('UPDATE companies SET name=name WHERE id=?', [company]);
    if (key) {
      const rows = await q('SELECT response_status,response_json FROM api_idempotency_keys WHERE company_id=? AND endpoint=? AND idem_key=?', [company, endpoint, key]);
      if (rows.length) {
        const stored = JSON.parse(rows[0].response_json);
        if (stored.payloadHash !== payloadHash) throw conflict('Idempotency-Key was already used with a different request.');
        return {status: Number(rows[0].response_status), body: stored.body};
      }
    }
    const body = await work(q);
    if (key) await q('INSERT INTO api_idempotency_keys(id,company_id,endpoint,idem_key,response_status,response_json,created_at) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(), company, endpoint, key, status, JSON.stringify({payloadHash, body: body ?? null}), new Date().toISOString()]);
    return {status, body};
  }));
}
