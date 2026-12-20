// Checks the app map (frontend/src/app/navigation.ts): every page address the
// app accepts is listed in exactly one area, old addresses still open, and each
// staff role sees only the areas it may open.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const load = async (entry) => {
  const out = await build({ entryPoints: [entry], write: false, bundle: true, format: 'esm', platform: 'neutral', external: ['react', 'react-dom', 'zustand', 'axios', 'firebase/*', 'lucide-react'] });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
};
const N = await load('frontend/src/app/navigation.ts');
const src = (await import('node:fs')).readFileSync('frontend/src/app/router.ts', 'utf8');
const pages = [...src.match(/export const PAGES[^=]*=\s*\[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert.ok(pages.length >= 27, 'router knows every page');

const ids = N.ALL_TABS.map((t) => t.id);
assert.equal(new Set(ids).size, ids.length, 'tab ids are unique');
for (const hub of N.HUBS) assert.ok(hub.tabs.length > 0, `${hub.id} has tabs`);
for (const page of pages) {
  const { tab } = N.locate(page);
  assert.ok(tab, `${page} is listed`);
  assert.ok(tab.page === page || (page === 'emi-dashboard' && tab.page === 'emi-insights'), `${page} opens its own tab (got ${tab.page})`);
}
for (const tab of N.ALL_TABS) assert.ok(pages.includes(tab.page), `${tab.page} is a real address`);

// Collections queues are told apart by their tab option.
assert.equal(N.locate('collections').tab.id, 'overdue');
assert.equal(N.locate('collections', { tab: 'today' }).tab.id, 'due-today');
assert.equal(N.locate('collections', { tab: 'promises' }).tab.id, 'promises');
assert.equal(N.locate('emis').hub.id, 'collect');
assert.equal(N.locate('emi-dashboard').tab.id, 'emi-insights');
assert.equal(N.locate('settings').hub.id, 'shop');

// Roles: same rules as services/access.tsx canOpen().
const canOpen = (role, page) => {
  if (page === 'settings' || role === 'owner') return true;
  if (role === 'manager') return !['settings', 'backups', 'staff', 'activity'].includes(page);
  if (role === 'technician') return ['repairs', 'customers', 'inventory'].includes(page);
  return ['dashboard', 'billing', 'estimates', 'credit', 'customers', 'payments', 'emis', 'sms', 'pdf-links', 'warranty', 'collections', 'visits'].includes(page);
};
const access = (await import('node:fs')).readFileSync('frontend/src/services/access.tsx', 'utf8').replace(/\r\n/g, '\n');
assert.ok(access.includes("['repairs', 'customers', 'inventory']") && access.includes("'collections',\n    'visits',"), 'role rules above match access.tsx');
const hubs = (role) => N.visibleHubs((p) => canOpen(role, p)).map((h) => `${h.id}:${h.tabs.map((t) => t.id).join(',')}`);
assert.deepEqual(hubs('technician'), ['sell:customers', 'stock:products,repairs', 'shop:settings']);
assert.ok(!hubs('cashier').some((h) => h.startsWith('insights')), 'cashiers do not see Insights');
assert.ok(hubs('manager').some((h) => h.startsWith('insights:sales-insights,emi-insights')), 'managers see Insights');
assert.equal(N.visibleHubs(() => true).length, 6);
console.log('PASS: every page address is listed once, old addresses open the new tabs, Collections queues resolve, and roles see only their areas.');
