// The run page: header + tabs (Overview, Evolution, Deaths, Disease, Family tree, Events, Species & rules).
import { h, fmt, simTime, dateTime, label, sum, esc, download, toCSV } from "./util.js";
import { speciesColor, genericColor } from "./palette.js";
import { lineChart, stackedBars, hBars, histogram, chartCard, tableEl, legendEl } from "./charts.js";
import { STATUS_LABEL } from "./data.js";

export const TABS = [
  ["overview", "Overview"],
  ["evolution", "Evolution"],
  ["deaths", "Deaths"],
  ["disease", "Disease"],
  ["family", "Family tree"],
  ["events", "Events"],
  ["rules", "Species & rules"],
];

/* ---------------------------------------------------------------- helpers */
const color = (run, species) => speciesColor(run.speciesIdx.has(species) ? run.speciesIdx.get(species) : 99);

// Discrete genes (eyes, mouth) are picture choices, not amounts: an average of
// "face #3" means nothing, so we track how many variants survive instead.
const isDiscrete = (run, sp, g) => (run.geneMeta(sp, g) || {}).kind === "discrete";
const variantsPresent = (gs) => (gs && gs.hist ? gs.hist.filter((c) => c > 0).length : null);
const variantLabels = (gm) => Array.from({ length: (gm.max ?? 1) - (gm.min ?? 1) + 1 }, (_, i) => `#${(gm.min ?? 1) + i}`);

function points(run, fn) {
  const out = [];
  for (const snap of run.snaps) {
    const v = fn(snap);
    if (v != null && !Number.isNaN(v)) out.push([snap.time, v]);
  }
  return out;
}

export function eventText(run, e) {
  const d = e.data || {};
  switch (e.kind) {
    case "run_start": return `Simulation started (seed ${d.seed ?? "?"})`;
    case "outbreak": return `${d.disease} outbreak: ${d.infected ?? "?"} ${d.species || "individuals"} infected (strain ${d.strain ?? "?"})`;
    case "new_strain": return `${d.disease} mutated into strain ${d.strain} from strain ${d.parent} (virulence ${fmt(d.virulence)}, spread ${fmt(d.transmissibility)})`;
    case "extinction": return `${d.species} went extinct`;
    case "immigration": return `${d.count} ${d.species} arrived from outside`;
    default: return `${label(e.kind)} ${Object.keys(d).length ? JSON.stringify(d) : ""}`;
  }
}

function markers(run, kinds = ["outbreak", "extinction"], filter) {
  return run.events.filter((e) => kinds.includes(e.kind) && (!filter || filter(e))).map((e) => ({
    x: e.t,
    label: e.kind === "outbreak" ? `${e.data.disease} outbreak` : e.kind === "extinction" ? `${e.data.species} extinct` : eventText(run, e),
  }));
}

function tile(labelText, value, note) {
  return h("div", { class: "tile" }, h("div", { class: "label" }, labelText), h("div", { class: "value" }, value), note ? h("div", { class: "note" }, note) : null);
}

function statusEl(state) {
  return h("span", { class: `status ${state}` }, h("span", { class: "dot", "aria-hidden": "true" }), STATUS_LABEL[state] || state);
}

/* ----------------------------------------------------------------- header */
export function runHeader(run, tab) {
  const latest = run.latest;
  const title = `Run started ${dateTime(run.meta.startedAt || run.index.startedAt)}`;
  return h("div", null,
    h("div", { class: "page-head" },
      h("div", { class: "grow" },
        h("div", { class: "small muted" }, h("a", { href: "#/" }, "← All runs")),
        h("h1", { style: { marginTop: "6px" } }, title),
        h("p", null, statusEl(run.state), "  ·  seed ", h("code", null, String(run.meta.seed ?? run.index.seed ?? "?")),
          "  ·  sim time ", h("b", { class: "num" }, simTime(latest ? latest.time : 0)),
          "  ·  ", `${run.snaps.length} snapshots`,
          run.state === "live" ? h("span", { class: "muted" }, "  ·  updates automatically") : null)),
      h("div", null, h("a", { class: "btn", href: `#/compare?a=${run.id}` }, "Compare with another run"))),
    h("nav", { class: "tabs", "aria-label": "Run sections" },
      TABS.map(([id, name]) => h("a", { href: `#/run/${run.id}/${id}`, class: id === tab ? "active" : null, "aria-current": id === tab ? "page" : null }, name))));
}

/* --------------------------------------------------------------- overview */
export function overviewTab(run) {
  const latest = run.latest;
  if (!latest) return h("div", { class: "empty-state" }, "Waiting for the first snapshot… (one arrives every few seconds of sim time)");
  const totals = latest.totals;
  const creaturesAlive = sum(run.creatures.map((sp) => latest.population[sp]));
  const plantsAlive = sum(run.producers.map((sp) => latest.population[sp]));
  let gen = { sp: "–", max: 0 };
  for (const [sp, g] of Object.entries(latest.generations)) if ((g.max || 0) > gen.max) gen = { sp, max: g.max };
  const extinct = run.creatures.filter((sp) => (latest.population[sp] || 0) === 0);

  const tiles = h("div", { class: "tiles" },
    tile("Sim time", simTime(latest.time), `${run.snaps.length} snapshots`),
    tile("Creatures alive", fmt(creaturesAlive), extinct.length ? `extinct: ${extinct.join(", ")}` : `${run.creatures.length} species`),
    tile("Plants alive", fmt(plantsAlive)),
    tile("Births", fmt(totals.births), "since the start"),
    tile("Deaths", fmt(totals.deaths), "since the start"),
    tile("Mutations", fmt(totals.mutations), "genes changed at birth"),
    tile("Highest generation", fmt(gen.max), gen.sp),
    tile("Infections", fmt(totals.infections), "all diseases"));

  const mk = markers(run);
  const popCard = chartCard({
    key: "pop-creatures", csvName: "population-creatures",
    title: "Creature populations",
    sub: "Living animals of each species. Predators lag behind their prey, which gives the classic boom-and-bust cycles.",
    render: (el) => lineChart(el, {
      series: run.creatures.map((sp) => ({ name: sp, color: color(run, sp), points: points(run, (sn) => sn.population[sp] ?? 0) })),
      markers: mk, ariaLabel: "Creature population over time",
    }),
  });
  const plantCard = chartCard({
    key: "pop-plants", csvName: "population-plants",
    title: run.producers.length === 1 ? `${run.producers[0]} (plants)` : "Plant populations",
    sub: "Producers grow from sunlight; herbivores and omnivores graze them down.",
    render: (el) => lineChart(el, {
      series: run.producers.map((sp) => ({ name: sp, color: color(run, sp), points: points(run, (sn) => sn.population[sp] ?? 0) })),
      markers: mk, height: 200,
    }),
  });

  // Food-web energy: colour each class like the species that belongs to it (when there's exactly one).
  const classes = Object.keys(latest.biomassByClass);
  const classColor = (cls) => {
    const members = run.meta.species.filter((sp) => sp.class === cls);
    return members.length === 1 ? color(run, members[0].name) : genericColor(classes.indexOf(cls) + 5);
  };
  const classLabel = (cls) => {
    const members = run.meta.species.filter((sp) => sp.class === cls).map((sp) => sp.name);
    return members.length ? `${cls} (${members.join(", ")})` : cls;
  };
  const energyCard = chartCard({
    key: "biomass", csvName: "energy-by-class",
    title: "Energy stored at each level of the food web",
    sub: "Total energy held in living bodies. Energy is lost at every step up the food chain, so each level holds less than the one it eats.",
    render: (el) => lineChart(el, {
      series: classes.map((cls) => ({ name: classLabel(cls), color: classColor(cls), points: points(run, (sn) => sn.biomassByClass[cls] ?? 0) })),
      height: 240,
    }),
  });
  const birthsCard = chartCard({
    key: "births", csvName: "births-per-interval",
    title: "Births per snapshot interval",
    sub: `Babies born in each ${run.meta.config.SnapshotInterval || 10}-second window (founders not counted).`,
    render: (el) => stackedBars(el, {
      x: run.snaps.map((sn) => sn.time),
      series: run.speciesNames.map((sp) => ({ name: sp, color: color(run, sp), values: run.snaps.map((sn) => sn.births[sp] || 0) })),
      legendAlways: true,
    }),
  });
  const genCard = chartCard({
    key: "generations", csvName: "generations",
    title: "Generations reached",
    sub: "The highest generation alive. Fast breeders evolve faster because there are more generations for selection to act on.",
    render: (el) => lineChart(el, {
      series: run.speciesNames.map((sp) => ({ name: sp, color: color(run, sp), points: points(run, (sn) => sn.generations[sp] ? sn.generations[sp].max : null) })),
      height: 220,
    }),
  });

  return h("div", null, tiles,
    h("div", { class: "grid" }, popCard),
    h("div", { class: "grid two", style: { marginTop: "16px" } }, plantCard, energyCard, birthsCard, genCard));
}

/* -------------------------------------------------------------- evolution */
export function evolutionTab(run, ui, rerender) {
  const latest = run.latest;
  if (!latest) return h("div", { class: "empty-state" }, "Waiting for data…");
  const speciesList = run.speciesNames.filter((sp) => run.geneNames(sp).length);
  if (!ui.species || !speciesList.includes(ui.species)) ui.species = speciesList.find((sp) => sp === "Rabbit") || run.creatures[0] || speciesList[0];
  const genes = run.geneNames(ui.species);
  if (!ui.gene || !genes.includes(ui.gene)) ui.gene = genes.includes("speed") ? "speed" : genes[0];
  const sp = ui.species, g = ui.gene;
  const gm = run.geneMeta(sp, g) || {};
  const series = run.snaps.filter((sn) => sn.genes[sp] && sn.genes[sp][g]).map((sn) => ({ t: sn.time, ...sn.genes[sp][g] }));
  const first = series[0], last = series[series.length - 1];
  const discrete = gm.kind === "discrete";

  const filters = h("div", { class: "filters" },
    h("label", null, "Species",
      h("select", { onchange: (e) => { ui.species = e.target.value; ui.histIndex = null; rerender(); } },
        speciesList.map((n) => h("option", { value: n, selected: n === sp ? true : null }, n)))),
    h("label", null, "Gene",
      h("select", { onchange: (e) => { ui.gene = e.target.value; ui.histIndex = null; rerender(); } },
        genes.map((n) => h("option", { value: n, selected: n === g ? true : null }, label(n))))),
    h("span", { class: "muted small" }, "Every chart on this tab follows these two choices."));

  // Headline
  let headline = null;
  if (discrete && first && last) {
    const a = variantsPresent(first), b = variantsPresent(last);
    const top = last.hist.indexOf(Math.max(...last.hist));
    const total = last.hist.reduce((x, y) => x + y, 0) || 1;
    headline = h("div", { class: "notice" },
      h("b", null, `${b} of ${last.hist.length} ${label(g).toLowerCase()} variants still around`), ` (${a} at ${simTime(first.t)}). Most common now: `,
      h("b", null, `#${(gm.min ?? 1) + top}`), ` on ${Math.round((last.hist[top] / total) * 100)}% of ${sp}.`,
      h("div", { class: "small muted", style: { marginTop: "4px" } }, (gm.description || "") +
        " Variants vanish by chance (genetic drift) because the face doesn't help survival, and recessive ones can hide for generations and reappear."));
  } else if (first && last) {
    const change = last.mean - first.mean;
    const pct = first.mean ? (change / Math.abs(first.mean)) * 100 : 0;
    const dir = Math.abs(pct) < 1 ? "has barely changed" : change > 0 ? "has risen" : "has fallen";
    headline = h("div", { class: "notice" },
      h("b", null, `${sp} ${label(g).toLowerCase()} ${dir}`), `: average ${fmt(first.mean)} at ${simTime(first.t)} → ${fmt(last.mean)} at ${simTime(last.t)} `,
      h("span", { class: "muted" }, `(${change >= 0 ? "+" : ""}${fmt(pct, 1)}%)`),
      gm.description ? h("div", { class: "small muted", style: { marginTop: "4px" } }, gm.description) : null);
  }

  const trend = discrete ? chartCard({
    key: "trait-trend-discrete", csvName: `variants-${sp}-${g}`,
    title: `${label(g)} variants still present (${sp})`,
    sub: "How many different variants at least one living goobler shows. It can only drop by drift or rise by mutation.",
    render: (el) => lineChart(el, {
      series: [{ name: "Variants present", color: color(run, sp), points: series.map((x) => [x.t, variantsPresent(x)]) }],
      yMin: 0, yMax: (gm.max ?? 1) - (gm.min ?? 1) + 1, clampMax: true, legend: false, directLabels: false,
      markers: markers(run), height: 260,
    }),
  }) : chartCard({
    key: "trait-trend", csvName: `trait-${sp}-${g}`,
    title: `${label(g)} of ${sp} over time`,
    sub: "Line = population average; shaded band = ±1 standard deviation (how varied the population is). The flat line is where the run started.",
    render: (el) => lineChart(el, {
      series: [{ name: `${sp} average`, color: color(run, sp), points: series.map((x) => [x.t, x.mean]), band: series.map((x) => [x.t, x.mean - (x.sd || 0), x.mean + (x.sd || 0)]) }],
      refs: first ? [{ y: first.mean, label: `start ${fmt(first.mean)}` }] : [],
      zero: false, bandLabel: "±1 sd", legend: false, directLabels: false,
      markers: markers(run), height: 260,
    }),
  });

  // Histogram with a time slider
  const idxMax = run.snaps.length - 1;
  const hi = ui.histIndex == null ? idxMax : Math.min(ui.histIndex, idxMax);
  const snapAt = run.snaps[hi];
  const histFor = (sn) => sn && sn.genes[sp] && sn.genes[sp][g] ? sn.genes[sp][g].hist : null;
  const firstHist = run.snaps.map(histFor).find((x) => x && x.length);
  const slider = h("input", { type: "range", min: 0, max: idxMax, value: hi, "aria-label": "Snapshot time" });
  const timeLbl = h("span", { class: "num", style: { minWidth: "56px" } }, simTime(snapAt ? snapAt.time : 0));
  const playBtn = h("button", { class: "chip-btn", type: "button" }, ui.playing ? "Pause" : "Play");
  let histCard;
  const histBody = (el) => {
    const sn = run.snaps[ui.histIndex == null ? idxMax : Math.min(ui.histIndex, idxMax)];
    return histogram(el, {
      counts: histFor(sn) || [], ghost: firstHist, min: gm.min ?? 0, max: gm.max ?? 1, color: color(run, sp),
      labels: discrete ? variantLabels(gm) : null,
      nowName: `At ${simTime(sn ? sn.time : 0)}`, ghostName: "Start of run", refX: gm.default, height: 230,
    });
  };
  histCard = chartCard({
    key: "trait-hist", csvName: `distribution-${sp}-${g}`,
    title: `Distribution of ${label(g).toLowerCase()} (${sp})`,
    sub: discrete
      ? "Share of the population showing each variant (#1 = first in the list, most dominant). The outline is the start of the run. Drag the slider or press Play."
      : `Share of the population in each range, across the gene's full range ${fmt(gm.min)}–${fmt(gm.max)}. The outline is the start of the run. Drag the slider or press Play to watch it shift.`,
    render: histBody,
  });
  slider.addEventListener("input", () => {
    ui.histIndex = +slider.value === idxMax ? null : +slider.value;
    timeLbl.textContent = simTime(run.snaps[+slider.value].time);
    histCard.redraw();
  });
  playBtn.addEventListener("click", () => {
    if (ui.playing) { clearInterval(ui.playing); ui.playing = null; playBtn.textContent = "Play"; return; }
    let i = +slider.value >= idxMax ? 0 : +slider.value;
    playBtn.textContent = "Pause";
    ui.playing = setInterval(() => {
      if (!slider.isConnected) { clearInterval(ui.playing); ui.playing = null; return; }
      slider.value = i; slider.dispatchEvent(new Event("input"));
      i++;
      if (i > idxMax) { clearInterval(ui.playing); ui.playing = null; playBtn.textContent = "Play"; }
    }, Math.max(60, Math.min(400, 6000 / Math.max(1, idxMax))));
  });
  histCard.append(h("div", { class: "slider-row" }, playBtn, slider, timeLbl));

  // Small multiples: every gene of this species
  const minis = h("div", { class: "grid multiples" }, genes.map((gene) => {
    const disc = isDiscrete(run, sp, gene);
    const ser = run.snaps.filter((sn) => sn.genes[sp] && sn.genes[sp][gene])
      .map((sn) => [sn.time, disc ? variantsPresent(sn.genes[sp][gene]) : sn.genes[sp][gene].mean]);
    const a = ser[0], b = ser[ser.length - 1];
    const pct = a && b && a[1] ? ((b[1] - a[1]) / Math.abs(a[1])) * 100 : 0;
    const deltaText = !b ? "–" : disc ? `${a[1]} → ${b[1]} variants` : `${fmt(a[1])} → ${fmt(b[1])}  (${pct >= 0 ? "+" : ""}${fmt(pct, 1)}%)`;
    const chartEl = h("div");
    const card = h("button", { class: `card mini${gene === g ? " selected" : ""}`, type: "button", style: { textAlign: "left", font: "inherit", color: "inherit" },
      onclick: () => { ui.gene = gene; ui.histIndex = null; rerender(); window.scrollTo({ top: 0, behavior: "smooth" }); } },
      h("div", { class: "mini-head" }, h("h3", null, label(gene)),
        h("span", { class: "delta" }, deltaText)),
      chartEl);
    requestAnimationFrame(() => lineChart(chartEl, {
      series: [{ name: label(gene), color: color(run, sp), points: ser }], compact: true, zero: disc, height: 90, legend: false,
      refs: a ? [{ y: a[1] }] : [],
    }));
    return card;
  }));

  // Same gene across every species that has it
  const sharing = run.speciesNames.filter((n) => run.geneNames(n).includes(g));
  const across = sharing.length > 1 && !discrete ? chartCard({
    key: "trait-across", csvName: `trait-${g}-all-species`,
    title: `${label(g)}: every species`,
    sub: "Average value per species. Watch predators and prey push each other (an evolutionary arms race).",
    render: (el) => lineChart(el, {
      series: sharing.map((n) => ({ name: n, color: color(run, n), points: points(run, (sn) => sn.genes[n] && sn.genes[n][g] ? sn.genes[n][g].mean : null) })),
      zero: false, height: 240,
    }),
  }) : null;

  // Mutation counts per gene (all species, whole run)
  const mutTotals = {};
  for (const sn of run.snaps) for (const [gene, n] of Object.entries(sn.mutations.byGene)) mutTotals[gene] = (mutTotals[gene] || 0) + n;
  const mutCard = chartCard({
    key: "mutations", csvName: "mutations-by-gene",
    title: "Mutations by gene (all species, whole run)",
    sub: "How often each gene changed randomly at birth. Mutation creates variety; selection decides which variants spread.",
    render: (el) => hBars(el, {
      rows: Object.entries(mutTotals).sort((a, b) => b[1] - a[1]).map(([gene, n]) => ({ label: label(gene), value: n, color: genericColor(0) })),
      labelTitle: "Gene", valueName: "Mutations",
    }),
  });

  return h("div", null, filters, headline,
    h("div", { class: "grid two" }, trend, histCard),
    h("h2", null, `All genes of ${sp}`),
    h("p", { class: "muted small" }, "Average value over time. Click one to explore it above. The flat line is the starting value."),
    minis,
    h("div", { class: "grid two", style: { marginTop: "16px" } }, across, mutCard));
}

/* ----------------------------------------------------------------- deaths */
export function deathsTab(run) {
  if (!run.latest) return h("div", { class: "empty-state" }, "Waiting for data…");
  const causes = run.allCauses();
  const cColor = (c) => genericColor(causes.indexOf(c));
  const perInterval = chartCard({
    key: "deaths-interval", csvName: "deaths-by-cause",
    title: "Deaths by cause over time",
    sub: "Each bar is one stretch of sim time, split by what killed them. Plants dying of old age or being grazed are included.",
    render: (el) => stackedBars(el, {
      x: run.snaps.map((sn) => sn.time),
      series: causes.map((c) => ({ name: run.causeLabel(c), color: cColor(c), values: run.snaps.map((sn) => sn.deathsByCause[c] || 0) })),
      legendAlways: true, height: 260,
    }),
  });
  const cum = {};
  for (const sn of run.snaps) for (const [sp, byCause] of Object.entries(sn.deaths)) {
    cum[sp] = cum[sp] || {};
    for (const [c, n] of Object.entries(byCause)) cum[sp][c] = (cum[sp][c] || 0) + n;
  }
  const bySpecies = (list, key, title, sub) => chartCard({
    key, csvName: key, title, sub,
    render: (el) => hBars(el, {
      rows: list.map((sp) => ({ label: sp, dot: color(run, sp), segments: causes.map((c) => ({ name: run.causeLabel(c), color: cColor(c), value: (cum[sp] || {})[c] || 0 })) })),
      segmentNames: causes.map((c) => run.causeLabel(c)), labelTitle: "Species",
      legend: causes.map((c) => ({ name: run.causeLabel(c), color: cColor(c) })),
    }),
  });
  const causeTotals = causes.map((c) => ({ c, n: sum(run.snaps.map((sn) => sn.deathsByCause[c] || 0)) })).sort((a, b) => b.n - a.n);
  const totalsCard = chartCard({
    key: "deaths-total", csvName: "deaths-total-by-cause",
    title: "All deaths by cause",
    sub: "Whole run, every species.",
    render: (el) => hBars(el, { rows: causeTotals.map(({ c, n }) => ({ label: run.causeLabel(c), value: n, color: cColor(c), dot: cColor(c) })), labelTitle: "Cause", valueName: "Deaths" }),
  });
  const descr = h("div", { class: "card" }, h("h3", null, "What each cause means"),
    h("dl", { class: "kv", style: { marginTop: "8px" } }, run.meta.deathCauses.flatMap((c) => [
      h("dt", null, h("span", { class: "swatch", style: { background: cColor(c.id) } }), c.displayName || c.id),
      h("dd", null, c.description || "", c.enabled === false ? h("span", { class: "muted" }, " (turned off in this run)") : null)])));
  return h("div", null,
    h("div", { class: "grid" }, perInterval),
    h("div", { class: "grid two", style: { marginTop: "16px" } },
      bySpecies(run.creatures, "deaths-creatures", "Creature deaths by species", "Whole run, split by cause."),
      totalsCard,
      run.producers.length ? bySpecies(run.producers, "deaths-plants", "Plant deaths", "Whole run, split by cause.") : null,
      descr));
}

/* ---------------------------------------------------------------- disease */
export function diseaseTab(run) {
  if (!run.latest) return h("div", { class: "empty-state" }, "Waiting for data…");
  const diseases = run.meta.diseases.length ? run.meta.diseases.map((d) => d.id) : Object.keys(run.latest.disease);
  if (!diseases.length) return h("div", { class: "empty-state" }, "This run has no diseases.");
  const sirNames = ["Healthy (can catch it)", "Infected", "Recovered (immune)"];
  const out = [h("p", { class: "muted prose" },
    "Diseases spread between nearby hosts. Infected individuals lose energy and can die. Survivors are immune for a while. ",
    "The disease-resistance gene lowers the chance of catching it, so outbreaks should push resistance up: natural selection you can watch.")];

  for (const id of diseases) {
    const dm = run.meta.diseases.find((d) => d.id === id) || { id, hosts: [] };
    const name = dm.displayName || id;
    const hostSpecies = run.speciesNames.filter((sp) => {
      const m = run.speciesByName.get(sp);
      return m && dm.hosts.some((cls) => m.classChain.includes(cls) || m.class === cls);
    });
    const mk = markers(run, ["outbreak"], (e) => e.data.disease === id);
    const snaps = run.snaps.filter((sn) => sn.disease[id]);
    const totalInf = sum(snaps.map((sn) => sn.disease[id].newInfections || 0));
    const peak = Math.max(0, ...snaps.map((sn) => (sn.disease[id].incubating || 0) + (sn.disease[id].symptomatic || 0)));

    out.push(h("h2", null, `${name}`, h("span", { class: "muted small", style: { fontWeight: 400 } }, `  infects ${hostSpecies.join(", ") || dm.hosts.join(", ")}`)));
    out.push(h("div", { class: "tiles" },
      tile("Infections so far", fmt(totalInf)),
      tile("Peak infected at once", fmt(peak)),
      tile("Deaths from disease", fmt(sum(run.snaps.map((sn) => sum(hostSpecies.map((sp) => (sn.deaths[sp] || {}).Disease || 0)))))),
      tile("Outbreaks", fmt(mk.length), dm.incubation ? `incubation ${dm.incubation}s, lasts ${dm.duration}s` : null)));

    const sir = chartCard({
      key: `sir-${id}`, csvName: `epidemic-${id}`,
      title: `${name}: epidemic curve`,
      sub: "Hosts that are healthy, infected (incubating or sick), and recovered. Vertical lines mark outbreaks.",
      render: (el) => lineChart(el, {
        series: [
          { name: sirNames[0], color: genericColor(0), points: snaps.map((sn) => [sn.time, sn.disease[id].susceptible || 0]) },
          { name: sirNames[1], color: genericColor(1), points: snaps.map((sn) => [sn.time, (sn.disease[id].incubating || 0) + (sn.disease[id].symptomatic || 0)]) },
          { name: sirNames[2], color: genericColor(2), points: snaps.map((sn) => [sn.time, sn.disease[id].recovered || 0]) },
        ],
        markers: mk, height: 250,
      }),
    });
    const resist = hostSpecies.some((sp) => run.geneNames(sp).includes("diseaseResistance")) ? chartCard({
      key: `resist-${id}`, csvName: `resistance-${id}`,
      title: "Disease resistance gene (average)",
      sub: "If the disease kills the less resistant, the average should climb after each outbreak.",
      render: (el) => lineChart(el, {
        series: hostSpecies.filter((sp) => run.geneNames(sp).includes("diseaseResistance")).map((sp) => ({
          name: sp, color: color(run, sp), points: points(run, (sn) => sn.genes[sp] && sn.genes[sp].diseaseResistance ? sn.genes[sp].diseaseResistance.mean : null),
        })),
        markers: mk, zero: false, height: 250,
      }),
    }) : null;
    const newInf = chartCard({
      key: `newinf-${id}`, csvName: `new-infections-${id}`,
      title: "New infections per interval",
      render: (el) => stackedBars(el, {
        x: snaps.map((sn) => sn.time),
        series: [{ name: "New infections", color: genericColor(1), values: snaps.map((sn) => sn.disease[id].newInfections || 0) }],
        height: 200,
      }),
    });
    // Strains: currently active + every new_strain event
    const active = (run.latest.strains || []).filter((st) => st.disease === id);
    const born = run.events.filter((e) => e.kind === "new_strain" && e.data.disease === id);
    const strainCard = h("section", { class: "card" },
      h("div", { class: "card-head" }, h("div", { class: "titles" }, h("h3", null, "Strains"),
        h("div", { class: "sub" }, "Diseases mutate too. Virulence = how deadly, spread = how contagious. A strain's parent is the strain it mutated from."))),
      active.length ? tableEl({
        columns: ["Strain", "Parent", "Virulence", "Spread", "Infected now"],
        rows: active.map((st) => [String(st.id), st.parent != null ? String(st.parent) : "outbreak", st.virulence, st.transmissibility, st.infected]),
      }) : h("p", { class: "muted small" }, "No active strains right now."),
      born.length ? h("div", { style: { marginTop: "10px" } }, h("div", { class: "small muted" }, `${born.length} mutation${born.length === 1 ? "" : "s"} so far:`),
        h("ul", { class: "events small" }, born.slice(-8).map((e) => h("li", null, h("span", { class: "t" }, simTime(e.t)), eventText(run, e))))) : null);

    out.push(h("div", { class: "grid two" }, sir, resist, newInf, strainCard));
  }
  return h("div", null, out);
}

/* ------------------------------------------------------------ family tree */
export function familyTab(run, ui, rerender, navigate) {
  const wrap = h("div");
  const latest = run.latest;
  const top = latest ? latest.topLineages : [];
  const topCard = chartCard({
    key: "top-lineages", csvName: "top-lineages",
    title: "Most successful families",
    sub: "Founders (generation-0 ancestors) with the most living descendants right now. Click one to see its family tree.",
    render: (el) => hBars(el, {
      rows: top.map((l) => ({ label: `#${l.founder} ${l.species}`, dot: color(run, l.species), value: l.living, color: color(run, l.species), onClick: () => navigate(l.founder) })),
      labelTitle: "Founder", valueName: "Living descendants", emptyText: "No lineages yet",
    }),
  });
  wrap.append(h("div", { class: "grid two" }, topCard, h("div", { id: "lineage-stats" }, h("div", { class: "card loading" }, "Loading family-tree records…"))));
  const explorer = h("div", { style: { marginTop: "16px" } });
  wrap.append(explorer);

  run.loadLineage().then((lin) => {
    if (!wrap.isConnected) return;
    const stats = wrap.querySelector("#lineage-stats");
    stats.innerHTML = "";
    const recs = [...lin.byId.values()];
    if (!recs.length) { stats.append(h("div", { class: "card" }, h("p", { class: "muted" }, "No family-tree records yet. They're sent right after each snapshot."))); return; }
    const per = {};
    for (const r of recs) {
      const p = per[r.species] = per[r.species] || { n: 0, dead: 0, ageSum: 0, kidsSum: 0, maxGen: 0 };
      p.n++; p.maxGen = Math.max(p.maxGen, r.generation || 0);
      if (r.died != null) { p.dead++; p.ageSum += r.age != null ? r.age : r.died - (r.born || 0); p.kidsSum += r.children || 0; }
    }
    const list = run.creatures.filter((sp) => per[sp]);
    stats.append(chartCard({
      key: "lifespan", csvName: "average-lifespan",
      title: "Average age at death",
      sub: `From ${fmt(recs.length)} family-tree records (creatures only). In sim seconds.`,
      render: (el) => hBars(el, {
        rows: list.map((sp) => ({ label: sp, dot: color(run, sp), color: color(run, sp), value: per[sp].dead ? per[sp].ageSum / per[sp].dead : 0, note: `${per[sp].dead} deaths, ${fmt(per[sp].dead ? per[sp].kidsSum / per[sp].dead : 0)} children each on average` })),
        labelTitle: "Species", valueName: "Avg age at death (s)", yFormat: (v) => `${fmt(v)}s`,
      }),
    }));
    if (ui.creature == null || !lin.byId.has(ui.creature)) {
      // Default: the founder of the biggest family, or the most prolific creature.
      // Default: the newest-generation member of the biggest family, so the tree has ancestors to show.
      const fam = top.length ? recs.filter((r) => r.founder === top[0].founder) : [];
      const pool = fam.length ? fam : recs;
      ui.creature = pool.reduce((a, b) => ((b.generation || 0) > (a.generation || 0) ? b : a)).id;
    }
    explorer.append(creatureExplorer(run, lin, ui, navigate));
  }).catch((err) => {
    const stats = wrap.querySelector("#lineage-stats");
    if (stats) { stats.innerHTML = ""; stats.append(h("div", { class: "notice error" }, String(err.message || err))); }
  });
  return wrap;
}

function critterBtn(run, rec, id, navigate, isFocus) {
  if (!rec) return h("div", { class: "critter unknown" }, h("div", { class: "c-top" }, id != null ? `#${id}` : "Unknown"), h("div", { class: "c-sub" }, "record not loaded"));
  const sex = rec.sex === "F" ? "♀" : rec.sex === "M" ? "♂" : "";
  const alive = rec.died == null;
  return h(isFocus ? "div" : "button", { class: `critter${isFocus ? " focus" : ""}`, type: isFocus ? null : "button", onclick: isFocus ? null : () => navigate(rec.id), title: isFocus ? null : "Show this creature's family" },
    h("div", { class: "c-top" }, h("span", { class: "swatch", style: { background: color(run, rec.species) } }), `#${rec.id} ${rec.species} ${sex}`),
    h("div", { class: "c-sub" }, `gen ${rec.generation ?? "?"} · born ${simTime(rec.born)}`),
    h("div", { class: "c-sub" }, alive ? "alive (at last update)" : `died ${simTime(rec.died)}: ${run.causeLabel(rec.cause)}`),
    h("div", { class: "c-sub" }, `${rec.children || 0} children`));
}

function creatureExplorer(run, lin, ui, navigate) {
  const id = ui.creature;
  const rec = lin.byId.get(id);
  const input = h("input", { type: "number", placeholder: "Creature #", value: id, style: { width: "130px" }, "aria-label": "Creature id" });
  const go = () => { const v = parseInt(input.value, 10); if (!Number.isNaN(v)) navigate(v); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  const recs = [...lin.byId.values()];
  const pick = (fn) => () => { const r = fn(); if (r) navigate(r.id); };
  const tools = h("div", { class: "filters" },
    h("label", null, "Creature #", input), h("button", { class: "btn", type: "button", onclick: go }, "Show"),
    h("button", { class: "btn", type: "button", onclick: pick(() => recs[Math.floor(Math.random() * recs.length)]) }, "Random"),
    h("button", { class: "btn", type: "button", onclick: pick(() => recs.reduce((a, b) => ((b.children || 0) > (a.children || 0) ? b : a))) }, "Most children"),
    h("button", { class: "btn", type: "button", onclick: pick(() => recs.reduce((a, b) => ((b.generation || 0) > (a.generation || 0) ? b : a))) }, "Latest generation"));
  if (!rec) return h("div", null, tools, h("div", { class: "notice" }, `No record for creature #${id} (plants aren't tracked, and records arrive just after each snapshot).`));

  // Ancestors: up to 3 generations back, drawn as columns (oldest on the left).
  const cols = [];
  let gen = [id];
  for (let depth = 0; depth < 3; depth++) {
    const next = [];
    for (const cid of gen) {
      const r = cid != null ? lin.byId.get(cid) : null;
      const ps = r ? r.parents : [];
      if (ps.length) next.push(...ps); else if (cid != null) next.push(null);
    }
    if (!next.some((x) => x != null)) break;
    cols.unshift(next);
    gen = next.filter((x) => x != null);
  }
  const kids = (lin.children.get(id) || []).map((k) => lin.byId.get(k)).filter(Boolean).sort((a, b) => (a.born || 0) - (b.born || 0));
  const parentsNote = rec.parents.length === 0 ? "a founder (placed at the start)" : rec.parents.length === 1 ? "born asexually (one parent, a near-copy)" : "born from two parents (mother first)";

  const ped = h("div", { class: "pedigree" },
    cols.map((c) => h("div", { class: "col" }, c.map((pid) => critterBtn(run, pid != null ? lin.byId.get(pid) : null, pid, navigate, false)))),
    h("div", { class: "col" }, critterBtn(run, rec, id, navigate, true)));

  // Genes compared with the species range and the species' starting average
  const firstSnap = run.snaps.find((sn) => sn.genes[rec.species]);
  const geneRows = run.geneNames(rec.species).filter((g) => rec.genes[g] != null).map((g) => {
    const gm = run.geneMeta(rec.species, g) || { min: 0, max: 1 };
    const v = rec.genes[g];
    const span = (gm.max - gm.min) || 1;
    const pos = Math.max(0, Math.min(1, (v - gm.min) / span));
    const startMean = firstSnap && firstSnap.genes[rec.species][g] ? firstSnap.genes[rec.species][g].mean : null;
    const spos = startMean != null ? Math.max(0, Math.min(1, (startMean - gm.min) / span)) : null;
    return h("tr", null, h("td", null, label(g)), h("td", { class: "n" }, gm.kind === "discrete" ? `#${v}` : fmt(v)),
      h("td", { class: "bar-cell" }, h("div", { class: "gene-bar", title: `range ${fmt(gm.min)}–${fmt(gm.max)}` },
        spos != null ? h("b", { style: { left: `calc(${spos * 100}% - 1px)` } }) : null,
        h("i", { style: { left: `calc(${pos * 100}% - 2px)` } }))),
      h("td", { class: "n muted" }, `${fmt(gm.min)}–${fmt(gm.max)}`));
  });

  return h("div", null,
    h("h2", null, `Family of creature #${id}`),
    tools,
    h("div", { class: "grid" },
      h("section", { class: "card" },
        h("h3", null, "Ancestors"),
        h("p", { class: "small muted" }, `#${id} is ${parentsNote}. Click any ancestor to move to it.`),
        ped,
        h("h3", { style: { marginTop: "10px" } }, `Children (${kids.length}${rec.children > kids.length ? ` of ${rec.children}` : ""})`),
        kids.length ? h("div", { class: "kids", style: { marginTop: "8px" } }, kids.slice(0, 40).map((k) => critterBtn(run, k, k.id, navigate, false)))
          : h("p", { class: "small muted" }, "No children recorded."),
        kids.length > 40 ? h("p", { class: "small muted" }, `…and ${kids.length - 40} more.`) : null)),
    h("div", { class: "grid two", style: { marginTop: "16px" } },
      h("section", { class: "card" },
        h("h3", null, "Genes"),
        h("p", { class: "small muted" }, "Dark tick = this creature's value. Grey line = the species average at the start of the run. The bar spans the gene's full possible range."),
        h("div", { class: "table-wrap" }, h("table", { class: "data gene-table" },
          h("thead", null, h("tr", null, h("th", null, "Gene"), h("th", { class: "n" }, "Value"), h("th", null, "Where it sits"), h("th", { class: "n" }, "Range"))),
          h("tbody", null, geneRows))),
        h("dl", { class: "kv", style: { marginTop: "12px" } },
          h("dt", null, "Founder of family"), h("dd", null, rec.founder != null && rec.founder !== id ? h("a", { href: "#", onclick: (e) => { e.preventDefault(); navigate(rec.founder); } }, `#${rec.founder}`) : "itself"),
          h("dt", null, "Generation"), h("dd", null, String(rec.generation ?? "?")),
          h("dt", null, "Lifespan"), h("dd", null, rec.died != null ? `${fmt(rec.age ?? rec.died - rec.born)}s` : "still alive at last update"))))
  );
}

/* ----------------------------------------------------------------- events */
export function eventsTab(run) {
  const items = run.events.slice().reverse();
  const counts = {};
  for (const e of run.events) counts[e.kind] = (counts[e.kind] || 0) + 1;
  return h("div", { class: "grid two" },
    h("section", { class: "card" },
      h("h3", null, "Timeline"), h("p", { class: "small muted" }, "Newest first. Times are sim time."),
      run.end ? h("p", null, h("b", null, simTime(run.end.time)), `  Run ended (${run.end.reason || "finished"})`) : null,
      items.length ? h("ul", { class: "events", style: { paddingLeft: "18px" } }, items.map((e) => h("li", null, h("span", { class: "t" }, simTime(e.t)), eventText(run, e))))
        : h("p", { class: "muted" }, "No events yet.")),
    h("section", { class: "card" },
      h("h3", null, "Event counts"),
      h("dl", { class: "kv", style: { marginTop: "8px" } }, Object.entries(counts).flatMap(([k, n]) => [h("dt", null, label(k)), h("dd", { class: "num" }, String(n))])),
      h("h3", { style: { marginTop: "18px" } }, "Download everything"),
      h("p", { class: "small muted" }, "Raw data for your own analysis (open in Excel or Google Sheets)."),
      h("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
        h("button", { class: "btn", type: "button", onclick: () => downloadPopulationCSV(run) }, "Populations (CSV)"),
        h("button", { class: "btn", type: "button", onclick: () => downloadTraitsCSV(run) }, "All gene averages (CSV)"),
        h("button", { class: "btn", type: "button", onclick: () => downloadJSON(run) }, "Full run (JSON)"))));
}

function downloadPopulationCSV(run) {
  const cols = ["time", ...run.speciesNames, "corpses"];
  download(`population-${run.id.slice(0, 8)}.csv`, toCSV(cols, run.snaps.map((sn) => [sn.time, ...run.speciesNames.map((sp) => sn.population[sp] ?? 0), sn.corpses ?? ""])));
}
function downloadTraitsCSV(run) {
  const keys = [];
  for (const sp of run.speciesNames) for (const g of run.geneNames(sp)) keys.push([sp, g]);
  const cols = ["time", ...keys.flatMap(([sp, g]) => [`${sp} ${g} mean`, `${sp} ${g} sd`])];
  download(`genes-${run.id.slice(0, 8)}.csv`, toCSV(cols, run.snaps.map((sn) => [sn.time, ...keys.flatMap(([sp, g]) => {
    const v = sn.genes[sp] && sn.genes[sp][g];
    return v ? [v.mean, v.sd] : ["", ""];
  })])));
}
function downloadJSON(run) {
  download(`run-${run.id}.json`, JSON.stringify({ meta: run.meta, snapshots: run.snaps, end: run.end }, null, 1), "application/json");
}

/* --------------------------------------------------------- species & rules */
export function rulesTab(run) {
  const m = run.meta;
  const repro = (r) => {
    const parts = [r.strategy || "?"];
    if (r.maturityAge != null) parts.push(`adult at ${r.maturityAge}s`);
    if (r.cooldown != null) parts.push(`rests ${r.cooldown}s between litters`);
    if (r.gestation != null) parts.push(`pregnant ${r.gestation}s`);
    return parts.join(", ");
  };
  const cards = m.species.map((sp) => h("section", { class: "card" },
    h("div", { class: "card-head" }, h("div", { class: "titles" },
      h("h3", null, h("span", { class: "swatch", style: { background: color(run, sp.name) } }), sp.name),
      h("div", { class: "sub" }, sp.classChain.join(" → ")))),
    h("dl", { class: "kv" },
      h("dt", null, "Starts with"), h("dd", null, `${sp.initialCount ?? "?"} (max ${sp.maxPopulation ?? "?"})`),
      h("dt", null, "Reproduction"), h("dd", null, repro(sp.reproduction)),
      h("dt", null, "Diet"), h("dd", null, Object.keys(sp.diet).length ? Object.entries(sp.diet).map(([k, v]) => `${k} (${Math.round(v * 100)}% efficient)`).join(", ") : "makes its own food (sunlight)"),
      sp.prey ? h("dt", null, "Hunts") : null, sp.prey ? h("dd", null, sp.prey.join(", ")) : null),
    h("div", { class: "table-wrap", style: { marginTop: "10px" } }, h("table", { class: "data" },
      h("thead", null, h("tr", null, h("th", null, "Gene"), h("th", { class: "n" }, "Start"), h("th", { class: "n" }, "Range"), h("th", null, "Inheritance"))),
      h("tbody", null, sp.geneOrder.map((g) => {
        const gm = sp.genes[g] || {};
        return h("tr", { title: gm.description || "" }, h("td", null, label(g)), h("td", { class: "n" }, gm.kind === "discrete" ? (gm.default != null ? `#${gm.default}` : "random") : fmt(gm.default)),
          h("td", { class: "n" }, gm.kind === "discrete" ? `${gm.max - gm.min + 1} variants` : `${fmt(gm.min)}–${fmt(gm.max)}`),
          h("td", null, gm.kind === "discrete" ? "earlier variant dominant" : gm.dominance === "dominantHigh" ? "high allele dominant" : gm.dominance === "dominantLow" ? "low allele dominant" : "blended (additive)"));
      }))))));
  const cfg = m.config;
  const flat = [];
  const walk = (o, p) => { for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === "object" && !Array.isArray(v)) walk(v, `${p}${k}.`); else flat.push([`${p}${k}`, Array.isArray(v) ? (v.length ? JSON.stringify(v) : "none") : String(v)]); } };
  walk(cfg, "");
  return h("div", null,
    h("p", { class: "muted prose" }, "These are the exact settings this run started with, sent by the game. Hover a gene row for what it does."),
    h("div", { class: "grid three" }, cards),
    h("div", { class: "grid two", style: { marginTop: "16px" } },
      h("section", { class: "card" }, h("h3", null, "Diseases"),
        m.diseases.length ? h("dl", { class: "kv", style: { marginTop: "8px" } }, m.diseases.flatMap((d) => [
          h("dt", null, d.displayName || d.id),
          h("dd", null, `infects ${d.hosts.join(", ")}; incubation ${d.incubation}s, sick for ${d.duration}s, `,
            `${fmt((d.lethalityPerSecond || 0) * 100, 1)}% death risk per second while sick, immune for ${d.immunityDuration ?? "?"}s after`)]))
          : h("p", { class: "muted" }, "None.")),
      h("section", { class: "card" }, h("h3", null, "World settings"),
        h("div", { class: "table-wrap", style: { marginTop: "8px" } }, tableEl({ columns: ["Setting", "Value"], rows: flat })))));
}

export { esc, legendEl };
