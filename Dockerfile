FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27 AS build
ARG TARGETOS TARGETARCH VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /tremolo ./cmd/tremolo

# This month's country database, or last month's while the new one isn't out.
# IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0.
FROM --platform=$BUILDPLATFORM alpine:3.22 AS geo
RUN set -e; now=$(date +%s); \
    for at in "$now" "$((now - 2678400))"; do \
      wget -qO /country.mmdb.gz "https://download.db-ip.com/free/dbip-country-lite-$(date -d "@$at" +%Y-%m).mmdb.gz" && break; \
    done; \
    gunzip /country.mmdb.gz; test "$(wc -c < /country.mmdb)" -gt 1000000; chmod 444 /country.mmdb

FROM gcr.io/distroless/static:nonroot
COPY --from=geo /country.mmdb /country.mmdb
COPY --from=build /tremolo /tremolo
ENTRYPOINT ["/tremolo"]
