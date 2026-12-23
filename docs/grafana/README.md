# Grafana Cloud Setup for Lekt

Lekt pushes metrics straight to **Grafana Cloud via OTLP/HTTP** (no Grafana Alloy server needed, zero extra Python SDKs, **0 Supabase egress**). It also exposes `GET /metrics` in Prometheus text format when `METRICS_TOKEN` is set.

## 1. Add the OTLP env vars on Render (`lekt-api`)

From **Grafana Cloud → Connections → OpenTelemetry (OTLP)**, copy these into **Render → Environment**:

- `OTEL_SERVICE_NAME` = `lekt-api`
- `OTEL_EXPORTER_OTLP_ENDPOINT` = your stack's OTLP endpoint (e.g. `https://otlp-gateway-prod-<region>.grafana.net/otlp`)
- `OTEL_EXPORTER_OTLP_HEADERS` = `Authorization=Basic <base64-instance-id-and-token>`

Save and let Render redeploy. Lekt automatically pushes metrics every 60 seconds and fails soft if unreachable.

## 2. Import the dashboard

1. In Grafana, open **Dashboards → New → Import**.
2. Upload [`lekt-dashboard.json`](lekt-dashboard.json).
3. Select your Grafana Cloud Prometheus data source and click **Import**.

Panels included:
- Request Rate (RPS)
- Redis Cache Hit Ratio (tracks egress savings)
- 5xx / DB Error Rate
- Blocked Requests (1h)
- API Latency p50 / p95 / p99 (ms)
- Cache Hits vs Misses
- Traffic by Route (bounded cardinality: UUIDs collapsed to `:id`)
- Scraper & Rate-Limit Blocks + DB errors

## 3. Recommended Alerts

- **High 5xx rate:** `sum(rate(lekt_http_requests_total{status=~"5.."}[5m])) / clamp_min(sum(rate(lekt_http_requests_total[5m])), 1e-9) > 0.05` for 5m → Discord / email.
- **DB errors spike:** `increase(lekt_db_errors_total[5m]) > 3` → Discord / email.
- **API latency spike:** p95 `> 1500` ms for 10m → Discord / email.
