FROM node:20-bookworm-slim
# ffmpeg = sound effects + stickers/media; git = some npm dependencies are fetched from git
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --legacy-peer-deps
COPY . .
ENV NODE_ENV=production
EXPOSE 10000
CMD ["sh", "-c", "node --max-old-space-size=${MAX_HEAP_MB:-384} bootstrap.js"]
