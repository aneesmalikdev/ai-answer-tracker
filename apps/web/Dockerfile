# The image of the dashboard. Unlike the other workloads it has a build step:
# `next build` compiles the pages and writes a self-contained server.
# Build it from the repository root, because the app imports @tracker/core:
#
#   docker build --platform linux/amd64 -f apps/web/Dockerfile -t tracker-web .
#   docker run --rm -e API_URL=http://host.docker.internal:4000 -p 3000:8080 tracker-web

FROM node:26-slim AS build
# The version in package.json's packageManager field.
RUN npm install --global pnpm@12.25.1
WORKDIR /app
# Fetched from the lockfile alone, so this layer is rebuilt only when the
# lockfile changes. The build needs the development dependencies too.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
ENV NEXT_TELEMETRY_DISABLED=1
# The build calls no API: every page is rendered when it is requested.
RUN pnpm --filter @tracker/web build

# The runtime image holds only what `next build` traced: the server, the
# pages, and the parts of node_modules they import.
FROM node:26-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# Listen on every interface, on the port Cloud Run passes in PORT.
ENV HOSTNAME=0.0.0.0 PORT=8080
WORKDIR /app
# Owned by `node`, because the server writes its fetch cache under .next.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
