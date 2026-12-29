# pi-telemetry-server

Receiver for Pi Agent's **Send error reports and usage data** (`lib/telemetry/` in the app). It accepts `POST /v1/report` with one install's finished days and appends each report as one line to `data/YYYY-MM-DD.jsonl` (UTC day it arrived). It never writes the client's IP address. `GET /healthz` answers `{ "ok": true }`.

The app sends to `https://pi-telemetry.348580.xyz/v1/report` unless `PI_WEB_TELEMETRY_URL` says otherwise (plain `http://` only for `localhost`).

## Run

```bash
node server.mjs            # PORT=8788, TELEMETRY_DATA_DIR=./data
docker compose up -d       # behind a reverse proxy on the same Docker network
```

Caddy in front, for example:

```
pi-telemetry.example.com {
	log {
		output discard
	}
	reverse_proxy pi-telemetry:8788
}
```

`output discard` keeps Caddy's access log from holding client addresses too.

## Report line

```json
{"receivedAt":"…","installId":"<uuid>","appVersion":"0.9.1","platform":"darwin","arch":"arm64","channel":"desktop",
 "days":[{"day":"2026-12-12","usage":{"app.start":1,"ui.app.open":3,"cmd.prompt":12},"errors":[{"source":"server","kind":"TypeError","message":"…","stack":"at …","where":"route /api/…","appVersion":"0.9.1","count":2,"firstAt":"…","lastAt":"…"}]}]}
```

The report's `appVersion` is the version that sent it; an error's own `appVersion` is the one it happened in. Apps up to 0.9.7 do not send the latter, and the report shows `≤` and the sending version instead.

## One-command report

From a checkout of the app, on a computer that can `ssh` to the server:

```bash
npm run telemetry:report                 # copy the reports, write and open report.html
npm run telemetry:report -- --no-sync    # reuse the copy from last time
npm run telemetry:report -- --days 90    # a longer window (default 30)
```

It copies `*.jsonl` over `ssh` + `tar` (`TELEMETRY_SSH_HOST`, default `souer`; `TELEMETRY_REMOTE_DIR`, default the `pi-telemetry_telemetry-data` volume) into `TELEMETRY_DATA_DIR` (default `~/pi-telemetry-data`) and writes `report.html` there: daily actives, new installs, feature use, versions / OS / desktop vs web of the installs active in the last 7 days, and errors ranked by how many installs hit them. A day sent twice counts once. Code: `scripts/telemetry-report*.mjs`.

## Queries (DuckDB)

```sql
-- One row per install and day (explicit types: inference would read `usage` as a struct)
CREATE VIEW days AS
SELECT installId, appVersion, platform, channel, d.day::DATE AS day, d.usage, d.errors
FROM (
  SELECT *, unnest(days) AS d
  FROM read_json('data/*.jsonl', columns = {
    receivedAt: 'VARCHAR', installId: 'VARCHAR', appVersion: 'VARCHAR', platform: 'VARCHAR', arch: 'VARCHAR', channel: 'VARCHAR',
    days: 'STRUCT(day VARCHAR, usage MAP(VARCHAR, BIGINT), errors STRUCT(source VARCHAR, kind VARCHAR, message VARCHAR, stack VARCHAR, "where" VARCHAR, appVersion VARCHAR, count BIGINT, firstAt VARCHAR, lastAt VARCHAR)[])[]'
  })
);

-- Daily active installs: opened the app or sent a prompt that day
SELECT day, count(DISTINCT installId) AS dau
FROM days
WHERE coalesce(usage['ui.app.open'], 0) > 0 OR coalesce(usage['cmd.prompt'], 0) > 0
GROUP BY day ORDER BY day;

-- Feature use: how many installs used each feature, and how often
SELECT key AS feature, count(DISTINCT installId) AS installs, sum(value) AS uses
FROM (SELECT installId, unnest(map_keys(usage)) AS key, unnest(map_values(usage)) AS value FROM days)
GROUP BY feature ORDER BY installs DESC;

-- Most frequent errors by version ("≤": only the sending version is known)
SELECT coalesce(e.appVersion, '≤' || days.appVersion) AS version, e.source, e.kind, e.message, sum(e.count) AS times, count(DISTINCT installId) AS installs
FROM (SELECT installId, appVersion, unnest(errors) AS e FROM days) AS days
GROUP BY ALL ORDER BY installs DESC, times DESC LIMIT 50;
```
