# Boxmes Web — Next.js standalone
FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_BOXMES_API=http://localhost:8080/v1
ARG NEXT_PUBLIC_BOXMES_WS=
# v2.4: commit của bản build cho widget góp ý (Render truyền RENDER_GIT_COMMIT nếu khai ARG; build tay: --build-arg BOXMES_COMMIT=$(git rev-parse HEAD))
ARG RENDER_GIT_COMMIT=
ARG BOXMES_COMMIT=
ENV NEXT_PUBLIC_BOXMES_API=$NEXT_PUBLIC_BOXMES_API NEXT_PUBLIC_BOXMES_WS=$NEXT_PUBLIC_BOXMES_WS NEXT_TELEMETRY_DISABLED=1 RENDER_GIT_COMMIT=$RENDER_GIT_COMMIT BOXMES_COMMIT=$BOXMES_COMMIT
RUN pnpm build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S boxmes && adduser -S boxmes -G boxmes
COPY --from=build --chown=boxmes:boxmes /app/.next/standalone ./
COPY --from=build --chown=boxmes:boxmes /app/.next/static ./.next/static
COPY --from=build --chown=boxmes:boxmes /app/public ./public
USER boxmes
EXPOSE 3000
# BOXMES_API (URL Core) và BOXMES_MOCK đọc lúc chạy
CMD ["node", "server.js"]
