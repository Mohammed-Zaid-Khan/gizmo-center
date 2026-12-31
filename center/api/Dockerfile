# GizmoCare API: always-on Node server (background jobs, live updates, uploads).
# Build from the center/ folder:  docker build -f api/Dockerfile -t gizmocare-api .
# Railway / Render: root directory "center", Dockerfile path "api/Dockerfile".

FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
# workspace files first, so dependencies are cached between builds
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY api/package.json api/
COPY shared/package.json shared/
COPY i18n/package.json i18n/
COPY auth-ui/package.json auth-ui/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile --filter "@gizmocare/api..."
COPY api api
COPY shared shared
COPY i18n i18n
RUN pnpm --filter @gizmocare/api build

FROM node:22-slim
WORKDIR /app
RUN corepack enable
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY api/package.json api/
COPY shared/package.json shared/
COPY i18n/package.json i18n/
COPY auth-ui/package.json auth-ui/
COPY web/package.json web/
# only what the API needs to run; our own packages are already bundled into dist/
RUN pnpm install --frozen-lockfile --prod --filter @gizmocare/api && pnpm store prune
COPY --from=build /app/api/dist api/dist
COPY api/drizzle api/drizzle
WORKDIR /app/api
# uploads (vendor documents, product photos): mount a persistent disk here
ENV UPLOAD_DIR=/data/uploads
EXPOSE 4000
# apply any new database migrations, then start
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/server.js"]
