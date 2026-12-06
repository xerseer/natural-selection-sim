// Data layer: reads the run data from Firebase with plain fetch (no SDK).
// Layout (written by the Cloudflare Worker in ../proxy):
//   runIndex/{runId}                 summary for the run list
//   runs/{runId}/meta                run_start data
//   runs/{runId}/snapshots/s0000…    one snapshot every SnapshotInterval sim-seconds
//   runs/{runId}/lineage/c{id}       family-tree records
//   runs/{runId}/end                 run_end data
import { DB_URL, STALE_MS } from "./config.js";
import { obj, arr } from "./util.js";

async function get(path, params) {
  let url = `${DB_URL.replace(/\/$/, "")}/${path}.json`;
  if (params) {
    const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    url += `?${q}`;
  }
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg += ` ${(await res.json()).error}`; } catch { /* ignore */ }
    throw new Error(`Could not load ${path} (${msg})`);
  }
  return res.json();
}

export function runStatus(entry) {
  if (!entry) return "stopped";
  if (entry.status === "ended" || entry.endedAt) return "ended";
  const last = entry.updatedAt || entry.receivedAt || 0;
  return Date.now() - last > STALE_MS ? "stopped" : "live";
}

export const STATUS_LABEL = { live: "Live", ended: "Finished", stopped: "Stopped" };

export async function listRuns() {
  const idx = obj(await get("runIndex"));
  return Object.entries(idx)
    .map(([id, e]) => ({ id, ...e, species: arr(e.species), population: obj(e.population), state: runStatus(e) }))
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}

export function getRunIndexEntry(id) {
  return get(`runIndex/${id}`);
}

const MAP_FIELDS = [
  "population", "populationByClass", "sexes", "biomassByClass", "births", "deaths", "deathsByCause",
  "matings", "generations", "genes", "disease", "totals",
];

function normaliseSnapshot(snap) {
  const out = { ...snap };
  for (const f of MAP_FIELDS) out[f] = obj(snap[f]);
  for (const sp of Object.keys(out.deaths)) out.deaths[sp] = obj(out.deaths[sp]);
  for (const sp of Object.keys(out.sexes)) out.sexes[sp] = obj(out.sexes[sp]);
  for (const sp of Object.keys(out.genes)) {
    const g = obj(out.genes[sp]);
    for (const k of Object.keys(g)) g[k] = { ...g[k], hist: arr(g[k] && g[k].hist) };
    out.genes[sp] = g;
  }
  for (const d of Object.keys(out.disease)) out.disease[d] = obj(out.disease[d]);
  const m = obj(snap.mutations);
  out.mutations = { bySpecies: obj(m.bySpecies), byGene: obj(m.byGene) };
  out.strains = arr(snap.strains);
  out.topLineages = arr(snap.topLineages);
  out.events = arr(snap.events).map((e) => ({ ...e, data: obj(e.data) }));
  return out;
}

function normaliseMeta(meta, id) {
  meta = obj(meta);
  const species = arr(meta.species).map((sp) => ({
    ...sp,
    classChain: arr(sp.classChain),
    geneOrder: arr(sp.geneOrder),
    genes: obj(sp.genes),
    diet: obj(sp.diet),
    prey: sp.prey ? arr(sp.prey) : null,
    reproduction: obj(sp.reproduction),
  }));
  return {
    ...meta,
    runId: meta.runId || id,
    config: obj(meta.config),
    species,
    deathCauses: arr(meta.deathCauses),
    diseases: arr(meta.diseases).map((d) => ({ ...d, hosts: arr(d.hosts), transmission: obj(d.transmission) })),
  };
}

/** Everything a run page needs. Snapshots arrive sorted by key = seq order. */
export class Run {
  constructor(id) {
    this.id = id;
    this.meta = null;
    this.index = null;
    this.snaps = [];
    this.events = [];
    this.end = null;
    this.lastKey = null;
    this.lineage = null;
  }

  async load() {
    const [meta, index, snaps, end] = await Promise.all([
      get(`runs/${this.id}/meta`),
      get(`runIndex/${this.id}`),
      get(`runs/${this.id}/snapshots`),
      get(`runs/${this.id}/end`),
    ]);
    if (!meta && !index) throw new Error("This run doesn't exist (it may have been deleted).");
    this.meta = normaliseMeta(meta, this.id);
    this.index = index || {};
    this.end = end;
    this._addSnapshots(snaps);
    this._derive();
    return this;
  }

  /** Fetch only snapshots newer than what we have. Returns true if anything changed. */
  async refresh() {
    const index = await get(`runIndex/${this.id}`);
    const changed = !this.index || !index || index.lastSeq !== this.index.lastSeq || index.status !== this.index.status;
    this.index = index || this.index;
    if (!changed) return false;
    const params = { orderBy: '"$key"' };
    if (this.lastKey) params.startAt = `"${this.lastKey}"`;
    const [snaps, end] = await Promise.all([get(`runs/${this.id}/snapshots`, params), get(`runs/${this.id}/end`)]);
    const before = this.snaps.length;
    this._addSnapshots(snaps);
    this.end = end || this.end;
    return this.snaps.length !== before || !!end;
  }

  _addSnapshots(raw) {
    const entries = Object.entries(obj(raw)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const have = new Set(this.snaps.map((s) => s._key));
    for (const [key, snap] of entries) {
      if (have.has(key) || !snap) continue;
      const n = normaliseSnapshot(snap);
      n._key = key;
      this.snaps.push(n);
      for (const e of n.events) this.events.push(e);
      if (!this.lastKey || key > this.lastKey) this.lastKey = key;
    }
    this.snaps.sort((a, b) => a.time - b.time);
    this.events.sort((a, b) => a.t - b.t);
  }

  _derive() {
    const sp = this.meta.species;
    // Species names: from meta, falling back to whatever the snapshots contain.
    let names = sp.map((s) => s.name);
    if (names.length === 0) names = arr(this.index.species);
    if (names.length === 0 && this.snaps.length) names = Object.keys(this.snaps[0].population);
    this.speciesNames = names;
    this.speciesIdx = new Map(names.map((n, i) => [n, i]));
    this.speciesByName = new Map(sp.map((s) => [s.name, s]));
    const isProducer = (n) => {
      const s = this.speciesByName.get(n);
      return s ? s.class === "Producer" || s.classChain.includes("Producer") : false;
    };
    this.producers = names.filter(isProducer);
    this.creatures = names.filter((n) => !isProducer(n));
    this.causeName = new Map(this.meta.deathCauses.map((c) => [c.id, c.displayName || c.id]));
    this.causeOrder = this.meta.deathCauses.map((c) => c.id);
  }

  get latest() { return this.snaps[this.snaps.length - 1] || null; }
  get first() { return this.snaps[0] || null; }

  get state() {
    if (this.end) return "ended";
    return runStatus(this.index);
  }

  causeLabel(id) { return this.causeName.get(id) || id; }

  /** All death-cause ids seen (meta order first, then anything new in the data). */
  allCauses() {
    const set = new Set(this.causeOrder);
    for (const s of this.snaps) for (const c of Object.keys(s.deathsByCause)) set.add(c);
    return [...set];
  }

  geneNames(species) {
    const meta = this.speciesByName.get(species);
    if (meta && meta.geneOrder.length) return meta.geneOrder;
    const latest = this.latest;
    return latest ? Object.keys(latest.genes[species] || {}) : [];
  }

  geneMeta(species, gene) {
    const meta = this.speciesByName.get(species);
    return (meta && meta.genes[gene]) || null;
  }

  async loadLineage(onProgress) {
    if (this.lineage) return this.lineage;
    onProgress && onProgress("Downloading family-tree records…");
    const raw = obj(await get(`runs/${this.id}/lineage`));
    const byId = new Map();
    for (const rec of Object.values(raw)) {
      if (!rec || rec.id == null) continue;
      byId.set(rec.id, { ...rec, parents: arr(rec.parents), genes: obj(rec.genes) });
    }
    const children = new Map();
    for (const rec of byId.values()) {
      for (const p of rec.parents) {
        if (!children.has(p)) children.set(p, []);
        children.get(p).push(rec.id);
      }
    }
    this.lineage = { byId, children };
    return this.lineage;
  }
}
