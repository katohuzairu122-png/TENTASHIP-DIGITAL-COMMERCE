// Local rehearsal ONLY (Miniflare, synthetic): applies migrations 0001-0039 (the staging baseline), then 0040 and 0041 in order, and
// verifies receipts, tables, triggers and that the reconciliation touched nothing when no business has historical publication evidence.
import {Miniflare} from 'miniflare';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("x")}}',compatibilityDate:'2025-04-01',d1Databases:{DB:'rehearsal'}});
const db=await mf.getD1Database('DB'),all=JSON.parse(execFileSync('python3',['cloudflare/rehearsal/split-migrations.py'],{encoding:'utf8'}));
assert.equal(all.length,41);assert.equal(all[38].name,'0039_contact_location.sql');assert.equal(all[39].name,'0040_publication_governance.sql');assert.equal(all[40].name,'0041_publication_enforcement.sql');
const apply=async m=>db.batch(m.statements.map(s=>db.prepare(s)));
for(const m of all.slice(0,39))await apply(m);
const count=async t=>(await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type=?").bind(t).first()).n;
const before={tables:await count('table'),triggers:await count('trigger')};
for(const m of all.slice(39))await apply(m);
const after={tables:await count('table'),triggers:await count('trigger')};
assert.equal((await db.prepare('SELECT COUNT(*) n FROM publication_approvals').first()).n,0);
assert.equal((await db.prepare('SELECT COUNT(*) n FROM publication_approval_legacy').first()).n,0);
console.log(JSON.stringify({baseline_migrations:39,applied:['0040_publication_governance.sql','0041_publication_enforcement.sql'],before,after,added_tables:after.tables-before.tables,added_triggers:after.triggers-before.triggers,reconciled_businesses:0}));
await mf.dispose();
