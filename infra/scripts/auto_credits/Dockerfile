# Runs auto-credits once and exits, for a scheduled Cloud Run job. The Lambda
# keeps using `npm run build`; this image bundles everything into one file.
FROM node:22.14.0 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:job

FROM node:22.14.0-slim
WORKDIR /app
COPY --from=build /app/dist/job.js ./job.js
USER node
CMD ["node", "job.js"]
