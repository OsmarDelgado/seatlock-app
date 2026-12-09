# CLAUDE.md — Seatlock

**Seatlock**: travel ticket sales with limited capacity. The name plays on securing your seat and on
the database lock that prevents overselling. Use `seatlock` as the name of the repo, the root workspace
(`package.json`), the packages (`@seatlock/api`, `@seatlock/web`), the docker compose project
(`name: seatlock`) and the databases (`seatlock`, `seatlock_test`).

This file is the project's source of truth. Read it in full before every phase.
If something here turns out to be unworkable (version incompatibility, an API that does not exist),
**do not improvise**: stop, explain the problem and propose an alternative. Record every approved
deviation in `docs/decisions.md`.

## 1. Context

Travel ticket sales service with limited capacity: DB + API + web client.
Two concurrent sales channels: **self-service web** and **point of sale (POS) operated by a cashier**.
Flow: search trips (origin, destination, date) → pick a trip and a quantity per ticket tier →
charge through a (simulated) payment provider → purchase with a **unique folio** and tickets → later lookup by folio.
A trip offers several ticket tiers (general, preferred…), each with its own capacity and price.

Priorities: a coherent model and API, robustness on edge cases, documented decisions, and code quality
over number of features. The codebase must be easy to extend by someone new to it, so **readability and
predictable structure matter more than cleverness**.

**What matters most:** never oversell under concurrency, never charge twice, never leave inventory
locked forever.

## 2. Stack (fixed)

| Piece | Choice |
|---|---|
| Runtime | Node 26 LTS (`node:26-alpine`). Plan B: Node 24 LTS if anything in the toolchain fails in Phase 0 |
| Language | TypeScript `~6.0` (NOT TypeScript 7) |
| Backend | NestJS `^12.6`, **ESM** project (`"type": "module"`, relative imports with the `.js` extension) |
| HTTP adapter | `@nestjs/platform-node` (`NodeAdapter`). Plan B: `ExpressAdapter` (see §8) |
| Build | SWC via Nest CLI + `tsc --noEmit` as a separate typecheck |
| Tests | Vitest + `unplugin-swc` (decorator metadata) |
| ORM | TypeORM `^1.1` + `@nestjs/typeorm` `^12.0` + `pg` |
| DB | PostgreSQL 17 (`postgres:17-alpine`) |
| Validation | `class-validator` + `class-transformer` |
| Config | `@nestjs/config` with env validation at startup (fail fast) |
| Jobs | `@nestjs/schedule` |
| Rate limiting | `@nestjs/throttler` |
| HTTP security | `helmet` |
| API docs | `@nestjs/swagger`, **only** when `NODE_ENV !== 'production'` |
| Frontend | React + Vite + TypeScript 6 + React Router. No UI library. No Next.js |
| Web serving | nginx (`nginxinc/nginx-unprivileged`) serves the build and proxies `/api` |
| Package manager | pnpm `12.x`, pinned through `packageManager` in the root `package.json` |
| Monorepo | pnpm workspaces (`pnpm-workspace.yaml`: `apps/*`). No Nx/Turbo |
| Format and lint | Prettier + ESLint (flat config) + `typescript-eslint` + `eslint-config-prettier` (see §9) |

Before installing, confirm real versions with `pnpm view <pkg> version`. Pin exact versions in
`package.json` and commit `pnpm-lock.yaml`. pnpm's strict `node_modules` is intentional: every package
declares what it imports. If a tool needs hoisting, add the narrowest `public-hoist-pattern` to `.npmrc`
and record why in `docs/decisions.md`. Also confirm that `typescript-eslint` supports
TypeScript 6 (`pnpm view typescript-eslint peerDependencies`); if it does not, stop and report it.

## 3. Repository layout

```
/
├─ apps/
│  ├─ api/
│  │  ├─ src/
│  │  │  ├─ main.ts                  # adapter, helmet, pipes, filter, swagger (dev)
│  │  │  ├─ app.module.ts
│  │  │  ├─ config/                  # env.validation.ts, app.config.ts, database.config.ts
│  │  │  ├─ common/                  # domain-error.ts, problem-details.filter.ts, request-id.middleware.ts,
│  │  │  │                           # log-events.ts, crypto/ (folio, codes)
│  │  │  ├─ database/                # data-source.ts, migrations/, seeds/, run-migrations.ts, run-seed.ts
│  │  │  ├─ health/
│  │  │  ├─ trips/                   # trips.controller, trips.service, trips.repository, dto/, entities/ (Trip, TicketTier)
│  │  │  ├─ purchases/               # purchases.controller (web), pos-purchases.controller, purchases.service,
│  │  │  │                           # pricing.service (pure), inventory.repository, purchases.repository,
│  │  │  │                           # reservation-expiry.job, idempotency.ts, dto/, entities/ (Purchase, PurchaseItem, Ticket)
│  │  │  ├─ payments/                # payment-gateway.port.ts (PAYMENT_GATEWAY), mock-payment.gateway.ts, payments.module
│  │  │  └─ auth/                    # pos-api-key.guard.ts, cashier.entity.ts, current-cashier.decorator.ts
│  │  ├─ test/                       # e2e/*.e2e-spec.ts, helpers/
│  │  ├─ vitest.config.ts, vitest.e2e.config.ts
│  │  └─ Dockerfile
│  └─ web/
│     ├─ src/ (pages/, components/, api/client.ts, api/types.ts, lib/format.ts, pos/)
│     ├─ nginx.conf
│     └─ Dockerfile
├─ docker/postgres/init/01-create-test-db.sql
├─ docker-compose.yml               # production-like stack
├─ docker-compose.dev.yml           # dev only: publishes Postgres on 127.0.0.1:5432
├─ eslint.config.js, .prettierrc.json, .prettierignore, .editorconfig
├─ .env.example
├─ .nvmrc, .npmrc, pnpm-workspace.yaml
├─ .github/workflows/ci.yml        # checks on every pull request and on main
├─ commitlint.config.js
├─ docs/decisions.md                # short ADRs
└─ README.md
```

One module = one flat folder. Do not create `controllers/` or `services/` subfolders holding a single file.

## 4. Data model

Migrations **handwritten in SQL** (`queryRunner.query(...)`), not generated, to control CHECKs, enums
and partial indexes. `synchronize: false` always. Entities registered in an explicit array (no globs).
Relations between entities typed with `Relation<T>` to avoid circular-import issues with ESM + SWC.

`uuid` PKs with `gen_random_uuid()`. Money in **integer cents** (`integer`) + `currency char(3)`.
Times in `timestamptz` (UTC). FKs `ON DELETE RESTRICT`.

| Table | Columns | Constraints / indexes |
|---|---|---|
| `trips` | id, origin varchar(80), destination varchar(80), departure_at timestamptz, status `trip_status` ('SCHEDULED','CANCELLED'), created_at | CHECK origin <> destination; index (lower(origin), lower(destination), departure_at) |
| `ticket_tiers` | id, trip_id FK, code varchar(20), name varchar(60), price_cents int, currency char(3) default 'MXN', capacity int, reserved_count int default 0, sold_count int default 0 | UNIQUE (trip_id, code); CHECK price_cents >= 0; CHECK capacity > 0; CHECK reserved_count >= 0 AND sold_count >= 0; **CHECK reserved_count + sold_count <= capacity** (constraint `ticket_tiers_capacity_check`) |
| `cashiers` | id, name, api_key_hash char(64), active bool default true, created_at | UNIQUE (api_key_hash) |
| `purchases` | id, folio varchar(20) NOT NULL, trip_id FK, channel `sales_channel` ('WEB','POS'), cashier_id FK null, buyer_name null, buyer_email null, status `purchase_status` ('PENDING_PAYMENT','CONFIRMED','PAYMENT_FAILED','EXPIRED'), total_cents int, currency char(3), idempotency_scope varchar(64), idempotency_key varchar(64), request_hash char(64), payment_result `payment_result` null ('SUCCEEDED','DECLINED','UNKNOWN'), payment_reference null, refund_required bool default false, expires_at timestamptz, created_at, updated_at, confirmed_at null | UNIQUE (folio) (constraint `purchases_folio_key`); UNIQUE (idempotency_scope, idempotency_key); CHECK (channel <> 'POS' OR cashier_id IS NOT NULL); CHECK (channel <> 'WEB' OR buyer_email IS NOT NULL); CHECK (status <> 'CONFIRMED' OR confirmed_at IS NOT NULL); partial index (expires_at) WHERE status = 'PENDING_PAYMENT'; index (trip_id) |
| `purchase_items` | id, purchase_id FK, tier_id FK, quantity int, unit_price_cents int, subtotal_cents int | UNIQUE (purchase_id, tier_id); CHECK quantity > 0; CHECK subtotal_cents = quantity * unit_price_cents |
| `tickets` | id, purchase_item_id FK, code varchar(20), issued_at timestamptz | UNIQUE (code); index (purchase_item_id) |

The DB holds **physical invariants** (positive quantity, capacity never exceeded). **Business limits**
(max tickets per purchase) live only in configuration (§7) and are validated in the service, so changing
them requires no migration.

**Invariant** (must be checkable with a query included in the README and in a test):
`reserved_count = SUM(quantity of items in PENDING_PAYMENT purchases)` and
`sold_count = SUM(quantity of items in CONFIRMED purchases)`, per tier.

One purchase = **one trip**, with one or more ticket tiers.

## 5. API contract (prefix `/api`)

| Method and route | Input | Output | Status codes |
|---|---|---|---|
| `GET /health` | — | `{ status, db }` | 200, 503 |
| `GET /trips` | query: origin?, destination?, date? (YYYY-MM-DD, local day in `America/Mexico_City`), page=1, limit=20 (max 50) | `{ items:[{ id, origin, destination, departureAt, status, minPriceCents, currency, availableTotal }], page, limit, total }` | 200, 400 |
| `GET /trips/:id` | — | trip + `salesOpen` + `tiers:[{ code, name, priceCents, currency, capacity, available }]` | 200, 400, 404 |
| `GET /trips/:id/availability` | — | `{ tripId, salesOpen, tiers:[{ code, available }] }` | 200, 400, 404 |
| `POST /purchases` | header `Idempotency-Key` (UUID, required); body `{ tripId, items:[{ tierCode, quantity }], buyer:{ name, email }, payment:{ token } }` | purchase representation (no `Location`, see below) | 201, 202, 400, 402, 404, 409, 422, 429 |
| `POST /purchases/lookup` | body `{ folio, email }` | purchase with masked buyer | 200, 400, 404 (generic), 429 |
| `POST /pos/purchases` | same as web + header `X-POS-Key`; `buyer` optional | same + `channel:"POS"`, `cashier:{ id, name }` + `Location: /api/pos/purchases/{folio}` on 201 and 202, also on idempotent replays | same + 401, 403 |
| `GET /pos/purchases/:folio` | header `X-POS-Key` | purchase (unmasked), only if sold by the authenticated cashier; any other folio (web, another cashier, unknown) is the same 404 | 200, 400, 401, 403, 404 |

The public lookup is `POST /purchases/lookup` and not `GET ?email=` on purpose: an email in the query
string ends up in nginx and proxy logs.

**`Location` and polling.** The web channel has **no** resource addressable by folio alone (it requires the
email), so `POST /purchases` returns no `Location`: the body carries the `folio`. After a **202**, the web
frontend polls `POST /purchases/lookup` (folio + the email it already has) **every 5 s, for up to 30 s**
(6 requests, within the 10/min lookup limit); when it gives up, it shows "We are confirming your payment;
check your folio later". The POS does return `Location: /api/pos/purchases/{folio}` and polls that `GET` at
the same pace.

Purchase representation: `{ folio, status, channel, trip:{ id, origin, destination, departureAt }, items:[{ tierCode, tierName, quantity, unitPriceCents, subtotalCents }], tickets:[{ code, tierCode }], totalCents, currency, buyer, createdAt, confirmedAt, expiresAt }`.
`tickets` only when `status = CONFIRMED`.

**Errors:** `application/problem+json` (RFC 9457): `{ type, title, status, code, detail?, requestId, ...extensions }`.
`code` is stable and is what the frontend consumes.

| code | HTTP |
|---|---|
| VALIDATION_ERROR | 400 |
| IDEMPOTENCY_KEY_REQUIRED | 400 |
| POS_KEY_REQUIRED / POS_KEY_INVALID | 401 |
| CASHIER_INACTIVE | 403 |
| TRIP_NOT_FOUND, TIER_NOT_FOUND, PURCHASE_NOT_FOUND | 404 |
| PAYMENT_DECLINED (with `folio`, `purchaseStatus` extensions) | 402 |
| TRIP_NOT_ON_SALE, INSUFFICIENT_CAPACITY, IDEMPOTENCY_KEY_IN_USE, PURCHASE_EXPIRED | 409 |
| IDEMPOTENCY_KEY_REUSED | 422 |
| RATE_LIMITED | 429 |
| INTERNAL_ERROR | 500 (no detail, no stack, no SQL) |

Postgres error mapping in the filter: 23505 → 409; 23514 (CHECK) → 409 `INSUFFICIENT_CAPACITY` when the
constraint is `ticket_tiers_capacity_check`, otherwise 500. Anything else → generic 500.

## 6. Purchase: concurrency, idempotency and payment

**Golden rule:** PostgreSQL guarantees the inventory. Reading availability is informational; the real
check happens in the conditional UPDATE. No transaction is ever open during the call to the payment provider.

### Transaction A (READ COMMITTED)
1. Compute `request_hash` = SHA-256 of canonical JSON `{ scope, tripId, items sorted by tierCode, normalized buyer (email lowercase+trim), payment.token }`.
2. Generate the folio and, inside a `SAVEPOINT purchase_insert`:
   `INSERT INTO purchases (folio, ... status='PENDING_PAYMENT', total_cents=0, expires_at=now()+TTL) ON CONFLICT (idempotency_scope, idempotency_key) DO NOTHING RETURNING id`.
   - If it fails with 23505 on `purchases_folio_key` → `ROLLBACK TO SAVEPOINT purchase_insert`, generate a new
     folio and retry (max 3 attempts; after that, `INTERNAL_ERROR`). Without the savepoint, a 23505 aborts the
     whole transaction in Postgres and the retry would be impossible. `ON CONFLICT` only covers the idempotency
     constraint, not the folio one.
   - If no row is returned → resolve idempotency (below) and exit.
   - If inserted → `RELEASE SAVEPOINT purchase_insert` and continue.
3. Read the trip: it must exist (404), have `status='SCHEDULED'` and `now() < departure_at - SALES_CUTOFF` (409 TRIP_NOT_ON_SALE).
4. Resolve `tierCode → tier_id` for the trip (404 TIER_NOT_FOUND). Sort items by `tier_id` ascending (prevents deadlocks).
5. For each item: `UPDATE ticket_tiers SET reserved_count = reserved_count + $q WHERE id=$tier AND trip_id=$trip AND capacity - sold_count - reserved_count >= $q RETURNING price_cents, currency`.
   0 rows → `INSUFFICIENT_CAPACITY` → full rollback (including the idempotency row: the client may retry with the same key).
6. Insert `purchase_items` with the frozen price (from RETURNING), compute the total with `PricingService` (pure function), update `total_cents`. COMMIT.

### Charge (outside any transaction)
`gateway.charge({ amountCents: total_cents, currency, idempotencyKey: 'purchase:' + id, token })` with a
`PAYMENT_TIMEOUT_MS` timeout. Timeout or error → `UNKNOWN` (never "failed").

### Transaction B
- **SUCCEEDED:** `UPDATE purchases SET status='CONFIRMED', confirmed_at=now(), payment_result, payment_reference WHERE id=$id AND status='PENDING_PAYMENT' RETURNING id`.
  1 row → per item (sorted by tier_id) `reserved_count -= q, sold_count += q` and issue `quantity` tickets. → **201**.
  0 rows (the job already expired it) → `refund_required=true`, `payment_result='SUCCEEDED'`, `warn` log with event `purchase.refund_required` → **409 PURCHASE_EXPIRED**.
- **DECLINED:** `status='PAYMENT_FAILED'` (same status guard) + release `reserved_count` → **402 PAYMENT_DECLINED**.
- **UNKNOWN:** only `payment_result='UNKNOWN'`; the reservation is held until `expires_at` → **202**.

**Deferred confirmation.** If the SUCCEEDED confirmation transaction throws (any error other than the 0-row case above),
the charge is recorded with one guarded autocommit statement outside it (`payment_result='SUCCEEDED'`,
`payment_reference`, `WHERE status='PENDING_PAYMENT'`), a `purchase.confirmation_deferred` warning is logged and the
answer is **202** with the pending purchase (replays answer 202 too). A sweep (`finalizeCharged`, run first in every job
tick) then confirms each `PENDING_PAYMENT` + `SUCCEEDED` purchase with the same confirmation step, regardless of
`expires_at`, in one short transaction per purchase (`FOR UPDATE SKIP LOCKED`; a failure is logged as
`purchase.finalization_failed` and skipped). If even the recording fails, the original error is a 500 and
`purchase.charge_unrecorded` is logged for manual reconciliation by the gateway key `purchase:<id>`.

### Idempotency resolution (when the INSERT did not insert)
Read the existing purchase by (scope, key):
- Different `request_hash` → **422 IDEMPOTENCY_KEY_REUSED**.
- `PENDING_PAYMENT` with `payment_result IS NULL` (another request in flight) → **409 IDEMPOTENCY_KEY_IN_USE** + `Retry-After: 1`.
- Otherwise, return the current representation with header `Idempotent-Replayed: true`: CONFIRMED → 201, PAYMENT_FAILED → 402, PENDING+UNKNOWN → 202, EXPIRED → 409 PURCHASE_EXPIRED.

`Idempotency-Key` must be a UUID. Scope: `web` or `pos:<cashierId>`.

### Reservation expiry
`ReservationExpiryJob` every 60 s (can be disabled with `JOBS_ENABLED=false`). Logic lives in a service method
`expireStale(now: Date)` that tests call directly. In one transaction:
`SELECT id FROM purchases WHERE status='PENDING_PAYMENT' AND expires_at < $now AND payment_result IS DISTINCT FROM 'SUCCEEDED' ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED`
(a purchase whose charge succeeded is never expired; the finalization sweep confirms it),
then for each one `status='EXPIRED'` and release `reserved_count` per item (sorted by tier_id).

### Simulated payment
`MockPaymentGateway` implements `PaymentGateway` (injection token `PAYMENT_GATEWAY = Symbol(...)`).
Deterministic tokens: `tok_success` → SUCCEEDED, `tok_declined` → DECLINED, `tok_timeout` → UNKNOWN,
anything else → DECLINED. It honors its own idempotency (Map keyed by `idempotencyKey`) and exposes a
charge counter for tests. `PurchasesService` depends only on the port, never on the mock.

## 7. Business rules and configuration

Variables (validated at startup, with defaults in `.env.example`):
`RESERVATION_TTL_SECONDS=600`, `SALES_CUTOFF_MINUTES=30`, `MAX_TICKETS_PER_PURCHASE=10`,
`MAX_ITEMS_PER_PURCHASE=5`, `PAYMENT_TIMEOUT_MS=5000`, `DEFAULT_CURRENCY=MXN`, `DB_POOL_MAX=20`,
`JOBS_ENABLED=true`, `THROTTLE_ENABLED=true`, `BUSINESS_TIMEZONE=America/Mexico_City` (an IANA name, never a UTC offset),
`ALLOW_MOCK_PAYMENTS=false` (with `NODE_ENV=production` the API refuses to start unless it is `true`),
`SEED_DEVELOPMENT_DATA=false` (the seed script does nothing unless it is `true`).

- Sum of quantities per purchase ≤ `MAX_TICKETS_PER_PURCHASE` (validated in the service). No repeated `tierCode` in `items` (400).
- Search by `date`: local Mexico day →
  `departure_at >= ($1::date::timestamp AT TIME ZONE 'America/Mexico_City') AND departure_at < (($1::date + 1)::timestamp AT TIME ZONE 'America/Mexico_City')`.
  Without `date`, only trips with `departure_at > now()`. Origin/destination: exact case-insensitive match.
- `ORDER BY` only from an allowlist; default `departure_at ASC`.
- Folio: `SLK-` + 12 Crockford Base32 characters in 3 groups (`SLK-7K3M-Q9XD-2HPA`), using `crypto.randomInt`.
  Ticket code: 16 Crockford Base32 characters. Never sequential.
- Web lookup: the normalized email must match; unknown folio or wrong email → **the same 404**.
  Response with masked buyer (`Ma*** L.`, `m***@example.com`).
- POS sales may be anonymous; they are only retrievable, by the cashier who made them, through the authenticated `GET /pos/purchases/:folio`.

## 8. Architecture rules

- **Controllers:** HTTP only (decorators, DTOs, call one service method). No logic, no TypeORM.
- **Services:** business rules; they open transactions with `DataSource.transaction()` and pass the `EntityManager` to repositories.
- **Repositories:** all SQL lives here, written as typed raw SQL (one style across modules, see
  `docs/decisions.md` ADR-012). Write methods running inside a transaction take a **required** `manager: EntityManager`.
- **Typed SQL:** `manager.query()` returns `any`. Every raw query assigns its result to an explicit row type
  declared next to the repository (`const rows: ReservedTierRow[] = await manager.query(...)`) and is mapped to
  a domain object before leaving the repository. No `any` outside the repository.
- **Constants and auxiliary functions:** colocated first, in the module that uses them
  (`trips.constants.ts`, `departure-window.ts`), as flat files next to the rest of the module; no
  `constants/` or `helpers/` subfolders. Promote to `common/` only when a second module really needs it,
  into a file named after what it does (`common/database-constraints.ts`), never `helpers.ts` or `utils.ts`.
  Configuration is not a constant: anything that may change per environment comes from the validated env (§7).
- **Errors:** services throw `DomainError(code, message, extensions?)`, never `HttpException`. The global filter translates to HTTP.
- **Adapter-agnostic:** no `@Res()`, no Express-typed `@Req()`, no imports of `express` types. Switching adapters must touch only `main.ts` and the test helper.
- Forbidden: `synchronize: true`; price/total/channel/cashier in input DTOs; `float` for money; string interpolation of values in SQL (only constant fragments defined in code,
  such as an allowlisted `ORDER BY`, may be interpolated; every value is a bound `$n` parameter); unjustified `any`; `console` (see §9).
- Global ValidationPipe: `whitelist`, `forbidNonWhitelisted`, `transform`, `forbidUnknownValues: true`, `transformOptions.enableImplicitConversion: false` (explicit conversions with `@Type`). `@MaxLength` on every string, `@IsUUID('4')`, `@ValidateNested` + `@Type` on items.
- JSON body limited to 16 kb.
- **Configuration:** loaded and validated once at startup (`ConfigModule.forRoot({ validate: validateEnv })`)
  and reaches classes through injection (typed `ConfigService` or config providers). See `process.env`
  exceptions in §9.
- **Logs:** structured (`ConsoleLogger` in JSON mode), **no PII**: never a full email, `X-POS-Key` or payment
  bodies. Every log has an `event` (fixed dotted `snake_case` name, e.g. `purchase.confirmed`,
  `purchase.refund_required`, `reservation.expired`) and fixed fields: `requestId` (when there is a request),
  `purchaseId`, `folio`, `code`, as applicable. Event names live in `common/log-events.ts`; no ad hoc strings.
- `X-Request-Id` header: honored if present (validate format/length) or generated; returned in the response and in problem+json.
- POS API key: stored as SHA-256 in `cashiers`; compared with `crypto.timingSafeEqual`. The guard attaches the cashier; channel and `cashier_id` are set by the server.
- Throttler: global 100/min per IP; `POST /purchases` and `/pos/purchases` 20/min; `POST /purchases/lookup` 10/min. Configure the adapter's `trustProxy` so the real IP comes from nginx (check the Nest docs). `THROTTLE_ENABLED=false` in tests.
- CORS disabled (same origin through nginx). In dev, the Vite proxy.
- Git, commits and pull requests: see §15.

## 9. Code and formatting rules

### Language
**Every artifact is in English**: code, identifiers, comments, commit messages, UI copy, error messages,
log events, README, `docs/` and this file. The conversation with the developer may happen in any language;
that never changes the language of an artifact.

### Formatting (enforced by Prettier)
- **4-space** indentation in code. YAML, Markdown and **every `*.json`** (package.json, tsconfig, etc.) use **2**.
- Lines up to **120** characters.
- Single quotes and trailing commas in multi-line lists and objects.
- UTF-8, LF line endings and a final newline in every file.
- `.prettierrc.json`: `{ "tabWidth": 4, "printWidth": 120, "singleQuote": true, "trailingComma": "all", "endOfLine": "lf" }`
  with `overrides` setting `tabWidth: 2` for `*.{json,yml,yaml,md}`. `.editorconfig` mirrors the same for editors.
- `pnpm format` applies formatting and `pnpm format:check` verifies it.

### Readability (enforced by ESLint)
- `eslint.config.js` (flat config) at the root, in this order: `@eslint/js` recommended →
  `typescript-eslint` **`recommendedTypeChecked`** with `parserOptions.projectService: true` →
  `eslint-config-prettier` → **project rules last**. Order matters: `eslint-config-prettier` turns `curly`
  off, so it must be re-enabled afterwards.
- Project rules:
  - `curly: ['error', 'all']`: every `if` and every loop has braces. The `return` sits on its own line inside
    the block, never `if (x) return y;`:
    ```ts
    if (!session) {
        return notFound();
    }
    ```
  - `no-nested-ternary: 'error'`: a simple ternary is allowed; a decision with more cases is solved with a
    named function, a `switch` or a lookup table.
  - `no-console: 'error'` across **the whole repo** (api and web). In the API everything goes through the
    structured logger (§8), including `run-migrations.ts` and `run-seed.ts`, which use Nest's `Logger`. The web
    app does not log: errors are shown in the UI.
  - `no-restricted-properties` on `process.env`: code never reads `process.env`. **The only exceptions**
    (an override in `eslint.config.js` with these exact paths):
    - `apps/api/src/database/data-source.ts`: the migrations CLI runs outside Nest; it passes `process.env`
      to `validateEnv()` from `config/env.validation.ts` and uses the validated result.
    - `apps/api/vitest.config.ts`, `apps/api/vitest.e2e.config.ts` and `apps/api/test/**`: test configuration.
    - `apps/web/vite.config.ts`, only if needed, through Vite's `loadEnv`.
    `env.validation.ts` does **not** read `process.env`: it receives the raw object passed by `ConfigModule` or `data-source.ts`.
  - In test files (`*.spec.ts`, `*.e2e-spec.ts`) `@typescript-eslint/unbound-method` may be disabled through an
    override, because it clashes with Vitest mocks. Nothing else is relaxed per folder.
- A line-level `eslint-disable` only with a justification in the same comment
  (`// eslint-disable-next-line <rule> -- <reason>`).

## 10. Docker

- `docker-compose.yml` (the full stack, **no manual steps**): `db` → `migrate` → `api` → `web`.
  - `db`: `postgres:17-alpine`, volume, `pg_isready` healthcheck, **no published ports**, init script that creates `seatlock_test`.
  - `migrate`: same image as api; runs migrations and the idempotent seed; `depends_on: db (service_healthy)`.
  - `api`: `depends_on: migrate (service_completed_successfully)`; healthcheck on `/api/health` (busybox `wget`); **no published ports**; `NODE_ENV=production`.
  - `web`: non-root nginx; publishes **only** `3000:8080`; `depends_on: api (service_healthy)`.
  - Variables with defaults in the compose file (`${VAR:-dev_value}`) so it works without `.env`; defaults are for local use only and the README says so.
- `docker-compose.dev.yml`: publishes Postgres on `127.0.0.1:5432` for development and host-side tests.
- Multi-stage Dockerfiles (`deps` → `build` → `runtime`), `.dockerignore`, `USER node`.
  - Node 26 images do not ship corepack: install pnpm with `npm install -g pnpm@<exact version from packageManager>`.
  - `pnpm install --frozen-lockfile` in `deps`; the API runtime is produced with
    `pnpm --filter @seatlock/api deploy --prod`, so it holds only `dist` + production dependencies.
- nginx: SPA fallback (`try_files`), `proxy_pass /api/` to `http://api:3001/api/`, `X-Forwarded-For`, security headers and CSP `default-src 'self'`.

## 11. Seed

Idempotent (`ON CONFLICT DO NOTHING`, fixed UUIDs). **Dates relative to `now()`** so they are never in
the past whenever it runs. Include: 3 routes, ~6 trips with 2 tiers (`GENERAL`, `PREFERRED`);
one tier with capacity 2 (sold-out scenario); one trip inside the sales cutoff (`TRIP_NOT_ON_SALE` scenario);
one `CANCELLED` trip; a development cashier whose plaintext API key comes from `SEED_POS_API_KEY` (dev value in
`.env.example`, clearly marked). The seed script runs only when `SEED_DEVELOPMENT_DATA=true`.

## 12. Tests

- Unit (Vitest): `PricingService`, folio/code generator, local-date window and sales cutoff computation, canonical idempotency hash.
- E2E against real Postgres (`seatlock_test`), with `NodeAdapter` passed explicitly to `createNestApplication`.
  Migrations in `globalSetup`, `TRUNCATE ... RESTART IDENTITY CASCADE` between suites, `fileParallelism: false`,
  `JOBS_ENABLED=false`, `THROTTLE_ENABLED=false`, pool ≥ 20.
- Must-have E2E: concurrency (capacity 10, 20 simultaneous purchases of 1 → exactly 10×201, 10×409, sold=10, reserved=0, 10 tickets);
  multi-tier with crossed ordering and no deadlock; idempotency (replay, 422, same-key race → a single charge);
  folio collision (generator forced to repeat → the savepoint retries and the purchase is created);
  payment branches (402 releases capacity; 202 holds the reservation and `expireStale` releases it); lookup (200 / identical 404);
  counter invariant at the end of every suite.
- The whole suite (unit + e2e) must run in **< 60 s**.

## 13. Commands (root)

`pnpm db:up` (dev Postgres), `pnpm dev:api`, `pnpm dev:web`, `pnpm typecheck`, `pnpm lint`,
`pnpm format`, `pnpm format:check`, `pnpm test` (unit), `pnpm test:e2e`, `docker compose up --build` (everything).

## 14. Phases

Each phase ends with its "done when" criterion met. Phases 0–6 are the core product; phases 7–9 build on it.

| Phase | Scope | Done when |
|---|---|---|
| 0. Foundations | pnpm workspaces monorepo; `apps/api` (Nest 12 ESM, TS 6, SWC, Vitest) and `apps/web` (Vite + React); Prettier + ESLint (§9) and §13 scripts; **NodeAdapter spike (30 min timebox)**: helmet, ValidationPipe, throttler, dev Swagger and one E2E; validated config; `main.ts`; `GET /health`; full and dev compose; **CI workflow and commitlint (§15)** | `docker compose up --build` answers 200 on `/api/health` through nginx; `typecheck`, `lint` and `format:check` green locally and in CI; adapter decision in `docs/decisions.md` |
| 1. Schema and seed | Initial SQL migration (§4), entities, seed (§11), `migrate` service | Migration and seed reproducible from scratch and re-runnable without errors |
| 2. Trips | `GET /trips`, `/trips/:id`, `/trips/:id/availability`; problem+json filter and `DomainError` | Endpoints with validation and errors per §5; unit tests for the date window |
| 3. Web purchase | Transactions A/B, idempotency, payment mock, `PricingService`, folio with savepoint, `POST /purchases/lookup`, `expireStale()` (no cron yet) | Happy path, decline and timeout work with curl; errors leak no internals |
| 4. E2E tests | Every must-have E2E from §12 + pending unit tests | `pnpm test` and `pnpm test:e2e` green, < 60 s |
| 5. Web frontend | Search → detail → checkout → result (with §5 polling) → lookup by folio; loading, error and success states | End-to-end flow works in Docker |
| 6. README v1 | How to run, Mermaid E-R, decisions, assumptions, edge cases, invariant query, risks, next iteration | README followable by someone without context |
| 7. POS channel | `cashiers`, guard, `/pos/purchases`, `GET /pos/purchases/:folio`, `/pos` screen | POS E2E (401/403/201) green |
| 8. Hardening | `ReservationExpiryJob` cron, throttler with `trustProxy`, body limit, dev-only Swagger, multi-stage Dockerfiles with `USER node`, `.env.example` | §8 and §10 checklist met |
| 9. Release readiness | Fresh clone, `docker compose up`, follow the README to the letter | Clean checkout works with no manual steps |

## 15. Git workflow

### Branches and pull requests
- `main` is always releasable. Nobody commits to it directly: every change lands through a pull request.
- One branch per phase (§14), created from an up-to-date `main`, named `<type>/<short-kebab-description>`
  (e.g. `chore/foundations`, `feat/schema-seed`, `feat/trips`, `feat/web-purchase`, `feat/pos-channel`).
  No stacked branches: the next phase starts from `main` after the previous one is merged.
- The pull request title follows the commit header format below. The description contains the phase summary
  from §16: what was done, how to verify it, deviations and why, risks or pending items.
- A pull request is merged only when CI is green and the phase has been reviewed. Merge with a merge commit
  (`gh pr merge --merge`) so each phase stays grouped in history while its small commits are preserved.
  Delete the branch after merging.

### Commit messages: Conventional Commits 1.0.0 + 50/72
Spec: https://www.conventionalcommits.org/en/v1.0.0/

```
<type>(<optional scope>): <description>

<optional body explaining what and why, wrapped at 72 columns>

<optional footers, e.g. BREAKING CHANGE: ..., Refs: #12>
```

- **Header ≤ 50 characters**, type and scope included. Imperative mood, lowercase description, no final period
  (`feat(purchases): reserve inventory atomically`).
- Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `style`, `revert`.
- Scopes (optional): `api`, `web`, `db`, `trips`, `purchases`, `payments`, `auth`, `docker`, `ci`, `deps`.
- **Blank line** between header and body. **Body lines wrapped at 72 characters.** The body explains what and
  why, not how.
- Breaking changes use `!` after the type/scope and a `BREAKING CHANGE:` footer.
- One logical change per commit, with its tests alongside. Small commits, at least one per phase.
- No AI attribution trailers (`Co-Authored-By` or similar) and no tool-generated footers.
- Enforced by commitlint (`@commitlint/config-conventional` with `header-max-length: 50` and
  `body-max-line-length: 72`), run in CI over the pull request's commit range. Merge commits are ignored.

### CI (`.github/workflows/ci.yml`)
- Runs on every pull request and on pushes to `main`, using the Node version from `.nvmrc`, `pnpm/action-setup`
  (version from `packageManager`) and `pnpm install --frozen-lockfile`.
- Jobs: commitlint (pull requests only), `format:check`, `lint`, `typecheck`, `pnpm test`, and `pnpm test:e2e`
  against a `postgres:17-alpine` service container.
- Every job must pass before merging.

## 16. Way of working

- Work **only on the requested phase** (§14). Do not jump ahead or add features outside this document.
- At the end of each phase: run `typecheck`, `lint`, `format:check` and the existing tests; commit on the phase
  branch, push and open the pull request (§15); deliver a summary with (1) what was done, (2) how to verify
  it, (3) deviations from this document and why, (4) risks or pending items. Then **stop** and wait for review.
- When torn between two reasonable options, pick the simpler one and record it in `docs/decisions.md`.
- Installed agent skills are guidance; when one conflicts with this document, this document wins.
