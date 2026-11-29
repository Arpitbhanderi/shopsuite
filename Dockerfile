FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend/src backend/src
COPY backend/tsconfig.json backend/tsconfig.json
COPY frontend frontend
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=5000 HOSTED_MODE=1 EMI_DATA_DIR=/data PERSISTENT_STORAGE=1
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/backend/node_modules ./backend/node_modules
COPY package.json ./
COPY backend/package.json ./backend/package.json
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/frontend/dist ./frontend/dist
COPY backend/templates ./backend/templates
COPY items.csv ./items.csv
EXPOSE 5000
CMD ["node", "backend/dist/server.js"]
