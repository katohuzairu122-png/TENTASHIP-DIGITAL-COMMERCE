# NEW-TDC-07-R01 — Recovery request timing hardening

- Unknown addresses now execute the same number and shape of database writes as known addresses (insert/touch/delete in `account_recovery_noise`) and delivery is deferred (`defer`) for both.
- A minimum-duration floor (150 ms, `RECOVERY_FLOOR_MS`) is applied to every request, known or unknown, so residual database latency differences fall below the floor.
- Evidence (`recovery-timing.test.mjs`, local Miniflare, 24 samples each): median known 155.72 ms vs unknown 155.12 ms; max 160.7 / 156.8 ms; responses and rate-limit behaviour are identical.
- **Not claimed:** constant-time execution, resistance to network-level timing at production scale, or immunity of the email provider path (not activated). Re-measure against the staging Worker with real D1 latency before relying on the floor.
