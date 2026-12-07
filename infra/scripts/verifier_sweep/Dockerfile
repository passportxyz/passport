# Runs the sweep once and exits, for a scheduled Cloud Run job. Same tsc build
# as the Lambda; only production dependencies go into the final image.
FROM node:22.14.0 AS build
WORKDIR /app
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN yarn tsc && yarn install --frozen-lockfile --production

FROM node:22.14.0-slim
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/job.js"]
