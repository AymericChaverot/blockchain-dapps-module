# syntax=docker/dockerfile:1
# =============================================================================
# SitePass web app: static Vite build served by nginx.
#
#   docker build -t sitepass-web .
#   docker run --rm -p 8080:80 sitepass-web        # http://localhost:8080
#
# Build from the repository root (pnpm monorepo). Only the web app and the
# shared package are installed: the contracts toolchain is not needed, the
# deployed addresses and ABIs are already in apps/web/src/config/.
# Every VITE_* value is baked into the bundle at build time (public values only).
# =============================================================================

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable

# Dependencies first, for layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@sitepass/web..."

COPY packages/shared packages/shared
COPY apps/web apps/web

ARG VITE_NETWORK=baseSepolia
ARG VITE_APP_MODE=demo
ARG VITE_BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
ARG VITE_LOCAL_RPC_URL=http://127.0.0.1:8545
ARG VITE_ISSUER_REGISTRY_ADDRESS=
ARG VITE_SITE_CREDENTIAL_MANAGER_ADDRESS=
ENV VITE_NETWORK=$VITE_NETWORK \
    VITE_APP_MODE=$VITE_APP_MODE \
    VITE_BASE_SEPOLIA_RPC_URL=$VITE_BASE_SEPOLIA_RPC_URL \
    VITE_LOCAL_RPC_URL=$VITE_LOCAL_RPC_URL \
    VITE_ISSUER_REGISTRY_ADDRESS=$VITE_ISSUER_REGISTRY_ADDRESS \
    VITE_SITE_CREDENTIAL_MANAGER_ADDRESS=$VITE_SITE_CREDENTIAL_MANAGER_ADDRESS

RUN pnpm --filter @sitepass/web build --mode "$VITE_NETWORK"

FROM nginx:1.27-alpine AS runtime
COPY apps/web/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
