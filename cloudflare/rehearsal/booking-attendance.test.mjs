import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {Miniflare} from 'miniflare';

const migration = readFileSync(
  new URL(
    '../../migrations/0034_booking_attendance_outcomes.sql',
    import.meta.url
  ),
  'utf8'
);

// Execute complete SQL statements without splitting trigger bodies.
function statements(sql) {
  const result = [];
  let current = '';
  let trigger = false;

  for (const line of sql.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('--')) continue;

    current += line + '\n';

    if (/^\s*CREATE\s+TRIGGER\b/i.test(current)) {
      trigger = true;
    }

    if (trigger) {
      if (/^\s*END;\s*$/i.test(line)) {
        result.push(current.trim());
        current = '';
        trigger = false;
      }
    } else if (/;\s*$/.test(line)) {
      result.push(current.trim());
      current = '';
    }
  }

  assert.equal(current.trim(), '', 'Incomplete SQL statement');
  return result;
}

async function apply(db, sql) {
  for (const statement of statements(sql)) {
    await db.prepare(statement).run();
  }
}

function runtime() {
  return new Miniflare({
    modules: true,
    script: `
      export default {
        fetch() {
          return new Response('attendance acceptance');
        }
      }
    `,
    compatibilityDate: '2025-04-04',
    d1Databases: ['DB'],
    d1Persist: false
  });
}

test('native D1 attendance migration and immutable outcomes', async () => {
  const mf = runtime();

  try {
    const db = await mf.getD1Database('DB');

    await apply(db, `
      CREATE TABLE users (
        id TEXT PRIMARY KEY
      );

      CREATE TABLE memberships (
        business_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY(business_id,user_id)
      );

      CREATE TABLE commercial_requests (
        business_id TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        resource_id TEXT,
        starts_at INTEGER,
        ends_at INTEGER,
        revision INTEGER NOT NULL,
        PRIMARY KEY(business_id,id)
      );

      CREATE TABLE pcom_service_allocations (
        business_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        PRIMARY KEY(business_id,request_id)
      );
    `);

    await apply(db, migration);

    await db.prepare(
      'INSERT INTO users VALUES (?)'
    ).bind('actor-a').run();

    await db.prepare(
      'INSERT INTO users VALUES (?)'
    ).bind('actor-b').run();

    await db.prepare(
      'INSERT INTO memberships VALUES (?,?)'
    ).bind('business-a','actor-a').run();

    await db.prepare(
      'INSERT INTO memberships VALUES (?,?)'
    ).bind('business-b','actor-b').run();

    const now = Math.floor(Date.now()/1000);

    async function booking(
      id,
      kind='appointment',
      state='confirmed',
      business='business-a',
      future=false
    ) {
      const start = future ? now+3600 : now-7200;

      await db.prepare(`
        INSERT INTO commercial_requests
        VALUES (?,?,?,?,?,?,?,?)
      `).bind(
        business,id,kind,state,'resource-a',
        start,start+1800,2
      ).run();
    }

    await booking('attended');
    await booking('absent');
    await booking('table','table');
    await booking('room','room','completed');
    await booking('future','appointment','confirmed','business-a',true);
    await booking('cancelled','appointment','cancelled');
    await booking('submitted','appointment','submitted');
    await booking('rejected','appointment','rejected');
    await booking('quote','quote');
    await booking('product','product');
    await booking('foreign','appointment','confirmed','business-b');
    await booking('revision');
    await booking('race');

    await db.prepare(`
      INSERT INTO pcom_service_allocations
      VALUES (?,?,?)
    `).bind('business-a','attended','resource-a').run();

    const beforeRequests = await db.prepare(`
      SELECT * FROM commercial_requests ORDER BY id
    `).all();

    const beforeAllocations = await db.prepare(`
      SELECT * FROM pcom_service_allocations
    `).all();

    function insert(
      id,
      outcome='attended',
      business='business-a',
      actor='actor-a',
      revision=2,
      timestamp=now,
      reason=null
    ) {
      return db.prepare(`
        INSERT INTO booking_attendance_outcomes
        VALUES (?,?,?,?,?,?,?)
      `).bind(
        business,id,outcome,actor,
        revision,reason,timestamp
      ).run();
    }

    await insert('attended');
    await insert('absent','no_show');
    await insert('table');
    await insert('room');

    await assert.rejects(insert('attended'));
    await assert.rejects(insert('revision','invalid'));

    await assert.rejects(
      insert('revision','attended','business-a','actor-a',1)
    );

    await assert.rejects(insert('foreign'));

    await assert.rejects(
      insert('revision','attended','business-a','actor-b')
    );

    await assert.rejects(
      insert('revision','attended','business-a','unknown')
    );

    await assert.rejects(
      insert('revision','attended','business-a','actor-a',2,now+3600)
    );

    await assert.rejects(
      insert('revision','attended','business-a','actor-a',2,now,' ')
    );

    await assert.rejects(
      insert('revision','attended','business-a','actor-a',2,now,'x'.repeat(1001))
    );

    for (const id of [
      'future','cancelled','submitted','rejected','quote','product'
    ]) {
      await assert.rejects(insert(id));
    }

    await assert.rejects(
      db.prepare(`
        UPDATE booking_attendance_outcomes
        SET outcome='no_show'
        WHERE request_id='attended'
      `).run()
    );

    await assert.rejects(
      db.prepare(`
        DELETE FROM booking_attendance_outcomes
        WHERE request_id='attended'
      `).run()
    );

    await assert.rejects(
      db.prepare(`
        INSERT OR REPLACE INTO booking_attendance_outcomes
        VALUES (?,?,?,?,?,?,?)
      `).bind(
        'business-a','attended','no_show',
        'actor-a',2,null,now
      ).run()
    );

    const concurrent = await Promise.allSettled([
      insert('race','attended'),
      insert('race','no_show')
    ]);

    assert.equal(
      concurrent.filter(x=>x.status==='fulfilled').length,
      1
    );

    assert.equal(
      concurrent.filter(x=>x.status==='rejected').length,
      1
    );

    const count = await db.prepare(`
      SELECT COUNT(*) AS total
      FROM booking_attendance_outcomes
    `).first();

    assert.equal(count.total,5);

    const afterRequests = await db.prepare(`
      SELECT * FROM commercial_requests ORDER BY id
    `).all();

    const afterAllocations = await db.prepare(`
      SELECT * FROM pcom_service_allocations
    `).all();

    assert.deepEqual(
      beforeRequests.results,
      afterRequests.results
    );

    assert.deepEqual(
      beforeAllocations.results,
      afterAllocations.results
    );

    console.log('PASS native attendance constraints');
    console.log('PASS concurrent outcome uniqueness');
    console.log('PASS booking lifecycle preservation');
    console.log('PASS allocation preservation');

  } finally {
    await mf.dispose();
  }
});
