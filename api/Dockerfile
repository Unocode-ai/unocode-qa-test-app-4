# Built from the repo root (it needs proto/): docker build -f api/Dockerfile .
FROM node:20-alpine
WORKDIR /app
COPY proto ./proto
COPY api/package.json api/package-lock.json ./api/
RUN cd api && npm ci --omit=dev
COPY api/src ./api/src
COPY api/migrations ./api/migrations
WORKDIR /app/api
CMD ["node", "src/server.js"]
