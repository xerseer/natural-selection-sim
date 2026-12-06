# Natural Selection Simulation: Telemetry Spec (v1)

This is the contract between the Roblox simulation and your **proxy** and **website**.
The game POSTs JSON to one URL. Your proxy stores it, and the GitHub Pages site reads it from storage.

```
Roblox server ──HTTP POST JSON──▶ your proxy (public HTTPS) ──▶ storage (Firebase / Supabase / KV …)
                                                                      ▲
                                    GitHub Pages site (static) ── reads ┘
```

---

## 1. Roblox-side setup

| Setting | Where | Value |
|---|---|---|
| Endpoint | `ServerStorage/Sim/Config/SimConfig` → `Telemetry.Endpoint` | Your proxy URL, e.g. `https://my-proxy.example.workers.dev/ingest` |
| HTTP | Game Settings → Security → **Allow HTTP Requests** | On |
| API key | Game Settings → Security → **Secrets** (Studio), and Creator Dashboard → your experience → Secrets (live servers) | Name `TELEMETRY_KEY`. Restrict its domain to your proxy's domain. |
| Studio-only fallback | `Telemetry.DevApiKey` | Only if you can't set a secret. Never publish a real key in this field. |

Notes:
- Roblox **cannot reach `localhost` or private IPs**, so the proxy must be a public HTTPS URL (for example Cloudflare Workers, Vercel or Netlify functions, or a Firebase Cloud Function).
- With `Endpoint = ""` uploads are off, but snapshots are still kept in memory. While playtesting, run `require(game.ServerStorage.Sim.Runtime).history` from the command bar to see them.

## 2. HTTP request

```
POST <Endpoint>
Content-Type: application/json
Authorization: Bearer <TELEMETRY_KEY>     (omitted if no key is configured)
```

### Envelope (every message)

```json
{
  "schemaVersion": 1,
  "type": "run_start | snapshot | lineage | run_end",
  "runId": "8F0B3C1E-…",          // one GUID per simulation run
  "seq": 17,                      // 1,2,3… per run, in send order
  "sentAt": 1796585989,           // unix seconds (Roblox server clock)
  "data": { … }                   // depends on type, see below
}
```

### What the proxy must do
1. Check `Authorization` matches your key, otherwise return **401**.
2. Check `schemaVersion === 1` and a known `type`, otherwise return **400**.
3. Store it, then return any **2xx** quickly (the body is ignored).

### Delivery behaviour (what the game does)
- Messages are sent **one at a time, in `seq` order**, at most about 2 requests per second.
- **2xx**: sent; move on.
- **429 or 5xx, or a network error**: retried with backoff (2s, 4s … up to 60s), so the queue holds.
- **Any other 4xx**: the game drops that message and moves on.
- **At-least-once:** a message can arrive twice if a response is lost. **Deduplicate on `(runId, seq)`.**
- The queue holds 300 messages; if the proxy is down for a long time, the oldest are dropped.
- Body sizes: run_start ≈ 10–15 KB, snapshot ≈ 5–10 KB, lineage up to ≈ 100 KB.

### JSON quirk to handle on the website
Roblox encodes an **empty table as `[]`**, so any field documented below as a map (`{}`) can arrive as `[]` when it's empty (for example `births` during an interval with no births). Normalise with `Array.isArray(x) && x.length === 0 ? {} : x`.

---

## 3. Message types

### 3.1 `run_start` (sent once per run)

```json
{
  "runId": "…", "seed": 12345, "startedAt": 1796585989,
  "placeId": 88278769533886, "placeVersion": 12,
  "config": {
    "WorldSize": 300, "FixedDt": 0.2, "Sunlight": 1.3,
    "MaxProducers": 550, "MaxCreatures": 450, "MutationRateMultiplier": 1,
    "Metabolism": {…}, "Predation": {…}, "Decomposition": {…},
    "DisabledDeathCauses": [], "DisabledDiseases": [],
    "DiseaseOutbreaks": [{ "disease": "Plague", "atTime": 400, "count": 5 }],
    "SnapshotInterval": 10, "HistogramBins": 12
  },
  "species": [
    {
      "name": "Rabbit", "class": "Herbivore",
      "classChain": ["Herbivore", "Creature", "Entity"],
      "initialCount": 70, "maxPopulation": 220,
      "reproduction": { "strategy": "Sexual", "maturityAge": 20, "cooldown": 15, "gestation": 8, … },
      "diet": { "plant": 0.8 },
      "prey": ["Herbivore", "Detritivore"],          // classes a meat eater may hunt; key missing = any creature / not a hunter
      "geneOrder": ["diseaseResistance", "fertility", "hue", …],
      "genes": {
        "speed": { "min": 1, "max": 24, "default": 8.5, "dominance": "additive", "wrap": false,
                   "kind": "continuous", "description": "Top speed. …" },
        "eyes":  { "min": 1, "max": 9, "dominance": "dominantLow", "wrap": false,
                   "kind": "discrete", "description": "Which eyes it has. …" }
      }
    }
  ],
  "deathCauses": [
    { "id": "Starvation", "displayName": "Starvation", "description": "…", "kind": "polled",
      "appliesTo": ["Creature", "Producer"], "enabled": true }
  ],
  "diseases": [
    { "id": "Plague", "displayName": "Plague", "hosts": ["Creature"], "enabled": true,
      "incubation": 10, "duration": 40, "lethalityPerSecond": 0.012, "transmission": {…}, … }
  ]
}
```

Use it for: the run list (seed, start time), legend colours and labels, gene ranges for histogram axes, and death-cause display names.

**Gene kinds.** `kind: "continuous"` genes are amounts (speed, size…). `kind: "discrete"` genes are a choice of variant numbered `min..max`. Today these are the goobler's `eyes` and `mouth` pictures, listed in `ReplicatedStorage/SimShared/Appearance`. A discrete gene has no `default` (founders get random variants), and with `dominantLow` the lower-numbered variant is dominant. Its `mean`/`sd` mean nothing; use its histogram.

Current species: Grass (Producer), Rabbit (Herbivore), Boar (Omnivore), Fox (Carnivore), Beetle (Detritivore).
Creature-only genes include `saturation` (colour vividness, like `hue` it has no effect on survival) and the discrete `eyes` and `mouth`.
Current death causes: `Starvation`, `OldAge`, `Predation` (shown as "Eaten"), `Disease`. Current diseases: `Plague` (creatures) and `Blight` (plants).
**Don't hard-code these lists.** Read them from `run_start`, because new species, causes and diseases appear there automatically.

### 3.2 `snapshot` (every `SnapshotInterval` sim-seconds, default 10)

"Interval" fields count only what happened **since the previous snapshot**. "Current" fields describe the world right now.

| Field | Shape | Kind | Meaning |
|---|---|---|---|
| `time` | number | current | Sim time in seconds (x-axis for every time chart) |
| `tick` | int | current | Step counter |
| `population` | `{species: n}` | current | Living count per species (every species is present, even at 0) |
| `populationByClass` | `{class: n}` | current | Living count per class (Producer, Herbivore, …) |
| `sexes` | `{species: {F, M}}` | current | Sex ratio (creatures only) |
| `corpses` | int | current | Corpses or detritus on the ground |
| `biomassByClass` | `{class: energy}` | current | Total stored energy per class (food-web chart) |
| `births` | `{species: n}` | interval | Births (founders excluded) |
| `deaths` | `{species: {causeId: n}}` | interval | Deaths per species, by cause |
| `deathsByCause` | `{causeId: n}` | interval | All deaths, by cause |
| `matings` | `{species: n}` | interval | Sexual matings |
| `mutations` | `{bySpecies: {species: n}, byGene: {gene: n}}` | interval | Mutations that happened at birth |
| `generations` | `{species: {mean, max}}` | current | Generation number of living individuals |
| `genes` | `{species: {gene: {mean, sd, min, max, hist[]}}}` | current | Distribution of each **expressed** gene among living individuals. For continuous genes, `hist` has `HistogramBins` equal-width bins spanning the gene's `[min, max]` from run_start. For discrete genes, `hist` has **one bin per variant** (`hist[0]` = variant `min`). |
| `disease` | `{diseaseId: {susceptible, incubating, symptomatic, recovered, newInfections, recoveries}}` | current + interval | Susceptible, infected and recovered counts among possible hosts; `newInfections` and `recoveries` are interval counts |
| `strains` | `[{id, disease, parent?, virulence, transmissibility, infected}]` | current | Active disease strains, most widespread first. `parent` is missing for an outbreak's root strain. |
| `topLineages` | `[{founder, species, living}]` | current | Up to 10 founders (generation-0 ancestors) with the most living descendants |
| `totals` | `{births, deaths, mutations, infections}` | cumulative | Running totals since the run started |
| `events` | `[{t, kind, data}]` | interval | Notable events (see below) |

`events[].kind` values:
- `run_start`: data `{seed}`
- `outbreak`: data `{disease, strain, infected, species?}` (a scheduled "patient zero" infection)
- `new_strain`: data `{disease, strain, parent, virulence, transmissibility}`
- `extinction`: data `{species}`
- `immigration`: data `{species, count}` (only if `Immigration.Enabled`)

### 3.3 `lineage` (family-tree records, sent after each snapshot, in batches of up to 250)

```json
{
  "time": 150,
  "births": [
    { "id": 1042, "species": "Rabbit", "class": "Herbivore", "sex": "F",
      "parents": [988, 1001],            // [mother, father]; one id = asexual; [] = founder
      "founder": 77, "generation": 6, "born": 143.2,
      "genes": { "speed": 9.412, "size": 0.803, … },   // expressed values
      "children": 0,                     // count at send time (deaths carry the final count)
      "died": 149.8, "cause": "Predation" // only if it already died before this upload
    }
  ],
  "deaths": [
    { "id": 1001, "died": 149.8, "cause": "Predation", "age": 61.4, "children": 5 }
  ]
}
```

- Only **creatures** are tracked by default (`SimConfig.Lineage.TrackClasses`), because plants turn over too fast.
- Key records by `(runId, id)`. Apply each `deaths` entry as an update to the matching birth record.
- A birth record can arrive in the same batch as its own death.

### 3.4 `run_end` (sent when the server shuts down; best effort)

```json
{ "time": 1834.6, "tick": 9173, "reason": "server_closed", "totals": { "births": …, "deaths": …, "mutations": …, "infections": … } }
```

A final `snapshot` and `lineage` batch are sent just before it. If Studio is force-closed this message may never arrive, so treat a run with no messages for a few minutes as ended.

---

## 4. Storage layout

The Cloudflare Worker in [`proxy/`](proxy/README.md) implements this contract and writes to Firebase in the layout below. Snapshot keys there are `s` + a zero-padded `seq`, and lineage keys are `c` + `id`.

```
runs/{runId}/meta            ← run_start.data  (+ endedAt from run_end)
runs/{runId}/snapshots/{seq} ← snapshot.data   (order by data.time)
runs/{runId}/lineage/{id}    ← merged birth + death records
runs/{runId}/events/{n}      ← flattened snapshot.events (optional, handy for a timeline)
```

## 5. Chart ideas mapped to fields

| Chart | Data |
|---|---|
| Population over time (stacked area per species or class) | `snapshot.population` / `populationByClass` vs `time` |
| **Trait evolution** (mean ± sd per gene over time); the key "natural selection happened" chart | `snapshot.genes[species][gene].mean/sd` vs `time` |
| Trait distribution slider (histogram changing over generations) | `snapshot.genes[species][gene].hist` + gene min/max from `run_start` |
| Causes of death (stacked bars per interval, or a donut overall) | `deaths` / `deathsByCause` |
| Epidemic curve (SIR) | `disease[id]` susceptible / incubating+symptomatic / recovered vs `time`, with outbreak markers from `events` |
| Resistance before vs after an outbreak | `genes[species].diseaseResistance.mean` around the `outbreak` event time |
| Strain tree / virulence | `strains`, `new_strain` events |
| Food web / energy flow | `biomassByClass` |
| Generations reached | `generations[species].max` |
| Family tree viewer | `lineage` records: follow `parents` up and `children` (build an index) down |
| Most successful lineages | `topLineages` |
| Run comparison (experiments) | Overlay the same chart for two `runId`s; show each run's `seed` + `config` diff from `run_start` |
