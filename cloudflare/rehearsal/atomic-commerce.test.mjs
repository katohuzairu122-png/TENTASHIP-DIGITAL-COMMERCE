import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SCHEMA,claim} from './atomic-commerce.mjs';

// SQLite-backed D1 API contract double; no assertion of live D1 equivalence.
function binding(sql) {
  return {
    prepare(query) {
      return {bind(...args) {return {query,args};}};
    },
    async batch(statements) {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const result = statements.map(({query,args}) => {
          const stmt = sql.prepare(query);
          if (query.startsWith('SELECT')) return {success:true,results:stmt.all(...args)};
          stmt.run(...args);
          return {success:true,results:[]};
        });
        sql.exec('COMMIT');
        return result;
      } catch (e) { sql.exec('ROLLBACK'); throw e; }
    }
  };
}
const id = n => n.toString(16).padStart(32,'0');
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const statement of SCHEMA) sql.exec(statement);
  sql.prepare('INSERT INTO probe_capacity VALUES (?,?,?)').run(id(1),id(2),1);
  return {sql,db:binding(sql),command:{tenant:id(1),resource:id(2),request:id(3),fingerprint:id(4),quantity:1}};
}
test('last unit, replay and conflict', async () => {
  const {sql,db,command:c}=fixture();
  try {
    const results=await Promise.all([claim(db,c),claim(db,{...c,request:id(5)})]);
    assert.deepEqual(results.map(r=>r.status).sort(),['accepted','unavailable']);
    assert.equal((await claim(db,c)).status,'accepted');
    assert.equal((await claim(db,{...c,fingerprint:id(6)})).status,'idempotency_conflict');
    assert.equal(sql.prepare('SELECT remaining FROM probe_capacity').get().remaining,0);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM probe_claim').get().n,1);
  } finally {sql.close();}
});
test('tenant scope and weighted capacity', async () => {
  const {sql,db,command:c}=fixture();
  try {
    assert.equal((await claim(db,{...c,tenant:id(7)})).status,'unavailable');
    assert.equal((await claim(db,{...c,quantity:2})).status,'unavailable');
    assert.equal(sql.prepare('SELECT remaining FROM probe_capacity').get().remaining,1);
    await assert.rejects(claim(db,{...c,quantity:-1}),/invalid_command/);
  } finally {sql.close();}
});
test('batch failure rolls back trigger and record', async () => {
  const {sql,db,command:c}=fixture();
  try {
    const broken={prepare:db.prepare, batch: statements=>db.batch([...statements,{query:'INSERT INTO nonexistent VALUES (1)',args:[]}])};
    await assert.rejects(claim(broken,c));
    assert.equal(sql.prepare('SELECT remaining FROM probe_capacity').get().remaining,1);
    assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM probe_claim').get().n,0);
  } finally {sql.close();}
});
