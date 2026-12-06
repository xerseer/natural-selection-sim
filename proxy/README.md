# Telemetry proxy (Cloudflare Worker → Firebase)

```
Roblox ──POST /ingest──▶ this Worker (checks key) ──▶ Firebase Realtime Database ◀── your GitHub Pages site reads it
```

The Worker is the only thing that can **write** to the database. Your website can only **read** it, so nobody can tamper with your results from the site.

Both services are free for this project: Cloudflare Workers allows 100k requests/day, and Firebase's free Spark plan includes 1 GB of Realtime Database storage.

---

## Step 1: Create the Firebase database

1. Go to https://console.firebase.google.com → **Create a project** (Google Analytics isn't needed).
2. Left menu: **Build → Realtime Database → Create Database**. Pick a location and start in **locked mode**.
3. Copy the database URL shown at the top of the **Data** tab. It looks like
   `https://<project>-default-rtdb.firebaseio.com` (or `...firebasedatabase.app`).
4. Open the **Rules** tab, replace everything with the contents of [`database.rules.json`](database.rules.json), then click **Publish**.
   This makes `runIndex` and individual runs publicly readable, and blocks all writes except through your secret.
5. Get the database secret: ⚙ **Project settings → Service accounts → Database secrets → Show**, then copy it.
   (Firebase marks these as "legacy", but they still work for this.)

## Step 2: Set up Cloudflare and deploy

Make a free account at https://dash.cloudflare.com, then in a terminal:

```powershell
cd C:\Users\overe\OneDrive\Desktop\School\Projects\NaturalSelection\proxy
```
```powershell
npm install
```
```powershell
npx wrangler login
```

Open [`wrangler.toml`](wrangler.toml) and set `FIREBASE_DB_URL` to your database URL from step 1.3.

Make up a long random API key (this prints one):

```powershell
[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
```

Save it somewhere private. Then store both secrets in Cloudflare; each command asks you to paste the value:

```powershell
npx wrangler secret put INGEST_KEY
```
```powershell
npx wrangler secret put FIREBASE_SECRET
```

Deploy:

```powershell
npm run deploy
```

Wrangler prints your URL, e.g. `https://natural-selection-proxy.<your-subdomain>.workers.dev`. Opening it in a browser should show `{"ok":true,...}`.

## Step 3: Test it without Roblox

```powershell
$env:INGEST_KEY = "the key you made"
```
```powershell
npm run send-sample -- https://natural-selection-proxy.<your-subdomain>.workers.dev/ingest
```

You should see four lines ending in `200`. In the Firebase console's **Data** tab you should now see `runIndex/TEST-…` and `runs/TEST-…`. Delete those test entries when you're done.

## Step 4: Connect Roblox

In Roblox Studio:
1. `ServerStorage/Sim/Config/SimConfig` → set `Telemetry.Endpoint` to `https://natural-selection-proxy.<your-subdomain>.workers.dev/ingest`
2. **Game Settings → Security → Allow HTTP Requests**: on.
3. Add a secret named **`TELEMETRY_KEY`** whose value is the same key, with its allowed domain set to `natural-selection-proxy.<your-subdomain>.workers.dev`:
   - for Studio playtests: **Game Settings → Security → Secrets**
   - for live servers: **Creator Dashboard → your experience → Secrets**
4. Press **Play**. The Output window should show **no** `[Telemetry]` warnings. Within about 10 seconds a new run appears under `runIndex` in Firebase.

If you get stuck on the secret, put the key in `Telemetry.DevApiKey` for Studio testing only. Clear it before publishing.

## Watching the logs

```powershell
npm run logs
```

This streams the Worker's live log, including the reason whenever Firebase rejects something.

## What the responses mean (and what Roblox does)

| Status | Meaning | Roblox |
|---|---|---|
| 200 | Stored | sends the next message |
| 400 | Bad message (bad JSON, wrong schema, bad fields) | drops it, warns in Output |
| 401 | Wrong or missing key | drops it, warns in Output |
| 422 | Firebase refused the data | drops it |
| 500 | Worker not configured (missing secret or URL) | drops it, so fix the config |
| 502 | Firebase is down or the secret is wrong | **retries** with backoff |

## Where the data ends up (for the website)

```
runIndex/{runId}               { seed, startedAt, species[], status, lastSeq, lastTime, population, updatedAt }
runs/{runId}/meta              run_start data (config, species, gene ranges, death causes, diseases)
runs/{runId}/snapshots/s000000017   snapshot data (keys sort in time order)
runs/{runId}/events/s000000017_0    events
runs/{runId}/lineage/c1042     family-tree record (parents, genes, died, cause, children)
runs/{runId}/end               run_end data
```

The website can read these with plain `fetch`, no SDK needed:

```js
const DB = "https://<project>-default-rtdb.firebaseio.com";
const runs = await (await fetch(`${DB}/runIndex.json`)).json();
const meta = await (await fetch(`${DB}/runs/${runId}/meta.json`)).json();
const snaps = await (await fetch(`${DB}/runs/${runId}/snapshots.json`)).json(); // object keyed s000000001…
```

For **live** updates, either poll `runIndex/{runId}/lastSeq` every few seconds, or use the Firebase JS SDK's `onChildAdded` on `runs/{runId}/snapshots`.

Keep [`../TELEMETRY.md`](../TELEMETRY.md) open for what every field means. Remember that Roblox sends empty tables as `[]`.

## Tests

```powershell
npm test
```

These are 12 unit tests. They use Node's built-in test runner and need no installs or network.

## Limits to keep in mind
- **Cloudflare free plan:** 100k requests/day. At `TimeScale = 2` the game sends roughly 1 request per 2–3 seconds (about 35k per day running non-stop). If you run at `TimeScale` 10 for many hours, raise `Telemetry.SnapshotInterval`.
- **Firebase free plan:** 1 GB stored, 10 GB/month downloaded. One 25-minute run is a few MB, so delete old test runs now and then.
