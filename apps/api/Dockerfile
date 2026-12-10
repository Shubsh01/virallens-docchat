FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace api --include-workspace-root=false
COPY apps/api apps/api
RUN npm run build --workspace api && npm prune --omit=dev --workspace api

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/package.json apps/api/
WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "dist/index.js"]
