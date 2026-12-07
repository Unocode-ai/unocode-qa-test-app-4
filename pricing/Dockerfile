# Built from the repo root (it needs proto/): docker build -f pricing/Dockerfile .
FROM node:20-alpine
WORKDIR /app
COPY proto ./proto
COPY pricing/package.json pricing/package-lock.json ./pricing/
RUN cd pricing && npm ci --omit=dev
COPY pricing/src ./pricing/src
WORKDIR /app/pricing
CMD ["node", "src/server.js"]
