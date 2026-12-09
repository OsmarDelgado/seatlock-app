# Hardening checklist

Evidence for the §8 (architecture and hardening) and §10 (Docker) checklists of `CLAUDE.md`. Static items were checked
with `rg`, ESLint and the test suites; dynamic items were run against the real compose stack (`docker compose up
--build -d`, throttling enabled, `NODE_ENV=production`). Paths are relative to the repository root.

## Checklist

| #   | Item                        | Result  | Evidence                                                                                                                                                                                                                               |
| --- | --------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Controllers are HTTP-only   | PASS    | `purchases`, `pos-purchases`, `trips`, `health` controllers import only Nest, DTOs, decorators and one service; no TypeORM, `DataSource` or SQL. The only mapping is DTO to command.                                                   |
| 2   | Transactions in services    | PASS    | `DataSource.transaction()` only in `purchases.service.ts` (3), `charge-finalization.service.ts`, `reservation-expiry.service.ts`; every transactional repository method takes a required `manager: EntityManager`.                     |
| 3   | SQL in repositories, typed  | PASS    | Every `manager.query`/`dataSource.query` result is assigned to a `*Row[]` type. `rg "as any\|eslint-disable\|@ts-ignore"` finds nothing; `pnpm lint` (`recommendedTypeChecked`) is clean.                                              |
| 4   | Flat constants and helpers  | PASS    | `git ls-files` shows no `constants/`, `helpers/`, `utils/` folder or `helpers.ts`/`utils.ts` in `src`. Colocated files: `purchases.constants.ts`, `trips.constants.ts`. (`apps/api/test/helpers/` is test support, outside `src`.)     |
| 5   | Errors and problem+json     | PASS    | `HttpException` only inside `common/problem-details.filter.ts`. Filter spec covers 23505 to 409, 23514 on `ticket_tiers_capacity_check` to 409 `INSUFFICIENT_CAPACITY`, other CHECK to 500; e2e asserts no `SELECT` or secret leaks.   |
| 6   | Adapter-agnostic            | PASS    | `rg "@Res\(\|@Req\(\|express"` over `apps/api/src` and `test` finds nothing; middleware and guard use `node:http` types.                                                                                                               |
| 7   | Forbidden list              | PASS    | `synchronize: false` only (`config/database.config.ts:25`); money is `integer` in the migration; no price, total, channel or cashier in any input DTO (e2e `validation` sends `priceCents` and gets 400); no `console` anywhere.       |
| 7b  | No value interpolation      | PASS    | Template literals in repositories interpolate only constants: the `SalesChannel` enum, the savepoint name, `SEARCH_FILTERS` and the allowlisted `criteria.order` (`trips.repository.ts:139`). All values are `$n` parameters.          |
| 8   | ValidationPipe and DTOs     | PASS    | `app.setup.ts:27-35` has the five exact options. Every string field has `@MaxLength` or an anchored `@Matches`; ids use `@IsUUID('4')`; `items`, `buyer`, `payment` use `@ValidateNested` + `@Type`. See the note on `items`.          |
| 9   | 16 kB JSON body limit       | PASS    | API: `JSON_BODY_LIMIT = '16kb'` (`app.setup.ts:10`); direct 20 kB request returned 413 problem+json. nginx: `client_max_body_size 16k` on `/api/`; through the stack 413 problem+json with `PAYLOAD_TOO_LARGE`.                        |
| 10  | Config fail-fast            | PASS    | `docker run -e DB_PORT=abc -e MAX_TICKETS_PER_PURCHASE=0 -e BUSINESS_TIMEZONE=Nowhere/Land seatlock-api:local` exits at startup with `Invalid environment configuration: ...` listing each field. `process.env` only in allowed files. |
| 11  | Structured logs, no PII     | PASS    | Every application log call uses a `LogEvent` constant. After a confirmed web sale, a declined POS sale and a bad POS key, `docker compose logs api` has 0 matches for the buyer email, name, payment tokens and POS keys.              |
| 12  | `X-Request-Id`              | PASS    | Valid `my-req.123` echoed in header and body; an id with spaces, or longer than 64 characters, is replaced by a UUID; problem+json `requestId` matches the header.                                                                     |
| 13  | POS API key                 | PASS    | `auth/cashier-key.ts` SHA-256 + `timingSafeEqual`; `pos-api-key.guard.ts` attaches the cashier; controllers take channel and cashier from the guard, never from the body.                                                              |
| 14  | Throttler                   | PASS    | 100/min global (`X-RateLimit-Limit: 100`); web and POS create: 20 allowed, 21st 429; lookup: 10 allowed, 11th 429, with a different spoofed `X-Forwarded-For` on each request. See the note on proxies.                                |
| 14b | `trustProxy` and nginx XFF  | PASS    | `main.ts:12` `trustProxy: ['loopback', 'uniquelocal']`; `nginx.conf` `proxy_set_header X-Forwarded-For $remote_addr` overwrites the client value. `THROTTLE_ENABLED=false` only in `test/helpers/test-env.ts`.                         |
| 15  | CORS disabled               | PASS    | Cross-origin `OPTIONS` preflight and a simple `Origin: https://evil.example` request carry no `Access-Control-*` header; no `enableCors` in the code.                                                                                  |
| 16  | Swagger only outside prod   | PASS    | `app.setup.ts:37-41`; in the production container `/api/docs` returns 404 through nginx and directly on the API.                                                                                                                       |
| 17  | helmet and security headers | PASS    | `app.use(helmet())`; API responses carry CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, COOP/CORP. nginx responses carry CSP `default-src 'self'`, nosniff, DENY, referrer and permissions policies.       |
| 18  | Compose topology            | PASS    | `docker compose config`: `migrate` waits for `db` `service_healthy`, `api` for `migrate` `service_completed_successfully`, `web` for `api` `service_healthy`. `docker port`: db and api publish nothing; web only `3000:8080`.         |
| 18b | Service details             | PASS    | `postgres:17-alpine`, volume, `pg_isready` healthcheck, init script creates `seatlock_test`; `migrate` reuses `seatlock-api:local` and runs migrations then the gated seed; api healthcheck is busybox `wget`; `NODE_ENV=production`.  |
| 19  | Defaults without `.env`     | PASS    | Every variable in `docker-compose.yml` uses `${VAR:-default}`; the stack above ran with no `.env`. README line 100: defaults are local use only.                                                                                       |
| 20  | Dev compose                 | PASS    | `docker-compose.dev.yml` publishes only `127.0.0.1:5432:5432`.                                                                                                                                                                         |
| 21  | Dockerfiles                 | PASS    | api and web are `base`, `deps`, `build`, `runtime`; `pnpm@12.26.0` equals `packageManager`; `pnpm install --frozen-lockfile` in `deps`; api runtime is `pnpm deploy --prod`. See image sizes in the findings.                          |
| 21b | Non-root and context        | PASS    | `id` in the api container: `uid=1000(node)`; web: `uid=101(nginx)` (`nginx-unprivileged`). Build context probe: no `.git`, `odd`, `node_modules` or `.env` (only `.env.example`). Runtime has no dev tooling, specs or `src`.          |
| 22  | nginx                       | PASS    | `try_files $uri $uri/ /index.html`; `proxy_pass http://api:3001/api/`; `server_tokens off` (`Server: nginx`, no version); CSP and the other headers also on the 413 answer (fixed in this task).                                       |
| 23  | CI                          | PARTIAL | Jobs `commitlint`, `format`, `lint`, `typecheck`, `test`, `test-e2e` with timeouts (5 to 15 min) and `permissions: contents: read`; no secrets (the service-container password is a throwaway). Actions use major tags, not SHAs.      |

## Findings

Fixed in this task:

- The nginx 413 answer lacked the CSP and `Permissions-Policy` headers and had no `X-Request-Id` header. Fixed in
  `apps/web/nginx.conf`.
- `.dockerignore` did not exclude `.agents` and `.claude`. No image copied them, but they were sent in the build
  context. Fixed.

Not fixed:

- Low: GitHub Actions are pinned to major tags (`actions/checkout@v7`, `pnpm/action-setup@v6`,
  `actions/setup-node@v7`). Pinning commit SHAs would resist tag moves; it needs Dependabot or Renovate to stay current.
- Low: nginx answers 502, 503 and 504 (API down) with its default HTML page, without the security headers. Handling
  them needs an `error_page` block per code; the API is behind a healthcheck, so it is rare.
- Low: Nest's own startup logs (`InstanceLoader`, `RouterExplorer`, `RoutesResolver`) are JSON but have no `event`.
  Application logs all have one. Restricting the logger levels or filtering by context would remove them.
- Low: `items` has no `@ArrayMaxSize`; the 16 kB body limit bounds it and the service enforces
  `MAX_ITEMS_PER_PURCHASE` before any SQL. A DTO bound would need the configured value, so it stays in the service.
- Low: `THROTTLE_ENABLED` is a plain environment variable, so an operator can turn throttling off in production. This
  is the documented configuration; the compose default is `true`.
- Info: `trustProxy` trusts every private range (`uniquelocal`). It is safe while the API is reachable only through
  nginx (no published port). If nginx moves outside the private network, narrow it to nginx's address. On Docker
  Desktop or WSL, `$remote_addr` may be the bridge gateway, so every client then shares one rate-limit key.
- Info: image sizes. `seatlock-api:local` 421 MB (the `node:26-alpine` base is 252 MB, the application layer 146 MB);
  `seatlock-web:local` 91.6 MB (`nginx-unprivileged:1.31-alpine` is 91.1 MB). Largest directories in the API
  `node_modules`: `typeorm` 30 MB, two copies of `es-toolkit` 18 MB each, `libphonenumber-js` 12 MB,
  `swagger-ui-dist` 12 MB (needed because `app.setup.ts` imports Swagger statically), `rxjs` 11 MB. Nothing safe and
  small remains to trim: `--prod` is already used and no dev tooling is present.
