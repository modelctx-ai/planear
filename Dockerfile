FROM node:24-trixie AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src src
COPY web web
RUN npm run build

# better-sqlite3 可能需要编译，用带编译工具的完整镜像安装
FROM node:24-trixie AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-trixie-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 SIGNAL_DB=/data/signal.db
WORKDIR /app
RUN install -d -o node -g node /data
COPY package.json ./
COPY --from=deps /app/node_modules node_modules
COPY src src
COPY docs/connect.md docs/
COPY --from=build /app/dist dist
USER node
VOLUME /data
EXPOSE 4000
CMD ["node", "src/server/main.ts", "serve"]
