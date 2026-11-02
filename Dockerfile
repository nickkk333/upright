# ---- Build the static site -------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true

RUN npm install --global pnpm@11.21.0

# Install dependencies first so this layer is cached while source files change.
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# copy-wasm.mjs pulls the MediaPipe runtime from node_modules into public/wasm,
# then Vite writes the production site to dist/.
RUN pnpm build

# ---- Serve it with nginx ---------------------------------------------------
FROM nginx:stable-alpine

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/40-runtime-config.sh

COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8556
