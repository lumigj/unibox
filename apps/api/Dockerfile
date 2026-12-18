# Multi-stage production build for Unibox API (Monorepo: @unibox/shared + @unibox/api)
FROM node:24-alpine AS builder
WORKDIR /app

# Copy workspace manifests first for optimal Docker layer caching
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspace=@unibox/shared --workspace=@unibox/api --include-workspace-root

# Copy source and build shared + api
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN npm run build -w @unibox/shared && npm run build -w @unibox/api

# Slim production runtime image
FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --workspace=@unibox/shared --workspace=@unibox/api --include-workspace-root

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist

EXPOSE 4000
CMD ["node", "apps/api/dist/index.js"]
