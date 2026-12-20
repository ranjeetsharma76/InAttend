import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDigest } from '../shared/digest/render.js';
import { prepareWhatsApp } from '../server/modules/digest/whatsappAdapter.js';

test('digest rendering escapes names and omits unavailable metrics', () => {
  const output = renderDigest({ company: '<script>x</script>', site: 'A & B', date: '2026-12-17', metrics: { Present: 2, Late: -1, Disabled: null } });
  assert.match(output.html, /&lt;script&gt;/);
  assert.doesNotMatch(output.html, /<script>/);
  assert.match(output.html, /A &amp; B/);
  assert.match(output.text, /Late: 0/);
  assert.doesNotMatch(output.text, /Disabled/);
});

test('WhatsApp preparation requires opt-in, validates recipients and builds provider payloads', () => {
  assert.equal(prepareWhatsApp({ recipient: { optedIn: false } }).skipped, true);
  assert.throws(() => prepareWhatsApp({ recipient: { optedIn: true, phoneE164: '123' }, template: 'daily' }), /E.164/);
  const recipient = { optedIn: true, phoneE164: '+919876543210' };
  const meta = prepareWhatsApp({ provider: 'META_CLOUD_API', recipient, template: 'daily_summary', parameters: ['5'] });
  assert.equal(meta.body.template.components[0].parameters[0].text, '5');
  assert.equal(meta.estimatedUnitCostInr, 0.115);
  const aisensy = prepareWhatsApp({ provider: 'AISENSY_BSP', recipient, template: 'daily_summary' });
  assert.equal(aisensy.body.campaignName, 'daily_summary');
  assert.equal(aisensy.estimatedUnitCostInr, 0.145);
  assert.equal(prepareWhatsApp({ recipient, template: 'daily_summary' }).estimatedUnitCostInr, 0);
});
