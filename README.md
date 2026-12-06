# Natural Selection Simulator

A science-fair project: a natural selection simulation built in Roblox, with a live website that graphs what happens.

```
Roblox server ──POST──▶ Cloudflare Worker (proxy/) ──▶ Firebase Realtime Database ◀── website (docs/, GitHub Pages)
```

| Folder | What it is |
|---|---|
| `docs/` | The website (plain HTML/CSS/JS, no build step). GitHub Pages serves this folder. |
| `proxy/` | The Cloudflare Worker that receives data from Roblox and writes it to Firebase. See [proxy/README.md](proxy/README.md). |
| `TELEMETRY.md` | The data contract: every message and field the game sends. |

The Roblox code lives in the Roblox place itself (`ServerStorage/Sim`, `ServerScriptService/SimulationRunner`).

## The website

- **Runs**: every simulation run, with live status.
- **Run page** tabs:
  - **Overview**: populations, food-web energy, births, generations
  - **Evolution**: trait averages ± spread over time, distributions with a time slider, every gene at a glance
  - **Deaths**: causes over time and per species
  - **Disease**: epidemic curves, resistance gene, strains
  - **Family tree**: ancestors, children and genes of any creature
  - **Events**: timeline and CSV/JSON downloads
  - **Species & rules**: the exact settings of that run
- **Compare**: overlay two runs (an experiment) and list the settings that differ.

Every chart has a **Table** view and a **CSV** download, and supports hover or keyboard (arrow keys) for exact values. The species colours are checked to stay distinguishable for colour-blind readers, in both light and dark mode.

### Run it locally

```powershell
python -m http.server 8765 --directory docs
```

Then open http://localhost:8765.

### Settings

`docs/js/config.js` holds the Firebase URL (public and read-only, so it's safe to publish), the poll interval, and how long before a silent run counts as "stopped".
