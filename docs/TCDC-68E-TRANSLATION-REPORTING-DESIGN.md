# TCDC-68E — Translation reporting data model (PROPOSAL — NOT APPLIED)

Status: **OWNER APPROVAL PENDING.** Nothing in this document is a migration in the chain. No SQL here has been
executed against any database, local or remote. Migrations 0001–0034 are unchanged; the next number (0035) is
reserved only if the Owner approves.

## Purpose
Give the Owner evidence of translation quality and coverage per locale without storing customer data:
which UI strings exist, which locales translate them, who reviewed them and when, and whether a reviewed
string has since changed (stale approval).

## Scope and non-goals
- Platform-institutional data only. No tenant, customer, order or merchant content is stored or translated.
- Not a runtime dependency: the UI keeps using the static dictionaries (`tcdc/static/i18n*.js`); this model
  records review state *about* them. Failure to read it never affects browsing or commerce.
- Does not machine-translate, does not publish translations, does not claim native-speaker approval unless a
  named institutional reviewer records one.

## Proposed tables (DRAFT — for review, not executed)
```sql
-- 0035_translation_reporting.sql  (PROPOSED)
CREATE TABLE i18n_sources(
  source_id   TEXT PRIMARY KEY,          -- sha256 hex of canonical(namespace,key,english_text)
  namespace   TEXT NOT NULL,
  message_key TEXT NOT NULL,
  english_text TEXT NOT NULL CHECK(length(english_text) BETWEEN 1 AND 2000),
  registered_at INTEGER NOT NULL,
  UNIQUE(namespace,message_key,english_text)
) STRICT;
CREATE TABLE i18n_translation_reviews(
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES i18n_sources(source_id),
  locale TEXT NOT NULL CHECK(locale IN('fr','ar')),
  translation_digest TEXT NOT NULL,      -- sha256 of the reviewed translation text
  status TEXT NOT NULL CHECK(status IN('machine_provisional','reviewed','rejected')),
  reviewer_credential_id TEXT NOT NULL,  -- institutional named identity, never a merchant
  reviewed_at INTEGER NOT NULL,
  note TEXT CHECK(note IS NULL OR length(note)<=500)
) STRICT;
CREATE INDEX i18n_reviews_source ON i18n_translation_reviews(source_id,locale,reviewed_at);
-- append-only: triggers reject UPDATE/DELETE on both tables.
```
Coverage = sources with a review whose `translation_digest` matches the current dictionary text.
A changed dictionary text yields a new digest, so the old approval is reported as **stale**, never silently kept.

## Authorization
Institutional named identity with MFA only (IPT-04F/G authority mode). Auditor/operator split follows the
existing platform model; merchants have no access. Reads are aggregate counts plus source ids.

## Population and reporting
A read-only local script (no migration needed) already measures catalogue coverage:
`python scripts/i18n_coverage.py` (added in TCDC-68). The database tables would only record *review decisions*.

## Risks and open decisions (Owner)
1. Who qualifies as a native-speaker reviewer, and what evidence is retained (OD-07 retention applies).
2. Whether review records are part of the release gate for each new locale.
3. PostgreSQL counterpart would be produced by the reviewed converter; not generated until approved.
4. Hash registry: `docs/IPT-MIGRATION-EXTENSIONS.json` must be extended only with the approved file.

## Approval required before
Creating the migration file, registering its hash, adding any API, or applying it in any environment.
