# Seatlock

Seatlock sells travel tickets with limited capacity through two channels: a self-service web client and a point of
sale (POS) operated by cashiers. Travellers search trips, pick a quantity per ticket tier, pay through a simulated
payment provider and receive a unique folio and ticket codes they can look up later. PostgreSQL owns the inventory, so
concurrent buyers cannot oversell a trip. A single `docker compose up` starts the database, the API and the web client.

Three guarantees drive the design, and all three are enforced in code and covered by tests:

| Guarantee                    | How it is enforced                                                                                                                                                                                                 | Details                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Never oversell               | A conditional `UPDATE` reserves seats and a `CHECK (reserved_count + sold_count <= capacity)` backs it up. Lock order is fixed, so concurrent purchases cannot deadlock.                                           | [How a purchase works](#how-a-purchase-works)     |
| Never charge twice           | Every purchase needs an `Idempotency-Key`; a repeated key replays the stored result and never reaches the payment provider. The provider call also carries a stable key. No transaction is open during the charge. | [Idempotency resolution](#idempotency-resolution) |
| Never lock inventory forever | Every reservation has an `expires_at`. `ReservationExpiryJob` runs every 60 seconds and releases stale holds; a purchase that was charged but not confirmed is finalized by a sweep instead of expired.            | [Reservation expiry](#reservation-expiry)         |

## Quick start

Prerequisite: Docker with the Compose plugin. Nothing else is needed.

1. Clone and start the stack (the first build takes a few minutes):

   ```bash
   git clone https://github.com/OsmarDelgado/seatlock-app.git seatlock && cd seatlock
   docker compose up --build
   ```

2. Open <http://localhost:3000>, search a trip, and choose "Approve payment" as the sandbox outcome. Cashiers use
   <http://localhost:3000/pos> with the development key `dev-pos-key-change-me-0001` (local use only).
3. Confirm the API is healthy once the `api` container reports `healthy`:

   ```bash
   curl http://localhost:3000/api/health
   # {"status":"ok","db":"up"}
   ```

Walkthroughs of the screens and of the API with `curl` follow in [Using the app](#using-the-app) and
[Try the API with curl](#try-the-api-with-curl).

## Where to look

| To see                          | Open                                                                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The purchase flow               | [`apps/api/src/purchases/purchases.service.ts`](apps/api/src/purchases/purchases.service.ts)                                                                                  |
| The concurrency tests           | [`purchases-concurrency.e2e-spec.ts`](apps/api/test/e2e/purchases-concurrency.e2e-spec.ts) and [`purchases-races.e2e-spec.ts`](apps/api/test/e2e/purchases-races.e2e-spec.ts) |
| The schema and its constraints  | [`apps/api/src/database/migrations/`](apps/api/src/database/migrations/1796601600000-initial-schema.ts)                                                                       |
| Why things are the way they are | [`docs/decisions.md`](docs/decisions.md) (22 short decision records)                                                                                                          |
| The audit of the rules          | [`docs/hardening-checklist.md`](docs/hardening-checklist.md)                                                                                                                  |
| Engineering rules               | [`CLAUDE.md`](CLAUDE.md)                                                                                                                                                      |

> **Current status.** Implemented: the web channel (search, purchase, lookup by folio, React client), the POS channel
> (`POST /pos/purchases`, `GET /pos/purchases/:folio` and the cashier screen at `/pos`), the scheduled expiry job, the
> charge-finalization sweep and the hardening items (rate limits, body limit, production gating of the mock gateway and
> the seed, Swagger outside production only). Not implemented: a real payment provider (the gateway is a simulation),
> refunds, confirmation email and cancellations; see [Known limitations](#known-limitations-and-risks) and the
> [Roadmap](#roadmap).

## Contents

1. [Quick start](#quick-start)
2. [Using the app](#using-the-app)
3. [Development setup](#development-setup)
4. [Try the API with curl](#try-the-api-with-curl)
5. [Architecture](#architecture)
6. [Data model](#data-model)
7. [How a purchase works](#how-a-purchase-works)
8. [Inventory invariant](#inventory-invariant)
9. [API reference](#api-reference)
10. [Configuration](#configuration)
11. [Decisions](#decisions)
12. [Assumptions and edge cases](#assumptions-and-edge-cases)
13. [Testing](#testing)
14. [Security and privacy](#security-and-privacy)
15. [Known limitations and risks](#known-limitations-and-risks)
16. [Roadmap](#roadmap)
17. [Contributing](#contributing)

## Using the app

What starts, in order:

| Service   | What it does                                                                                         | Exposed          |
| --------- | ---------------------------------------------------------------------------------------------------- | ---------------- |
| `db`      | PostgreSQL 17 with a volume; also creates the `seatlock_test` database used by the end-to-end tests. | nothing          |
| `migrate` | Applies the SQL migrations, then the idempotent development seed, then exits.                        | nothing          |
| `api`     | NestJS API on port 3001 inside the network, `NODE_ENV=production`.                                   | nothing          |
| `web`     | Non-root nginx that serves the React build and proxies `/api/` to the API.                           | `localhost:3000` |

The seed creates 7 trips on 3 routes (Ciudad de México to Guadalajara, Ciudad de México to Querétaro, Guadalajara
to Monterrey), each with `GENERAL` and `PREFERRED` tiers. Departure dates are relative to the moment the seed runs.
Some trips exist on purpose to exercise edge cases: one has a tier with only 2 seats, one departs inside the sales
cutoff and one is cancelled.

The web app flow:

1. **Search** (`/`): filter by origin, destination and date.
2. **Trip** (`/trips/:id`): see tiers, prices and live availability, choose quantities, enter buyer data and pick a
   sandbox payment outcome (approve, decline or no response from the provider).
3. **Result** (`/purchases/result`): folio and ticket codes. A slow payment shows "pending" and the page polls
   every 5 seconds, up to 30 seconds.
4. **Lookup** (`/lookup`): find a purchase later with its folio and the buyer email.

The cashier flow (`/pos`) is one page with four steps. It is not linked from the public pages: cashiers open the
address directly.

1. **Cashier key**: enter the key and choose Continue (the development key is `dev-pos-key-change-me-0001`, the
   `SEED_POS_API_KEY` default in `docker-compose.yml`; local use only). The key is checked without a dedicated
   endpoint: the screen reads a folio that cannot exist (`GET /api/pos/purchases/SLK-0000-0000-0000`), where a 404 means
   the key works and a 401 or 403 means it does not. It lives only in the memory of the tab: reloading the page or
   choosing Sign out clears it, and it is never written to storage, a URL or a log.
2. **Find a trip**: search by origin, destination and date, then choose Sell on a trip.
3. **Sell**: pick quantities per tier, optionally record the buyer (name and email together, or both empty for an
   anonymous sale) and choose the sandbox payment outcome. Retrying the same sale reuses its `Idempotency-Key`;
   changing anything creates a new one.
4. **Result**: a confirmed sale shows the folio, the ticket codes and the unmasked buyer. A slow payment (202) is
   polled at the `Location` the API returned, every 5 seconds for up to 30 seconds, with a Check now button if it
   is still pending. New sale keeps the key; Sign out clears everything.

Useful commands:

```bash
docker compose down        # stop; the database volume is kept
docker compose down -v     # stop AND delete the database (resets the data and refreshes the seed dates)
```

> All default passwords and keys in `docker-compose.yml` and `.env.example` are for local use only. Override them
> for anything that is not your machine. The same goes for `SEED_DEVELOPMENT_DATA` and `ALLOW_MOCK_PAYMENTS`, which
> the compose file defaults to `true` so the demo works with no setup (see
> [Configuration](#configuration)); the `migrate` service then logs a `seed.development_data_in_production` warning,
> because the stack runs with `NODE_ENV=production`.

## Development setup

Run the API and the web client on your host, with only PostgreSQL in Docker.

| Requirement | Version                                      |
| ----------- | -------------------------------------------- |
| Node.js     | 26.14.0 (`.nvmrc`; `fnm use` or `nvm use`)   |
| pnpm        | 12.26.0 (`packageManager` in `package.json`) |
| Docker      | for PostgreSQL only                          |

Node 26 does not ship corepack, so install the pinned pnpm once with `npm install -g pnpm@12.26.0`.

```bash
pnpm install
cp .env.example .env          # local settings; .env is git-ignored
pnpm db:up                    # PostgreSQL on 127.0.0.1:5432 (docker-compose.dev.yml)

# Create the schema and the seed once (the dev API does not run migrations):
pnpm --filter @seatlock/api build
set -a && . ./.env && set +a
pnpm --filter @seatlock/api migrate
SEED_DEVELOPMENT_DATA=true pnpm --filter @seatlock/api seed   # skipped unless the flag is true (already in .env.example)

pnpm dev:api                  # API on http://localhost:3001/api (watch mode)
pnpm dev:web                  # web on http://localhost:5173, proxies /api to port 3001
```

Outside production, Swagger UI is served at <http://localhost:3001/api/docs> (JSON at `/api/docs-json`). In the
production-mode Docker stack it returns 404.

| Command             | What it does                                 | Needs                                   |
| ------------------- | -------------------------------------------- | --------------------------------------- |
| `pnpm typecheck`    | `tsc --noEmit` in both packages              | nothing                                 |
| `pnpm lint`         | ESLint (flat config, type-checked rules)     | nothing                                 |
| `pnpm format`       | Prettier, writes changes                     | nothing                                 |
| `pnpm format:check` | Prettier, verifies only                      | nothing                                 |
| `pnpm test`         | Unit tests of the API and the web client     | nothing                                 |
| `pnpm test:e2e`     | API end-to-end tests against real PostgreSQL | `pnpm db:up` (database `seatlock_test`) |

## Try the API with curl

The commands below run against the Docker stack (`http://localhost:3000/api`). The trip id is a fixed seed id:
Guadalajara to Monterrey, 40 `GENERAL` seats at 890.00 MXN. Responses are trimmed, and the sample dates, folios and
ticket codes below differ in your run: departures are relative to the moment the seed ran, and folios and codes are
random. The commands use `uuidgen`; where it is missing, replace it with
`python3 -c 'import uuid; print(uuid.uuid4())'` or `cat /proc/sys/kernel/random/uuid`.

The purchase endpoints allow 20 requests per minute per IP (rejected requests count too), so pace a long session.

```bash
API=http://localhost:3000/api
TRIP=00000000-0000-4000-8000-000000000106

curl "$API/trips?origin=Guadalajara&destination=Monterrey"
curl "$API/trips/$TRIP"
curl "$API/trips/$TRIP/availability"
# {"tripId":"0000...0106","salesOpen":true,"tiers":[{"code":"GENERAL","available":40},{"code":"PREFERRED","available":12}]}
```

### Sandbox payment tokens

There is no real payment provider. The gateway is a deterministic mock selected by the `payment.token` value:

| Token          | Outcome   | HTTP response |
| -------------- | --------- | ------------- |
| `tok_success`  | SUCCEEDED | 201           |
| `tok_declined` | DECLINED  | 402           |
| `tok_timeout`  | UNKNOWN   | 202           |
| anything else  | DECLINED  | 402           |

No money moves in any case.

### Buy tickets

```bash
KEY=$(uuidgen)   # any UUID; a new one per purchase attempt
curl -i -X POST "$API/purchases" \
  -H "Idempotency-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"tripId":"'$TRIP'","items":[{"tierCode":"GENERAL","quantity":2}],
       "buyer":{"name":"Ana Perez","email":"ana@example.com"},"payment":{"token":"tok_success"}}'
```

```text
HTTP/1.1 201 Created
{"folio":"SLK-JH2X-A1GD-4S0S","status":"CONFIRMED","channel":"WEB",
 "trip":{"id":"0000...0106","origin":"Guadalajara","destination":"Monterrey","departureAt":"2026-12-10T21:00:00.000Z"},
 "items":[{"tierCode":"GENERAL","tierName":"General","quantity":2,"unitPriceCents":89000,"subtotalCents":178000}],
 "totalCents":178000,"currency":"MXN","buyer":{"name":"An*** P.","email":"a***@example.com"},
 "createdAt":"...","confirmedAt":"...","expiresAt":"...",
 "tickets":[{"code":"BCJAWM3JKA0GP4BC","tierCode":"GENERAL"},{"code":"JFSSF5TJ5GQS0CP5","tierCode":"GENERAL"}]}
```

Repeat the exact same request with the same `KEY`. The stored result is returned and nobody is charged again:

```text
HTTP/1.1 201 Created
idempotent-replayed: true
```

Reuse the same `KEY` with a different body (here `tok_declined`) and the API refuses it:

```text
HTTP/1.1 422 Unprocessable Entity
Content-Type: application/problem+json
{"type":"about:blank","title":"Unprocessable Entity","status":422,"code":"IDEMPOTENCY_KEY_REUSED",
 "requestId":"...","detail":"This Idempotency-Key was already used with a different request."}
```

With a fresh key, `tok_declined` answers 402 and releases the seats:

```text
HTTP/1.1 402 Payment Required
{"folio":"SLK-VD66-FWPB-GVV9","purchaseStatus":"PAYMENT_FAILED","type":"about:blank","title":"Payment Required",
 "status":402,"code":"PAYMENT_DECLINED","requestId":"...","detail":"The payment was declined."}
```

With a fresh key, `tok_timeout` answers 202: the outcome is unknown, so the seats stay held until the reservation
expires. The body is the purchase with `"status":"PENDING_PAYMENT"` and no `tickets`.

### Sell at the point of sale

POS requests carry the cashier key in `X-POS-Key`. The seed creates a development cashier whose key is
`dev-pos-key-change-me-0001` (the `SEED_POS_API_KEY` default in `docker-compose.yml`; local use only). The body is the
web body, and `buyer` may be left out for an anonymous counter sale. The channel and the cashier come from the key.

```bash
POS_KEY=dev-pos-key-change-me-0001
KEY=$(uuidgen)
curl -i -X POST "$API/pos/purchases" \
  -H "X-POS-Key: $POS_KEY" -H "Idempotency-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"tripId":"'$TRIP'","items":[{"tierCode":"GENERAL","quantity":2}],
       "buyer":{"name":"Ana Perez","email":"ana@example.com"},"payment":{"token":"tok_success"}}'
```

```text
HTTP/1.1 201 Created
location: /api/pos/purchases/SLK-B5HZ-7168-66R6
{"folio":"SLK-B5HZ-7168-66R6","status":"CONFIRMED","channel":"POS",
 "cashier":{"id":"00000000-0000-4000-8000-000000000301","name":"Development cashier"},
 "trip":{ ... },"items":[ ... ],"totalCents":178000,"currency":"MXN",
 "buyer":{"name":"Ana Perez","email":"ana@example.com"},"createdAt":"...","confirmedAt":"...","expiresAt":"...",
 "tickets":[{"code":"G178VFWSP6NK7B9T","tierCode":"GENERAL"},{"code":"WZ2R5S0MQPFEEY9B","tierCode":"GENERAL"}]}
```

The buyer is not masked here, and a sale without `buyer` answers `"buyer":null`. Repeating the request with the same
`KEY` and body replays it (`idempotent-replayed: true`, same `location`). Another cashier, or the web, can use the same
`KEY` without colliding. A 202 (`tok_timeout`) also carries `location`: poll it until the status settles.

Read a sale back with the `Location` path. Only the cashier who made the sale can read it:

```bash
curl "http://localhost:3000/api/pos/purchases/SLK-B5HZ-7168-66R6" -H "X-POS-Key: $POS_KEY"
# 200 with the purchase; a web purchase, another cashier's sale or an unknown folio is 404 PURCHASE_NOT_FOUND
```

Without the header the answer is 401 `POS_KEY_REQUIRED`; a wrong key is 401 `POS_KEY_INVALID`. The public lookup
below never returns a POS purchase.

### Look a purchase up

The lookup needs the folio and the buyer email. The response is the purchase in its current state with the buyer
masked.

```bash
curl -X POST "$API/purchases/lookup" -H 'Content-Type: application/json' \
  -d '{"folio":"SLK-5KMC-QJ25-CENT","email":"ana@example.com"}'
# 200 {"folio":"SLK-5KMC-QJ25-CENT","status":"PENDING_PAYMENT", ... "buyer":{"name":"An*** P.","email":"a***@example.com"}}
```

A wrong email and an unknown folio return the same 404, so the endpoint cannot be used to discover folios:

```text
{"type":"about:blank","title":"Not Found","status":404,"code":"PURCHASE_NOT_FOUND","requestId":"...",
 "detail":"The purchase was not found."}
```

Other errors to try: omit `Idempotency-Key` (400 `IDEMPOTENCY_KEY_REQUIRED`), buy 3 seats of the 2-seat trip
`00000000-0000-4000-8000-000000000102` (409 `INSUFFICIENT_CAPACITY`), buy on the cancelled trip `...0105` or the
cutoff trip `...0107` (409 `TRIP_NOT_ON_SALE`).

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>React SPA"] -->|"HTTP :3000"| Nginx["nginx<br/>static files + /api proxy"]
    Nginx -->|"/api/ -> :3001"| Api["NestJS API"]
    Api -->|"raw SQL, transactions"| Db[("PostgreSQL 17")]
    Api -->|"PaymentGateway port"| Mock["MockPaymentGateway<br/>(sandbox tokens)"]
```

Everything is same-origin: nginx serves the build and forwards `/api/` to the API, so CORS is disabled. In
development the Vite dev server plays the role of nginx.

### Repository layout

| Path                             | Contents                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/api/src/trips/`            | Trip search, detail and availability (controller, service, repository, DTOs, entities)          |
| `apps/api/src/purchases/`        | Web and POS purchases, idempotency, lookup, pricing, inventory, expiry job, finalization sweep  |
| `apps/api/src/payments/`         | `PaymentGateway` port and the mock implementation                                               |
| `apps/api/src/auth/`             | POS API key guard and the cashier repository                                                    |
| `apps/api/src/common/`           | `DomainError`, problem+json filter, request id, structured log events, code generator           |
| `apps/api/src/config/`           | Environment validation (fail fast at startup)                                                   |
| `apps/api/src/database/`         | Handwritten SQL migrations, the development seed and their runners                              |
| `apps/api/src/health/`           | `GET /api/health`                                                                               |
| `apps/api/test/`                 | End-to-end suites and their helpers                                                             |
| `apps/web/src/`                  | React client: `pages/`, `components/`, `checkout/`, `pos/`, `hooks/`, `api/`, `lib/`, `styles/` |
| `apps/web/nginx.conf`            | nginx: SPA fallback, `/api/` proxy, security headers                                            |
| `docs/`                          | `decisions.md` (architecture decision records) and `hardening-checklist.md` (audit evidence)    |
| `docker-compose.yml`, `.dev.yml` | Full stack; development override that publishes PostgreSQL on `127.0.0.1:5432`                  |
| `docker/postgres/init/`          | Creates the `seatlock_test` database next to `seatlock`                                         |
| `.github/workflows/ci.yml`       | Continuous integration                                                                          |

### Layering rules

| Layer      | Does                                                                   | Never                                        |
| ---------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| Controller | HTTP only: decorators, DTOs, one service call                          | Business logic, TypeORM                      |
| Service    | Business rules; opens transactions and passes the `EntityManager` down | Throw `HttpException` (throws `DomainError`) |
| Repository | All SQL, as typed raw SQL; every value is a bound `$n` parameter       | Return untyped rows                          |

The code is adapter-agnostic: no `@Res()` and no Express types. See [ADR-001](docs/decisions.md#adr-001-keep-nodeadapter-as-the-http-adapter)
and [ADR-012](docs/decisions.md#adr-012-repositories-use-typed-raw-sql).

### Stack

| Piece        | Choice                                                                           |
| ------------ | -------------------------------------------------------------------------------- |
| Runtime      | Node 26.14.0, TypeScript 6.0.3, ESM                                              |
| API          | NestJS 12.6.3 with `NodeAdapter`, built with SWC                                 |
| Data         | PostgreSQL 17, TypeORM 1.1.4 over `pg` 8.23.1 (raw SQL, no `synchronize`)        |
| Validation   | `class-validator` 0.15.1 and `class-transformer` 0.5.1; env validated at startup |
| HTTP hygiene | `helmet` 8.3.0, `@nestjs/throttler` 6.8.0, 16 kB JSON body limit                 |
| Web          | React 19.3.1, React Router 8.5.3, Vite 8.4.1; no UI library                      |
| Tests        | Vitest 5.1.2 (with `unplugin-swc` for the API) and `supertest`                   |
| Tooling      | pnpm 12.26.0 workspaces, ESLint 10 (flat config), Prettier 3, commitlint         |

## Data model

Money is stored as integer cents plus a currency code. Times are `timestamptz` (UTC). Primary keys are `uuid`.
Foreign keys use `ON DELETE RESTRICT`. The schema comes from one handwritten migration
(`apps/api/src/database/migrations/`).

```mermaid
erDiagram
    trips ||--o{ ticket_tiers : "has"
    trips ||--o{ purchases : "is booked in"
    cashiers |o--o{ purchases : "sells (POS)"
    purchases ||--|{ purchase_items : "contains"
    ticket_tiers ||--o{ purchase_items : "is bought as"
    purchase_items ||--o{ tickets : "issues"

    trips {
        uuid id PK
        varchar origin
        varchar destination
        timestamptz departure_at
        trip_status status "SCHEDULED or CANCELLED"
        timestamptz created_at
    }
    ticket_tiers {
        uuid id PK
        uuid trip_id FK
        varchar code "unique per trip"
        varchar name
        integer price_cents
        char currency
        integer capacity
        integer reserved_count
        integer sold_count
    }
    cashiers {
        uuid id PK
        varchar name
        char api_key_hash UK "SHA-256"
        boolean active
        timestamptz created_at
    }
    purchases {
        uuid id PK
        varchar folio UK
        uuid trip_id FK
        sales_channel channel "WEB or POS"
        uuid cashier_id FK "null for WEB"
        varchar buyer_name
        varchar buyer_email
        purchase_status status
        integer total_cents
        char currency
        varchar idempotency_scope
        varchar idempotency_key
        char request_hash
        payment_result payment_result "null until charged"
        varchar payment_reference
        boolean refund_required
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
        timestamptz confirmed_at
    }
    purchase_items {
        uuid id PK
        uuid purchase_id FK
        uuid tier_id FK
        integer quantity
        integer unit_price_cents "frozen at purchase time"
        integer subtotal_cents
    }
    tickets {
        uuid id PK
        uuid purchase_item_id FK
        varchar code UK
        timestamptz issued_at
    }
```

Enums: `trip_status` (`SCHEDULED`, `CANCELLED`), `sales_channel` (`WEB`, `POS`), `purchase_status`
(`PENDING_PAYMENT`, `CONFIRMED`, `PAYMENT_FAILED`, `EXPIRED`) and `payment_result` (`SUCCEEDED`, `DECLINED`,
`UNKNOWN`). One purchase belongs to one trip and may hold several tiers.

The constraints that carry the guarantees:

| Constraint                                                       | Rule                                                | Why                                       |
| ---------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------- |
| `ticket_tiers_capacity_check`                                    | `reserved_count + sold_count <= capacity`           | Overselling is impossible even with a bug |
| `ticket_tiers_counts_check`                                      | `reserved_count >= 0 AND sold_count >= 0`           | Counters cannot go negative               |
| `purchases_idempotency_scope_key_key`                            | `UNIQUE (idempotency_scope, idempotency_key)`       | One purchase per key; the replay anchor   |
| `purchases_folio_key`, `tickets_code_key`                        | `UNIQUE` folio and ticket code                      | Codes are globally unique                 |
| `purchases_confirmed_at_check`                                   | `status <> 'CONFIRMED' OR confirmed_at IS NOT NULL` | A confirmed purchase has a timestamp      |
| `purchases_web_buyer_email_check`, `purchases_pos_cashier_check` | WEB needs an email; POS needs a cashier             | Channel rules at the database level       |
| `purchase_items_subtotal_check`                                  | `subtotal_cents = quantity * unit_price_cents`      | Totals cannot drift                       |
| `purchases_pending_expires_at_idx` (partial index)               | `(expires_at) WHERE status = 'PENDING_PAYMENT'`     | Cheap scan for stale reservations         |

Business limits (tickets and items per purchase) are not in the schema; they are configuration, so changing them
needs no migration.

## How a purchase works

PostgreSQL decides who gets the seats. Availability shown to users is informational; the real check is the
conditional `UPDATE` in Transaction A. **No database transaction is open while the payment provider is called.**

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant D as PostgreSQL
    participant G as Payment gateway

    C->>A: POST /purchases (Idempotency-Key)
    rect rgb(235, 240, 250)
    Note over A,D: Transaction A (READ COMMITTED)
    A->>D: read the trip, INSERT purchase PENDING_PAYMENT ON CONFLICT DO NOTHING
    A->>D: UPDATE ticket_tiers SET reserved_count += q WHERE available >= q (tiers by id)
    A->>D: INSERT items with frozen prices, set total
    end
    alt key already existed
        A-->>C: replay, 409 in use or 422 reused
    else not enough seats
        A-->>C: 409 INSUFFICIENT_CAPACITY (rolled back)
    else reserved
        A->>G: charge (timeout PAYMENT_TIMEOUT_MS), no transaction open
        G-->>A: SUCCEEDED, DECLINED or UNKNOWN
        rect rgb(235, 250, 240)
        Note over A,D: Transaction B
        alt SUCCEEDED
            A->>D: CONFIRMED, reserved to sold, issue tickets
            A-->>C: 201 with tickets
        else DECLINED
            A->>D: PAYMENT_FAILED, release seats
            A-->>C: 402 PAYMENT_DECLINED
        else UNKNOWN or timeout
            A->>D: record payment_result UNKNOWN, keep the hold
            A-->>C: 202 PENDING_PAYMENT
        end
        Note over A,D: if Transaction B fails after SUCCEEDED, the charge is recorded<br/>(payment_result SUCCEEDED), the hold is kept, the answer is 202<br/>and the finalization sweep confirms the purchase later
        end
    end
```

Why this is safe:

- **Conditional update.** `UPDATE ticket_tiers SET reserved_count = reserved_count + $q WHERE id = $tier AND capacity - sold_count - reserved_count >= $q`
  either reserves the seats or touches zero rows. Two buyers can never both take the last seat.
- **Constraint as a backstop.** If the application ever tried to exceed capacity, `ticket_tiers_capacity_check`
  fails the statement (mapped to `INSUFFICIENT_CAPACITY`).
- **Lock order.** Tiers are always updated in ascending id order, in purchases and in expiry, so multi-tier
  purchases never deadlock.
- **Unknown is not failed.** A gateway timeout or error is `UNKNOWN`: the seats stay held and the purchase stays
  `PENDING_PAYMENT` instead of being released while a charge may still land.
- **A paid purchase is never lost.** If Transaction B fails after the gateway took the money, the charge is recorded
  with one separate statement, the seats stay reserved and the answer is 202. The finalization sweep then confirms the
  purchase and issues its tickets, even past `expires_at`, and the expiry never expires it
  ([ADR-021](docs/decisions.md#adr-021-charge-reconciliation)).
- **Settlement is guarded.** Transaction B updates the purchase only `WHERE status = 'PENDING_PAYMENT'`, so a
  purchase that expired meanwhile is never confirmed over released seats.
- **Folio collisions.** The purchase `INSERT` runs inside a `SAVEPOINT`; on a folio collision it rolls back to the
  savepoint, draws a new folio and retries up to 3 times.

### Idempotency resolution

`Idempotency-Key` is required, must be a UUID, and is scoped to the seller: `web` for the web channel and `pos:<cashierId>` for each cashier. The request hash is a SHA-256
of the canonical request (trip, items sorted by tier code, normalised buyer, payment token). When the insert finds
an existing row for the key:

| Stored purchase                           | Response                                                    |
| ----------------------------------------- | ----------------------------------------------------------- |
| Different request hash                    | 422 `IDEMPOTENCY_KEY_REUSED`                                |
| `PENDING_PAYMENT`, no payment result yet  | 409 `IDEMPOTENCY_KEY_IN_USE` with `Retry-After: 1`          |
| `CONFIRMED`                               | 201 with `Idempotent-Replayed: true`                        |
| `PENDING_PAYMENT` with result `UNKNOWN`   | 202 with `Idempotent-Replayed: true`                        |
| `PENDING_PAYMENT` with result `SUCCEEDED` | 202 with `Idempotent-Replayed: true` (finalization pending) |
| `PAYMENT_FAILED`                          | 402 `PAYMENT_DECLINED` with `Idempotent-Replayed: true`     |
| `EXPIRED`                                 | 409 `PURCHASE_EXPIRED` with `Idempotent-Replayed: true`     |

### Reservation expiry

Each reservation has `expires_at = now() + RESERVATION_TTL_SECONDS`. `ReservationExpiryService.expireStale(now)`
locks up to 100 stale `PENDING_PAYMENT` purchases (`FOR UPDATE SKIP LOCKED`), marks them `EXPIRED` and releases
their seats once per tier. Overlapping runs skip each other's rows, so seats are never released twice. If a charge
succeeds after its reservation expired, the purchase answers 409 `PURCHASE_EXPIRED` and is flagged
`refund_required = true` for a later refund (see [Limitations](#known-limitations-and-risks)).

`expireStale` never expires a purchase whose charge succeeded (`payment_result = 'SUCCEEDED'`): the customer paid, so
that purchase is finalized instead (see [Charge finalization](#charge-finalization)).

`ReservationExpiryJob` runs the finalization sweep and then `expireStale` every 60 seconds, so held seats (including
`UNKNOWN` payments) come back within about a minute of `expires_at`. While a run returns a full batch of 100 it runs again, up to 10 times per tick,
so a backlog drains without monopolizing the process. Ticks never overlap within a process, and a failed run is
logged (`reservation.expiry_failed`, error type only) without stopping the timer. The timer exists only when
`JOBS_ENABLED=true`; with `false` nothing calls `expireStale` ([ADR-020](docs/decisions.md#adr-020-expiry-job-and-small-hardening-fixes)).

### Charge finalization

If Transaction B fails after a successful charge (a database error, a deadlock, a ticket-issue failure), the API
records the charge (`payment_result = 'SUCCEEDED'` and the gateway reference) with one separate statement, logs
`purchase.confirmation_deferred` and answers 202, as for a slow payment. The seats stay reserved and the same
`Idempotency-Key` replays the 202. `ChargeFinalizationService.finalizeCharged()` runs first in every job tick and
confirms each such purchase with the same step as the request path (`CONFIRMED`, reserved to sold, tickets issued),
whatever its `expires_at`, in one short transaction per purchase. A purchase that fails to finalize is logged
(`purchase.finalization_failed`) and the sweep moves on. Only if even the recording statement fails does the customer see a
500; then `purchase.charge_unrecorded` is logged and the charge must be reconciled by hand with the gateway, using the
stable key `purchase:<id>` ([ADR-021](docs/decisions.md#adr-021-charge-reconciliation)).

## Inventory invariant

Per tier, the counters must equal what the purchases say:

- `reserved_count` = quantity in `PENDING_PAYMENT` purchases
- `sold_count` = quantity in `CONFIRMED` purchases

This query returns **no rows** when the data is healthy and one row per broken tier otherwise:

```sql
SELECT t.id AS tier_id,
       t.reserved_count,
       COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'PENDING_PAYMENT'), 0)::int AS expected_reserved,
       t.sold_count,
       COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'CONFIRMED'), 0)::int AS expected_sold
FROM ticket_tiers t
LEFT JOIN purchase_items pi ON pi.tier_id = t.id
LEFT JOIN purchases p ON p.id = pi.purchase_id
GROUP BY t.id
HAVING t.reserved_count <> COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'PENDING_PAYMENT'), 0)
    OR t.sold_count <> COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'CONFIRMED'), 0);
```

Run it against the Docker stack:

```bash
docker compose exec -T db psql -U seatlock -d seatlock <<'SQL'
-- paste the query above here
SQL
```

Or open `docker compose exec db psql -U seatlock -d seatlock` and paste it there.

A healthy database prints `(0 rows)`. The end-to-end suites run the same query after every suite
(`apps/api/test/helpers/assert-inventory-invariant.ts`).

## API reference

Base path `/api`. Interactive documentation (Swagger) exists only outside production.

| Method and path               | Purpose                                       | Success  | Errors                                 |
| ----------------------------- | --------------------------------------------- | -------- | -------------------------------------- |
| `GET /health`                 | Liveness and database check                   | 200      | 503 `SERVICE_UNAVAILABLE`              |
| `GET /trips`                  | Search trips, paginated                       | 200      | 400                                    |
| `GET /trips/:id`              | Trip, `salesOpen` and tiers with availability | 200      | 400, 404                               |
| `GET /trips/:id/availability` | Seats left per tier                           | 200      | 400, 404                               |
| `POST /purchases`             | Buy tickets (web channel)                     | 201, 202 | 400, 402, 404, 409, 422, 429           |
| `POST /purchases/lookup`      | Find a purchase by folio and buyer email      | 200      | 400, 404, 429                          |
| `POST /pos/purchases`         | Sell tickets at the point of sale             | 201, 202 | 400, 401, 402, 403, 404, 409, 422, 429 |
| `GET /pos/purchases/:folio`   | Read back one of the cashier's own sales      | 200      | 400, 401, 403, 404                     |

**`GET /trips` query.** `origin` and `destination` (exact, case-insensitive), `date` (`YYYY-MM-DD`, a local day in
`BUSINESS_TIMEZONE`), `page` (default 1, max 1000) and `limit` (default 20, max 50). Without `date`, only future departures are
listed. Results are ordered by departure time. Each item has `id`, `origin`, `destination`, `departureAt`, `status`,
`minPriceCents`, `currency` and `availableTotal`; the page has `page`, `limit` and `total`. Cancelled trips are listed
with `status: "CANCELLED"`.

**`POST /purchases` request.** Header `Idempotency-Key: <uuid>`. Body:

```json
{
  "tripId": "<uuid v4>",
  "items": [{ "tierCode": "GENERAL", "quantity": 2 }],
  "buyer": { "name": "Ana Perez", "email": "ana@example.com" },
  "payment": { "token": "tok_success" }
}
```

Prices, totals and the channel are never accepted from the client. Unknown properties are rejected (400). A tier
code may appear once; the number of items and the total quantity are bounded by configuration.

**POS endpoints.** Both need the header `X-POS-Key: <cashier key>`: missing is 401 `POS_KEY_REQUIRED`, unknown is 401
`POS_KEY_INVALID`, a deactivated cashier is 403 `CASHIER_INACTIVE`. `POST /pos/purchases` takes the same body and
`Idempotency-Key` as `POST /purchases`, except that `buyer` is optional (an anonymous counter sale). The channel and
the cashier come from the key, never from the body, and the idempotency scope is per cashier, so two cashiers (or the
web) can reuse the same key without colliding. It answers 201 or 202 with `Location: /api/pos/purchases/{folio}`
(also on an idempotent replay); the status codes otherwise match the web endpoint. `GET /pos/purchases/:folio` returns
the purchase only if it is a POS sale made by the calling cashier; a web purchase, another cashier's sale and an
unknown folio are the same 404 `PURCHASE_NOT_FOUND`, and a malformed folio is 400. The web lookup never returns a POS
purchase.

**Purchase representation** (201, 202, lookup and POS): `folio`, `status`, `channel`, `trip`, `items`, `totalCents`,
`currency`, `buyer`, `createdAt`, `confirmedAt`, `expiresAt`, and `tickets` only when `CONFIRMED`. On the web
channel `buyer` is masked; on POS it is shown as stored (or `null` for an anonymous sale) and the purchase also
carries `cashier: { id, name }`.

**Headers.** `Idempotent-Replayed: true` marks a replay. `Retry-After` accompanies `IDEMPOTENCY_KEY_IN_USE`.
`X-Request-Id` is honoured when it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generated; it is returned in every
response and in every error body. `X-RateLimit-*` headers report the throttle state.

**Rate limits** (per client IP, per minute): 100 for the whole API, 20 for `POST /purchases` and
`POST /pos/purchases`, 10 for `POST /purchases/lookup`. Exceeding them answers 429 `RATE_LIMITED`.

### Errors

Errors use `application/problem+json` (RFC 9457). `code` is stable and is what clients should switch on:

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "code": "INSUFFICIENT_CAPACITY",
  "requestId": "025f77fc-6799-47e0-83c0-9aa3b257c596",
  "detail": "Not enough seats left in tier GENERAL."
}
```

| `code`                                | HTTP | When                                                                                           |
| ------------------------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`                    | 400  | Invalid input or malformed JSON; adds `errors: [{ field, messages }]` for field errors         |
| `REQUEST_REJECTED`                    | 4xx  | Any other framework 4xx (405, 414, 415...), keeping its own status                             |
| `IDEMPOTENCY_KEY_REQUIRED`            | 400  | Missing `Idempotency-Key` (a malformed one is `VALIDATION_ERROR`)                              |
| `POS_KEY_REQUIRED`, `POS_KEY_INVALID` | 401  | Missing or unknown `X-POS-Key`                                                                 |
| `PAYMENT_DECLINED`                    | 402  | Declined; adds `folio` and `purchaseStatus`                                                    |
| `CASHIER_INACTIVE`                    | 403  | The key belongs to a deactivated cashier                                                       |
| `TRIP_NOT_FOUND`, `TIER_NOT_FOUND`    | 404  | Unknown trip, or a tier code the trip does not have                                            |
| `PURCHASE_NOT_FOUND`                  | 404  | Unknown folio or wrong email; on POS also a web or another cashier's sale (identical response) |
| `NOT_FOUND`                           | 404  | No route matches                                                                               |
| `TRIP_NOT_ON_SALE`                    | 409  | Cancelled trip, or inside the sales cutoff                                                     |
| `INSUFFICIENT_CAPACITY`               | 409  | Not enough seats in a tier                                                                     |
| `IDEMPOTENCY_KEY_IN_USE`              | 409  | Same key still being processed; retry after 1 second                                           |
| `PURCHASE_EXPIRED`                    | 409  | The reservation expired before the payment was confirmed                                       |
| `CONFLICT`                            | 409  | Any other unique violation                                                                     |
| `PAYLOAD_TOO_LARGE`                   | 413  | JSON body over 16 kB                                                                           |
| `IDEMPOTENCY_KEY_REUSED`              | 422  | Same key with a different request                                                              |
| `RATE_LIMITED`                        | 429  | Too many requests                                                                              |
| `INTERNAL_ERROR`                      | 500  | Unexpected failure; no message, stack or SQL is exposed                                        |
| `SERVICE_UNAVAILABLE`                 | 503  | `GET /health` when the database does not answer                                                |

## Configuration

The API validates its environment once at startup and refuses to start on a missing or invalid value. Defaults
below apply when a variable is omitted; the compose file passes the same defaults.

| Variable                   | Default               | Meaning                                                                                          |
| -------------------------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                 | `development`         | `development`, `production` or `test`; production disables Swagger                               |
| `PORT`                     | `3001`                | API port                                                                                         |
| `DB_HOST`                  | required              | PostgreSQL host                                                                                  |
| `DB_PORT`                  | `5432`                | PostgreSQL port                                                                                  |
| `DB_USER`                  | required              | PostgreSQL user (compose default `seatlock`)                                                     |
| `DB_PASSWORD`              | required              | PostgreSQL password (compose default is a local-only value)                                      |
| `DB_NAME`                  | required              | Database name (compose default `seatlock`)                                                       |
| `DB_POOL_MAX`              | `20`                  | Connection pool size                                                                             |
| `RESERVATION_TTL_SECONDS`  | `600`                 | How long unpaid seats are held                                                                   |
| `SALES_CUTOFF_MINUTES`     | `30`                  | Sales close this long before departure                                                           |
| `MAX_TICKETS_PER_PURCHASE` | `10`                  | Total quantity limit per purchase                                                                |
| `MAX_ITEMS_PER_PURCHASE`   | `5`                   | Number of distinct tiers per purchase                                                            |
| `PAYMENT_TIMEOUT_MS`       | `5000`                | Gateway call timeout; a timeout becomes `UNKNOWN`                                                |
| `DEFAULT_CURRENCY`         | `MXN`                 | Currency stamped on new purchases                                                                |
| `JOBS_ENABLED`             | `true`                | Runs the reservation expiry job every minute; `false` disables the timer                         |
| `THROTTLE_ENABLED`         | `true`                | Set `false` to disable rate limiting (the test suites do)                                        |
| `BUSINESS_TIMEZONE`        | `America/Mexico_City` | IANA name of the `date` filter's time zone; UTC offsets such as `+05:00` are rejected at startup |
| `ALLOW_MOCK_PAYMENTS`      | `false`               | The only gateway is simulated: with `NODE_ENV=production` the API refuses to start unless `true` |
| `SEED_DEVELOPMENT_DATA`    | `false`               | The seed script does nothing unless `true`; it warns when run with `NODE_ENV=production`         |
| `SEED_POS_API_KEY`         | optional              | Used only by the seed, for the development cashier; at least 16 characters                       |

Development-only values: the database password and `SEED_POS_API_KEY` defaults in `docker-compose.yml` and
`.env.example`, and the compose defaults `ALLOW_MOCK_PAYMENTS=true` and `SEED_DEVELOPMENT_DATA=true`. Do not reuse them
anywhere real.

## Decisions

Full text in [`docs/decisions.md`](docs/decisions.md).

| ADR                                                                                              | Outcome                                                                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| [001](docs/decisions.md#adr-001-keep-nodeadapter-as-the-http-adapter)                            | Keep `NodeAdapter`; only `main.ts` and the test helper know the adapter                           |
| [002](docs/decisions.md#adr-002-pnpm-12-build-script-and-release-age-policy)                     | Explicit allow/deny list for dependency build scripts                                             |
| [003](docs/decisions.md#adr-003-environment-validation-defaults)                                 | DB settings are required; everything else has a safe default                                      |
| [004](docs/decisions.md#adr-004-health-endpoint-answers-503-through-serviceunavailableexception) | Health 503 through an exception (superseded by 009: now a `SERVICE_UNAVAILABLE` problem)          |
| [005](docs/decisions.md#adr-005-claudemd-is-excluded-from-prettier)                              | The hand-maintained project guide is excluded from Prettier                                       |
| [006](docs/decisions.md#adr-006-docker-images-and-the-api-deploy-output)                         | Multi-stage images; the API runtime holds only `dist` and production dependencies                 |
| [007](docs/decisions.md#adr-007-initial-schema-conventions)                                      | Named constraints, explicit `updated_at` writes, no triggers                                      |
| [008](docs/decisions.md#adr-008-development-seed)                                                | Idempotent seed with fixed ids and relative dates                                                 |
| [009](docs/decisions.md#adr-009-error-contract-details-problemjson)                              | `type` is `about:blank`; extra non-business codes; no internals in errors                         |
| [010](docs/decisions.md#adr-010-trip-search-details)                                             | Local-day window in SQL, stable ordering, two queries per search                                  |
| [011](docs/decisions.md#adr-011-trip-detail-and-availability)                                    | Tiers cheapest first; `salesOpen` is a pure function                                              |
| [012](docs/decisions.md#adr-012-repositories-use-typed-raw-sql)                                  | One repository style: typed raw SQL                                                               |
| [013](docs/decisions.md#adr-013-payment-port-purchase-codes-and-request-hash)                    | Payment port; Crockford codes; canonical request hash                                             |
| [014](docs/decisions.md#adr-014-web-purchase-flow-decisions)                                     | One database clock; status via web `Response`; masked buyer; `purchaseStatus`                     |
| [015](docs/decisions.md#adr-015-purchase-lookup-and-reservation-expiry)                          | Identical 404 on lookup; batched, deadlock-free expiry                                            |
| [016](docs/decisions.md#adr-016-web-frontend-decisions)                                          | Sandbox payment choice; key per attempt; 5 s polling; no PII persistence                          |
| [017](docs/decisions.md#adr-017-web-redesign)                                                    | Design tokens, CSP-safe styling, accessibility kept                                               |
| [018](docs/decisions.md#adr-018-point-of-sale-channel)                                           | One purchase flow per seller; per-cashier keys; cashier reads only their own sales                |
| [019](docs/decisions.md#adr-019-cashier-screen)                                                  | Key in memory only; verified through a folio that cannot exist; `Location` polled                 |
| [020](docs/decisions.md#adr-020-expiry-job-and-small-hardening-fixes)                            | Expiry job (60 s, bounded loop, no overlap, `JOBS_ENABLED`); page cap; zone check; nginx 413 JSON |
| [021](docs/decisions.md#adr-021-charge-reconciliation)                                           | Deferred confirmation after a charge (202), finalization sweep, expiry skips paid purchases       |
| [022](docs/decisions.md#adr-022-lost-acknowledgement-iana-time-zones-and-production-gating)      | Lost acknowledgement reload, IANA-only time zones, mock gateway and seed gates                    |

## Assumptions and edge cases

| Case                                                  | Behaviour                                                                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Date filter                                           | `date` is a local day in `BUSINESS_TIMEZONE` (default `America/Mexico_City`), not a UTC day                                     |
| Sales cutoff                                          | Sales close `SALES_CUTOFF_MINUTES` before departure; exactly at the cutoff is already closed (409)                              |
| Cancelled trip                                        | Listed with `status: "CANCELLED"`; purchases answer 409 `TRIP_NOT_ON_SALE`                                                      |
| Sold out                                              | 409 `INSUFFICIENT_CAPACITY`; the whole purchase rolls back, no partial reservation                                              |
| Too many tickets or items                             | 400 `VALIDATION_ERROR` against `MAX_TICKETS_PER_PURCHASE` and `MAX_ITEMS_PER_PURCHASE`                                          |
| Repeated tier code in `items`                         | 400 before hashing, so one canonical request maps to one hash                                                                   |
| Same key, same request                                | Replay of the stored result with `Idempotent-Replayed: true`; no second charge                                                  |
| Same key, different request                           | 422 `IDEMPOTENCY_KEY_REUSED`                                                                                                    |
| Same key while the first is in flight                 | 409 `IDEMPOTENCY_KEY_IN_USE` with `Retry-After: 1`                                                                              |
| Slow or failed gateway call                           | Treated as `UNKNOWN`, never as failed: 202, seats held until `expires_at`; the web client checks every 5 s for up to 30 s       |
| Declined payment                                      | 402, seats released immediately                                                                                                 |
| Payment succeeds after the hold expired               | 409 `PURCHASE_EXPIRED`; purchase gets `refund_required = true` and a `purchase.refund_required` warning log                     |
| Transaction B fails after the charge                  | 202 and the seats stay reserved; the sweep confirms the purchase later, even after `expires_at` (`purchase.finalized`)          |
| Transaction B commits but its acknowledgement is lost | The purchase is reloaded: `CONFIRMED` answers 201 with the tickets, no refund flag; `EXPIRED` keeps the 409 and the refund flag |
| Lookup anti-enumeration                               | Unknown folio and wrong email produce the same 404 body (only `requestId` differs)                                              |
| Buyer privacy                                         | The web channel returns the buyer masked (`An*** P.`, `a***@example.com`); the clear value is stored                            |
| POS buyer                                             | Optional; shown unmasked to the cashier who made the sale, `null` for an anonymous one                                          |
| POS read access                                       | A cashier reads only their own POS sales; any other folio is the same 404                                                       |
| POS idempotency                                       | Keys are scoped per cashier (`pos:<cashierId>`) and separate from the web scope                                                 |
| Folio or ticket code collision                        | Folio: savepoint, new folio, up to 3 attempts. Ticket code: `ON CONFLICT DO NOTHING`, redraw up to 3 times                      |
| Folio and code format                                 | Folio `SLK-XXXX-XXXX-XXXX`, ticket code 16 characters; Crockford Base32 from `crypto.randomInt`, never sequential               |
| Request id                                            | Honoured from `X-Request-Id` when valid, otherwise generated; present in responses, errors and logs                             |
| Malformed `Idempotency-Key`                           | 400 `VALIDATION_ERROR` (missing: 400 `IDEMPOTENCY_KEY_REQUIRED`)                                                                |
| Web purchase needs an email                           | Enforced by validation and by `purchases_web_buyer_email_check`                                                                 |

## Testing

| Suite      | Command         | Scope                                                                                                           |
| ---------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| API unit   | `pnpm test`     | Pricing, code generator, request hash, date window, sales cutoff, masking, mock gateway, filter, env validation |
| Web unit   | `pnpm test`     | API client, cart and idempotency state, polling policy, formatting, error copy (pure modules, no DOM)           |
| End-to-end | `pnpm test:e2e` | The API over HTTP against real PostgreSQL (`seatlock_test`), migrations rebuilt from scratch on every run       |

The end-to-end suites include the cases that protect the guarantees: 20 simultaneous purchases of one seat against a
capacity of 10 (exactly 10 succeed, 10 get 409, no overselling), multi-tier purchases in crossed order without
deadlocks, same-key races that produce a single charge, folio collisions, each payment branch, expiry, lookup and
throttling. Every suite ends by asserting the [inventory invariant](#inventory-invariant).

Last run: `pnpm test` ran 427 tests (186 API in 24 files, 241 web in 19 files) in about 6 seconds; `pnpm test:e2e`
ran 226 tests in 19 files in about 35 seconds against a local PostgreSQL (`pnpm db:up` first). Expect 25 to 40 seconds
for the end-to-end suites, depending on the machine.

CI (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `main`. Jobs: `commitlint` (pull
requests only), `format`, `lint`, `typecheck`, `test` and `test-e2e` (against a `postgres:17-alpine` service).

## Security and privacy

| Topic          | Measure                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| Logs           | Structured JSON with fixed event names; never a full email, a payment body or a secret                       |
| Errors         | No stack, SQL or internal message ever reaches a response; every error carries a `requestId` to find the log |
| HTTP hardening | `helmet` on the API; CSP, `X-Frame-Options` and related headers from nginx on the static site                |
| Input          | Whitelisted DTOs (unknown properties rejected), length limits on every string, 16 kB JSON body limit         |
| Pricing        | Prices, totals, channel and cashier always come from the server, never from the request                      |
| POS access     | `X-POS-Key` is stored as a SHA-256 digest and never logged or echoed; a cashier reads only their own sales   |
| Rate limiting  | Per client IP; nginx overwrites `X-Forwarded-For` with the real peer address                                 |
| Buyer data     | Masked in responses; the web client never stores the email in a URL, `localStorage` or `sessionStorage`      |
| Cashier key    | The `/pos` screen keeps it in memory only, sends it in the `X-POS-Key` header and never shows or logs it     |
| Secrets        | None committed; `.env` is git-ignored and `.env.example` holds local-only values                             |
| SQL            | Every value is a bound parameter; only constant, allow-listed fragments are ever interpolated                |

Every item of the architecture and Docker checklists in `CLAUDE.md` was audited with evidence (commands, outputs and
file references) in [`docs/hardening-checklist.md`](docs/hardening-checklist.md).

## Known limitations and risks

Read this before deploying anywhere beyond a local machine.

| Risk                                                                                          | Consequence                                                                                                                                                                                               | Next step                                                           |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Transaction B fails after a successful charge **and** recording the charge fails too          | Rare: the customer is charged, the answer is a 500 and the purchase looks unpaid until it expires; only a log tells (`purchase.charge_unrecorded`)                                                        | Reconcile with the gateway using the stable key `purchase:<id>`     |
| `refund_required` has no consumer                                                             | A charge that lands after expiry is flagged but nobody refunds it                                                                                                                                         | Refund and reconciliation process                                   |
| The only payment gateway is the mock, and any unknown token is declined                       | Production refuses to start without `ALLOW_MOCK_PAYMENTS=true`, but with it the API takes simulated payments: no real money can move                                                                      | Implement a real `PaymentGateway` (the port is ready)               |
| The compose `migrate` service seeds demo data (a cashier with a known default key) by default | Only `SEED_DEVELOPMENT_DATA=true` seeds, and the compose file sets it for the local demo; a deployment that keeps that default ships demo trips and a known key (the run warns)                           | Set `SEED_DEVELOPMENT_DATA=false` and provision real cashiers       |
| POS keys are a single SHA-256 digest of a high-entropy key, not a slow hash                   | Safe only while keys are long and random; a short or guessable key could be recovered from a database leak                                                                                                | Generate keys server-side, or move to a keyed or slow hash          |
| The POS purchase throttle (20 per minute) is keyed by client IP                               | Cashiers sharing one NAT address share one budget, so a busy counter can be answered 429 while others are idle                                                                                            | Key the limit by cashier instead of by IP                           |
| A client that follows `Location` after a 202 cannot see a stuck `PENDING_PAYMENT` settle      | The expiry job settles an `UNKNOWN` one only after `expires_at` (10 minutes by default); a charged one is finalized within about a minute of the database recovering; the screens stop polling after 30 s | Keep the bounded polling; the folio lookup shows the final state    |
| Failed `X-POS-Key` attempts are limited only by the global 100 per minute per IP              | Online guessing is slowed, not locked out; there is no per-key backoff or alerting                                                                                                                        | Per-IP failure counters and alerts                                  |
| Seed dates are relative to the first run (`ON CONFLICT DO NOTHING`)                           | On an old volume the seeded trips eventually depart in the past                                                                                                                                           | `docker compose down -v` to refresh                                 |
| Tiers of one trip with different currencies                                                   | The schema allows it; a purchase across them fails with a 500                                                                                                                                             | Constrain currency per trip or support mixed currencies             |
| The API trusts `X-Forwarded-For` from loopback and private addresses                          | A client that can reach the API directly on a private network could spoof its IP for rate limiting                                                                                                        | Keep the API unpublished (as compose does) or narrow the trust list |
| nginx answers 502, 503 and 504 with its default HTML page                                     | Those upstream errors carry no problem+json body and none of the security headers                                                                                                                         | Add `error_page` handlers like the one for 413                      |
| On Docker Desktop or WSL, `$remote_addr` can be the bridge gateway                            | Every client would share one rate-limit key when the stack runs there                                                                                                                                     | Run behind a real reverse proxy that forwards the client address    |
| Lookup is protected by folio plus email only                                                  | The folio is high-entropy and lookups are limited to 10 per minute per IP, but there is no second factor                                                                                                  | One-time code or magic link                                         |
| No cancellation, refund or trip-change flow                                                   | Cancelling a trip does not touch purchases already made                                                                                                                                                   | Out of scope for this iteration                                     |
| The web client has no DOM tests                                                               | Focus and `aria-live` behaviour are checked by hand in the Docker stack                                                                                                                                   | Add component tests                                                 |

## Roadmap

Not implemented yet, in rough order. The items listed under Current status at the top are already built.

| Item                      | Notes                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Real payment provider     | Implement `PaymentGateway` (the port is ready) and drop `ALLOW_MOCK_PAYMENTS`                                                   |
| Refund and reconciliation | Process `refund_required` purchases; reconcile unknown payments and unrecorded charges with the provider                        |
| Per-cashier throttling    | Key the purchase limit by cashier instead of by IP; add per-IP failure counters for `X-POS-Key`                                 |
| Safer lookup              | One-time code or magic link instead of folio plus email                                                                         |
| Confirmation email        | Sent from a transactional outbox so a purchase and its notification cannot diverge                                              |
| UUIDv7 primary keys       | Native `uuidv7()` needs PostgreSQL 18; on 17, generate in the application. Replace `@IsUUID('4')` with a version-agnostic check |
| Proxy trust review        | Narrow the trusted proxy list for the deployment topology                                                                       |
| OpenAPI export            | Publish the Swagger document as a build artifact                                                                                |

## Contributing

- Engineering rules (architecture, formatting, logging, testing) live in [`CLAUDE.md`](CLAUDE.md); read it first.
- Work on a branch named `<type>/<short-description>` created from an up-to-date `main`; changes land through
  pull requests merged with a merge commit.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) with the 50/72 rule: header
  up to 50 characters, body lines up to 72, imperative lowercase description. Commitlint checks this in CI.
- Before pushing, run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`. CI
  requires all of them.
- Record architecture decisions in [`docs/decisions.md`](docs/decisions.md).
