# Running LendLoop in production

What to change before real neighbors use it.

## Hosting

- **Next.js**: deploy to Vercel (or any Node host). Set the Clerk keys and
  `NEXT_PUBLIC_CONVEX_URL` of the **production** Convex deployment. Build with
  `npx convex deploy --cmd 'npm run build'` so functions and frontend ship together.
- **Convex**: use a production deployment (`npx convex deploy`), separate from dev, with its own
  environment variables and secrets.
- **Clerk**: production instance on your own domain, production keys, the Convex integration
  enabled on that instance, and `CLERK_JWT_ISSUER_DOMAIN` pointing to it.
- **n8n**: a managed host or a VM behind a reverse proxy with HTTPS (Caddy, Traefik, nginx).
  Set `N8N_HOST`, `N8N_PROTOCOL=https`, `WEBHOOK_URL=https://n8n.example.com/`, and remove
  `N8N_SECURE_COOKIE=false`. Pin `N8N_VERSION` to an exact version and upgrade on purpose.
- Use PostgreSQL for n8n (`DB_TYPE=postgresdb`) instead of the default SQLite, with backups,
  and queue mode with a worker if volume grows.

## Network

- Expose only the n8n webhook path publicly (`/webhook/lendloop-loan-event`); keep the editor
  behind SSO, a VPN or an IP allow-list.
- Convex HTTP endpoints are public by nature; they are protected by HMAC. Add rate limiting
  (for example the `@convex-dev/rate-limiter` component) to slow down brute force and abuse.
- Restrict outbound traffic of the n8n container to Convex and your notification providers.

## Secrets

- Move secrets out of `.env` files (`.env.local`, `n8n/.env`) into a secret manager (Doppler, 1Password, AWS/GCP Secret
  Manager, Docker/Kubernetes secrets) and inject them at runtime.
- Use different secrets per environment. Rotate the HMAC secrets regularly. For rotation
  without downtime, accept two secrets during the switch (current and next) on the receiving
  side, then retire the old one.
- Back up `N8N_ENCRYPTION_KEY`: without it n8n credentials cannot be decrypted.
- Consider replacing `$env` access in Code nodes (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`) with
  n8n credentials or an external secrets store (n8n Enterprise), so other workflows on the same
  instance cannot read every environment variable.

## Replay protection

The 5-minute timestamp window plus idempotent writes make replays harmless today. For stricter
guarantees, store each accepted `(timestamp, signature)` pair until it expires and reject
repeats, or add a unique request id (nonce) to the signed string.

## Notifications

- Replace the two mock "log" Code nodes with a real provider (email via Postmark/SES/Resend,
  SMS, push). Look up contact details at send time inside n8n through a signed Convex endpoint,
  or let Convex send them, so email addresses never travel in the webhook payload.
- Respect user preferences (opt-out, quiet hours) and add an unsubscribe link.
- Move the n8n de-duplication list from workflow static data to a durable store if executions
  run on several workers.

## Data and scale

- Several queries use `.collect()` on whole tables, which is fine for a neighborhood but not for
  thousands of tools. Add pagination (`usePaginatedQuery`), and keep a denormalized
  "available now" flag on tools, updated by mutations and a daily cron, instead of computing it
  per request.
- Store the overdue reminder state on the loan (or index events by kind) so the overdue endpoint
  does not need one lookup per loan.
- Add a retention policy for `automationEvents` (a cron that deletes old rows).
- Use proper time zones: dates are UTC calendar days today. Store the neighborhood time zone and
  compute "today" and "overdue" in it.
- Handle account deletion: a Clerk webhook (`user.deleted`, verified with Svix) that removes or
  anonymizes the user's rows. Write a privacy notice and define how long data is kept (GDPR).

## Monitoring

- Send the error workflow's alerts to a real channel (Slack, email, PagerDuty) in addition to
  Convex.
- Ship Convex and n8n logs to a log platform (Convex log streams, Docker logging driver) and
  alert on repeated `Rejected n8n request` or `failed permanently` messages.
- Add uptime checks for the app, the Convex HTTP endpoints and the n8n webhook.
- Add a heartbeat for the daily workflow: alert if no reminder run was recorded for a day.

## Quality

- Run `npm run typecheck`, `npm run lint` and `npm test` in CI on every pull request, plus
  a deploy to a staging Convex deployment before production.
- Add end-to-end tests (Playwright with Clerk test users) for the main flows.
- Add security headers (Content-Security-Policy, HSTS) in `next.config.ts`.
- Version the n8n workflows: export them in CI or use n8n source control, and review changes
  like code.
