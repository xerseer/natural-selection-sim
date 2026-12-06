// Natural Selection telemetry proxy (Cloudflare Worker)
//
// Receives the JSON messages the Roblox simulation POSTs (see ../TELEMETRY.md),
// checks the API key, and writes them into Firebase Realtime Database:
//
//   runIndex/{runId}                     small summary per run (for the run list)
//   runs/{runId}/meta                    run_start data (seed, config, species, genes...)
//   runs/{runId}/snapshots/s{seq}        one snapshot every SnapshotInterval sim-seconds
//   runs/{runId}/events/s{seq}_{i}       notable events (outbreaks, extinctions...)
//   runs/{runId}/lineage/c{id}           one family-tree record per creature
//   runs/{runId}/end                     run_end data
//
// Keys are prefixed ("s", "c") so Firebase never turns them into arrays, and
// snapshot numbers are zero-padded so they sort in order.
//
// Writes are idempotent (same message -> same paths), so a retried message
// from Roblox never creates duplicates.

const TYPES = new Set(["run_start", "snapshot", "lineage", "run_end"]);
const RUN_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_BODY_BYTES = 1_000_000;
const encoder = new TextEncoder();

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		if (url.pathname === "/" && request.method === "GET") {
			return json({ ok: true, service: "natural-selection-proxy" });
		}
		if (url.pathname !== "/ingest") {
			return json({ error: "not found" }, 404);
		}
		if (request.method !== "POST") {
			return json({ error: "method not allowed" }, 405, { Allow: "POST" });
		}

		const configError = checkConfig(env);
		if (configError) {
			console.error("Proxy misconfigured:", configError);
			return json({ error: "proxy is not configured" }, 500);
		}

		if (!safeEqual(request.headers.get("Authorization") ?? "", `Bearer ${env.INGEST_KEY}`)) {
			return json({ error: "unauthorized" }, 401);
		}

		if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) {
			return json({ error: "body too large" }, 413);
		}

		let msg;
		try {
			const text = await request.text();
			if (text.length > MAX_BODY_BYTES) {
				return json({ error: "body too large" }, 413);
			}
			msg = JSON.parse(text);
		} catch {
			return json({ error: "body is not valid JSON" }, 400);
		}

		const invalid = validateEnvelope(msg);
		if (invalid) {
			return json({ error: invalid }, 400);
		}

		let updates;
		try {
			updates = buildUpdates(msg, Date.now());
		} catch (err) {
			return json({ error: `bad ${msg.type} data: ${err.message}` }, 400);
		}

		let res;
		try {
			res = await fetch(firebaseUrl(env), {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(updates),
			});
		} catch (err) {
			console.error("Firebase unreachable:", err);
			return json({ error: "storage unreachable" }, 502);
		}
		if (!res.ok) {
			const detail = (await res.text()).slice(0, 300);
			console.error(`Firebase rejected ${msg.type} #${msg.seq} (${res.status}): ${detail}`);
			// 400 = Firebase can't store this data, so a retry won't help: answer 422
			// so Roblox drops it. Anything else (auth/outage) -> 502 so Roblox retries.
			return json({ error: "storage rejected the data", detail }, res.status === 400 ? 422 : 502);
		}

		return json({ ok: true, type: msg.type, seq: msg.seq });
	},
};

function checkConfig(env) {
	if (!env.INGEST_KEY) return "INGEST_KEY secret is missing";
	if (!env.FIREBASE_SECRET) return "FIREBASE_SECRET secret is missing";
	if (!env.FIREBASE_DB_URL || !/^https:\/\/[^/]+/.test(env.FIREBASE_DB_URL)) {
		return "FIREBASE_DB_URL must be your database's https URL";
	}
	return null;
}

function firebaseUrl(env) {
	const base = env.FIREBASE_DB_URL.replace(/\/+$/, "");
	return `${base}/.json?auth=${encodeURIComponent(env.FIREBASE_SECRET)}`;
}

// Constant-time string comparison, so the key can't be guessed from response timing.
function safeEqual(a, b) {
	const x = encoder.encode(a);
	const y = encoder.encode(b);
	let diff = x.length ^ y.length;
	const n = Math.max(x.length, y.length);
	for (let i = 0; i < n; i++) {
		diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
	}
	return diff === 0;
}

function isPlainObject(v) {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validateEnvelope(msg) {
	if (!isPlainObject(msg)) return "message must be a JSON object";
	if (msg.schemaVersion !== 1) return `unsupported schemaVersion ${JSON.stringify(msg.schemaVersion)}`;
	if (!TYPES.has(msg.type)) return `unknown type ${JSON.stringify(msg.type)}`;
	if (typeof msg.runId !== "string" || !RUN_ID.test(msg.runId)) return "runId must be 8-64 letters, digits or dashes";
	if (!Number.isInteger(msg.seq) || msg.seq < 1) return "seq must be a positive integer";
	if (!isPlainObject(msg.data)) return "data must be an object";
	return null;
}

const pad = (n) => String(n).padStart(9, "0");

// Roblox encodes an empty table as [] - treat that as "nothing".
const list = (v) => (Array.isArray(v) ? v : []);

// Returns a Firebase multi-path update: { "path/a": value, "path/b": value }.
// (No path in one update may be inside another, so per-field updates are used for runIndex.)
export function buildUpdates(msg, now) {
	const { type, runId, seq, data } = msg;
	const run = `runs/${runId}`;
	const idx = `runIndex/${runId}`;
	const u = {};

	switch (type) {
		case "run_start": {
			u[`${run}/meta`] = data;
			u[idx] = {
				seed: data.seed ?? 0,
				startedAt: data.startedAt ?? Math.floor(now / 1000),
				species: list(data.species).map((s) => s?.name).filter(Boolean),
				status: "running",
				lastSeq: seq,
				lastTime: 0,
				receivedAt: now,
				updatedAt: now,
			};
			break;
		}
		case "snapshot": {
			if (typeof data.time !== "number") throw new Error("time must be a number");
			u[`${run}/snapshots/s${pad(seq)}`] = data;
			list(data.events).forEach((ev, i) => {
				u[`${run}/events/s${pad(seq)}_${i}`] = ev;
			});
			u[`${idx}/lastSeq`] = seq;
			u[`${idx}/lastTime`] = data.time;
			u[`${idx}/population`] = isPlainObject(data.population) ? data.population : {};
			u[`${idx}/updatedAt`] = now;
			break;
		}
		case "lineage": {
			const records = new Map();
			for (const b of list(data.births)) {
				if (!isPlainObject(b) || !Number.isInteger(b.id)) throw new Error("every birth needs an integer id");
				records.set(b.id, { ...b });
			}
			for (const d of list(data.deaths)) {
				if (!isPlainObject(d) || !Number.isInteger(d.id)) throw new Error("every death needs an integer id");
				const fields = { died: d.died, cause: d.cause, age: d.age, children: d.children };
				const rec = records.get(d.id);
				if (rec) {
					Object.assign(rec, fields); // born and died in the same batch
				} else {
					for (const [k, v] of Object.entries(fields)) {
						if (v !== undefined) u[`${run}/lineage/c${d.id}/${k}`] = v;
					}
				}
			}
			for (const [id, rec] of records) {
				u[`${run}/lineage/c${id}`] = rec;
			}
			u[`${idx}/updatedAt`] = now;
			break;
		}
		case "run_end": {
			u[`${run}/end`] = data;
			u[`${idx}/status`] = "ended";
			u[`${idx}/endedAt`] = now;
			u[`${idx}/updatedAt`] = now;
			if (typeof data.time === "number") u[`${idx}/lastTime`] = data.time;
			break;
		}
	}
	return u;
}

function json(body, status = 200, headers = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});
}
