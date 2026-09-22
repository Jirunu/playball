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
# Keep this list in sync with fe/.env.example and infra/compose/fe.build.args,
# which is what the deployment actually passes as --build-arg. The adapter
# selectors throw on an unknown value, so a missing ARG here does not degrade
# gracefully: the variable is inlined as `undefined` and the deployed bundle
# fails while loading, leaving a blank page. Runtime environment variables
# cannot fix it after the build.
ARG VITE_API_BASE_URL=
ARG VITE_BETTING_EVENTS_ADAPTER=http
ARG VITE_AUTH_ADAPTER=http
ARG VITE_POINT_CHARGE_ADAPTER=http
ARG VITE_BETS_ADAPTER=http
ARG VITE_POINT_WITHDRAWAL_ADAPTER=http
ARG VITE_CLAIMS_ADAPTER=http
ARG VITE_MILEAGE_ADAPTER=http
ARG VITE_RAFFLE_EVENTS_ADAPTER=http
ARG VITE_EVENT_COMMENTS_ADAPTER=http
# NFT 카드 발행 (S15P21A503-766). BE 의 nft-mints 경로 다섯이 develop 에 전부 있다.
ARG VITE_NFT_MINTS_ADAPTER=http
# 응모 참여·내 응모 내역 (S15P21A503-857). 누락으로 번들이 죽었다 (S15P21A503-882).
ARG VITE_RAFFLE_ENTRIES_ADAPTER=http
# 알림 (S15P21A503-879). 기본값을 http 로 두는 것은 나머지 키와 같은 이유다 — 배포본에서
# mock 이 나가면 15초마다 가짜 알림이 도착해 404 보다 나쁘다.
# ⚠️ 읽기 API(-876 목록 · -877 읽음)는 아직 없다. 화면(-880)이 붙기 전까지는 이 키를 읽는
#    코드가 번들에 없어 값이 무엇이든 드러나지 않는다.
ARG VITE_NOTIFICATIONS_ADAPTER=http
# S15P21A503-732 로 기본값을 mock 에서 http 로 올렸다. 네 경로(pregame-brief · ai-questions
# · relay · result-summary)가 전부 betting-events/{id} 아래에 있다. 질의응답은 경기 상세에서만
# 나간다 — 그 밖의 화면에는 입력창 자체가 없다(S15P21A503-681).
# S15P21A503-681 부터 이 키가 상세 밖 고정 질문(GET /api/v1/chatbot/questions)도 함께 가른다.
# 그 경로는 전역에서 나가지만 BE 에 실재하므로 404 가 나지 않는다.
# 바꿀 때 infra/compose/fe.build.args · fe/.env.example 의 같은 키도 함께 바꾼다.
ARG VITE_GAME_INFO_ADAPTER=http
# 🔴 이 둘만 기본값을 두지 않는다 (S15P21A503-523). 환경마다 달라야 하는 값이라 기본값이
# 있으면 --build-arg 를 빠뜨렸을 때 로컬 hardhat 설정(31337 · RPC 없음)이 조용히 배포된다.
# 배포 화면에서 서명이 필요한 구간이 전부 막히는데 원인은 화면에 드러나지 않는다.
# 값은 아래 RUN 이 검사한다.
ARG VITE_CHAIN_ID
ARG VITE_CHAIN_RPC_URL
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_BETTING_EVENTS_ADAPTER=${VITE_BETTING_EVENTS_ADAPTER} \
    VITE_AUTH_ADAPTER=${VITE_AUTH_ADAPTER} \
    VITE_POINT_CHARGE_ADAPTER=${VITE_POINT_CHARGE_ADAPTER} \
    VITE_BETS_ADAPTER=${VITE_BETS_ADAPTER} \
    VITE_POINT_WITHDRAWAL_ADAPTER=${VITE_POINT_WITHDRAWAL_ADAPTER} \
    VITE_CLAIMS_ADAPTER=${VITE_CLAIMS_ADAPTER} \
    VITE_MILEAGE_ADAPTER=${VITE_MILEAGE_ADAPTER} \
    VITE_RAFFLE_EVENTS_ADAPTER=${VITE_RAFFLE_EVENTS_ADAPTER} \
    VITE_EVENT_COMMENTS_ADAPTER=${VITE_EVENT_COMMENTS_ADAPTER} \
    VITE_NFT_MINTS_ADAPTER=${VITE_NFT_MINTS_ADAPTER} \
    VITE_RAFFLE_ENTRIES_ADAPTER=${VITE_RAFFLE_ENTRIES_ADAPTER} \
    VITE_NOTIFICATIONS_ADAPTER=${VITE_NOTIFICATIONS_ADAPTER} \
    VITE_GAME_INFO_ADAPTER=${VITE_GAME_INFO_ADAPTER} \
    VITE_CHAIN_ID=${VITE_CHAIN_ID} \
    VITE_CHAIN_RPC_URL=${VITE_CHAIN_RPC_URL}

# 🔴 빌드 전에 체인 값을 검사한다. 빠뜨리면 Vite 가 `undefined` 를 인라인하고, 미니파이어가
# networks.ts 의 throw 를 무조건 실행으로 증명해 **앱 트리 전체를 지운다.** 빌드도 배포도
# 성공하는데 화면만 백지가 된다 (S15P21A503-508). 조용한 백지 대신 여기서 죽인다.
#
# 빈 값도 거절한다. VITE_CHAIN_RPC_URL 이 비면 지갑에 대상 체인이 없는 사용자가 네트워크를
# 등록하지 못해 연결 자체가 막힌다 (fe/src/features/wallet/lib/networkGuard.ts).
RUN : "${VITE_CHAIN_ID:?missing --build-arg VITE_CHAIN_ID: 31337 for local hardhat, 80002 for Polygon Amoy}" \
    && : "${VITE_CHAIN_RPC_URL:?missing --build-arg VITE_CHAIN_RPC_URL: required so wallets without the target chain can add it}" \
    && pnpm --filter @app/shared build \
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
