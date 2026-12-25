# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

# Install dependencies (also generates the Prisma client)
FROM base AS deps
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# Downloads are kept on the server between updates
RUN --mount=type=cache,target=/root/.npm npm ci

# Build the app
FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# So is the work of the last build
RUN --mount=type=cache,target=/app/.next/cache npm run build

# Runs database migrations and reference data, then exits
FROM build AS migrator
CMD ["sh", "-c", "npx prisma migrate deploy && npm run db:seed"]

# Small production image
FROM base AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN useradd --system --uid 1001 app
COPY --from=build --chown=app /app/.next/standalone ./
COPY --from=build --chown=app /app/.next/static ./.next/static
COPY --from=build --chown=app /app/public ./public
COPY --from=build --chown=app /app/assets ./assets
USER app
EXPOSE 3000
CMD ["node", "server.js"]
