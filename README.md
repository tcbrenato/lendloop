# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board. Neighbors list tools, request to borrow them for a date range,
and lenders approve, decline and mark loans as returned. Two n8n workflows send notifications
and daily overdue reminders (both **simulated by a log line** for now), and a third one reports
failures. See [Status and limitations](#status-and-limitations) for what was verified and what
was not.

Stack: Next.js (App Router) + TypeScript, Clerk (authentication), Convex (data and backend
logic), n8n self-hosted with Docker (automation).

---

## Features

| Who | Can |
| --- | --- |
| Anyone | See the public list of available tools (name and category only) and sign in. |
| Signed-in user | List a tool (name, category, condition, description); edit or delete **their own** listings; request to borrow someone else's tool; approve, decline or mark returned requests **on their own tools**; cancel **their own** pending request. Views: all tools (with availability and a category filter), My listings, My requests, Incoming requests. |
| Admin | Everything above, plus: remove any listing, view all loans, mark a lender as **Trusted Lender**, see automation failures. |

Borrowing rules (enforced in `convex/loans.ts`): valid `YYYY-MM-DD` dates, end not before start,
start not in the past, at most 30 days, not your own tool, no overlap with an **approved** loan
(checked when requesting **and** again when approving).

Each loan shows its recent automation activity, e.g. *"Reminder sent 2 days ago"*.

---

## Architecture

```
 Browser (Next.js + Clerk UI)
     │  Clerk session JWT
     ▼
 Convex  ── queries / mutations ── every function derives the user from ctx.auth
     │  ▲
     │  │ signed HTTP (HMAC)                          n8n (Docker)
     │  └──────── GET  /n8n/overdue-loans  ◄──────── "Overdue reminders" (daily 08:00)
     │           POST /n8n/reminder-status ◄────────   remind each borrower, write back
     │           POST /n8n/workflow-error  ◄──────── "Error handler" (any workflow failure)
     │
     └─ scheduled action ── POST /webhook/lendloop-loan-event ──► "Loan notifications"
        (signed, retried with backoff)                           verify, notify (mock log)
```

### Code map

| Path | What |
| --- | --- |
| `convex/schema.ts` | Tables: `users`, `tools`, `loans`, `automationEvents`. |
| `convex/lib/auth.ts` | `requireUser`, `requireAdmin`, `requireOwnTool`: identity from the Clerk token only. |
| `convex/users.ts` | Create user row on sign-in, profile, admin member list, Trusted Lender, `setRole` (internal). |
| `convex/tools.ts` | Public list, board list with availability, my listings, create / update / delete, admin remove. |
| `convex/loans.ts` | Request, approve, decline, mark returned, cancel; my requests, incoming, all (admin). |
| `convex/lib/notify.ts`, `convex/notifications.ts` | Builds the minimal webhook payload, signs it and calls n8n with retries. |
| `convex/http.ts`, `convex/automation.ts` | Signed endpoints for n8n and the idempotent event log. |
| `convex/lib/hmac.ts` | HMAC-SHA256 signing and constant-time verification. |
| `src/app/page.tsx` | Public page. |
| `src/app/board/page.tsx`, `src/components/*` | Signed-in board and admin view. |
| `src/proxy.ts`, `src/app/board/layout.tsx` | Clerk middleware; the layout sends anonymous visitors to sign in. |
| `n8n/docker-compose.yml`, `n8n/workflows/*.json` | n8n container and exported workflows (no secrets). |
| `convex/*.test.ts` | Tests for access control, borrowing rules, HMAC and idempotency. |

---

## Local setup

Requirements: Node.js 20+ (tested on 24), Docker Desktop, a free Clerk account.
A Convex account is optional for local development (see step 2).

### 1. Install

```bash
npm install
```

### 2. Convex

Either a **local** backend (no account; n8n can reach it directly) or a **cloud** dev deployment:

```bash
npx convex dev          # choose "run locally" or log in for a cloud deployment
```

This writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` to `.env.local` and keeps running
(it pushes functions on every change). Leave it running in its own terminal.

### 3. Clerk

1. Create an application at <https://dashboard.clerk.com> (email sign-in is enough).
2. **API keys** page: copy the publishable key and secret key into `.env.local`
   (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`).
3. Enable the **Convex integration** (Configure → Integrations → Convex, or create a JWT template
   named `convex`). Copy the **Frontend API URL** shown there (`https://….clerk.accounts.dev`).
4. Tell Convex about it:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
```

The token must carry the `email` claim (the Convex integration does by default); it is used to
promote an admin.

### 4. Shared secrets for the automations

Generate two random secrets (one per direction):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set them in Convex, with the n8n webhook URL:

```bash
npx convex env set CONVEX_TO_N8N_SECRET <secret A>
npx convex env set N8N_TO_CONVEX_SECRET <secret B>
npx convex env set N8N_NOTIFY_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-event
```

(With a **cloud** Convex deployment, Convex cannot reach `localhost`: expose n8n with a tunnel
such as `cloudflared tunnel --url http://localhost:5678` and use that URL instead.)

### 5. n8n

```bash
cp .env.example n8n/.env   # keep only the n8n section: same two secrets, a new N8N_ENCRYPTION_KEY,
                           # and LENDLOOP_CONVEX_SITE_URL (local: http://host.docker.internal:3211,
                           # cloud: the NEXT_PUBLIC_CONVEX_SITE_URL / https://<name>.convex.site)
docker compose -f n8n/docker-compose.yml up -d
docker compose -f n8n/docker-compose.yml exec n8n n8n import:workflow --separate --input=/workflows
```

Publish (activate) all three workflows. n8n only runs an error workflow that is published:

```bash
for id in LLloanNotify0001 LLoverdueRemind1 LLerrorHandler01; do
  docker compose -f n8n/docker-compose.yml exec n8n n8n publish:workflow --id=$id
done
```

The two main workflows already point to "LendLoop - Error handler" as their error workflow.
Open <http://localhost:5678> and create the owner account to see executions.
On Windows Git Bash, prefix docker commands with `MSYS_NO_PATHCONV=1` so `/workflows` is not
rewritten into a Windows path.

### 6. Run the app

```bash
npm run dev
```

Open <http://localhost:3000>, sign in, and you have a regular user account.

### 7. Make an admin

Admins are promoted from the command line only, never from the app:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

The person must have signed in once first. If your Clerk token carries no `email` claim, use the
Clerk user id instead (Clerk dashboard → Users): `{"clerkUserId":"user_…","role":"admin"}`.

Each member picks the name other neighbors see by clicking their name in the board header.

### Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Next.js dev server. |
| `npm run typecheck` | TypeScript for the app and for `convex/`. |
| `npm run lint` | ESLint. |
| `npm test` | Vitest + convex-test (in-memory Convex, no network). |

### Trying the overdue workflow

Overdue loans are approved loans whose end date is in the past, and the app refuses past dates.
To create one for a demo, open the Convex dashboard (`npx convex dashboard`), edit an approved
loan's `endDate` to a past day, then run "LendLoop - Overdue reminders" manually in n8n
("Run now"), or from the command line:

```bash
docker compose -f n8n/docker-compose.yml exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=LLoverdueRemind1
```

The loan then shows "Reminder sent just now". Mock notifications and reminders are printed in
`docker compose -f n8n/docker-compose.yml logs n8n` (`CODE_ENABLE_STDOUT=true`).

---

## Environment variables

| Where | Name | Purpose |
| --- | --- | --- |
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT` | Written by `npx convex dev`. |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk keys. |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Clerk Frontend API URL; Convex verifies JWTs against it. |
| Convex env | `N8N_NOTIFY_WEBHOOK_URL` | Where loan events are sent. |
| Convex env | `CONVEX_TO_N8N_SECRET` | Signs Convex → n8n requests. |
| Convex env | `N8N_TO_CONVEX_SECRET` | Verifies n8n → Convex requests. |
| `n8n/.env` (Docker) | `CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET` | Same values, used by the n8n Code nodes through `$env`. |
| `n8n/.env` (Docker) | `LENDLOOP_CONVEX_SITE_URL` | Convex HTTP actions base URL. |
| `n8n/.env` (Docker) | `N8N_ENCRYPTION_KEY` | Encrypts n8n credentials at rest. |
| `n8n/.env` (Docker) | `N8N_VERSION`, `TIMEZONE` | Optional. |

All `.env*` files except `.env.example` are git-ignored.

---

## Security decisions

**Identity and roles.** No function takes a user id or role as an argument. Convex verifies the
Clerk JWT, and `requireUser` loads the user row by the token's `tokenIdentifier`. New users are
always created with role `user`; the only way to change a role is the internal `users:setRole`,
callable from the CLI or dashboard, not from a browser. Every query and mutation checks
ownership or admin rights itself, so the UI hiding a button is never the only protection.
`src/app/board/layout.tsx` additionally sends anonymous visitors to sign in, but that is convenience, not
security.

**Input validation.** Convex argument validators reject unknown fields (so a client cannot
send `ownerId`), and mutations trim and cap text, validate dates and enforce status transitions
(`pending → approved/declined/cancelled`, `approved → returned`).

**HMAC in both directions.** Requests carry `X-LendLoop-Timestamp` and
`X-LendLoop-Signature = hex(HMAC-SHA256(secret, "timestamp.METHOD.path.body"))`.

- The receiver recomputes the signature over the **raw** body and compares in constant time
  (`constantTimeEqual` in Convex, `crypto.timingSafeEqual` in n8n).
- Timestamps more than 5 minutes away are refused, which limits replay. Method and path are
  signed, so a signature for one endpoint cannot be reused on another.
- A replay inside the window is harmless because every write is idempotent (below).
- Each direction has its own secret, so leaking one does not let an attacker forge the other.
- Rejections return a generic 401; the reason is only logged.

**Secrets.** Only in `.env.local`, Convex environment variables and `n8n/.env` (the n8n container
environment, kept out of the project root so Next.js never loads it). The workflow JSON reads them through `$env.…` expressions and contains no values.
(See PRODUCTION.md for moving them to a secret manager.)

## Data minimization

- The public query returns `_id`, `name` and `category` only. Owner fields are never read into
  the response (tested in `convex/access.test.ts`).
- Signed-in users see other members' **display name** and Trusted Lender badge, never their
  email. Booked date ranges are shown without the borrower's identity.
- Webhook payloads to n8n contain only: event id and type, loan id, status, tool name, dates,
  and the recipient's internal id and first name. No emails, no data about the other party
  (tested in `convex/loans.test.ts`). The overdue endpoint returns the same kind of minimal data.
- Only admins see member emails.

## Reliability and idempotency

- **Convex → n8n**: the webhook is called from a scheduled action *after* the mutation commits,
  so a slow or broken n8n never blocks a user. Failures retry with backoff (10 s, 1 min, 5 min,
  30 min). After the last attempt the failure is stored and shown on the loan and in the admin
  view. n8n de-duplicates by `eventId`, so a retried delivery is not notified twice.
- **n8n → Convex**: every write is keyed: `reminder:<loanId>:<runDate>`,
  `notification:<eventId>`, `workflow_error:<executionId>`. A retry updates the same row instead
  of inserting a new one, and a `sent` status is never downgraded to `failed` by a late retry.
  The overdue endpoint skips loans already reminded that day, so re-running the workflow does
  not remind twice.
- **n8n**: HTTP nodes retry 3 times, 5 s apart. Any failure triggers "LendLoop - Error handler",
  which logs an alert and records it in Convex, where admins see it.

## Tests

`npm test` runs 37 tests with `convex-test` (in-memory backend):

- `convex/access.test.ts`: anonymous access, ownership of listings and loans, admin-only
  functions, role cannot be changed through the public API, public list fields.
- `convex/loans.test.ts`: invalid ranges, own tool, overlaps, approval re-check, status
  transitions, notification payload minimization.
- `convex/integration.test.ts`: HMAC (valid, missing, wrong, expired, wrong endpoint,
  tampered body), idempotent write-backs, no double reminders, outgoing webhook signing and
  retry scheduling.
- `convex/lib/hmac.test.ts`: RFC 4231 vector, constant-time compare, round trip.

## Status and limitations

What was verified by hand, on Windows 11 with Node 24, a **local** Convex backend, a Clerk
development instance and n8n 3.7.4 in Docker:

- `npm run typecheck`, `npm run lint`, `npm test` (37 tests) and `npm run build` pass.
- In the browser with three real Clerk accounts (two users, one admin): public page, redirect
  of anonymous visitors from `/board`, listing a tool, overlap and 30-day refusals, a request
  from user 2 approved by user 1 with the matching notifications in n8n, live status updates,
  admin tab hidden from regular users, and for the admin: members, all loans, automation
  failures and marking a Trusted Lender.
- Extra cases (refused edits, refused approvals by non-lenders, admin-only calls) were also
  played through the Convex CLI with test identities (`npx convex run ... --identity`), which
  goes through the same authorization code as the browser.
- n8n, for real: signed notifications received and logged for a new request and an approval;
  unsigned, stale and tampered requests refused with 401; a repeated event notified once; the
  overdue workflow fetched a late loan, logged a reminder and wrote the status back once, also
  after a second run; a failing execution triggered the error workflow, which logged an alert
  and recorded it in Convex.
- With n8n stopped, notifications were retried 5 times and the final failure was shown on the
  loan and in the admin view.

Known limitations:

- **Notifications and reminders are simulated**: the n8n Code nodes write a log line
  (`docker compose -f n8n/docker-compose.yml logs n8n`). No email, SMS or push is sent.
- **The daily schedule was not observed firing at 08:00.** The reminder workflow was run by
  hand (manual trigger / `n8n execute`). The overdue loan used for that test was created by
  moving an approved loan's dates into the past, because the app refuses past dates.
- **No cloud deployment.** Everything ran locally: a local Convex backend (not a Convex cloud
  project), Next.js in dev mode and n8n on `localhost`. A cloud Convex deployment would also
  need n8n reachable from the internet (tunnel or hosted n8n). See PRODUCTION.md.
- Dates are UTC calendar days; there is no time zone setting.
- Clerk development tokens here carried no name or email, so members choose their display
  name in the app, and admins are promoted by Clerk user id or email from the CLI.

