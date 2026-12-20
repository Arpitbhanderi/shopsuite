// Runs the offline regression checks: each uses a temporary data folder or an
// in-memory store and never touches shop records or the live Firebase project.
// Electron UI checks (*.cjs) and live diagnostics are run by hand.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const checks = [
  'verify-billing.mjs', 'verify-business.mjs', 'verify-suppliers.mjs', 'verify-update.mjs', 'verify-gstin.mjs',
  'verify-customer-number-reuse.mjs', 'verify-sales-refinement.mjs', 'verify-connected.mjs', 'verify-invoice-archive.mjs',
  'verify-sms-templates.mjs', 'verify-installment-defaults.mjs', 'verify-khata-browser-engine.mjs', 'verify-update-firebase.mjs',
  'verify-historical-report-exports.mjs', 'verify-invoice-freshness.mjs', 'verify-campaigns-account-payments.mjs', 'verify-audit-fixes.mjs', 'verify-serials-scan.mjs', 'verify-scan-bill-337.mjs', 'verify-installment-history.mjs', 'verify-razorpay.mjs', 'verify-visits.mjs', 'verify-analytics.mjs', 'verify-navigation.mjs', 'verify-scan-codes.mjs',
];
const only = process.argv.slice(2);
const failed = [];
if (!existsSync('backend/dist/app.js')) { console.error('Build first: npm run build'); process.exit(1); }
for (const check of checks.filter((name) => !only.length || only.some((part) => name.includes(part)))) {
  const started = Date.now();
  const result = spawnSync(process.execPath, ['--import', 'tsx', `tools/${check}`], { encoding: 'utf8', timeout: 180_000, env: { ...process.env, FORCE_COLOR: '0' } });
  const ok = result.status === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${check}  (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  if (!ok) { failed.push(check); console.log((result.stdout + result.stderr).trim().split('\n').slice(-25).map((line) => '      ' + line).join('\n')); }
}
console.log(failed.length ? `\n${failed.length} check(s) failed: ${failed.join(', ')}` : '\nAll checks passed.');
process.exit(failed.length ? 1 : 0);
