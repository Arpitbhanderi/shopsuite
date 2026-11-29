import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { installmentDueDate } from '../backend/dist/installments.js';
const bundle=await build({entryPoints:['frontend/src/services/installments.ts'],write:false,bundle:true,format:'esm'});
const {newInstallmentDefaults,installmentEndDate}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
assert.deepEqual(newInstallmentDefaults(new Date('2026-10-03T12:00:00Z')),{count:8,day:4,start:'2026-11-04'});
assert.deepEqual(newInstallmentDefaults(new Date('2026-12-03T12:00:00Z')),{count:8,day:4,start:'2027-01-04'});
assert.deepEqual(newInstallmentDefaults(new Date('2026-12-31T20:00:00Z')),{count:8,day:4,start:'2027-02-04'});
assert.equal(installmentEndDate('2026-11-04',8,4),'2027-06-04');
assert.equal(installmentEndDate('2026-11-04',9,4),'2027-07-04');
for(const start of ['2026-01-31','2026-11-04','2026-11-10','2027-12-04','2028-02-29'])for(const count of [1,8,12])for(const day of [4,28,31]){
  assert.equal(installmentEndDate(start,count,day),installmentDueDate(new Date(start+'T00:00:00Z'),day,count-1).toISOString().slice(0,10));
}
assert.equal(installmentEndDate('2026-02-31',8,4),'');assert.equal(installmentEndDate('2026-11-04',0,4),'');
console.log('PASS: defaults, India timezone, year rollover, live end-date calculation, and matching frontend/backend schedules across shorter months and leap years.');
