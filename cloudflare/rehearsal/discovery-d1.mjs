import {
    AUTH,
    GUARD,
    atomic,
    hashToken,
    randomId,
    requireId
} from './commercial-d1.mjs';

import {need} from './onboarding-d1.mjs';

const ENABLE = 'pcom.discovery.enable';
const DISABLE = 'pcom.discovery.disable';

const OWNER = AUTH.replace(
    "m.role IN ('owner','manager')",
    "m.role='owner'"
);

const latest = `
    SELECT id, action, created_at
    FROM identity_audit
    WHERE business_id=?
      AND target_id=?
      AND action IN (
        'pcom.discovery.enable',
        'pcom.discovery.disable'
      )
    ORDER BY created_at DESC,id DESC
    LIMIT 1
`;

function consent(row) {
    return {
        enabled: row?.action === ENABLE,
        revision: row?.id ?? null
    };
}

export async function discoveryConsent(
    db, token, business
) {
    requireId(business);
    const hash = await hashToken(token);

    const results = await atomic(db, [
        db.prepare(`
            SELECT p.business_id
            FROM pcom_profiles p
            WHERE p.business_id=?
              AND EXISTS(${AUTH})
        `).bind(business,business,hash),

        db.prepare(latest).bind(business,business)
    ]);

    need(results[0].results.length === 1);

    return consent(results[1].results[0]);
}

export async function updateDiscoveryConsent(
    db, token, business, data
) {
    requireId(business);

    need(
        data &&
        Object.keys(data).sort().join(',') ===
            'enabled,expected_revision' &&
        typeof data.enabled === 'boolean' &&
        (
            data.expected_revision === null ||
            (
                typeof data.expected_revision === 'string' &&
                /^[a-f0-9]{32}$/.test(data.expected_revision)
            )
        ),
        'invalid_discovery_consent'
    );

    const hash = await hashToken(token);
    const id = randomId();

    const results = await atomic(db, [
        db.prepare(`
            SELECT p.business_id
            FROM pcom_profiles p
            WHERE p.business_id=?
              AND EXISTS(${OWNER})
        `).bind(business,business,hash),

        db.prepare(latest).bind(business,business),

        db.prepare(`
            INSERT INTO identity_audit
            SELECT ?,p.business_id,a.user_id,?,
                   p.business_id,unixepoch()
            FROM pcom_profiles p
            JOIN (${OWNER}) a
            WHERE p.business_id=?
              AND (
                SELECT id FROM (${latest})
              ) IS ?
              AND COALESCE((
                SELECT action FROM (${latest})
              ),?) <> ?
              AND COALESCE((
                SELECT created_at FROM (${latest})
              ),-1) < unixepoch()
        `).bind(
            id,
            data.enabled ? ENABLE : DISABLE,
            business,hash,business,
            business,business,
            data.expected_revision,
            business,business,DISABLE,
            data.enabled ? ENABLE : DISABLE,
            business,business
        ),

        db.prepare(latest).bind(business,business)
    ]);

    need(results[0].results.length === 1);

    const previous = consent(results[1].results[0]);

    need(
        previous.revision === data.expected_revision,
        'stale_revision'
    );

    if (previous.enabled === data.enabled) {
        return previous;
    }

    need(
        results[2].meta.changes === 1,
        'discovery_retry_next_second'
    );

    return consent(results[3].results[0]);
}

export async function searchDiscovery(
    db, params = new URLSearchParams()
) {
    const allowed = new Set([
        'q','country','activity','model','after'
    ]);

    for (const key of params.keys()) {
        need(
            allowed.has(key) &&
            params.getAll(key).length === 1,
            'invalid_discovery_filter'
        );
    }

    need(
        params.toString().length <= 1500,
        'invalid_discovery_filter'
    );

    const rawQuery = params.get('q') ?? '';
    need(rawQuery.length <= 120, 'invalid_discovery_filter');
    const q = rawQuery.trim();
    const country = params.get('country') ?? '';
    const activity = params.get('activity') ?? '';
    const model = params.get('model') ?? '';
    const after = params.get('after') ?? '';

    need(
        q.length <= 120 &&
        (!country || /^[A-Z]{2}$/.test(country)) &&
        (!activity || [
            'products','services','mixed','quotations'
        ].includes(activity)) &&
        (!model || [
            'home','mobile','online','physical','multiple'
        ].includes(model)) &&
        (!after || /^[a-f0-9]{32}$/.test(after)),
        'invalid_discovery_filter'
    );

    const rows = await db.prepare(`
        SELECT s.business_id,b.name,p.country,
               p.activity,p.operating_model,p.workspace,
               CASE WHEN (
                 SELECT a.action
                 FROM identity_audit a
                 WHERE a.business_id=s.business_id
                   AND a.target_id=s.business_id
                   AND a.action IN (
                     'pcom.discovery.enable',
                     'pcom.discovery.disable'
                   )
                 ORDER BY a.created_at DESC,a.id DESC
                 LIMIT 1
               )='pcom.discovery.enable'
               THEN v.snapshot ELSE NULL END AS snapshot,
               (
                 SELECT a.action
                 FROM identity_audit a
                 WHERE a.business_id=s.business_id
                   AND a.target_id=s.business_id
                   AND a.action IN (
                     'pcom.discovery.enable',
                     'pcom.discovery.disable'
                   )
                 ORDER BY a.created_at DESC,a.id DESC
                 LIMIT 1
               ) AS discovery_action
        FROM pcom_storefronts s
        JOIN businesses b ON b.id=s.business_id
        JOIN pcom_profiles p
          ON p.business_id=s.business_id
        JOIN catalogues k
          ON k.business_id=s.business_id
         AND k.id=s.catalogue_id
        JOIN catalogue_versions v
          ON v.business_id=k.business_id
         AND v.catalogue_id=k.id
         AND v.version=k.public_version
        WHERE p.publication=1
          AND k.status='published'
          AND s.business_id>?
          AND ${GUARD}
        ORDER BY s.business_id
        LIMIT 101
    `).bind(after).all();

    const items = [];
    const query = q.toLowerCase();

    for (const row of rows.results.slice(0,100)) {
        if (row.discovery_action !== ENABLE) continue;
        if (country && row.country !== country) continue;
        if (activity && row.activity !== activity) continue;
        if (model && row.operating_model !== model) continue;

        const snapshot = JSON.parse(row.snapshot);
        const path = '/shop/' + row.business_id;

        const entries = snapshot.entries.map(entry => ({
            name: entry.name,
            kind: entry.kind,
            path: path + '/item/' + entry.id
        }));

        const matches = entries.filter(entry =>
            entry.name.toLowerCase().includes(query)
        );

        if (
            query &&
            !row.name.toLowerCase().includes(query) &&
            !snapshot.name.toLowerCase().includes(query) &&
            !matches.length
        ) continue;

        items.push({
            name: row.name,
            catalogue: snapshot.name,
            country: row.country,
            activity: row.activity,
            operating_model: row.operating_model,
            workspace: row.workspace,
            path,
            items: (
                query && matches.length ? matches : entries
            ).slice(0,5)
        });
    }

    return {
        items,
        next_cursor: rows.results.length > 100
            ? rows.results[99].business_id
            : null
    };
}
