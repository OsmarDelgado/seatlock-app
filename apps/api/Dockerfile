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
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter @seatlock/api

FROM deps AS build
COPY apps/api apps/api
RUN pnpm --filter @seatlock/api build
# Produces /out with package.json, dist and production dependencies only.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @seatlock/api deploy --prod --store-dir /pnpm/store /out

FROM node:26-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
