# Fleet shortener

A small Cloudflare Worker that stores compressed fleet hashes and serves short
links (`https://<shortener>/f/<code>` → `https://<app>/#fleet=<hash>`). The app
itself stays on GitHub Pages; only this service runs on Cloudflare, backed by a
KV namespace.

## API

- `POST /api/fleets` with `{ "hash": "<fleet hash>" }` →
  `{ "code": "AbC123xy", "url": "https://<shortener>/f/AbC123xy" }`
- `GET /f/:code` → `302` redirect to `<APP_URL>/#fleet=<hash>`
- `GET /api/health` → `{ "ok": true }`

The hash may be sent with or without a leading `#` / `fleet=`. Requests are
size-limited and must decode to a known fleet payload tag; `ALLOWED_ORIGIN`
restricts which site may create links.

## Deploy to Cloudflare

1. `cd shortener && npm install`
2. `npx wrangler login`
3. `npx wrangler kv namespace create FLEETS` and paste the returned id into
   `kv_namespaces` in `wrangler.jsonc`
4. Set `APP_URL` (the GitHub Pages URL, including the repo base path) and
   `ALLOWED_ORIGIN` in `wrangler.jsonc`
5. `npm run deploy`
6. Optional: attach a custom domain via the `routes` entry or the Cloudflare
   dashboard

Stored fleets optionally expire via `FLEET_TTL_SECONDS` (KV requires at least
60).

## Local development

Docker compose runs `wrangler dev` with a persisted local KV store:

```sh
docker compose -f shortener/docker-compose.yml up
curl http://localhost:8787/api/health
```

Without Docker: `npm install && npm run dev`.
