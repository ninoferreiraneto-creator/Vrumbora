# syntax=docker/dockerfile:1
#   docker build -f infra/docker/admin.Dockerfile -t vrumbora-admin .
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile --filter @vrumbora/admin... \
 && pnpm turbo run build --filter @vrumbora/admin

FROM node:22-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/admin/.next/standalone ./
USER node
EXPOSE 3001
CMD ["node", "apps/admin/server.js"]
