import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const MAX_CONSUMED_DIGESTS = 200;

export function resolveInstallStatePath({ statePath, sqlitePath } = {}) {
  if (statePath) return resolve(statePath);
  if (process.env.INATTEND_INSTALL_STATE_PATH) return resolve(process.env.INATTEND_INSTALL_STATE_PATH);
  if (sqlitePath && sqlitePath !== ':memory:') {
    return resolve(`${sqlitePath}.install-state.json`);
  }
  return resolve(process.cwd(), '.data', 'installation-state.json');
}

export function hashSetupToken(token) {
  return createHash('sha256').update(`inattend-setup-token:v1:${String(token)}`, 'utf8').digest('hex');
}

export function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function readInstallState(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return { lifecycleState: 'CORRUPTED', consumedTokenDigests: [] };
  }
}

export function writeInstallState(filePath, record) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.install-state.${process.pid}.${randomUUID()}.tmp`);
  writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, filePath);
  return record;
}

export function isSetupLocked(state) {
  if (!state) return false;
  return state.lifecycleState === 'COMPLETED' || state.lifecycleState === 'LOCKED' || state.lifecycleState === 'CORRUPTED';
}

export function verifySetupToken({ provided, configured, state }) {
  if (isSetupLocked(state)) {
    return { ok: false, status: 409, error: `Setup is locked (state: ${state.lifecycleState}).` };
  }
  if (typeof configured !== 'string' || configured.length < 32) {
    return { ok: false, status: 403, error: 'Setup is disabled. Configure INATTEND_SETUP_KEY (32+ chars) on the server.' };
  }
  if (typeof provided !== 'string' || !safeTokenEqual(provided, configured)) {
    return { ok: false, status: 403, error: 'Setup key is invalid.' };
  }
  const digest = hashSetupToken(provided);
  const consumed = Array.isArray(state?.consumedTokenDigests) ? state.consumedTokenDigests : [];
  if (consumed.includes(digest)) {
    return { ok: false, status: 409, error: 'This setup token has already been used.' };
  }
  return { ok: true, digest };
}

export function markSetupCompleted(filePath, { activeDialect, tokenDigest, databaseName, schemaVersion }) {
  const prev = readInstallState(filePath) || {};
  const consumed = Array.isArray(prev.consumedTokenDigests) ? [...prev.consumedTokenDigests] : [];
  if (tokenDigest && !consumed.includes(tokenDigest)) consumed.push(tokenDigest);
  const now = new Date().toISOString();
  const next = {
    installationId: prev.installationId || randomUUID(),
    lifecycleState: 'COMPLETED',
    activeDialect,
    databaseName: databaseName || null,
    schemaVersion: Number.isSafeInteger(schemaVersion) ? schemaVersion : null,
    consumedTokenDigests: consumed.slice(-MAX_CONSUMED_DIGESTS),
    completedAt: now,
    updatedAt: now,
  };
  return writeInstallState(filePath, next);
}
