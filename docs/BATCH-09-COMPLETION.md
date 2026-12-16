# TCDC-09 completion report — v0.9.0
- 09A: registration-free published browsing and QR links — locally verified.
- 09B: client search and filters — implemented; browser acceptance pending.
- 09C: details and three-item comparison — implemented; browser acceptance pending.
- 09D: session-scoped basket and variants with validated server estimates — partial; browser and inventory integration pending.
- 09E: guest checkout estimate only — partial; actual checkout, guest contact data, optional customer accounts and order creation pending.
- Evidence: docs/batch09-tests.txt (138), docs/batch09-http.txt (13), JS syntax check. Previous migrations unchanged, no additional migration.
- Decisions: retain Python/SQLite local prototype; no provider or production authorization. Pricing precedence and basket limits are provisional. No external services changed.
