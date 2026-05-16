FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY bridge/package.json ./bridge/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm install --workspaces

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/bridge/node_modules ./bridge/node_modules
COPY . .
RUN npm run build --workspace bridge

FROM node:20-alpine
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/bridge/node_modules ./bridge/node_modules
COPY --from=builder /app/bridge/dist ./bridge/dist
COPY --from=builder /app/bridge/package.json ./bridge/package.json
WORKDIR /app/bridge
EXPOSE 1314
CMD ["node", "dist/index.js"]
