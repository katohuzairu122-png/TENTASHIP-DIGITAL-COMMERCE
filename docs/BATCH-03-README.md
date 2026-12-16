# TCDC Batch 03 — Identity and Business Infrastructure v0.3.0

Independent local prototype extending Batch 02. Python 3.11+ (with IANA timezone data), SQLite and standard library only. No hosted services, external credentials or production traffic. See CLAUDE.md and docs/ADR-003.md. Batch 01 governance and provider decisions remain pending. Batch 02 storage/caching and hosted environment gaps remain open.

## Local startup

```sh
python -m unittest discover -s tests -v
python -m tcdc migrate
python -m tcdc serve
```

Default http://127.0.0.1:8080; all examples use synthetic accounts. Config remains isolated by environment, production and external binding refused. To upgrade a local Batch 02 database, back it up while stopped, point the same TCDC_DATA_DIR and TCDC_ENV to that database and run migrate. Migration 0001 remains byte-identical; 0002 adds identity tables. No reverse migration is included; restore the backup if rollback is necessary.

## API

JSON request bodies, `Authorization: Bearer <access_token>` on protected endpoints. No UI sign-in flow yet. POST registration and login accept `email` and `password` (12–128 characters). Use returned registration ID to assign existing synthetic accounts; use returned login access_token to authenticate. Logout requires `{}` as JSON body. Responses use HTTP status and JSON. List endpoints currently return at most 100 records; cursor pagination deferred.

| Method | Endpoint (prefix /api/v1) | JSON input |
|---|---|---|
| POST | /auth/register | email, password |
| POST | /auth/login | email, password |
| POST | /auth/logout | {} |
| GET | /me | none |
| GET/POST | /businesses | POST: name |
| GET/POST | /businesses/{id}/branches | POST: name, timezone (IANA) |
| GET/POST | /businesses/{id}/members | POST: user_id, role (manager/staff), branch_id (required for staff; null for manager) |
| DELETE | /businesses/{id}/members/{user_id} | none |

Example:
```sh
curl -s -H 'Content-Type: application/json' -d '{"email":"owner@example.test","password":"synthetic-local-password"}' http://127.0.0.1:8080/api/v1/auth/register
curl -s -H 'Content-Type: application/json' -d '{"email":"owner@example.test","password":"synthetic-local-password"}' http://127.0.0.1:8080/api/v1/auth/login
# Copy the returned local token into TOKEN temporarily.
curl -s -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"name":"Demo Shop"}' http://127.0.0.1:8080/api/v1/businesses
```

## Limitations
Local prototype only. Real merchant authentication needs verified email, recovery, password management, session security review, consent-based staff invitations, hosted rate limiting, TLS, privacy/retention and browser UX. Branch create/list only; no address, archive or edit workflow. Business create/list only; no full wizard. No catalogue or order endpoints. SQLite file access is privileged and not protected by row-level DB policies; API/domain authorization and composite foreign keys are tested. No hosted CI or production security certification. See ADR-003 and BATCH-03-COMPLETION.md.
