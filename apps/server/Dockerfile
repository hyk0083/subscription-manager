FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm install
COPY . .
RUN npm run prisma:generate -w @subscription-manager/server \
  && npm run build -w @subscription-manager/server \
  && ./node_modules/.bin/tsc -p apps/server/prisma/seed.tsconfig.json

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/dist-seed ./apps/server/dist-seed
COPY --from=build /app/apps/server/prisma ./apps/server/prisma
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
RUN mkdir -p /app/uploads /app/data
EXPOSE 3000
CMD ["sh", "-c", "node apps/server/node_modules/prisma/build/index.js migrate deploy --schema apps/server/prisma/schema.prisma && node apps/server/dist-seed/seed.js && exec node apps/server/dist/main.js"]
