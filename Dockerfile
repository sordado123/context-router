FROM oven/bun:1.1-alpine
WORKDIR /app

COPY package.json bun.lockb* ./
RUN bun install --production

COPY src ./src
COPY tsconfig.json ./

ENV NODE_ENV=production
ENV PORT=3700

EXPOSE 3700

CMD ["bun", "run", "src/index.ts"]
