# Kivora Backend Production Dockerfile
# Multi-stage build using pnpm frozen lockfile, Prisma Client generation, and non-root runtime.

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
RUN apk add --no-cache openssl libc6-compat

FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/types/package.json packages/types/
COPY packages/validation/package.json packages/validation/
COPY packages/ui/package.json packages/ui/
COPY packages/config/package.json packages/config/
COPY apps/backend/package.json apps/backend/
RUN pnpm install --frozen-lockfile --filter @kivora/backend...

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages ./packages
COPY --from=deps /app/apps/backend/node_modules ./apps/backend/node_modules
COPY packages ./packages
COPY apps/backend ./apps/backend
COPY tsconfig.base.json turbo.json package.json pnpm-workspace.yaml ./
RUN pnpm --filter @kivora/backend prisma:generate
RUN pnpm --filter @kivora/types build && \
    pnpm --filter @kivora/validation build && \
    pnpm --filter @kivora/backend build

FROM node:20-alpine AS runner
RUN apk add --no-cache openssl libc6-compat
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=5000

RUN addgroup --system --gid 1001 kivora && \
    adduser --system --uid 1001 kivora

COPY --from=builder --chown=kivora:kivora /app/node_modules ./node_modules
COPY --from=builder --chown=kivora:kivora /app/packages ./packages
COPY --from=builder --chown=kivora:kivora /app/apps/backend/dist ./apps/backend/dist
COPY --from=builder --chown=kivora:kivora /app/apps/backend/prisma ./apps/backend/prisma
COPY --from=builder --chown=kivora:kivora /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=builder --chown=kivora:kivora /app/apps/backend/node_modules ./apps/backend/node_modules

USER kivora
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/backend/dist/server.js"]
