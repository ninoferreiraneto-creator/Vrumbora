# syntax=docker/dockerfile:1
# Multi-stage build for the NestJS API. Build from the repo root:
#   docker build -f infra/docker/api.Dockerfile -t vrumbora-api .
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile --filter @vrumbora/api... \
 && pnpm turbo run build --filter @vrumbora/api \
 && pnpm --filter @vrumbora/api deploy --legacy --prod /out \
 && cp -r apps/api/dist apps/api/db /out/

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health/live || exit 1
# Migrations run as a separate one-off task before rollout:
#   docker run --rm --env-file … vrumbora-api node dist/src/infrastructure/database/migrate.js
CMD ["node", "dist/src/main.js"]
