# Notification activation on staging (provisional, source only; nothing activated)

Scope: email and push only. SMS stays refused (no provider or spend limit approved; `scripts/notification-config/config.mjs` throws, `run.sh` stops).

## How it is wired
`scripts/notification-config/config.mjs` writes only non-secret Worker variables, and only when the matching protected-Environment **variable** is exactly `true`:
- `TCDC_EMAIL_NOTIFICATIONS_ENABLED` — requires the Resend mailer already enabled (`TCDC_RESEND_EMAIL_ENABLED=true`, `TCDC_RESEND_API_KEY` present). Order updates go through the existing outbox, closed `order_update` purpose, plain text, no links, no tracking key.
- `TCDC_PUSH_ENABLED` — requires `TCDC_VAPID_PUBLIC_KEY` (variable, base64url P-256 public key, 87 characters) and the Worker secret `TCDC_VAPID_PRIVATE_JWK`. The subject is the fixed staging origin. Push carries no payload; the service worker shows a fixed generic notice.
Preparation checks: the variable appears in the dry run; for push the secret NAME must already exist on the Worker (values are never read). Production pipeline is unchanged.

## Owner steps (nothing here is done by the agent)
1. Generate a VAPID key pair offline (P-256). Put the PRIVATE key in the Worker secret `TCDC_VAPID_PRIVATE_JWK` (as JWK JSON) with a different key for production later. Never commit it.
2. In the GitHub `staging` Environment set variables: `TCDC_EMAIL_NOTIFICATIONS_ENABLED=true`, `TCDC_PUSH_ENABLED=true`, `TCDC_VAPID_PUBLIC_KEY=<public key>`. Leave `TCDC_SMS_ENABLED` unset.
3. Run the staging workflow verify-only, then deploy. Forward-fix only.
4. Test with synthetic orders only: a verified address receives one generic email; a browser that grants permission receives the generic push.

## Limits
No scheduler: dispatch runs after order writes; the 30-minute merchant reminder stays in-app. Delivery means accepted by the provider, not read. Email only reaches the restricted staging allow-list. Live charges: Resend/push within current plans; no SMS.
