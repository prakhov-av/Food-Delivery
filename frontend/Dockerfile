FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./

# npm 10.9.9 — та же версия, что и в backend-образе: package-lock.json
# должен разрешаться той версией npm, которой он собран.
RUN npm install --no-audit --no-fund --global npm@10.9.9 \
    && npm ci --no-audit --no-fund

COPY . .

# Базовый путь API. По умолчанию фронт ходит в /api — тот же origin,
# поэтому cookie остаются своими и мобильные браузеры их принимают.
# ARG без значения не создаёт переменную окружения: если передать пустое
# значение, фронт ушёл бы по путям без префикса /api.
ARG VITE_API_BASE
# Ключ сайта Cloudflare Turnstile (публичный). Пустой — CAPTCHA выключена.
ARG VITE_TURNSTILE_SITE_KEY

RUN npm run build

FROM nginx:alpine

# Список корневых сертификатов нужен, чтобы nginx проверял сертификат backend.
RUN apk add --no-cache ca-certificates

# Адрес backend, на который nginx проксирует /api.
# Значение по умолчанию — боевой API, переопределяется переменной окружения.
ENV API_UPSTREAM=https://fds-app-cke6h.ondigitalocean.app
# Секрет для API: по нему backend доверяет X-Client-IP (TRUSTED_PROXY_SECRET).
# Пустое значение по умолчанию: без него шаблон nginx не собрался бы.
# Задаётся переменной окружения приложения на App Platform, не в образе.
ENV API_PROXY_SECRET=""
# Подставлять в шаблон только API_UPSTREAM: остальные $переменные — nginx.
ENV NGINX_ENVSUBST_FILTER="^API_"

COPY --from=build /app/dist /usr/share/nginx/html

COPY nginx.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
