// Shared Integration constants, template metadata, and Phase-2 extension stubs.

export const EXTERNAL_SOURCES = [
  'SUCCESSFACTORS',
  'WORKDAY',
  'TALLY',
  'ZOHO',
  'GREYTHR',
  'GENERIC',
];

export const CODE_MAPPING_CATEGORIES = [
  'SITE',
  'COST_CENTER',
  'DEPARTMENT',
  'WORKER_TYPE',
  'EMPLOYMENT_STATUS',
  'LEAVE_TYPE',
  'OD_TYPE',
  'OT_PAY_COMPONENT',
];

export const CONNECTION_DIRECTIONS = ['INBOUND', 'OUTBOUND', 'BIDIRECTIONAL'];
export const CONNECTION_TRANSPORTS = ['SFTP', 'MANUAL_ONLY'];
export const CONNECTION_AUTH_METHODS = ['SSH_KEY', 'PASSWORD'];

export const EXPORT_TEMPLATE_TYPES = [
  'PAYROLL_LOP_SUMMARY',
  'SF_OT_NON_RECURRING',
  'SF_EXTERNAL_TIME_DATA',
  'TALLY_ZOHO_SUMMARY',
  'GENERIC_CA_MUSTER',
];

export const EXPORT_TEMPLATE_META = {
  PAYROLL_LOP_SUMMARY: {
    id: 'PAYROLL_LOP_SUMMARY',
    label: 'Payroll LOP & Payable Summary',
    source: 'GENERIC',
    desc: 'Standardized payable days, LOP, paid leave, OD, absent days, late count, and OT hours from Sealed snapshot.',
    supportsRetroDelta: true,
  },
  SF_OT_NON_RECURRING: {
    id: 'SF_OT_NON_RECURRING',
    label: 'SAP SuccessFactors OT Non-Recurring',
    source: 'SUCCESSFACTORS',
    desc: 'EmpPayCompNonRecurring-compatible OT payout rows mapped via OT_PAY_COMPONENT with deterministic seqNumber.',
    supportsRetroDelta: true,
  },
  SF_EXTERNAL_TIME_DATA: {
    id: 'SF_EXTERNAL_TIME_DATA',
    label: 'SAP SuccessFactors ExternalTimeData',
    source: 'SUCCESSFACTORS',
    desc: 'Cross-midnight-aware attendance/OD intervals (endDate populated only when startDate !== endDate).',
    adminNote: 'SAP SuccessFactors ExternalTimeData staging accepts rows asynchronously; monitor SF Admin Alerts after import for post-staging validation errors.',
    supportsRetroDelta: false,
  },
  TALLY_ZOHO_SUMMARY: {
    id: 'TALLY_ZOHO_SUMMARY',
    label: 'Tally / Zoho Payroll Summary',
    source: 'TALLY',
    desc: 'Cost-center and payroll-code summary CSV formatted for Indian ERP / Zoho Payroll import.',
    supportsRetroDelta: true,
  },
  GENERIC_CA_MUSTER: {
    id: 'GENERIC_CA_MUSTER',
    label: 'CA / Statutory Muster Roll CSV',
    source: 'GENERIC',
    desc: 'Compliance-ready attendance muster export with external mapping resolution and formula neutralization.',
    supportsRetroDelta: false,
  },
};

/**
 * Phase-2 Extension Adapter Interfaces (Interfaces Only — Future Implementation Hooks):
 * - AUTH_SSO_SAML (SAP IAS / Microsoft Entra ID / Okta):
 *   interface SamlIasIdentityAdapter { parseAssertion(xml): { externalPersonId, email, roles } }
 * - OData v2 OAuth 2.0 Transport Adapter (SAP SuccessFactors API / Workday RaaS):
 *   interface ODataV2TransportAdapter { fetchDelta(endpoint, modifiedSinceIso): Promise<Record[]>; upsertEntitySet(entity, rows): Promise<SyncResult> }
 */
export const PHASE2_EXTENSION_HOOKS = Object.freeze({
  AUTH_SSO_SAML: 'SamlIasIdentityAdapter',
  ODATA_V2_OAUTH2: 'ODataV2TransportAdapter',
});
