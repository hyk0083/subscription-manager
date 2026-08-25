FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm install
COPY . .
RUN npm run build -w @subscription-manager/web

FROM nginx:alpine
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
# The official nginx image renders this template at startup. Railway injects
# BACKEND_URL through service variables; local Docker keeps the same default.
ENV PORT=80
ENV BACKEND_URL=http://server:3000
ENV NGINX_ENVSUBST_FILTER=BACKEND_URL\|PORT
EXPOSE 80
