# syntax=docker/dockerfile:1

# Build context must be the repository root:
#   docker build -f be/Dockerfile --target runtime -t pred-block-be .
FROM node:22-alpine AS base

RUN corepack enable && corepack prepare pnpm@10.34.5 --activate
WORKDIR /repo

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY be/package.json be/
COPY contracts/package.json contracts/
COPY fe/package.json fe/
COPY packages/shared/package.json packages/shared/

FROM base AS development-deps
RUN pnpm install --frozen-lockfile --filter be...

FROM development-deps AS build
COPY be/ be/
COPY packages/shared/ packages/shared/

# Prisma config validates the datasource URL while generating, but generation
# does not connect to this placeholder database.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build \
    SHADOW_DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build_shadow \
    pnpm generate \
    && pnpm --filter @app/shared build \
    && pnpm --filter be build

# This target is pushed separately and run as a one-shot task before the API
# container is replaced. It intentionally contains the Prisma CLI.
FROM development-deps AS migration
COPY be/ be/
WORKDIR /repo/be
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM base AS production-deps
RUN pnpm install --prod --frozen-lockfile --filter be...

FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    NODE_PATH=/app/be/node_modules
WORKDIR /app

COPY --from=production-deps /repo/node_modules ./node_modules
COPY --from=production-deps /repo/be/node_modules ./be/node_modules
COPY --from=build /repo/be/dist ./be/dist
COPY --from=build /repo/packages/shared/dist ./packages/shared/dist
COPY be/package.json ./be/package.json
COPY packages/shared/package.json ./packages/shared/package.json

USER node
WORKDIR /app/be
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
