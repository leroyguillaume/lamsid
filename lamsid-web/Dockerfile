# The static web app served by nginx, which also proxies /api/ to the API.

FROM node:26.14.0-alpine3.24@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS builder
WORKDIR /usr/local/src/lamsid
COPY package.json package-lock.json ./
RUN npm ci
COPY . ./
RUN npm run build

FROM nginx:1.31.10-alpine3.24@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae
# The base ships busybox, openssl and libxml2 revisions with HIGH CVEs that fail the Trivy image
# scan; these upgrades pull in the fixed ones. Alpine keeps only the latest revision, so a stale pin
# breaks the build: Renovate moves each one, and the repology repo must follow the base's Alpine release.
RUN apk add --no-cache \
        # renovate: datasource=repology depName=alpine_3_24/busybox versioning=loose
        busybox=1.37.0-r35 \
        # renovate: datasource=repology depName=alpine_3_24/busybox-binsh versioning=loose
        busybox-binsh=1.37.0-r35 \
        # renovate: datasource=repology depName=alpine_3_24/libcrypto3 versioning=loose
        libcrypto3=3.5.10-r0 \
        # renovate: datasource=repology depName=alpine_3_24/libssl3 versioning=loose
        libssl3=3.5.10-r0 \
        # renovate: datasource=repology depName=alpine_3_24/libxml2 versioning=loose
        libxml2=2.13.9-r5 \
        # renovate: datasource=repology depName=alpine_3_24/ssl_client versioning=loose
        ssl_client=1.37.0-r35 \
    && addgroup -g 65532 -S lamsid \
    && adduser -u 65532 -S -D -H -h /nonexistent -s /sbin/nologin -G lamsid lamsid \
    && rm /etc/nginx/conf.d/default.conf
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /usr/local/src/lamsid/dist /usr/share/nginx/html
# The entrypoint renders the templates there: /etc stays root-owned.
ENV API_HOST=api:3000 \
    NGINX_ENVSUBST_OUTPUT_DIR=/tmp
USER 65532:65532
EXPOSE 8080
HEALTHCHECK CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
