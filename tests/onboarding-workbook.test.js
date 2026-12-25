import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,zipSync,strFromU8} from 'fflate';
import {onboardingColumns} from '../shared/onboardingColumns.js';
import {onboardingWorkbookEntries} from '../shared/onboardingWorkbook.js';

test('downloadable onboarding workbook has the importer columns and no employee data',()=>{
  const entries=onboardingWorkbookEntries();
  const files=unzipSync(zipSync(Object.fromEntries(entries.map(({name,data})=>[name,data]))));
  const read=name=>strFromU8(files[name]);
  assert.match(read('xl/workbook.xml'),/name="Employees"/);
  assert.match(read('xl/workbook.xml'),/name="Instructions"/);
  const sheet=read('xl/worksheets/sheet1.xml');
  const headers=[...sheet.matchAll(/<t>([^<]+)<\/t>/g)].map(match=>match[1]);
  assert.deepEqual(headers,[...onboardingColumns,'weekly_off_days']);
  assert.equal((sheet.match(/<row\b/g)||[]).length,1);
  assert.match(sheet,/<col min="1" max="13"[^>]*style="1"/);
  assert.match(read('xl/styles.xml'),/numFmtId="49"/);
  assert.match(read('xl/worksheets/sheet2.xml'),/YYYY-MM-DD/);
});
