FROM node:22.22.0 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src src
COPY ui ui
RUN npm run build && npm prune --omit=dev
FROM node:22.22.0
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY package.json LICENSE ./
COPY LICENSES LICENSES
COPY samples samples
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production UPLOADS_DIR=/data/uploads DB_PATH=/data/knowledge.sqlite PORT=3000
VOLUME /data
USER node
EXPOSE 3000
CMD ["node","dist/src/server.js"]
