// Authoritative v2 SQL Server company inventory attestation, v1->v2 checkpoint transition & verifier.
// See mssql-company-attestation-health.mjs for SID-bound cert checks, canonical hashers & v1 validator.
import { randomUUID } from 'node:crypto';
import {
  HEX64_RE, DEFAULT_MAX_ATTESTATION_AGE_MS, parseCount, toHex,
  computeCompanyInventoryHash, computeAttestationEntryHash, computeAttestationV2Hash,
  checkAttestationHealth, validateV1ChainPrefix,
} from './mssql-company-attestation-health.mjs';

export { computeCompanyInventoryHash, computeAttestationEntryHash, computeAttestationV2Hash, DEFAULT_MAX_ATTESTATION_AGE_MS };

async function writeAttestationCore(q, { meta, cleanReason, nowIso, transitionMode = false }) {
  const companies = await q('SELECT id FROM dbo.companies WITH (TABLOCKX, HOLDLOCK) ORDER BY LOWER(id)');
  const bcRows = await q('SELECT company_count FROM dbo.inattend_bootstrap_counters WITH (UPDLOCK, HOLDLOCK) WHERE id = 1');
  const stRows = await q('SELECT change_version, company_count FROM dbo.inattend_company_inventory_state WITH (UPDLOCK, HOLDLOCK) WHERE id = 1');
  const cpRows = await q('SELECT id, v1_head_sequence_no, v1_head_entry_hash FROM dbo.inattend_company_inventory_v2_checkpoints WITH (HOLDLOCK) WHERE id = 1');
  const prev1 = await q('SELECT TOP (1) c.attestation_id, c.sequence_no, c.entry_hash, a.reconciled_at FROM dbo.inattend_company_inventory_chain c WITH (HOLDLOCK) JOIN dbo.inattend_company_inventory_attestations a ON a.id = c.attestation_id ORDER BY c.sequence_no DESC');
  const prev2 = await q('SELECT TOP (1) sequence_no, entry_hash FROM dbo.inattend_company_inventory_chain_v2 WITH (HOLDLOCK) ORDER BY sequence_no DESC');
  await checkAttestationHealth(q, { requireUnfiltered: true });
  if (bcRows?.length !== 1 || stRows?.length !== 1) throw new Error('Inventory state or bootstrap counter row is missing.');

  const p1 = prev1?.[0] || null, p2 = prev2?.[0] || null, cp = cpRows?.[0] || null;
  let v1Head = null;
  if (transitionMode) {
    if (cp || p2) throw new Error('v1->v2 transition checkpoint already exists or v2 entries are present.');
    v1Head = await validateV1ChainPrefix(q);
    const attCnt = await q('SELECT COUNT_BIG(*) AS cnt FROM dbo.inattend_company_inventory_attestations');
    if (parseCount(attCnt?.[0]?.cnt, 'attestation count') !== v1Head.count) throw new Error('v1 attestation count mismatch; transition blocked.');
    if (v1Head.headBcThumbHex !== meta.bcThumbHex) throw new Error('Bootstrap cert rotated before v1->v2 transition; manual review required.');
  } else if (p1 && !p2 && !cp) {
    throw new Error('v1-only attestation history detected; run transitionV1AttestationsToV2 first.');
  }

  const actual = companies.length, before = parseCount(bcRows[0].company_count, 'bootstrap counter');
  const stateCount = parseCount(stRows[0].company_count, 'state count'), changeVersion = parseCount(stRows[0].change_version, 'change_version');
  const inventoryHash = computeCompanyInventoryHash(companies.map(r => r.id));
  if (p1 && Date.parse(nowIso) <= Date.parse(p1.reconciled_at)) throw new Error('Attestation timestamp must be strictly greater than previous attestation.');
  if (actual !== before) {
    const up = await q('UPDATE dbo.inattend_bootstrap_counters SET company_count = ?, updated_at = ? WHERE id = 1 AND company_count = ?; SELECT @@ROWCOUNT AS affected', [actual, nowIso, before]);
    if (up?.length !== 1 || Number(up[0].affected) !== 1) throw new Error('Counter changed concurrently.');
  }
  if (actual !== stateCount) {
    const up = await q('UPDATE dbo.inattend_company_inventory_state SET company_count = ?, updated_at = ? WHERE id = 1 AND company_count = ?; SELECT @@ROWCOUNT AS affected', [actual, nowIso, stateCount]);
    if (up?.length !== 1 || Number(up[0].affected) !== 1) throw new Error('Inventory state changed concurrently.');
  }

  const attestationId = randomUUID();
  const sequenceNo = p1 ? parseCount(p1.sequence_no, 'sequence_no') + 1 : 1;
  const v1Prev = p1 ? String(p1.entry_hash).toLowerCase() : null;
  const v2Prev = transitionMode ? v1Head.headEntryHash : (p2 ? String(p2.entry_hash).toLowerCase() : null);
  if (!transitionMode && (p2 ? parseCount(p2.sequence_no, 'v2 sequence_no') + 1 : 1) !== sequenceNo) {
    throw new Error('v1 and v2 chain sequence mismatch.');
  }
  const v1Hash = computeAttestationEntryHash({ sequenceNo, attestationId, companyCount: actual, changeVersion, inventoryHash, reconciledAt: nowIso, certThumbHex: meta.bcThumbHex, previousEntryHash: v1Prev });
  const v2Hash = computeAttestationV2Hash({ sequenceNo, attestationId, companyCount: actual, counterBefore: before, counterAfter: actual, changeVersion, inventoryHash, actorName: meta.actorName, reason: cleanReason, reconciledAt: nowIso, bcThumbHex: meta.bcThumbHex, invThumbHex: meta.invThumbHex, previousEntryHash: v2Prev });

  await q('INSERT INTO dbo.inattend_company_inventory_attestations (id, company_count, counter_before, counter_after, inventory_hash, actor_name, reason, trigger_cert_thumbprint, reconciled_at, previous_attestation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [attestationId, actual, before, actual, inventoryHash, meta.actorName, cleanReason, meta.bcThumb, nowIso, p1?.attestation_id || null]);
  await q('INSERT INTO dbo.inattend_company_inventory_chain (attestation_id, sequence_no, change_version_at, previous_entry_hash, entry_hash) VALUES (?, ?, ?, ?, ?)',
    [attestationId, sequenceNo, changeVersion, v1Prev, v1Hash]);
  await q('INSERT INTO dbo.inattend_company_inventory_chain_v2 (attestation_id, format_version, sequence_no, change_version_at, inv_cert_thumbprint, previous_entry_hash, entry_hash) VALUES (?, 2, ?, ?, ?, ?, ?)',
    [attestationId, sequenceNo, changeVersion, meta.invThumb, v2Prev, v2Hash]);
  if (transitionMode) {
    await q('INSERT INTO dbo.inattend_company_inventory_v2_checkpoints (id, v1_head_sequence_no, v1_head_attestation_id, v1_head_entry_hash, v2_genesis_attestation_id, v2_genesis_sequence_no, recorded_at) VALUES (1, ?, ?, ?, ?, ?, ?)',
      [v1Head.headSequenceNo, v1Head.headAttestationId, v1Head.headEntryHash, attestationId, sequenceNo, nowIso]);
  }
  await checkAttestationHealth(q, { requireUnfiltered: true });
  return { attestationId, sequenceNo, formatVersion: 2, transitionedFromV1: transitionMode, changed: actual !== before || actual !== stateCount, before, companyCount: actual, changeVersion, inventoryHash, entryHash: v2Hash, previousEntryHash: v2Prev, v1EntryHash: v1Hash, reconciledAt: nowIso };
}

export async function attestAndReconcileMssqlCompanyInventory({ transaction, reason, now = new Date() } = {}) {
  if (typeof transaction !== 'function' || typeof reason !== 'string' || reason.trim().length < 8 || reason.length > 500) {
    throw new Error('A transaction and reconciliation reason (8-500 chars) are required.');
  }
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  return transaction(async q => writeAttestationCore(q, { meta: await checkAttestationHealth(q, { requireUnfiltered: true }), cleanReason: reason.trim(), nowIso, transitionMode: false }));
}

export async function transitionV1AttestationsToV2({ transaction, reason, now = new Date() } = {}) {
  if (typeof transaction !== 'function' || typeof reason !== 'string' || reason.trim().length < 8 || reason.length > 500) {
    throw new Error('A transaction and transition reason (8-500 chars) are required.');
  }
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  return transaction(async q => writeAttestationCore(q, { meta: await checkAttestationHealth(q, { requireUnfiltered: true }), cleanReason: reason.trim(), nowIso, transitionMode: true }));
}

export async function verifyMssqlCompanyAttestation(q, configuredCompanyIds, { maxAgeMs = DEFAULT_MAX_ATTESTATION_AGE_MS, nowMs = Date.now(), expectedAnchorHash = '' } = {}) {
  try {
    const expectedHash = computeCompanyInventoryHash(configuredCompanyIds);
    if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0 || !Number.isSafeInteger(nowMs) || nowMs < 0) return { ok: false, reason: 'Invalid attestation clock or maxAgeMs.' };
    if (expectedAnchorHash && !HEX64_RE.test(expectedAnchorHash)) return { ok: false, reason: 'Invalid external anchor hash format.' };
    const meta = await checkAttestationHealth(q, { requireUnfiltered: false });

    const stBefore = await q('SELECT change_version, company_count FROM dbo.inattend_company_inventory_state WHERE id = 1');
    const bcBefore = await q('SELECT company_count FROM dbo.inattend_bootstrap_counters WHERE id = 1');
    if (bcBefore?.length !== 1 || stBefore?.length !== 1) return { ok: false, reason: 'Counter or inventory state row missing.' };

    const cpRows = await q('SELECT v1_head_sequence_no, v1_head_attestation_id, v1_head_entry_hash, v2_genesis_attestation_id, v2_genesis_sequence_no FROM dbo.inattend_company_inventory_v2_checkpoints WHERE id = 1');
    const cp = cpRows?.[0] || null;
    let prevHash = null, prevSeq = 0, prevId = null, prevMs = -Infinity, v1PrefixCount = 0;
    if (cp) {
      const v1 = await validateV1ChainPrefix(q, { upToSeq: parseCount(cp.v1_head_sequence_no, 'cp v1_head_sequence_no') });
      if (v1.headAttestationId !== cp.v1_head_attestation_id || v1.headEntryHash !== String(cp.v1_head_entry_hash).toLowerCase()) {
        return { ok: false, reason: 'v1 transition checkpoint does not match validated v1 chain head.' };
      }
      prevHash = v1.headEntryHash; prevSeq = v1.headSequenceNo; prevId = v1.headAttestationId; prevMs = v1.headMs; v1PrefixCount = v1.count;
    }

    const rows = await q(`SELECT a.id, a.company_count, a.counter_before, a.counter_after, a.inventory_hash, a.actor_name, a.reason,
        a.trigger_cert_thumbprint, a.reconciled_at, a.previous_attestation_id,
        c2.format_version, c2.sequence_no, c2.change_version_at, c2.inv_cert_thumbprint, c2.previous_entry_hash, c2.entry_hash
      FROM dbo.inattend_company_inventory_chain_v2 c2
      JOIN dbo.inattend_company_inventory_attestations a ON a.id = c2.attestation_id
      ORDER BY c2.sequence_no ASC`);
    if (!rows?.length) return { ok: false, reason: 'v1-only attestation history requires transition checkpoint before v2 verification.' };
    if (cp && (rows[0].id !== cp.v2_genesis_attestation_id || parseCount(rows[0].sequence_no) !== parseCount(cp.v2_genesis_sequence_no))) {
      return { ok: false, reason: 'v2 genesis entry does not match transition checkpoint.' };
    }
    const attCnt = await q('SELECT COUNT_BIG(*) AS cnt FROM dbo.inattend_company_inventory_attestations');
    const c2Cnt = await q('SELECT COUNT_BIG(*) AS cnt FROM dbo.inattend_company_inventory_chain_v2');
    if (parseCount(c2Cnt?.[0]?.cnt, 'chain_v2 count') !== rows.length || parseCount(attCnt?.[0]?.cnt, 'attestation count') !== v1PrefixCount + rows.length) {
      return { ok: false, reason: 'Attestation, v1 prefix, and v2 chain counts differ (possible tampering or missing entry).' };
    }

    for (const r of rows) {
      const seq = parseCount(r.sequence_no, 'sequence_no'), recMs = Date.parse(r.reconciled_at);
      if (Number(r.format_version) !== 2 || seq !== prevSeq + 1 || !Number.isFinite(recMs) || recMs <= prevMs) return { ok: false, reason: `v2 chain format/sequence/timestamp invalid at seq=${seq}.` };
      if ((r.previous_entry_hash ? String(r.previous_entry_hash).toLowerCase() : null) !== prevHash || (r.previous_attestation_id || null) !== prevId) return { ok: false, reason: `Broken v2 chain link at seq=${seq}.` };
      if (typeof r.actor_name !== 'string' || typeof r.reason !== 'string' || !r.inv_cert_thumbprint) return { ok: false, reason: `Missing required audit field at seq=${seq}.` };
      const expected = computeAttestationV2Hash({
        sequenceNo: seq, attestationId: r.id, companyCount: parseCount(r.company_count), counterBefore: parseCount(r.counter_before), counterAfter: parseCount(r.counter_after),
        changeVersion: parseCount(r.change_version_at), inventoryHash: String(r.inventory_hash || ''), actorName: r.actor_name, reason: r.reason, reconciledAt: r.reconciled_at,
        bcThumbHex: toHex(r.trigger_cert_thumbprint), invThumbHex: toHex(r.inv_cert_thumbprint), previousEntryHash: prevHash,
      });
      if (String(r.entry_hash || '').toLowerCase() !== expected) return { ok: false, reason: `v2 hash digest mismatch at seq=${seq}.` };
      prevHash = expected; prevSeq = seq; prevId = r.id; prevMs = recMs;
    }

    const latest = rows[rows.length - 1];
    if (prevMs > nowMs + 60_000 || nowMs - prevMs > maxAgeMs) return { ok: false, reason: `Attestation is stale (${latest.reconciled_at}).` };
    if (toHex(latest.trigger_cert_thumbprint) !== meta.bcThumbHex) return { ok: false, reason: 'Bootstrap counter cert thumbprint changed since last attestation.' };
    if (toHex(latest.inv_cert_thumbprint) !== meta.invThumbHex) return { ok: false, reason: 'Inventory epoch cert thumbprint changed since last attestation.' };
    if (expectedAnchorHash && prevHash !== expectedAnchorHash.toLowerCase()) return { ok: false, reason: 'External anchor hash mismatch (possible privileged rewrite).' };

    const stAfter = await q('SELECT change_version, company_count FROM dbo.inattend_company_inventory_state WHERE id = 1');
    const bcAfter = await q('SELECT company_count FROM dbo.inattend_bootstrap_counters WHERE id = 1');
    const metaAfter = await checkAttestationHealth(q, { requireUnfiltered: false });
    if (metaAfter.bcThumbHex !== meta.bcThumbHex || metaAfter.invThumbHex !== meta.invThumbHex) return { ok: false, reason: 'Certificate or trigger metadata changed concurrently during verification.' };
    const liveVersion = parseCount(stAfter?.[0]?.change_version, 'change_version'), liveState = parseCount(stAfter?.[0]?.company_count, 'state count');
    const liveCounter = parseCount(bcBefore[0].company_count, 'bootstrap counter');
    if (parseCount(bcAfter?.[0]?.company_count, 'bootstrap counter after') !== liveCounter) return { ok: false, reason: 'Bootstrap counter changed concurrently during verification.' };
    if (liveVersion !== parseCount(stBefore[0].change_version, 'change_version')) return { ok: false, reason: 'Inventory state changed concurrently during verification.' };
    const attestedCount = parseCount(latest.company_count, 'attested count'), attestedVersion = parseCount(latest.change_version_at, 'attested change_version');
    if (liveVersion !== attestedVersion) return { ok: false, reason: `Company inventory mutated since last attestation (liveVersion=${liveVersion}, attestedVersion=${attestedVersion}).` };
    if (liveCounter !== attestedCount || liveState !== attestedCount) return { ok: false, reason: `Counter drift detected (bc=${liveCounter}, state=${liveState}, attested=${attestedCount}).` };
    if (String(latest.inventory_hash || '').toLowerCase() !== expectedHash) return { ok: false, reason: 'Configured company list hash does not match attested inventory.' };
    return { ok: true, formatVersion: 2, attestationId: latest.id, sequenceNo: prevSeq, v1PrefixCount, companyCount: attestedCount, changeVersion: attestedVersion, reconciledAt: latest.reconciled_at, inventoryHash: expectedHash, entryHash: prevHash, previousEntryHash: latest.previous_entry_hash ? String(latest.previous_entry_hash).toLowerCase() : null, anchorVerified: Boolean(expectedAnchorHash) };
  } catch (err) {
    return { ok: false, reason: `Attestation verification failed: ${err.message}` };
  }
}

export function applyHoldlockHints(sql) {
  const src = String(sql);
  const kwList = 'AS|WHERE|JOIN|INNER|LEFT|RIGHT|ON|ORDER|WITH|GROUP|CROSS|FULL|OUTER|HAVING|UNION|SET|VALUES';
  const tblList = 'inattend_company_inventory_state|inattend_bootstrap_counters|inattend_company_inventory_v2_checkpoints|inattend_company_inventory_chain_v2|inattend_company_inventory_chain|inattend_company_inventory_attestations';
  const re = new RegExp(`\\b(FROM|JOIN)\\s+dbo\\.(${tblList})(?:(\\s+AS\\s+[A-Za-z_][A-Za-z0-9_]*)|(\\s+(?!(?:${kwList})\\b)[A-Za-z_][A-Za-z0-9_]*))?`, 'gi');
  return src.replace(re, (match, _kw, _tbl, _asAlias, _bareAlias, offset) => {
    const rest = src.slice(offset + match.length);
    const existing = rest.match(/^\s+WITH\s*\(([^)]*)\)/i);
    if (existing) {
      const hints = existing[1].split(',').map(h => h.trim().toUpperCase()).filter(Boolean);
      if (hints.some(h => h === 'NOLOCK' || h === 'READUNCOMMITTED' || h === 'READPAST')) {
        throw new Error(`Conflicting table hint WITH (${existing[1].trim()}) on protected inventory evidence table.`);
      }
      if (hints.includes('HOLDLOCK') || hints.includes('SERIALIZABLE')) return match;
      throw new Error(`Unsupported pre-existing table hint WITH (${existing[1].trim()}) on protected inventory evidence table.`);
    }
    return `${match} WITH (HOLDLOCK)`;
  });
}

/**
 * Coherent transactional snapshot verifier: executes all counter, epoch, health, checkpoint
 * and chain reads inside a single caller-supplied SQL Server transaction (with HOLDLOCK on
 * every FROM and JOIN evidence-table reference, without altering pool-level isolation).
 */
export async function verifyMssqlCompanyAttestationSnapshot({ transaction, configuredCompanyIds, maxAgeMs = DEFAULT_MAX_ATTESTATION_AGE_MS, nowMs = Date.now(), expectedAnchorHash = '' } = {}) {
  if (typeof transaction !== 'function') return { ok: false, reason: 'A coherent SQL transaction is required for snapshot verification.' };
  return transaction(async q => {
    const lockQ = (sql, args = []) => q(applyHoldlockHints(sql), args);
    return verifyMssqlCompanyAttestation(lockQ, configuredCompanyIds, { maxAgeMs, nowMs, expectedAnchorHash });
  });
}
