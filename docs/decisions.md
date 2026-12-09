# Decisions

Short architecture decision records. Each entry states the context, the decision and its consequences.

## ADR-001: Keep `NodeAdapter` as the HTTP adapter

**Context.** The stack prefers `@nestjs/platform-node` (`NodeAdapter`), with `ExpressAdapter` as plan B if
something essential fails. A time-boxed spike checked the features the API depends on.

**Spike findings (Nest 12.6.3, Node 26.14.0).**

- `helmet` works through `app.use(helmet())`; every security header is present on responses.
- The global `ValidationPipe` with the project options rejects undeclared properties and broken constraints with
  400 and applies explicit `@Type` conversions (`test/e2e/validation.e2e-spec.ts`).
- `app.useBodyParser('json', { limit: '16kb' })` replaces the default parser; larger bodies get 413.
- `@nestjs/throttler` with the global `ThrottlerGuard` answers 429 on the 101st request per minute and honors
  `THROTTLE_ENABLED=false`.
- `trustProxy` accepts `true`, addresses/subnets or a function; a hop count is not supported. nginx reaches the API
  over the private Docker network, so the adapter trusts `['loopback', 'uniquelocal']`. A request with a different
  `X-Forwarded-For` from a trusted peer is tracked as a different client.
- Swagger is served at `/api/docs` (JSON at `/api/docs-json`) when `NODE_ENV !== 'production'` and returns 404 in
  production.
- E2E tests pass `new NodeAdapter()` explicitly to `createNestApplication()` and use `supertest` against
  `app.getHttpServer()`.

**Decision.** Keep `NodeAdapter`. Adapter-agnostic setup (helmet, prefix, pipes, Swagger) lives in
`src/app.setup.ts`; only `main.ts` and `test/helpers/create-test-app.ts` know the adapter (body parser limit,
`trustProxy`).

**Consequences.** Switching to `ExpressAdapter` touches only those two files. No Express types are imported anywhere.

## ADR-002: pnpm 12 build-script and release-age policy

**Context.** pnpm 12 refuses to install when a dependency has an unapproved build script, and by default it holds
back versions published very recently.

**Decision.** `pnpm-workspace.yaml` allows the `@swc/core` build script (it verifies the native binary) and denies
`@scarf/scarf` (install-time telemetry pulled in by `swagger-ui-dist`). The `minimumReleaseAgeExclude` entries were
written by pnpm when the pinned `typescript-eslint` 8.75.0 packages were installed; they cover only those exact
versions.

**Consequences.** New dependencies with build scripts need an explicit entry; the list stays reviewable.

## ADR-003: Environment validation defaults

**Context.** Configuration is validated once at startup. Some variables have safe defaults, others do not.

**Decision.** `validateEnv()` requires the connection secrets and location (`DB_HOST`, `DB_USER`, `DB_PASSWORD`,
`DB_NAME`) and applies the documented defaults to the rest (`PORT=3001`, business limits, feature flags). Numbers are
converted with an explicit `@Type(() => Number)` and booleans accept only `true`/`false`.

**Consequences.** A missing database setting stops the process immediately; business limits can be omitted locally.

## ADR-004: Health endpoint answers 503 through `ServiceUnavailableException`

**Status.** Superseded by ADR-009: the 503 is now a `SERVICE_UNAVAILABLE` problem.

**Context.** Services throw `DomainError`, translated by the global filter, which arrives in a later phase. The
health check is an infrastructure probe, not a business rule.

**Decision.** `HealthService.check()` returns `{ status, db }` and never throws; the controller maps `db: 'down'` to
`ServiceUnavailableException` so the body stays `{ status: 'error', db: 'down' }`.

**Consequences.** The probe keeps a plain JSON contract that container healthchecks can read.

## ADR-005: `CLAUDE.md` is excluded from Prettier

**Context.** The project guide is the source of truth and is maintained by hand.

**Decision.** `.prettierignore` lists `CLAUDE.md` so formatting never rewrites it.

**Consequences.** Every other Markdown file follows Prettier.

## ADR-006: Docker images and the API deploy output

**Context.** The API runtime image must hold only `dist` and production dependencies, built with pnpm 12.

**Decision.**

- `pnpm --filter @seatlock/api deploy --prod /out` works in pnpm 12 without `--legacy` or
  `inject-workspace-packages`, because the API has no workspace dependencies. `apps/api/package.json` declares
  `"files": ["dist"]` so the deploy output does not copy sources, tests or tool configs.
- Both Dockerfiles use the repository root as build context so they can read the lockfile and workspace files, and
  install only their own package with `--filter`.
- `migrate` and `api` share one image (`seatlock-api:local`); `migrate` overrides the command.
- The web image uses `nginxinc/nginx-unprivileged:1.31-alpine` (runs as a non-root user on port 8080). Security
  headers are added by nginx for static files only; API responses keep the headers set by helmet, so they are not
  duplicated. nginx overwrites `X-Forwarded-For` with the peer address because it is the edge of the stack.

**Consequences.** Adding a workspace dependency to the API later requires revisiting the deploy flags.

## ADR-007: Initial schema conventions

**Context.** The data model is a single handwritten SQL migration. Some details are not fixed by the model table:
constraint names, `updated_at` maintenance, and the defaults of a few columns.

**Decision.**

- Every constraint and index has an explicit name following Postgres' own pattern (`<table>_<columns>_key`,
  `<table>_<column>_fkey`, `<table>_<rule>_check`, `<table>_<columns>_idx`). Code matches only on
  `ticket_tiers_capacity_check` and `purchases_folio_key`; the rest are predictable for logs and tests.
- `purchases.updated_at` defaults to `now()` and the repository sets it explicitly (`updated_at = now()`) in every
  `UPDATE`. A trigger would hide a write from the SQL that reads it, and only one table needs the column.
- `trips.status` defaults to `'SCHEDULED'` and `tickets.issued_at` to `now()`. `purchases.status` and
  `purchases.currency` have no default: the service always sets them.
- Free-text lengths not given by the model: `cashiers.name varchar(80)`, `buyer_name varchar(120)`,
  `buyer_email varchar(254)` (RFC 5321 limit), `payment_reference varchar(64)`.
- The E2E global setup drops and recreates the `public` schema of the test database and runs the migrations, so
  every run proves the schema can be built from scratch.

**Consequences.** Any later `UPDATE purchases` must set `updated_at`; a review checklist item covers it.

## ADR-008: Development seed

**Context.** The `migrate` service must leave a usable catalogue and a POS cashier on every start, and running it
again must never fail.

**Decision.**

- The seed lives in `src/database/seeds/` and runs through `run-seed.ts` after `run-migrations.ts`
  (`sh -c '... && ...'` in the `migrate` service, so a failed migration skips the seed).
- Every row has a fixed UUID and is inserted with `ON CONFLICT DO NOTHING` in one transaction. Departures are computed
  in SQL as `date_trunc('day', now()) + <interval>` (or `now() + 20 minutes` for the trip inside the sales cutoff).
- `SEED_POS_API_KEY` is optional in `validateEnv()` (the API never reads it) and required by the seed, which fails
  with `SEED_POS_API_KEY is required to run the seed`. The compose file and `.env.example` carry a development value.
- `run-seed.ts` reads the validated configuration exported by `data-source.ts`, the only file that touches
  `process.env`.

**Consequences (known limitations).**

- On an existing volume, `ON CONFLICT DO NOTHING` keeps the dates of the first run, so seeded trips eventually depart
  in the past (the cutoff trip after 20 minutes). Recreate the volume (`docker compose down -v`) to refresh them.
- Changing `SEED_POS_API_KEY` on an existing volume does not update the stored hash for the same reason.

## ADR-009: Error contract details (problem+json)

**Context.** CLAUDE.md section 5 fixes the problem+json shape and the business codes, but not how framework and
infrastructure failures (unknown route, oversized body, generic unique violation, database down) are coded, nor the
RFC 9457 `type`.

**Decision.**

- `type` is always `about:blank`, so `title` is the HTTP status phrase (`Not Found`); `code` carries the meaning.
- Extra codes outside the section 5 table, all non-business:
  - `NOT_FOUND` (404): no route matches.
  - `PAYLOAD_TOO_LARGE` (413): JSON body over 16 kb.
  - `CONFLICT` (409): Postgres 23505 on any constraint (section 5 gives the status, not a code).
  - `REQUEST_REJECTED`: any other framework 4xx (405, 414, 415...), keeping its status.
  - `SERVICE_UNAVAILABLE` (503): `GET /health` when the database does not answer. The body keeps `db: 'down'` as an
    extension; container healthchecks only read the status code.
- A framework 400 (validation, malformed JSON) is `VALIDATION_ERROR`; a framework 5xx is hidden behind
  `INTERNAL_ERROR`.
- Only `DomainError` carries `detail` (its message). Framework, database and unknown errors never expose their
  message. Validation errors add an `errors` extension `[{ field, messages }]` with dotted paths and
  class-validator's default messages, which never contain the rejected value.
- Reserved members (`type`, `title`, `status`, `code`, `detail`, `requestId`) always win over extensions. Section 5
  lists a `status` extension for `PAYMENT_DECLINED`, which collides with the RFC `status` member: the purchase flow names
  it `purchaseStatus` (ADR-014).
- 500s are logged with event `http.internal_error`, the `requestId`, the error class name and, for Postgres, the
  SQLSTATE and constraint name. Messages and stacks are not logged because they can hold SQL or input values.
- `X-Request-Id` is honored when it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise replaced by `randomUUID()`. The id is
  kept in a `WeakMap` keyed by the request object and the middleware is typed with `node:http` only, so it works on
  any node-based adapter. The filter assigns the id itself when a request fails before the middleware runs.
- Constraint names live in `common/database-constraints.ts`. The initial migration keeps them as literals: importing
  them would require interpolating into its SQL.

**Consequences.** Clients can switch on `code` for every error, including infrastructure ones; debugging a 500
needs the request id to find the log line.

## ADR-010: Trip search details

**Context.** CLAUDE.md section 7 fixes the local-day window, the case-insensitive exact match and the default order,
but not how cancelled trips, ties or trips without tiers behave.

**Decision.**

- The local-day window stays in SQL exactly as section 7 writes it, with `BUSINESS_TIMEZONE` passed as a parameter
  (`AT TIME ZONE $4`). No TypeScript date arithmetic exists, so there is no `departure-window.ts`; the unit tests
  cover the input instead (`trips/calendar-date.ts`: `YYYY-MM-DD` that names a real day, years 0001 to 9999), and
  E2E tests cover the local-midnight boundaries.
- Cancelled trips are listed with their `status`: the contract returns `status`, and hiding them is a UI choice.
- Order: `departure_at ASC, id ASC`; the `id` tiebreaker keeps pages stable for trips that depart together. The
  repository picks the clause from the `TripSearchOrder` allowlist in `trips.constants.ts`. The constant fragments
  (filters and order) are the only text placed into the SQL; every value is a bound parameter.
- `currency` is the currency of the cheapest tier; `minPriceCents` and `currency` are `null` for a trip without
  tiers (the seed never creates one), and its `availableTotal` is 0.
- `total` comes from a separate `count(*)` with the same filters, so a page past the end still reports it.

**Consequences.** Two queries per search; both use the route index when origin and destination are given.

## ADR-011: Trip detail and availability

**Context.** CLAUDE.md section 5 fixes the payload of `GET /trips/:id` and `/availability` but not the tier order
or where the sales window is computed.

**Decision.**

- Tiers are ordered by `price_cents ASC, code ASC`: the cheapest option first, stable for equal prices.
- `salesOpen` is `trips/sales-window.ts`, a pure function of `departureAt`, `status`, `now` and the cutoff: open only
  while `SCHEDULED` and `now < departureAt - SALES_CUTOFF_MINUTES`, so exactly at the cutoff it is closed. The
  service passes `new Date()`; the purchase flow re-checks the rule in SQL inside its transaction.
- `:id` is validated as UUID v4 through a params DTO, so a malformed id is a 400 `VALIDATION_ERROR` and an unknown
  one a 404 `TRIP_NOT_FOUND`. The fixed seed ids were checked and already are valid v4 (a unit test guards it).

**Consequences.** The availability shown is informational: the conditional `UPDATE` of the purchase flow is the real check.

## ADR-012: Repositories use typed raw SQL

**Context.** CLAUDE.md section 8 allowed SQL or the TypeORM QueryBuilder in repositories. The purchase flow
(section 6) needs `INSERT ... ON CONFLICT DO NOTHING RETURNING`, a `SAVEPOINT`, conditional `UPDATE ... RETURNING`
and `FOR UPDATE SKIP LOCKED`, where reading the exact statement is what makes the concurrency guarantees
reviewable. Read queries with aggregates (`MIN`, `SUM`, `array_agg`) would need `getRawMany()`, which also returns
untyped rows.

**Decision.**

- Every repository writes typed raw SQL: the result is assigned to a row type declared next to the repository and
  mapped to a domain object before it leaves (section 8, typed SQL). One style across modules keeps them predictable.
- Values are always bound parameters (`$n`). The only text placed into a statement is a constant fragment defined in
  code, such as the shared trip-search filters or a clause picked from the `TripSearchOrder` allowlist; nothing that
  comes from a request is ever interpolated.
- Optional filters use the `($n::type IS NULL OR ...)` pattern. `pg` sends unnamed statements, which PostgreSQL plans
  with the actual parameter values, so the null branches fold away and the route index stays usable.

**Consequences.** No query-builder abstraction to learn; the SQL in the code is the SQL that runs. Column renames are
not caught by the compiler, so the E2E tests are the safety net for every query.

## ADR-013: Payment port, purchase codes and request hash

**Context.** CLAUDE.md section 6 defines the simulated gateway, the folio retry on collision and the canonical
request hash, but not where the payment timeout lives, how tests force a repeated folio, or the exact canonical form.

**Decision.**

- `PaymentGateway` is a port injected through `PAYMENT_GATEWAY`; `PaymentsModule` binds it to `MockPaymentGateway`.
  The mock answers `tok_timeout` with `UNKNOWN` immediately instead of sleeping. `PAYMENT_TIMEOUT_MS` is enforced by
  the purchase service around any gateway, so the rule also holds for a real provider and tests stay fast.
- The mock replays the first outcome for a repeated `idempotencyKey` and its `chargeCount` counts only real charges,
  which is what the "a single charge" E2E asserts.
- Folios and ticket codes come from `CodeGenerator` in `common/crypto/code-generator.ts`, an injectable provider
  backed by `crypto.randomInt` over the Crockford Base32 alphabet. Tests override the provider to force a repeated
  folio and exercise the savepoint retry.
- `request_hash` is SHA-256 hex of `JSON.stringify` over an object built with a fixed key order
  (`scope, tripId, items, buyer, paymentToken`): items sorted by `tierCode` in code-point order (locale independent),
  email trimmed and lowercased, name trimmed, absent buyer as `null`.
- `PricingService` rejects non-integer, negative or zero-quantity lines with a `RangeError`: inputs were already
  validated, so a bad line is a programming error and surfaces as a 500.

**Consequences.** Swapping the mock for a real provider touches only `PaymentsModule`. Changing the canonical form
changes every hash, so it would break replays of in-flight keys and must be treated as a migration.

## ADR-014: Web purchase flow decisions

**Context.** CLAUDE.md section 6 fixes the transactions, but a few choices around them were open: the clock of the
sales cutoff, how a handler answers 201 or 202 and sets headers on errors, what the web channel may reveal, and how
timeouts and the old `status` extension are handled.

**Decision.**

- **One clock.** The trip is read with the database `now()`, and `isSalesOpen` is evaluated against it, the same clock
  that stamps `expires_at`. The service clock is never used inside the purchase transaction, so the cutoff and the
  reservation expiry cannot disagree when the API and database clocks drift.
- **Trip before INSERT.** The trip is looked up (404) before the purchase INSERT because its foreign key would
  otherwise fail with a 500. The sales-window check runs after the INSERT, so replaying a key whose trip has since
  closed still returns the original purchase instead of `TRIP_NOT_ON_SALE`.
- **Safe placeholder, then resolution.** The first commit rejected a repeated key with `IDEMPOTENCY_KEY_IN_USE` so
  that nothing could ever charge twice; the next one replaced it with the resolution of section 6 (hash check first,
  in-use, replay). No state existed in between where a repeated key reached the gateway.
- **Status through a web `Response`.** Nest sets the status from `@HttpCode` after interceptors run, so neither an
  interceptor nor the handler return value can pick 201 or 202 per result. The controller returns a web-standard
  `Response` (status, `Idempotent-Replayed` and JSON body), which Nest sends as is on any adapter. No `@Res()` and
  no adapter types are involved.
- **Headers on errors.** `DomainError` takes an optional `headers` argument (`Retry-After`, `Idempotent-Replayed`);
  the problem filter sets them through `HttpAdapterHost`. Reserved problem members still win over extensions.
- **Masked buyer.** The web representation always carries the buyer masked (`Ma*** L.`, `m***@example.com`, from
  `buyer-masking.ts`); the clear text is stored but never returned on this channel. POS will unmask in its own
  representation.
- **Charge timeout.** `withTimeout` races the gateway against `PAYMENT_TIMEOUT_MS` and always clears its timer. A
  timeout or a thrown error becomes `UNKNOWN` (202), never a failure; the gateway receives the stable key
  `purchase:<id>`, so a late charge is still idempotent.
- **`purchaseStatus`.** The `PAYMENT_DECLINED` extension is `purchaseStatus`, not `status`, which collides with the
  RFC 9457 member (section 5 and ADR-009 updated).
- **Tickets.** Codes are inserted with `ON CONFLICT (code) DO NOTHING` and redrawn up to three times, which needs no
  savepoint. Counters move reserved to sold in tier id order, after the guarded purchase UPDATE, matching the
  expiry job's lock order (purchase, then tiers).
- **`UPDATE ... RETURNING`.** TypeORM answers it with `[rows, count]`; `updateReturning` hides that in one place.
- **Duplicate tier codes** are rejected with 400 before hashing, because the canonical hash sorts by code and could
  not distinguish two orderings of a repeated one.

**Consequences.** A trip whose tiers use different currencies fails the purchase with a 500; the schema allows it but
the seed and the API never create one. A web purchase that expires while its charge is in flight answers 409 and keeps
`refund_required` for a later reconciliation (expiry job).

## ADR-015: Purchase lookup and reservation expiry

**Context.** The purchase flow adds the public lookup by folio and the expiry of stale reservations (CLAUDE.md sections 5 and
6). Both leave details open: what the lookup may reveal, how overlapping expiry runs stay safe, and what a request
sees when its reservation expires while the charge is in flight.

**Decision.**

- **Lookup normalization.** The folio is trimmed and upper-cased and the email trimmed and lower-cased, then both are
  matched together in one SQL statement (`folio = $1 AND buyer_email = $2`). An unknown folio and a wrong email take
  the same path and throw the same `PURCHASE_NOT_FOUND` with a fixed message, so the two bodies differ only in
  `requestId`. A POS purchase has no buyer email and can never match. A malformed folio or email is a 400 (the folio
  shape check does not reveal whether a folio exists).
- **Current state, any status.** The lookup returns PENDING_PAYMENT, CONFIRMED, PAYMENT_FAILED and EXPIRED purchases
  with 200 and the buyer masked; `tickets` appear only when CONFIRMED. The log event `purchase.lookup` carries the
  folio of a hit and never the email.
- **`expireStale(now)` placement.** It lives in `ReservationExpiryService` (exported from `PurchasesModule`) and takes
  the clock as an argument, so tests drive it directly and the scheduled job only calls it. The job arrived
  with ADR-020.
- **Batch semantics.** One transaction locks up to 100 stale PENDING_PAYMENT purchases (`ORDER BY expires_at ... FOR
UPDATE SKIP LOCKED`), marks them EXPIRED and releases their seats. Overlapping runs skip each other's rows, so no
  seat is released twice, and a backlog above 100 is cleared by the next runs. Seats are released once per tier
  (summed over the batch) in ascending tier id instead of per purchase: two concurrent runs with different purchases
  would otherwise lock the same tiers in different orders and could deadlock. Purchases with `payment_result`
  `UNKNOWN` expire like any other pending one. Logs: `reservation.expired` per purchase (id and folio) and
  `reservation.expired_batch` with the count.
- **Expiry during the charge.** The expiry run locks the purchase row, so the settlement of the request in flight
  waits for it and then fails its `status = 'PENDING_PAYMENT'` guard. A SUCCEEDED charge answers 409
  `PURCHASE_EXPIRED` and records `refund_required = true` with `payment_result = 'SUCCEEDED'`; a DECLINED charge
  answers 402 with `purchaseStatus: 'EXPIRED'`. In both cases the seats were released once, by the expiry.

**Consequences.** A SUCCEEDED charge after the expiry needs a manual or batch refund; nothing refunds it yet (README
risks). The 100-purchase batch means a very large backlog takes several runs of the minute-level job.

## ADR-016: Web frontend decisions

**Context.** The web client is a React app (no UI library) on top of an API whose payment gateway is simulated and
whose web channel has no resource addressable by folio alone. Several behaviours had to be chosen on the client.

**Decision.**

- **Sandbox payment.** There is no card form. Checkout offers a labelled "Test payment (sandbox)" choice that maps to
  `tok_success`, `tok_declined` or `tok_timeout`, so every payment branch can be driven from the UI.
- **Key per attempt.** One `Idempotency-Key` (`crypto.randomUUID()`) is created per checkout attempt and reused for
  retries of the same cart, buyer and payment token (network error, 202, in-use conflict). Any change to the request
  body creates a new key, so the API never sees one key with two different bodies (422).
- **Polling policy.** After a 202 the result page calls `POST /purchases/lookup` every 5 s, at most 6 times (first
  check after 5 s, last at 30 s), inside the 10/min lookup limit, and stops when the purchase leaves
  `PENDING_PAYMENT`. A network error, 5xx or unexpected 404 only skips that tick; 429 stops polling. When it gives
  up, the page shows "We are confirming your payment; check your folio later.", the folio, a "Check now" button
  (one more lookup) and a link to `/lookup?folio=<folio>`. The policy is a pure module with injected lookup, wait
  and abort signal; leaving the page aborts it.
- **No PII persistence.** The buyer email lives only in component state and router state. It is never put in a URL
  and never written to `localStorage` or `sessionStorage`; only the folio, which is not a secret on its own, may
  appear in `?folio=`.
- **Router-state handoff.** Checkout navigates (with `replace`) to `/purchases/result` carrying the outcome and the
  email in router state, because the web channel cannot fetch a purchase by folio alone. State survives a reload of
  the tab; opening the page without it shows a pointer to `/lookup` instead of failing.
- **One not-found message.** The lookup page shows the same text for an unknown folio and a wrong email, mirroring the
  API's identical 404.
- **Tests without jsdom.** Web tests run in Vitest's node environment and cover pure modules only (formatting,
  error copy, cart and idempotency state, polling, lookup validation). Rendering and focus behaviour are checked by
  running the Docker stack, which avoids a DOM test toolchain for a small client.

**Consequences.** The email must be re-entered on `/lookup` after the gave-up link, by design. Component behaviour
(focus, aria-live) has no automated test.

## ADR-017: Web redesign

**Context.** After the first version the web app was restyled from a design reference (a light, calm system with cobalt
primary, 8px spacing and 1px borders). The redesign is presentation only and is not one of the phases in
CLAUDE.md §14, so it is recorded here instead of in the phase list. Routes, data flow, polling, checkout state and
idempotency are unchanged.

**Decision.**

- **Tokens.** The design tokens live as CSS custom properties in `styles/tokens.css` (colours, an 8px spacing scale,
  radii, the type scale, the focus ring). Styles are split into four flat files by responsibility: tokens, base
  (reset and shell), components (card, button, field, notice, badge, stepper, option card, skeleton) and pages.
  There is no CSS framework or UI library, and no new dependency.
- **Fonts.** The design names Roboto and Roboto Mono, but they are not loaded: the nginx CSP is
  `default-src 'self'` and Seatlock ships no web fonts. Text uses the system sans stack; the system monospace
  stack is used only for folios and ticket codes.
- **CSP constraints.** No inline `style` attributes, inline scripts or external assets. Icons are small inline SVG
  components (`components/icons.tsx`) that are `aria-hidden` and take their colour from `currentColor`.
- **Seat badges.** `seatAvailability` decides the badge: green above `LOW_SEATS_THRESHOLD` (5) seats, amber from one
  to five, red when sold out or cancelled. Every badge carries text, so colour is never the only signal. Search
  cards and checkout tier rows share the rule.
- **Order summary lists only selected tiers.** The design showed unselected tiers at zero; the summary instead shows
  "No tickets selected yet" until something is picked. It is sticky beside the form from 768px and a bar pinned to
  the bottom on small screens.
- **Ticket codes.** Codes are displayed grouped four by four (`formatTicketCode`) for reading. The grouping is
  display only: copying, lookups and the API use the raw code.
- **Accessibility kept.** Visible labels, `aria-describedby` on hints and errors, `role="alert"` and focus
  management on errors and headings, `aria-live` regions, a visible 2px focus ring with 2px offset, 44px touch
  targets and `prefers-reduced-motion` (skeleton and spinner animations stop).

**Not built, on purpose.**

- The segmented "state toggle" in each mockup (results, loading, empty, error and so on): a design-tool artefact.
- Data the API does not provide: vehicle types ("Direct coach", "Express rail"), terminals, gates, durations and QR
  codes. The result and trip pages show only fields the API returns.
- The support-hours footer line; the footer is one line, "Seatlock · Transparent ticketing".
- A "10 minutes" seat-hold claim: the hold time is configuration (`RESERVATION_TTL_SECONDS`), so copy stays generic.
- "Per passenger" and "16-character folio" copy: prices are per ticket, the folio looks like `SLK-XXXX-XXXX-XXXX`, and
  only ticket codes are 16 characters.

**Consequences.** There is no visual regression tooling and no DOM test toolchain (see ADR-016), so the look of each
page is checked by eye against the reference in the Docker stack. Layout rules rely on `:has()` for the selected
option card and the mobile footer spacing, which every current browser supports.

## ADR-018: Point-of-sale channel

**Context.** The POS channel sells through the same inventory as the web one. A cashier authenticates with an API key
(`X-POS-Key`, ADR in the auth commit: SHA-256 digest in `cashiers`, 401/403 codes), and the sale must never be able
to claim another channel, another cashier or another price.

**Decision.**

- **One flow for both channels.** `PurchasesService.createPurchase(command)` replaced `createWebPurchase`. The
  command carries a `seller`: `{ channel: 'WEB' }` or `{ channel: 'POS', cashier: { id } }`. The scope
  (`web` / `pos:<cashierId>`), the stored channel and `cashier_id` are derived from it in one place
  (`purchase-seller.ts`), and the controllers build it: the web controller says WEB, the POS controller says POS
  with the cashier the guard authenticated. No request body member can set any of them; the shared DTO whitelist
  (`forbidNonWhitelisted`) rejects `channel`, `cashierId`, prices and totals with 400.
- **Per-cashier idempotency.** The scope is part of the unique key and of the request hash, so the same
  `Idempotency-Key` used by two cashiers, or by the web and a cashier, creates independent purchases. Replays resolve
  only inside the caller's own scope.
- **Buyer optional on POS, unmasked.** A counter sale may be anonymous (`buyer` omitted, stored as `NULL`, hashed as
  `null`); when present it is validated like the web buyer. The representation is chosen from the stored channel:
  POS purchases return the buyer as stored (or `null`) plus `cashier: { id, name }`; web purchases keep the masked
  buyer and carry no `cashier` member. The cashier id and name are joined from `cashiers`; the key digest is never
  selected.
- **`Location`.** POS answers 201 and 202 with `Location: /api/pos/purchases/{folio}`, and an idempotent replay that
  returns 201 or 202 carries it too (plus `Idempotent-Replayed: true`), so a client that lost the first response can
  still poll. The web channel has no resource addressable by folio alone, so it never sends `Location`. An error
  response (402, 409...) has none.
- **GET only for the cashier's own sales.** `GET /pos/purchases/:folio` finds the purchase by folio AND
  `channel = 'POS'` AND `cashier_id = <authenticated cashier>`. Anything else (unknown folio, a web purchase, another
  cashier's sale) is the same 404 `PURCHASE_NOT_FOUND`, so a valid key cannot be used to read web buyers' personal
  data, a colleague's sales, or to enumerate folios. A malformed folio is a 400 `VALIDATION_ERROR`, like the web
  lookup (the shape check lives in `folio-shape.ts`, shared by both). The folio is trimmed and upper-cased.
- **Web lookup never returns POS purchases.** `findWebByFolioAndEmail` filters `channel = 'WEB'`. Before this change
  a POS purchase with a buyer email recorded would have matched a web lookup with its folio and that email, which
  would have bypassed the masking and the cashier-only rule. An e2e test pins it.
- **Rate limits and failed authentication.** `POST /pos/purchases` shares the 20 per minute limit of
  `POST /purchases`; `GET` falls under the global 100 per minute. The global throttler runs before the guard, so wrong
  keys are counted per IP but there is no per-key lockout or backoff beyond that (see the README risks).
- **Logs.** Purchase events carry `channel` and `cashierId` (never the key, the digest, the email or the token).
- **Shared DTO classes.** `PurchaseItemBody`, `BuyerBody` and `PaymentBody` moved to their own files under
  `purchases/dto/` because two requests use them; each request keeps its own file (`CreatePurchaseBody`,
  `CreatePosPurchaseBody`).

**Consequences.** Adding a channel is a new seller variant and a controller, not a second purchase flow. A cashier who
needs to see a sale made by a colleague cannot: that is deliberate until there is a supervisor role. The POS
`Location` hard-codes the `/api` global prefix in `purchases.constants.ts`.

## ADR-019: Cashier screen

**Context.** Cashiers sell through `/pos`, a screen on top of the POS API (ADR-018). It needs the cashier key, which is
a credential, in a browser that may be shared at a counter, and it should reuse the customer pages rather than fork them.

**Decision.**

- **Key in memory only.** The key lives in the state of one reducer (`pos-session.ts`) and is passed as a prop to the
  steps that call the API. It is never written to `localStorage`, `sessionStorage`, a cookie, the URL, router state or a
  log, and is never shown again after it is typed (`type="password"`, `autocomplete="off"`). Signing out, or the API
  refusing the key during a sale, drops it together with the whole sale state. The client puts it only in the
  `X-POS-Key` header and builds no error message from it.
- **Verified without a new endpoint.** The screen reads `GET /api/pos/purchases/SLK-0000-0000-0000`, a well-formed folio
  (`0` is in the Crockford alphabet) that cannot exist. A 404 `PURCHASE_NOT_FOUND` means the guard accepted the key; 401
  `POS_KEY_REQUIRED` and `POS_KEY_INVALID` and 403 `CASHIER_INACTIVE` mean it did not; a 429, a 5xx or no network leaves
  it unverified and offers a retry. Adding an endpoint only to say "this key works" would widen the API for the
  screen's convenience.
- **Not linked from the public pages.** `/pos` is a route of the same SPA, absent from the navigation and the footer.
  This is not access control: the key is. It only keeps customers from landing on a screen that asks for a credential.
- **Reuse over copies.** The polling policy (every 5 s, at most 6 reads) now reads any purchase and rethrows a rejected
  key instead of skipping the tick; error classification and the one retry on `IDEMPOTENCY_KEY_IN_USE` are shared with
  the checkout; the idempotency fingerprint treats an absent buyer as `null`, as the API hashes it. The tier picker,
  payment choice, order summary, trip header and the manual "Check now" were extracted from the public pages and are
  used by both.
- **Polling the `Location`.** After a 202 the screen reads the path of the `Location` header. It follows it only when it
  is the POS purchases path of this API (no host, dots, query or fragment); otherwise it falls back to
  `/api/pos/purchases/{folio}`, so the key is never sent anywhere the API did not name. A 401 or 403 while polling
  returns the cashier to the key step; a 404 or a transient error skips the tick, as on the web.
- **Buyer rule.** Name and email are both required or both empty. An anonymous sale sends no `buyer` member.

**Consequences.** Reloading the page signs the cashier out; that is the price of never persisting the key. A key that is
revoked mid-sale is discovered on the next request, and the sale form is lost with it (a confirmed or pending sale is
not: the API still has it and replays it for the same `Idempotency-Key`). The verification request counts against the
global 100 per minute limit, like any other read. Page components have no DOM tests (ADR-016); the pure modules do.

## ADR-020: Expiry job and small hardening fixes

**Context.** Phase 8 closes the open risks: nothing called `expireStale()`, `page` had no upper bound, a bad
`BUSINESS_TIMEZONE` failed only at the first date search, nginx answered an oversized body with an HTML page, and CI jobs
had no timeout while a newer push to `main` could cancel the run of the previous commit.

**Decision.**

- **Job.** `ReservationExpiryJob` calls `expireStale(new Date())` every 60 seconds. While a run returns a full batch
  (100) it runs again, at most 10 runs per tick, so a backlog drains but cannot monopolize the process; the rest waits
  for the next tick. A guard flag makes a tick that starts while the previous one still runs do nothing, so one process
  never overlaps itself (several processes are already safe: `FOR UPDATE SKIP LOCKED`, ADR-015). A failure is caught
  and logged as `reservation.expiry_failed` with the error type only (no message, stack or SQL, which the database
  layer may put in a message); the timer keeps running.
- **Enable switch.** `JOBS_ENABLED` is read through the validated `ConfigService` when the application bootstraps, and
  only then does the job add its interval to the `SchedulerRegistry` (`@nestjs/schedule` 12.0.4, which supports Nest 12).
  A `@Interval` decorator or a conditional `ScheduleModule` would need the value at import time, before the validated
  configuration exists, and would force a second reading of `process.env`. Job settings travel in one injectable
  (`EXPIRY_JOB_OPTIONS`), which tests override to run the job with a short interval. The interval and the run cap are
  constants, not configuration (CLAUDE.md section 8: environment only for what may change per environment). With the switch off
  there is no timer and the interval is never created. The timer is removed on shutdown.
- **`MAX_PAGE = 1000`.** `GET /trips` rejects a larger `page` with 400 `VALIDATION_ERROR`. With the largest `limit`
  it still reaches 50,000 trips; beyond that a client should narrow the search. Keyset pagination stays a later option.
- **Time zone check.** `validateEnv` rejects a `BUSINESS_TIMEZONE` that `Intl.DateTimeFormat` cannot resolve, so the
  process fails at startup. Names are accepted as `Intl` accepts them (case-insensitive), as PostgreSQL does too.
- **nginx 413.** `error_page 413` sends the response to a named location that returns `application/problem+json` with
  the API's shape (`type: about:blank`, `title`, `status`, `code: PAYLOAD_TOO_LARGE`, `detail`, `requestId`). The
  request id is nginx's `$request_id`, because the request never reached the API. The location repeats the security
  headers with `always`.
- **CI.** Every job has `timeout-minutes` (5 to 15). Concurrency keeps one group per ref, but `cancel-in-progress` is
  true only for pull requests, so a run on `main` always finishes.

**Consequences.** Seats held by an `UNKNOWN` payment come back within about a minute of `expires_at`. A process with
`JOBS_ENABLED=false` never expires anything; with several API replicas every one runs the job, which is safe but
redundant. The 413 detail text says 16 kB, a number repeated in `nginx.conf` and in the API body limit.

## ADR-021: Charge reconciliation

**Context.** Transaction B can fail after the gateway answered `SUCCEEDED` (database error, deadlock, ticket-issue
failure). The customer was charged, but the purchase stayed `PENDING_PAYMENT` with no result: the API answered 500,
replays answered `IDEMPOTENCY_KEY_IN_USE`, and the expiry job would later expire it with no trace of the charge.

**Decision.**

- **Defer, do not fail.** When the confirmation transaction throws, one guarded autocommit `UPDATE` outside it records
  `payment_result = 'SUCCEEDED'` and the gateway reference (`WHERE status = 'PENDING_PAYMENT'`). The purchase keeps its
  seats and the answer is 202 with the pending representation, with a `purchase.confirmation_deferred` warning (error
  type only: no message, stack or SQL). One service path serves both channels.
- **Why 202.** The money is taken and the purchase will be finalized, so 500 would tell the customer to retry a sale
  that already happened, and 201 would promise tickets that do not exist yet. 202 already means "accepted, settling" to
  both clients, which poll. A replay of the same key answers 202 as well: a non-null `payment_result` is not "still
  charging", and no replay ever reaches the gateway.
- **Finalization sweep.** `ChargeFinalizationService.finalizeCharged()` runs first in every job tick (same cap as the
  expiry) and confirms `PENDING_PAYMENT` purchases with `payment_result = 'SUCCEEDED'` through the same
  `PurchaseConfirmationService` step the request path uses. It confirms them **regardless of `expires_at`**: the seats
  are still reserved (nothing released them) and the customer paid, so refusing the sale because a clock ran out would
  turn a recoverable delay into a refund.
- **Expiry never expires a paid purchase.** `expireStale` excludes `payment_result = 'SUCCEEDED'` in its lock query and
  in `markExpired`. The in-flight race keeps its semantics: while a charge is in flight the result is not recorded yet,
  so expiry may still win and the late success becomes `refund_required` (ADR-015).
- **Per-purchase isolation.** The sweep reads a bounded batch without locks, then confirms each purchase in its own short
  transaction that re-selects its row `FOR UPDATE SKIP LOCKED`. One transaction for the whole batch would hold every tier
  row it touched until the end, in purchase order instead of tier id order, and could deadlock with a purchase request. A
  savepoint per purchase keeps the outer locks, so it does not help. Separate transactions roll a failing purchase back
  alone (`purchase.finalization_failed`, then the next one), and the row lock plus the status guard stop two sweeps from
  confirming the same purchase.
- **Unrecorded charge.** If the recording `UPDATE` fails too, the original error is rethrown (500, no internals) and
  `purchase.charge_unrecorded` is logged at error level with the purchase id and folio. Such a purchase is
  indistinguishable from a request still in flight until it expires. To reconcile, look the charge up at the gateway by
  the stable key `purchase:<purchase id>`.
- **Shutdown.** `onModuleDestroy` stops the timer and awaits the tick in flight (at most 10 s), so closing the
  application no longer closes the database under a running tick and logs a spurious `reservation.expiry_failed`.

**Consequences.** A paid purchase is finalized within about a minute of the failure once the database recovers, and
stays reserved until then. A purchase that fails to finalize every time keeps its seats and is retried on every tick;
because the sweep takes the oldest first, a backlog of more than 100 such purchases could starve later ones until they
are fixed. A purchase confirmed after its `expires_at` shows a `confirmedAt` later than its `expiresAt`.

## ADR-022: Lost acknowledgement, IANA time zones and production gating

**Context.** Three review findings of Phase 8. (1) The late-charge branch of ADR-021 assumed that a failed guarded
`UPDATE` meant the expiry job had released the seats, but it also fails when Transaction B did commit and only its
acknowledgement was lost (a connection dropped after COMMIT). (2) `Intl.DateTimeFormat` accepts UTC offsets such as
`+05:00`, which PostgreSQL reads with POSIX sign semantics (reversed). (3) The only payment gateway is a simulation and
the seed creates a cashier with a known key, and both ran in any environment without a word.

**Decision.**

- **Reload, then branch.** When recording the charge matches no `PENDING_PAYMENT` row, the purchase is read back and its
  real status decides:

  | Status found      | Meaning                                               | Answer                                       |
  | ----------------- | ----------------------------------------------------- | -------------------------------------------- |
  | `CONFIRMED`       | Transaction B committed, the acknowledgement was lost | 201 with tickets, `purchase.confirmed`       |
  | `PENDING_PAYMENT` | Another writer already recorded the payment           | 202, the finalization sweep completes it     |
  | `EXPIRED`         | The expiry job released the seats first (late charge) | 409 `PURCHASE_EXPIRED`, `refund_required`    |
  | `PAYMENT_FAILED`  | Cannot hold a successful charge: an inconsistency     | Same as `EXPIRED`: refund flag, warning, 409 |

  A paid purchase in a state that cannot be confirmed is flagged for refund and logged instead of ignored or answered
  with a 500 that invites a retry; the customer is never told "confirmed" without tickets. `PURCHASE_EXPIRED` is reused
  for the inconsistency because the client action is the same (the sale did not complete, the folio identifies it); the
  `purchase.refund_required` event carries the evidence. The 201 of the first branch is the answer the request would have
  had without the connection drop, so tickets are issued once, counters move once and the gateway is charged once.

- **IANA names only.** `BUSINESS_TIMEZONE` is rejected when it starts with `+`, `-` or a digit, the shapes of an offset.
  No IANA name starts with one of them, and `UTC` and `Etc/GMT+5` stay valid. The message tells the operator to use a name
  such as `America/Mexico_City`.
- **`ALLOW_MOCK_PAYMENTS` (default `false`).** The `PAYMENT_GATEWAY` provider is built by a factory that runs the pure
  `assertMockPaymentsAllowed` on the validated configuration, so with `NODE_ENV=production` the application fails to
  initialise unless the flag is `true`. Outside production the mock is always allowed. The port and the token are
  untouched; a real gateway would replace the factory. The message names the variable and holds no secret.
- **`SEED_DEVELOPMENT_DATA` (default `false`).** `run-seed.ts` logs `seed.skipped` and exits successfully unless it is
  `true`, and logs the warning `seed.development_data_in_production` (no key material) when it runs with
  `NODE_ENV=production`. The function-level seed used by the tests is unchanged. The decision is a pure function
  (`decideSeedRun`).
- **Compose defaults.** `docker-compose.yml` sets both flags to `true` (`migrate` gets the seed flag, `api` the payment
  flag), each commented as a local-demo default, so `docker compose up --build` still needs no manual step. The stack
  runs with `NODE_ENV=production`, so the demo logs the seed warning on purpose.

**Consequences.** The flags stop an accidental production start with simulated payments or demo data; they do not make
the mock safe: with `ALLOW_MOCK_PAYMENTS=true` the API takes simulated payments, and there is still no real payment
provider. A deployment that keeps the compose defaults is the residual risk, now announced by a log line. Existing
`.env` files and deployments that relied on the old implicit seed must set `SEED_DEVELOPMENT_DATA=true`.
