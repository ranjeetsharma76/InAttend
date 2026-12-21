// Provider-agnostic external anchor adapter contract for InAttend SQL Server 2022.
// Supports Azure Immutable Blob, S3 Object Lock, or KMS-signed external stores.
// Fails CLOSED when no real authenticated transport is injected; never self-signs or enables production.
const HEX64_RE = /^[0-9a-f]{64}$/i;
const validVersion = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const validTarget = value => typeof value?.serverName === 'string' && value.serverName.trim().length > 0 && typeof value?.databaseName === 'string' && value.databaseName.trim().length > 0;
const sameTarget = (a,b) => a?.serverName === b?.serverName && a?.databaseName === b?.databaseName;
const validRecord = r => r && r.version === 1 && typeof r.entryHash === 'string' && HEX64_RE.test(r.entryHash) &&
  Number.isSafeInteger(r.sequenceNo) && r.sequenceNo > 0 && Number.isSafeInteger(r.companyCount) && r.companyCount >= 0 &&
  Number.isSafeInteger(r.changeVersion) && r.changeVersion >= 0;

export function createExternalAnchorAdapter({
  source,
  provenance,
  fetchSignedRecord,
  writeSignedRecord,
  verifySignature,
  supportsConditionalWrites = false,
  now = () => Date.now(),
} = {}) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('Anchor adapter requires a non-empty external source name.');
  if (typeof fetchSignedRecord !== 'function' || typeof verifySignature !== 'function') {
    throw new Error('Anchor adapter requires authenticated fetchSignedRecord and verifySignature functions.');
  }

  return Object.freeze({
    source: source.trim().toLowerCase(),
    async fetchVerifiedAnchor({ target } = {}) {
      if (!validTarget(target)) {
        return { authenticated: false, reason: 'Missing target serverName/databaseName binding.' };
      }
      const envelope = await fetchSignedRecord({ target });
      if (envelope?.authenticated === true && envelope.notFound === true && validVersion(envelope.versionToken) && sameTarget(envelope.target,target)) {
        return { authenticated: true, notFound: true, versionToken: envelope.versionToken };
      }
      if (!envelope?.record || !envelope?.signature) {
        return { authenticated: false, reason: 'External anchor store returned no signed envelope.' };
      }
      const sigOk = await verifySignature({ record: envelope.record, signature: envelope.signature, target });
      if (sigOk !== true) {
        return { authenticated: false, reason: 'External anchor signature verification failed.' };
      }
      if (!validRecord(envelope.record) || !sameTarget(envelope.record.target, target) ||
          typeof envelope.record.source !== 'string' || envelope.record.source.trim().toLowerCase() !== source.trim().toLowerCase() ||
          typeof envelope.record.provenance !== 'string' || !envelope.record.provenance.trim() ||
          (provenance && envelope.record.provenance !== provenance)) {
        return { authenticated: false, reason: 'External anchor record or target binding is invalid.' };
      }
      return {
        authenticated: true,
        versionToken: envelope.versionToken,
        record: envelope.record,
      };
    },

    async advanceAnchor({ target, attestation, idempotencyKey, allowInitialize = false } = {}) {
      if (typeof writeSignedRecord !== 'function') {
        throw new Error('External anchor store is read-only (writeSignedRecord not configured).');
      }
      if (supportsConditionalWrites !== true) throw new Error('Authenticated conditional writes are not configured.');
      if (!validTarget(target)) throw new Error('Missing target binding.');
      if (!attestation?.entryHash || !HEX64_RE.test(attestation.entryHash)) throw new Error('Invalid attestation entryHash.');
      if (!Number.isSafeInteger(attestation.sequenceNo) || attestation.sequenceNo < 1) throw new Error('Invalid attestation sequenceNo.');
      if (!Number.isSafeInteger(attestation.companyCount) || attestation.companyCount < 0) throw new Error('Invalid attestation companyCount.');
      if (!Number.isSafeInteger(attestation.changeVersion) || attestation.changeVersion < 0) throw new Error('Invalid attestation changeVersion.');
      if (!idempotencyKey || typeof idempotencyKey !== 'string') throw new Error('An idempotencyKey is required for anchor advancement.');

      const current = await this.fetchVerifiedAnchor({ target });
      if (current.authenticated !== true || !validVersion(current.versionToken)) {
        throw new Error('Cannot advance anchor: current authenticated store state or version is unavailable.');
      }
      if (current.notFound === true) {
        if (allowInitialize !== true) throw new Error('Anchor initialization requires explicit operator intent.');
      } else if (current.record) {
        const curSeq = current.record.sequenceNo, curVer = current.record.changeVersion;
        if (attestation.sequenceNo === curSeq && current.record.entryHash.toLowerCase() === attestation.entryHash.toLowerCase() &&
            current.record.companyCount === attestation.companyCount && curVer === attestation.changeVersion) {
          return { ok: true, idempotent: true, record: current.record };
        }
        if (attestation.sequenceNo === curSeq) {
          throw new Error(`Anchor equivocation rejected at seq=${curSeq}: committed fields differ.`);
        }
        if (attestation.sequenceNo < curSeq || attestation.changeVersion < curVer) {
          throw new Error(`Anchor regression rejected (current seq=${curSeq}/ver=${curVer}, proposed seq=${attestation.sequenceNo}/ver=${attestation.changeVersion}).`);
        }
        if (attestation.sequenceNo !== curSeq + 1 || typeof attestation.previousEntryHash !== 'string' ||
            !HEX64_RE.test(attestation.previousEntryHash) || attestation.previousEntryHash.toLowerCase() !== current.record.entryHash.toLowerCase()) {
          throw new Error('Anchor advancement requires the immediate attestation linked to the current anchor.');
        }
      } else throw new Error('Cannot advance anchor: external store returned ambiguous state.');

      const record = {
        version: 1,
        entryHash: attestation.entryHash.toLowerCase(),
        sequenceNo: attestation.sequenceNo,
        companyCount: attestation.companyCount,
        changeVersion: attestation.changeVersion,
        updatedAt: new Date(now()).toISOString(),
        target: { serverName: target.serverName, databaseName: target.databaseName },
        source: source.trim().toLowerCase(),
        provenance: provenance || idempotencyKey,
      };
      const written = await writeSignedRecord({ target: { ...target }, record: structuredClone(record), idempotencyKey, expectedVersion: current.versionToken });
      if (written?.ok !== true || written.conditional !== true) throw new Error(written?.reason || 'External anchor store did not confirm a conditional write.');
      // A successful transport response alone does not prove what the store
      // persisted. Re-read and authenticate the new head before reporting it.
      let confirmed;
      try { confirmed = await this.fetchVerifiedAnchor({ target }); }
      catch { throw new Error('External anchor write may have committed, but authenticated read-back failed.'); }
      const saved = confirmed.record;
      if (confirmed.authenticated !== true || !validVersion(confirmed.versionToken) ||
          confirmed.versionToken === current.versionToken || !saved ||
          saved.version !== record.version || saved.entryHash !== record.entryHash ||
          saved.sequenceNo !== record.sequenceNo || saved.companyCount !== record.companyCount ||
          saved.changeVersion !== record.changeVersion || saved.updatedAt !== record.updatedAt ||
          saved.source !== record.source || saved.provenance !== record.provenance || !sameTarget(saved.target, record.target)) {
        throw new Error('External anchor write may have committed, but authenticated read-back did not confirm the expected new head.');
      }
      return { ok: true, idempotent: Boolean(written.idempotent), record: saved };
    },
  });
}

export function createUnconfiguredAnchorAdapter() {
  return Object.freeze({
    source: 'unconfigured',
    async fetchVerifiedAnchor() {
      return { authenticated: false, reason: 'No authenticated external anchor store provider is configured.' };
    },
    async advanceAnchor() {
      throw new Error('Cannot advance anchor: no authenticated external anchor store provider is configured.');
    },
  });
}
