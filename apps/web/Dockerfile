# Build context: repository root (see docker-compose.yml).

FROM node:26-alpine AS base
# Node 26 images ship without corepack; install the exact pnpm from packageManager.
RUN npm install -g pnpm@12.26.0
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter @seatlock/web

FROM deps AS build
COPY apps/web apps/web
RUN pnpm --filter @seatlock/web build

FROM nginxinc/nginx-unprivileged:1.31-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
