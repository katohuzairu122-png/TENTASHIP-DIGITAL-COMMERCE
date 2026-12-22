# MVP-01 — Blocker and dependency register

| ID | Item | Class | Blocks | State |
|---|---|---|---|---|
| B-1 | Email delivery provider for verification and self-service recovery | EXT + OWN | Public launch; not controlled staging with synthetic users | Partly closed by NEW-TDC-04: flows, migration 0035 and tests implemented against a delivery abstraction; delivery is disabled by default and no provider is activated. Remaining: domain onboarding, `send_email` binding, Owner authorization, live-delivery test |
| B-2 | Payment provider, legal jurisdiction, tax invoices (OD-06) | OWN | Any real money movement | Open — offline declarations only |
| B-3 | Stack/infrastructure/budget/regions ratification (OD-01/02) | OWN | Staging deployment, production | Open |
| B-4 | Privacy roles, retention, support access (OD-07) | OWN | Real customer data | Open |
| B-5 | Production release conditions (OD-08), RB-01–13 | OWN | Production | Open |
| B-6 | Brand/domain (OD-04), plans/prices (OD-05) | OWN | Public launch | Open |
| B-7 | Real-device and WCAG/accessibility certification | EXT | Public launch | Open — only automated layout/focus checks exist |
| B-8 | Native-speaker review of fr/ar | EXT | Non-English launch | Open (English-only MVP) |
| B-9 | Translation-reporting migration 0035 | OWN | Nothing in MVP | Design only |
| B-10 | Hosted CI on the MVP-01 head | — | Final classification | See MVP-01-COMPLETION-REPORT |
| B-11 | Session lifetime is fixed at 1 hour with no refresh | LS | None | Accepted; sign in again |
| B-12 | No independent penetration test | EXT | Production | Open |
