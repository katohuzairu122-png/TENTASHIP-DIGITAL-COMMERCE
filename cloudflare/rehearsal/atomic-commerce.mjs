// Isolated D1 compatibility probe. Not a production API or domain replacement.
// A binding is supplied by the caller; no public fetch handler.
const ID = /^[a-f0-9]{32}$/;
function validate({tenant, resource, request, fingerprint, quantity}) {
  if (![tenant, resource, request, fingerprint].every(v => typeof v === 'string' && ID.test(v))
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100)
    throw new Error('invalid_command');
}
export const SCHEMA = [
  'CREATE TABLE probe_capacity (tenant TEXT NOT NULL, resource TEXT NOT NULL, remaining INTEGER NOT NULL CHECK(remaining >= 0), PRIMARY KEY(tenant,resource))',
  'CREATE TABLE probe_claim (tenant TEXT NOT NULL, request TEXT NOT NULL, resource TEXT NOT NULL, fingerprint TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0), PRIMARY KEY(tenant,request), FOREIGN KEY(tenant,resource) REFERENCES probe_capacity(tenant,resource))',
  'CREATE TRIGGER probe_allocate AFTER INSERT ON probe_claim BEGIN UPDATE probe_capacity SET remaining=remaining-NEW.quantity WHERE tenant=NEW.tenant AND resource=NEW.resource; END'
];
export async function claim(db, command) {
  validate(command);
  const {tenant,resource,request,fingerprint,quantity} = command;
  // A single conditional insert plus trigger reserves capacity atomically.
  // Conflict replay does not fire the trigger. All reads are in the same batch.
  const statements = [
    db.prepare('INSERT INTO probe_claim(tenant,request,resource,fingerprint,quantity) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM probe_capacity WHERE tenant=? AND resource=? AND remaining>=?) ON CONFLICT(tenant,request) DO NOTHING').bind(tenant,request,resource,fingerprint,quantity,tenant,resource,quantity),
    db.prepare('SELECT resource,fingerprint,quantity FROM probe_claim WHERE tenant=? AND request=?').bind(tenant,request)
  ];
  const results = await db.batch(statements);
  if (results.length !== 2 || results.some(r => r.success !== true)) throw new Error('storage_unavailable');
  const row = results[1].results[0];
  if (!row) return {status:'unavailable'};
  if (row.resource !== resource || row.fingerprint !== fingerprint || row.quantity !== quantity)
    return {status:'idempotency_conflict'};
  return {status:'accepted'};
}
