FROM node:22.14.0-alpine
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.js ./
RUN corepack enable && pnpm install --frozen-lockfile --prod=false
COPY . .
# Prisma loads prisma.config.js even for client generation. Use a non-secret,
# build-only URL; the runtime DATABASE_URL is still supplied by deployment.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build pnpm prisma:generate
ENV NODE_ENV=production
EXPOSE 3002
CMD ["node", "index.js"]
