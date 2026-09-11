# syntax=docker/dockerfile:1

# Build context must be the repository root:
#   docker build -f fe/Dockerfile -t pred-block-fe .
FROM node:22-alpine AS build

RUN corepack enable
WORKDIR /repo

# pnpm validates every workspace importer against the frozen lockfile, even when
# installation is filtered to the frontend. Copy manifests before source files
# so dependency installation remains cacheable.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY be/package.json be/
COPY contracts/package.json contracts/
COPY fe/package.json fe/
COPY packages/shared/package.json packages/shared/

RUN pnpm install --frozen-lockfile --filter fe...

COPY fe/ fe/
COPY packages/shared/ packages/shared/

# Vite replaces these values at build time. Never pass secrets through them.
#
# Keep this list in sync with fe/.env.example. The adapter selectors throw on an
# unknown value, so a missing ARG here does not degrade gracefully: the variable
# is inlined as `undefined` and the deployed bundle fails while loading, leaving
# a blank page. Runtime environment variables cannot fix it after the build.
ARG VITE_API_BASE_URL=
ARG VITE_BETTING_EVENTS_ADAPTER=http
ARG VITE_AUTH_ADAPTER=http
ARG VITE_POINT_CHARGE_ADAPTER=http
ARG VITE_BETS_ADAPTER=http
ARG VITE_POINT_WITHDRAWAL_ADAPTER=http
ARG VITE_CLAIMS_ADAPTER=http
ARG VITE_MILEAGE_ADAPTER=http
ARG VITE_RAFFLE_EVENTS_ADAPTER=http
# 🔴 이 하나만 기본값이 mock 이다. 붙을 API(GET /betting-events/{id}/pregame-brief)가
# 백엔드에 아직 없어서다 (S15P21A503-182 진행 중). http 로 두면 배포 화면이 매번 404 를
# 본다. -182 가 들어오면 http 로 바꾼다 (S15P21A503-323).
ARG VITE_GAME_INFO_ADAPTER=mock
ARG VITE_CHAIN_ID=31337
ARG VITE_CHAIN_RPC_URL=
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_BETTING_EVENTS_ADAPTER=${VITE_BETTING_EVENTS_ADAPTER} \
    VITE_AUTH_ADAPTER=${VITE_AUTH_ADAPTER} \
    VITE_POINT_CHARGE_ADAPTER=${VITE_POINT_CHARGE_ADAPTER} \
    VITE_BETS_ADAPTER=${VITE_BETS_ADAPTER} \
    VITE_POINT_WITHDRAWAL_ADAPTER=${VITE_POINT_WITHDRAWAL_ADAPTER} \
    VITE_CLAIMS_ADAPTER=${VITE_CLAIMS_ADAPTER} \
    VITE_MILEAGE_ADAPTER=${VITE_MILEAGE_ADAPTER} \
    VITE_RAFFLE_EVENTS_ADAPTER=${VITE_RAFFLE_EVENTS_ADAPTER} \
    VITE_GAME_INFO_ADAPTER=${VITE_GAME_INFO_ADAPTER} \
    VITE_CHAIN_ID=${VITE_CHAIN_ID} \
    VITE_CHAIN_RPC_URL=${VITE_CHAIN_RPC_URL}

RUN pnpm --filter @app/shared build \
    && pnpm --filter fe build

FROM nginx:1.28-alpine AS runtime

# Allow nginx's unprivileged account to bind the deployment contract's port 80.
# All writable nginx paths are redirected to /tmp in nginx.conf.
RUN apk add --no-cache libcap \
    && setcap 'cap_net_bind_service=+ep' /usr/sbin/nginx \
    && rm -rf /usr/share/nginx/html/*

COPY fe/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/fe/dist/ /usr/share/nginx/html/

USER nginx
EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
  CMD wget -q --spider http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
