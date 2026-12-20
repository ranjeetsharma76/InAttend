// Builds provider payloads only; credentials and network delivery stay server-side.
const providers = new Set(['MOCK', 'META_CLOUD_API', 'AISENSY_BSP']);
const rateNames = { META_CLOUD_API: 'DIGEST_META_UNIT_COST_INR', AISENSY_BSP: 'DIGEST_AISENSY_UNIT_COST_INR' };
const defaultRates = { MOCK: 0, META_CLOUD_API: 0.115, AISENSY_BSP: 0.145 };

export function prepareWhatsApp({ provider = 'MOCK', recipient, template, parameters = [], env = process.env }) {
  if (!providers.has(provider)) throw new Error('Unsupported WhatsApp provider.');
  if (recipient?.optedIn !== true) return { skipped: true, reason: 'Recipient has not opted in.' };
  const phone = String(recipient.phoneE164 || '');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('A valid E.164 phone number is required.');
  const name = String(template || '').trim();
  if (!/^[a-zA-Z0-9_]{1,128}$/.test(name)) throw new Error('A valid utility template name is required.');
  const values = parameters.map(String);
  const configuredRate = provider === 'MOCK' ? 0 : Number(env[rateNames[provider]] ?? defaultRates[provider]);
  if (!Number.isFinite(configuredRate) || configuredRate < 0) throw new Error('Invalid digest unit cost.');
  const body = provider === 'META_CLOUD_API'
    ? { messaging_product: 'whatsapp', to: phone.slice(1), type: 'template', template: { name, language: { code: 'en' }, components: [{ type: 'body', parameters: values.map(text => ({ type: 'text', text })) }] } }
    : provider === 'AISENSY_BSP'
      ? { destination: phone, campaignName: name, templateParams: values }
      : { destination: phone, template: name, parameters: values };
  return { skipped: false, provider, body, estimatedUnitCostInr: configuredRate };
}
