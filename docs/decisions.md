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
