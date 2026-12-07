# Fleetline

Book and track parcel shipments. Three services in one repo:

| Service | Path | Protocol | Port | Needs |
| --- | --- | --- | --- | --- |
| `api` | `api/` | REST (Express) | 4000 | PostgreSQL, Redis, the `pricing` service |
| `pricing` | `pricing/` | gRPC (`proto/pricing.proto`) | 50051 | — |
| `web` | `web/` | Web UI (served by Express, calls the API) | 5173 | the `api` service |

## Run it locally

```bash
docker compose up -d                       # PostgreSQL 16 and Redis 7 for local development
cp api/.env.example api/.env               # then fill in the secrets
cp pricing/.env.example pricing/.env
cp web/.env.example web/.env
(cd pricing && npm install && npm start)
(cd api && npm install && npm run migrate && npm start)
(cd web && npm install && npm start)      # http://localhost:5173
```

Each service reads its configuration from the environment and **refuses to start** when a required variable is missing. `.env` files are never committed.

### Environment variables

| Service | Variable | Required | Meaning |
| --- | --- | --- | --- |
| api | `DATABASE_URL` | yes | PostgreSQL connection string |
| api | `REDIS_URL` | yes | Redis connection string (rate limiting) |
| api | `JWT_SECRET` | yes, secret | Signs session tokens; at least 32 characters |
| api | `PRICING_ADDR` | yes | `host:port` of the pricing gRPC service |
| api | `ADMIN_EMAIL`, `ADMIN_PASSWORD` | yes, secret | The operator account created at start-up |
| api | `APP_ENV` | yes | `development`, `test` or `production`; the web UI shows a banner outside production |
| api | `CORS_ORIGIN` | yes | Web front ends allowed to call the API from a browser, comma separated (`*` for any) |
| api | `MAX_SHIPMENTS_PER_DAY` | yes | Bookings each user may make per day (UTC); more is rejected with `429` (`daily_limit_reached`) |
| api | `NOTIFY_WEBHOOK_URL` | yes, secret | The team's incoming webhook (Slack-compatible). A message is posted when a shipment is booked or cancelled; delivery failures are only logged |
| api | `PORT` | no (4000) | HTTP port |
| pricing | `FUEL_SURCHARGE_PCT` | yes | Fuel surcharge in percent, e.g. `12` |
| pricing | `PRICING_PORT` | no (50051) | gRPC port |
| web | `API_URL` | yes | Base URL of the api service |
| web | `WEB_PORT` | no (5173) | HTTP port |
| web | `SITE_USERNAME`, `SITE_PASSWORD` | no, secret | A site password (HTTP basic auth) in front of the whole site |

## Business rules

### Pricing (gRPC `fleetline.pricing.Pricing/Quote`)

- Base price by zone: zone `A` $5.00, zone `B` $8.00, zone `C` $12.00. Any other zone is rejected with `INVALID_ARGUMENT`.
- Weight costs $1.20 per kilogram. The weight must be more than 0 kg and at most 70 kg, otherwise `INVALID_ARGUMENT`.
- Parcels of **20 kg or more** are heavy and add a flat $15.00 handling fee.
- Express delivery adds 50% to (base + weight + heavy fee).
- The fuel surcharge (`FUEL_SURCHARGE_PCT`) applies last, to the whole price. Every amount is rounded to cents.

### Shipments (REST `api`)

- Every `/shipments` call needs a signed-in user (`Authorization: Bearer <token>` from `POST /auth/login`); otherwise `401`.
- `POST /shipments` creates a shipment with a unique `reference`. A reference that already exists is rejected with **`409`** (`reference_taken`). The price comes from the pricing service.
- `GET /shipments?page=1&limit=20` lists shipments, newest first. **Pages start at 1**; `limit` is between 1 and 50.
- `GET /shipments?status=cancelled` returns only shipments with that status.
- `GET /shipments/stats` returns `{ total, byStatus }`: how many shipments there are in each status (every status is listed, with 0 when there are none).
- Status moves forward only: `created` → `picked_up` → `in_transit` → `delivered` (`POST /shipments/:id/advance`).
- A shipment can be cancelled (`POST /shipments/:id/cancel`) **only while it is `created`**, i.e. before pickup. Otherwise `409` (`cannot_cancel`).
- Each user may make at most 120 requests per minute; above that, `429`.
- Each user may book at most `MAX_SHIPMENTS_PER_DAY` shipments per day (UTC); the next booking is rejected with `429` (`daily_limit_reached`).
- Booking and cancelling a shipment each post a message to `NOTIFY_WEBHOOK_URL`. A webhook that is down never fails the request.
- `GET /meta` (no sign-in) returns `{ environment, maxShipmentsPerDay }`.

### Web UI

- Sign in with the operator account.
- The list shows shipments with their status; the status filter shows only shipments in that status, including **Cancelled**.
- Booking a shipment shows its quoted price and adds it to the top of the list.
- A summary above the list shows how many shipments there are in total and in each status (Created, Picked up, In transit, Delivered, Cancelled). It counts every shipment and **updates straight away** when you book or cancel one: booking a shipment adds 1 to Total and to Created.

## Deployments

| Branch | Web (Vercel) | API and pricing (Railway) |
| --- | --- | --- |
| `main` | production | `production` environment |

- The web front end deploys from `web/` (`vercel.json`): static files from `public/`, `/api/*` proxied to `API_URL` by `api/proxy.js`, and the site password checked by `middleware.js`.
- The API and pricing services build from `api/Dockerfile` and `pricing/Dockerfile` (repo root as context, for `proto/`). The API reaches pricing over Railway's private network.
- The browser sends its session token as `x-session-token` (the site password uses `Authorization`); the web service passes it on to the API as `Authorization: Bearer`.

