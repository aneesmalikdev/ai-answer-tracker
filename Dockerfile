# One image for every workload but the dashboard: the API service, the worker,
# the collector job, and the migrate and seed jobs. Each runs a different
# command; the default is the API. Node.js runs the TypeScript sources as they
# are, so there is no build step. The dashboard has apps/web/Dockerfile.
#
#   docker build --platform linux/amd64 -t tracker .
#   docker run --rm -e DATABASE_URL=... -p 4000:8080 tracker

FROM node:26-slim AS install
# The version in package.json's packageManager field.
RUN npm install --global pnpm@12.25.1
WORKDIR /app
# Production dependencies are fetched from the lockfile alone, so this layer is
# rebuilt only when the lockfile changes, not on every source change. The
# dashboard lists everything it uses as a development dependency, because
# `next build` bundles it, so none of that (about 400 MB) lands in this image.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --prod
COPY . .
RUN pnpm install --offline --frozen-lockfile --prod

# The runtime image has no pnpm and no package store, only the app.
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=install /app /app
USER node
CMD ["node", "apps/api/src/main.ts"]
