// Router + the run list, compare and "how it works" pages.
import { h, fmt, simTime, dateTime, ago, label } from "./util.js";
import { speciesColor, genericColor } from "./palette.js";
import { lineChart, chartCard, hideTip } from "./charts.js";
import { listRuns, Run, STATUS_LABEL } from "./data.js";
import { POLL_MS } from "./config.js";
import * as R from "./run.js";

const app = document.getElementById("app");
const runCache = new Map();   // id -> Run (loaded)
const uiState = new Map();    // id -> per-run UI choices (species, gene, slider…)
let pollTimer = null;
let renderToken = 0;

/* ------------------------------------------------------------------ theme */
const themeBtn = document.getElementById("themeBtn");
function themeLabel() {
  const t = document.documentElement.dataset.theme;
  themeBtn.textContent = t === "dark" ? "☾ Dark" : t === "light" ? "☀ Light" : "◐ Auto";
}
themeBtn.addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme;
  const next = cur === "light" ? "dark" : cur === "dark" ? "auto" : "light";
  if (next === "auto") { delete document.documentElement.dataset.theme; localStorage.removeItem("theme"); }
  else { document.documentElement.dataset.theme = next; localStorage.setItem("theme", next); }
  themeLabel();
  route(); // colours are computed in JS, so redraw
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!document.documentElement.dataset.theme) route(); });
themeLabel();

/* ----------------------------------------------------------------- router */
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query] = raw.split("?");
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(query || "");
  return { parts, params };
}

function setNav(name) {
  for (const a of document.querySelectorAll("[data-nav]")) a.classList.toggle("active", a.dataset.nav === name);
}

async function route() {
  const token = ++renderToken;
  clearInterval(pollTimer); pollTimer = null;
  hideTip();
  const { parts, params } = parseHash();
  try {
    if (parts[0] === "run" && parts[1]) { setNav("runs"); await runPage(parts[1], parts[2] || "overview", params, token); }
    else if (parts[0] === "compare") { setNav("compare"); await comparePage(params, token); }
    else if (parts[0] === "about") { setNav("about"); await aboutPage(token); }
    else { setNav("runs"); await runsPage(token); }
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    app.replaceChildren(h("div", { class: "notice error" }, h("b", null, "Couldn't load the data. "), String(err.message || err),
      h("div", { class: "small muted", style: { marginTop: "6px" } }, "Check your internet connection and refresh. If this keeps happening the database rules may have changed.")));
  }
}
let lastPath = parseHash().parts.join("/");
window.addEventListener("hashchange", () => {
  const path = parseHash().parts.join("/");
  if (path !== lastPath) scrollTo(0, 0); // new page: start at the top (but not when only ?c= changes)
  lastPath = path;
  route();
  app.focus({ preventScroll: true });
});

function loading(text = "Loading…") { app.replaceChildren(h("div", { class: "loading" }, text)); }

async function getRun(id) {
  if (runCache.has(id)) return runCache.get(id);
  const run = await new Run(id).load();
  runCache.set(id, run);
  return run;
}

/* --------------------------------------------------------------- run list */
async function runsPage(token) {
  if (!app.firstChild) loading("Loading runs…");
  const runs = await listRuns();
  if (token !== renderToken) return;
  const live = runs.filter((r) => r.state === "live");
  const view = h("div", null,
    h("div", { class: "page-head" }, h("div", { class: "grow" },
      h("h1", null, "Natural selection, live"),
      h("p", { class: "prose" }, "A Roblox simulation of plants, herbivores, omnivores, predators and decomposers. Every creature carries genes that get passed to its young with small random mutations. ",
        "The ones best suited to survive have more babies, so the population's genes shift over time. Each run below is one simulated world."))),
    live.length ? h("div", { class: "notice" }, h("span", { class: "status live" }, h("span", { class: "dot" }), "Live"), "  A simulation is running right now. ",
      h("a", { href: `#/run/${live[0].id}/overview` }, "Watch it →")) : null,
    runs.length ? h("section", { class: "card run-list" },
      h("div", { class: "table-wrap", style: { maxHeight: "none" } }, h("table", { class: "data" },
        h("thead", null, h("tr", null, ["Started", "Status", "Sim time", "Population (latest)", "Seed", ""].map((c, i) => h("th", { class: i === 2 ? "n" : null }, c)))),
        h("tbody", null, runs.map((r) => h("tr", { class: "clickable", onclick: () => { location.hash = `#/run/${r.id}/overview`; } },
          h("td", null, h("a", { href: `#/run/${r.id}/overview` }, dateTime(r.startedAt)), h("div", { class: "small muted" }, r.updatedAt ? `updated ${ago(r.updatedAt)}` : "")),
          h("td", null, h("span", { class: `status ${r.state}` }, h("span", { class: "dot" }), STATUS_LABEL[r.state])),
          h("td", { class: "n" }, simTime(r.lastTime)),
          h("td", null, h("span", { class: "species-dots" }, r.species.map((sp, i) => h("span", { style: { marginRight: "10px", whiteSpace: "nowrap" } },
            h("span", { class: "swatch", style: { background: speciesColor(i) } }), `${sp} `, h("b", { class: "num" }, fmt(r.population[sp] ?? 0)))))),
          h("td", null, h("code", null, String(r.seed ?? "–"))),
          h("td", null, h("a", { href: `#/compare?a=${r.id}`, onclick: (e) => e.stopPropagation() }, "compare")))))))) :
      h("div", { class: "card empty-state" }, "No runs yet. Press Play in Roblox Studio and a run appears here within a few seconds."));
  app.replaceChildren(view);
  // keep the list fresh
  pollTimer = setInterval(() => { if (token === renderToken) runsPage(token).catch(() => {}); }, POLL_MS * 2);
}

/* --------------------------------------------------------------- run page */
async function runPage(id, tab, params, token) {
  if (!runCache.has(id)) loading("Loading run…");
  const run = await getRun(id);
  if (token !== renderToken) return;
  if (!uiState.has(id)) uiState.set(id, {});
  const ui = uiState.get(id);
  if (params.get("c")) ui.creature = parseInt(params.get("c"), 10);

  const content = h("div");
  const header = h("div");
  const render = () => {
    if (token !== renderToken) return;
    header.replaceChildren(R.runHeader(run, tab));
    let view;
    const rerender = () => render();
    const navigateCreature = (cid) => { location.hash = `#/run/${id}/family?c=${cid}`; };
    switch (tab) {
      case "evolution": view = R.evolutionTab(run, ui, rerender); break;
      case "deaths": view = R.deathsTab(run); break;
      case "disease": view = R.diseaseTab(run); break;
      case "family": view = R.familyTab(run, ui, rerender, navigateCreature); break;
      case "events": view = R.eventsTab(run); break;
      case "rules": view = R.rulesTab(run); break;
      default: view = R.overviewTab(run);
    }
    content.replaceChildren(view);
  };
  app.replaceChildren(header, content);
  render();

  // Live updates: only while the run is still going.
  const poll = async () => {
    if (token !== renderToken) return;
    if (run.state === "ended") return;
    try {
      const changed = await run.refresh();
      if (changed && token === renderToken) {
        // Don't redraw under the user's hands while they're playing the histogram or reading a tooltip.
        if (ui.playing) return;
        if (tab === "family") { header.replaceChildren(R.runHeader(run, tab)); return; }
        const y = scrollY;
        render();
        scrollTo(0, y);
      }
    } catch (e) { console.warn("refresh failed", e); }
  };
  if (run.state !== "ended") pollTimer = setInterval(poll, POLL_MS);
}

/* ---------------------------------------------------------------- compare */
async function comparePage(params, token) {
  loading("Loading runs…");
  const runs = await listRuns();
  if (token !== renderToken) return;
  if (runs.length < 1) { app.replaceChildren(h("div", { class: "card empty-state" }, "No runs to compare yet.")); return; }
  let a = params.get("a") || runs[0].id;
  let b = params.get("b") || (runs.find((r) => r.id !== a) || runs[0]).id;
  const metric = params.get("m") || "pop:Rabbit";
  const setParams = (next) => {
    const p = new URLSearchParams({ a, b, m: metric, ...next });
    location.hash = `#/compare?${p}`;
  };
  const runLabel = (r) => `${dateTime(r.startedAt)} · seed ${r.seed ?? "?"} · ${simTime(r.lastTime)}`;
  const pick = (val, key) => h("select", { onchange: (e) => setParams({ [key]: e.target.value }) },
    runs.map((r) => h("option", { value: r.id, selected: r.id === val ? true : null }, runLabel(r))));

  const [ra, rb] = await Promise.all([getRun(a), getRun(b)]);
  if (token !== renderToken) return;
  // Metric options: populations, then every species·gene pair both runs know.
  const opts = [];
  const names = [...new Set([...ra.speciesNames, ...rb.speciesNames])];
  for (const sp of names) opts.push([`pop:${sp}`, `Population: ${sp}`]);
  for (const sp of names) {
    const genes = [...new Set([...ra.geneNames(sp), ...rb.geneNames(sp)])]
      .filter((g) => ((ra.geneMeta(sp, g) || rb.geneMeta(sp, g) || {}).kind !== "discrete")); // face pictures have no average
    for (const g of genes) opts.push([`gene:${sp}:${g}`, `Gene: ${sp} · ${label(g)}`]);
  }
  opts.push(["deaths:total", "Deaths per interval (all)"]);
  const [kind, sp, g] = metric.split(":");
  const valueOf = (run, sn) => {
    if (kind === "pop") return sn.population[sp] ?? 0;
    if (kind === "gene") return sn.genes[sp] && sn.genes[sp][g] ? sn.genes[sp][g].mean : null;
    if (kind === "deaths") return Object.values(sn.deathsByCause).reduce((x, y) => x + y, 0);
    return null;
  };
  const series = (run, name, idx) => ({ name, color: genericColor(idx), points: run.snaps.map((sn) => [sn.time, valueOf(run, sn)]).filter(([, v]) => v != null) });
  const metricLabel = (opts.find(([k]) => k === metric) || [null, metric])[1];

  // Settings that differ between the two runs
  const flat = (run) => {
    const out = { seed: run.meta.seed };
    const walk = (o, p) => { for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === "object" && !Array.isArray(v)) walk(v, `${p}${k}.`); else out[`${p}${k}`] = JSON.stringify(v); } };
    walk(run.meta.config, "");
    for (const s of run.meta.species) out[`${s.name}.initialCount`] = s.initialCount;
    return out;
  };
  const fa = flat(ra), fb = flat(rb);
  const diff = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => String(fa[k]) !== String(fb[k]));

  app.replaceChildren(h("div", null,
    h("div", { class: "page-head" }, h("div", { class: "grow" }, h("h1", null, "Compare two runs"),
      h("p", null, "Change one setting in Roblox (like the seed, sunlight, or a disease), run it again, and compare the results here. That's an experiment."))),
    h("div", { class: "filters" },
      h("label", null, h("span", { class: "swatch line", style: { background: genericColor(0) } }), "Run A", pick(a, "a")),
      h("label", null, h("span", { class: "swatch line", style: { background: genericColor(1) } }), "Run B", pick(b, "b")),
      h("label", null, "Measure", h("select", { onchange: (e) => setParams({ m: e.target.value }) },
        opts.map(([k, t]) => h("option", { value: k, selected: k === metric ? true : null }, t))))),
    h("div", { class: "grid" }, chartCard({
      key: "compare", csvName: "compare",
      title: metricLabel, sub: a === b ? "Both selections are the same run. Pick a different Run B." : "Run A vs run B over sim time.",
      render: (el) => lineChart(el, { series: [series(ra, "Run A", 0), series(rb, "Run B", 1)], zero: kind !== "gene", height: 300 }),
    })),
    h("section", { class: "card", style: { marginTop: "16px" } },
      h("h3", null, "What's different between the runs"),
      diff.length ? h("div", { class: "table-wrap", style: { marginTop: "8px" } }, h("table", { class: "data" },
        h("thead", null, h("tr", null, h("th", null, "Setting"), h("th", null, "Run A"), h("th", null, "Run B"))),
        h("tbody", null, diff.map((k) => h("tr", null, h("td", null, k), h("td", null, String(fa[k] ?? "–")), h("td", null, String(fb[k] ?? "–")))))))
        : h("p", { class: "muted" }, "Same settings. Only the random seed would make them differ."))));
}

/* ------------------------------------------------------------ how it works */
async function aboutPage(token) {
  // Use the newest run's settings so the numbers here match the real simulation.
  let run = null;
  try { const runs = await listRuns(); if (runs.length) run = await getRun(runs[0].id); } catch { /* page still works without data */ }
  if (token !== renderToken) return;
  const species = run ? run.meta.species : [];
  const sec = (title, ...body) => h("section", { class: "card prose", style: { marginBottom: "16px" } }, h("h3", null, title), ...body);
  app.replaceChildren(h("div", null,
    h("div", { class: "page-head" }, h("div", { class: "grow" }, h("h1", null, "How the simulation works"),
      h("p", null, "Natural selection needs three things: variation, inheritance, and some individuals surviving and reproducing more than others. This simulation has all three."))),
    sec("1. A world with a food web",
      h("p", null, "Plants (producers) grow using sunlight. Herbivores eat plants, carnivores hunt animals, omnivores eat both, and detritivores (decomposers) eat dead bodies. Every action costs energy; an animal that runs out of energy starves."),
      species.length ? h("ul", null, species.map((sp, i) => h("li", null, h("span", { class: "swatch", style: { background: speciesColor(i) } }), h("b", null, sp.name), ` is a ${sp.class.toLowerCase()}`,
        sp.prey ? `, hunting ${sp.prey.join(" and ").toLowerCase()}s` : "", `, ${(sp.reproduction.strategy || "").toLowerCase()} reproduction.`))) : null),
    sec("2. Genes (variation and inheritance)",
      h("p", null, "Every creature has two copies of each gene, one from each parent (asexual species copy their single parent). Genes control things like speed, size, how far it can sense, how long it lives, how many babies it has and how resistant it is to disease."),
      h("p", null, "When a baby is born, each gene has a small chance to mutate: its value shifts a little at random. That's where new variation comes from."),
      h("p", null, "Each goobler's face is genetic too: its eyes and mouth are picked by two genes with several variants each. The variant earlier in the list is dominant, so a goobler can carry a hidden (recessive) face and pass it to its babies. Its colour (hue and saturation) is inherited the same way."),
      h("p", null, "Every gene has a cost. Faster animals burn more energy and bigger bodies need more food, so there's no single \"best\" value. The environment decides what works.")),
    sec("3. Selection",
      h("p", null, "Creatures die from starvation, old age, being eaten, or disease. Whoever survives longer and gathers more energy has more babies, so their genes become more common. Watch the ", h("b", null, "Evolution"), " tab: if the average of a gene keeps drifting one way, selection is pushing it."),
      h("p", null, "The ", h("b", null, "hue"), " gene (body colour) has no effect on survival at all. It's a built-in control: any change in it is just random drift, which shows what change ", h("i", null, "without"), " selection looks like.")),
    sec("4. Disease",
      h("p", null, "At set times an outbreak infects a few individuals. Disease spreads to nearby hosts, drains energy and can kill. Survivors are immune for a while. The disease can mutate into new strains that are more or less deadly. Because the resistance gene lowers the chance of infection, outbreaks should push resistance up.")),
    sec("5. Where this data comes from",
      h("p", null, "The simulation runs on a Roblox server. Every 10 sim-seconds it measures everything (population, average and spread of every gene, deaths by cause, disease counts) and sends it to a small Cloudflare Worker, which stores it in a Firebase database. This website reads that database, so the charts update live while the simulation runs."),
      h("p", null, "Each run has a ", h("b", null, "seed"), ": the same seed and settings replay the same random events, so experiments can be repeated.")),
    sec("Reading the charts",
      h("ul", null,
        h("li", null, "Hover (or tab to a chart and use the arrow keys) to see exact values."),
        h("li", null, "Every chart has a ", h("b", null, "Table"), " button to see the numbers, and ", h("b", null, "CSV"), " to download them for a spreadsheet."),
        h("li", null, "The shaded band around a trait line is ±1 standard deviation: how varied the population is. Selection usually narrows it; mutation widens it."),
        h("li", null, "Vertical lines mark events like disease outbreaks and extinctions."))),
  ));
}

route();
