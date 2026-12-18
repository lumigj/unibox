# Multi-stage production build for WorkAI Nexus API (Monorepo: @workai/shared + @workai/api)
FROM node:24-alpine AS builder
WORKDIR /app

# Copy workspace manifests first for optimal Docker layer caching
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspace=@workai/shared --workspace=@workai/api --include-workspace-root

# Copy source and build shared + api
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN npm run build -w @workai/shared && npm run build -w @workai/api

# Slim production runtime image
FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --workspace=@workai/shared --workspace=@workai/api --include-workspace-root

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist

EXPOSE 4000
CMD ["node", "apps/api/dist/index.js"]
