// UAT-05C: unreferenced draft image cleanup. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeFixture,ids,tok,id} from './attendance-fixture.mjs';
import {cleanupUnreferencedImages} from './catalogue-authoring-d1.mjs';

const H = 3601, NEW = 10, E = id(900);
const img = n => n.toString(16).padStart(32, '0');
async function put(db, b, c, n, age = H) {
  await db.prepare("INSERT INTO product_media_objects VALUES(?,?,?,?,x'89504e47',1,1,?,unixepoch()-?)").bind(img(n), b, c, E, 'a'.repeat(64), age).run();
}
const count = (db, n) => db.prepare('SELECT COUNT(*) n FROM product_media_objects WHERE id=?').bind(img(n)).first().then(r => r.n);

test('only old unreferenced images are removed; draft, published and recent images are kept', async t => {
  const f = await makeFixture(t, 'media-cleanup'), db = f.db;
  await put(db, ids.bizA, ids.catA, 0xa1); // unreferenced and old -> removed
  await put(db, ids.bizA, ids.catA, 0xa2); // draft reference
  await put(db, ids.bizA, ids.catA, 0xa3); // published version reference
  await put(db, ids.bizA, ids.catA, 0xa5, NEW); // too new
  await put(db, ids.bizB, ids.catB, 0xb1); // other tenant: never touched by A's cleanup
  await db.prepare("INSERT INTO catalogue_entries VALUES(?,?,?,'product','Item',NULL)").bind(E, ids.bizA, ids.catA).run();
  await db.prepare('INSERT INTO product_details VALUES(?,?,?,?)').bind(ids.bizA, ids.catA, E, JSON.stringify({media: [{kind: 'image', url: '/media/' + img(0xa2), alt: 'x'}]})).run();
  await db.prepare("INSERT INTO catalogue_versions VALUES(?,?,?,?,unixepoch(),?)").bind(ids.bizA, ids.catA, 1, JSON.stringify({entries: [{details: {media: [{url: '/media/' + img(0xa3)}]}}]}), ids.ownerA).run();
  const r = await cleanupUnreferencedImages(db, tok.ownerA, ids.bizA);
  assert.equal(r.removed, 1); assert.deepEqual(r.purge, [img(0xa1)]);
  assert.equal(await count(db, 0xa1), 0);
  for (const n of [0xa2, 0xa3, 0xa5, 0xb1]) assert.equal(await count(db, n), 1, n.toString(16));
  const again = await cleanupUnreferencedImages(db, tok.ownerA, ids.bizA); assert.equal(again.removed, 0);
});

test('only the owner of that business may clean up; other tenants and roles are refused', async t => {
  const f = await makeFixture(t, 'media-cleanup-auth'), db = f.db;
  await put(db, ids.bizA, ids.catA, 0xc1);
  await assert.rejects(cleanupUnreferencedImages(db, tok.managerA, ids.bizA), /not_found/);
  await assert.rejects(cleanupUnreferencedImages(db, tok.staffA, ids.bizA), /not_found/);
  await assert.rejects(cleanupUnreferencedImages(db, tok.ownerB, ids.bizA), /not_found/);
  await assert.rejects(cleanupUnreferencedImages(db, tok.expired, ids.bizA), /not_found/);
  assert.equal(await count(db, 0xc1), 1);
});

test('the database itself refuses to delete a referenced or recent image and keeps images immutable', async t => {
  const f = await makeFixture(t, 'media-cleanup-trigger'), db = f.db;
  await put(db, ids.bizA, ids.catA, 0xd1); await put(db, ids.bizA, ids.catA, 0xd2, NEW);
  await db.prepare("INSERT INTO catalogue_entries VALUES(?,?,?,'product','Item',NULL)").bind(E, ids.bizA, ids.catA).run();
  await db.prepare('INSERT INTO product_details VALUES(?,?,?,?)').bind(ids.bizA, ids.catA, E, JSON.stringify({media: [{kind: 'image', url: '/media/' + img(0xd1), alt: 'x'}]})).run();
  await assert.rejects(db.prepare('DELETE FROM product_media_objects WHERE id=?').bind(img(0xd1)).run(), /in use or too new/);
  await assert.rejects(db.prepare('DELETE FROM product_media_objects WHERE id=?').bind(img(0xd2)).run(), /in use or too new/);
  await assert.rejects(db.prepare('UPDATE product_media_objects SET width=2 WHERE id=?').bind(img(0xd1)).run(), /immutable image/);
});
