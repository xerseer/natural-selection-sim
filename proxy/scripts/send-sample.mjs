// Sends a tiny fake run to your deployed proxy so you can check the whole
// pipeline (proxy -> Firebase) without Roblox.
//
// PowerShell:
//   $env:INGEST_KEY = "your-key"
//   node scripts/send-sample.mjs https://natural-selection-proxy.<you>.workers.dev/ingest
//
// Then look in the Firebase console: runIndex/TEST-... and runs/TEST-... should appear.

const url = process.argv[2];
const key = process.env.INGEST_KEY;
if (!url || !key) {
	console.error("Usage: set INGEST_KEY, then: node scripts/send-sample.mjs <proxy-url>/ingest");
	process.exit(1);
}

const runId = `TEST-${Date.now()}`;
let seq = 0;
const envelope = (type, data) => ({ schemaVersion: 1, type, runId, seq: ++seq, sentAt: Math.floor(Date.now() / 1000), data });

const messages = [
	envelope("run_start", {
		runId,
		seed: 12345,
		startedAt: Math.floor(Date.now() / 1000),
		config: { WorldSize: 300, SnapshotInterval: 10, HistogramBins: 12 },
		species: [
			{ name: "Rabbit", class: "Herbivore", genes: { speed: { min: 1, max: 24, default: 8.5 } } },
			{ name: "Fox", class: "Carnivore", genes: { speed: { min: 1, max: 24, default: 12 } } },
		],
		deathCauses: [{ id: "Predation", displayName: "Eaten", kind: "event", enabled: true }],
		diseases: [],
	}),
	envelope("snapshot", {
		time: 10,
		tick: 50,
		population: { Rabbit: 70, Fox: 12 },
		births: { Rabbit: 4 },
		deaths: { Rabbit: { Predation: 2 } },
		deathsByCause: { Predation: 2 },
		genes: { Rabbit: { speed: { mean: 8.6, sd: 0.4, min: 7.5, max: 9.8, hist: [0, 0, 0, 3, 40, 27, 0, 0, 0, 0, 0, 0] } } },
		events: [{ t: 0, kind: "run_start", data: { seed: 12345 } }],
	}),
	envelope("lineage", {
		time: 10,
		births: [{ id: 1, species: "Rabbit", class: "Herbivore", sex: "F", parents: [], founder: 1, generation: 0, born: 0, genes: { speed: 8.6 }, children: 0 }],
		deaths: [{ id: 1, died: 9.5, cause: "Predation", age: 9.5, children: 0 }],
	}),
	envelope("run_end", { time: 10, tick: 50, reason: "sample" }),
];

for (const m of messages) {
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
		body: JSON.stringify(m),
	});
	console.log(`${m.type.padEnd(10)} -> ${res.status} ${await res.text()}`);
	if (!res.ok) process.exit(1);
}
console.log(`\nDone. Look for runIndex/${runId} and runs/${runId} in the Firebase console.`);
