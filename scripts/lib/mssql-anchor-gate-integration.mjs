// Read-only bridge between a coherent SQL inventory snapshot and an injected
// external anchor adapter. The caller is responsible for trusting the adapter.
import { verifyMssqlCompanyAttestationSnapshot } from './mssql-company-attestation.mjs';
import { parseAnchorEvidence, verifyAnchorAgainstAttestation, verifyAnchorWithAdapter } from './mssql-inventory-anchor.mjs';

export async function collectAnchorGateEvidence({ transaction, configuredCompanyIds, expectedTarget, adapter = null,
  rawJson = '', envHash = '', verifySnapshot = verifyMssqlCompanyAttestationSnapshot } = {}) {
  const unverified = { ok: false, provenanceVerified: false, reason: 'Inventory anchor evidence is unavailable.' };
  try {
    // Caller-supplied strings are diagnostic evidence only, never provenance.
    const legacy = parseAnchorEvidence({ rawJson, envHash });
    const companyAttestation = await verifySnapshot({ transaction, configuredCompanyIds,
      expectedAnchorHash: adapter ? '' : (legacy.ok ? legacy.entryHash : '') });
    if (companyAttestation?.ok !== true) return { companyAttestation, anchorCheck: unverified };
    const anchorCheck = adapter
      ? await verifyAnchorWithAdapter({ adapter, att: companyAttestation, expectedTarget })
      : legacy.ok
        ? verifyAnchorAgainstAttestation(legacy, companyAttestation, { expectedTarget })
        : await verifyAnchorWithAdapter({ adapter: null, att: companyAttestation, expectedTarget });
    return { companyAttestation: { ...companyAttestation,
      anchorVerified: anchorCheck.ok === true && anchorCheck.provenanceVerified === true }, anchorCheck };
  } catch {
    return { companyAttestation: { ok: false, reason: 'Company inventory attestation snapshot verification failed.' }, anchorCheck: unverified };
  }
}
