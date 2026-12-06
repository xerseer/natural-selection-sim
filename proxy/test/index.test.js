// Run with: npm test   (uses Node's built-in test runner, no installs needed)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = {
	INGEST_KEY: "test-key-123",
	FIREBASE_SECRET: "fb-secret",
	FIREBASE_DB_URL: "https://demo-default-rtdb.firebaseio.com/",
};
const RUN = "8F0B3C1E-1111-2222-3333-444455556666";

let calls;
let firebaseStatus;
beforeEach(() => {
	calls = [];
	firebaseStatus = 200;
	globalThis.fetch = async (url, init) => {
		calls.push({ url, init, body: JSON.parse(init.body) });
		return new Response(firebaseStatus === 200 ? "{}" : '{"error":"nope"}', { status: firebaseStatus });
	};
});

function post(body, { key = env.INGEST_KEY, raw = false } = {}) {
	return worker.fetch(
		new Request("https://proxy.example/ingest", {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
			body: raw ? body : JSON.stringify(body),
		}),
		env,
	);
}

const msg = (type, seq, data) => ({ schemaVersion: 1, type, runId: RUN, seq, sentAt: 1796585989, data });

test("health check", async () => {
	const res = await worker.fetch(new Request("https://proxy.example/"), env);
	assert.equal(res.status, 200);
});

test("unknown path and wrong method", async () => {
	assert.equal((await worker.fetch(new Request("https://proxy.example/nope"), env)).status, 404);
	assert.equal((await worker.fetch(new Request("https://proxy.example/ingest"), env)).status, 405);
});

test("rejects a wrong or missing key without touching Firebase", async () => {
	assert.equal((await post(msg("snapshot", 2, { time: 10 }), { key: "wrong" })).status, 401);
	const noAuth = await worker.fetch(
		new Request("https://proxy.example/ingest", { method: "POST", body: "{}" }),
		env,
	);
	assert.equal(noAuth.status, 401);
	assert.equal(calls.length, 0);
});

test("rejects bad JSON and bad envelopes", async () => {
	assert.equal((await post("{not json", { raw: true })).status, 400);
	assert.equal((await post({ ...msg("snapshot", 2, { time: 1 }), schemaVersion: 2 })).status, 400);
	assert.equal((await post({ ...msg("snapshot", 2, { time: 1 }), type: "hack" })).status, 400);
	assert.equal((await post({ ...msg("snapshot", 2, { time: 1 }), runId: "../../evil" })).status, 400);
	assert.equal((await post({ ...msg("snapshot", 0, { time: 1 }) })).status, 400);
	assert.equal((await post({ ...msg("snapshot", 2, []) })).status, 400);
	assert.equal((await post(msg("snapshot", 2, { population: {} }))).status, 400); // no time
	assert.equal(calls.length, 0);
});

test("run_start writes meta and the run index", async () => {
	const res = await post(msg("run_start", 1, { seed: 42, startedAt: 1796585989, species: [{ name: "Rabbit" }, { name: "Fox" }] }));
	assert.equal(res.status, 200);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, "https://demo-default-rtdb.firebaseio.com/.json?auth=fb-secret");
	assert.equal(calls[0].init.method, "PATCH");
	const b = calls[0].body;
	assert.equal(b[`runs/${RUN}/meta`].seed, 42);
	assert.deepEqual(b[`runIndex/${RUN}`].species, ["Rabbit", "Fox"]);
	assert.equal(b[`runIndex/${RUN}`].status, "running");
});

test("snapshot writes a zero-padded key, events and index fields", async () => {
	const events = [{ t: 400, kind: "outbreak", data: { disease: "Plague" } }];
	const res = await post(msg("snapshot", 17, { time: 160, population: { Rabbit: 90 }, events }));
	assert.equal(res.status, 200);
	const b = calls[0].body;
	assert.equal(b[`runs/${RUN}/snapshots/s000000017`].time, 160);
	assert.deepEqual(b[`runs/${RUN}/events/s000000017_0`], events[0]);
	assert.equal(b[`runIndex/${RUN}/lastTime`], 160);
	assert.deepEqual(b[`runIndex/${RUN}/population`], { Rabbit: 90 });
});

test("snapshot with Roblox's empty-table [] fields still works", async () => {
	const res = await post(msg("snapshot", 3, { time: 30, population: [], events: [], births: [] }));
	assert.equal(res.status, 200);
	assert.deepEqual(calls[0].body[`runIndex/${RUN}/population`], {});
});

test("lineage merges a death into a birth from the same batch, and patches older ones", async () => {
	const res = await post(
		msg("lineage", 5, {
			time: 50,
			births: [{ id: 101, species: "Rabbit", parents: [5, 9], genes: { speed: 9.1 }, children: 0 }],
			deaths: [
				{ id: 101, died: 49.5, cause: "Predation", age: 3.2, children: 0 },
				{ id: 7, died: 48, cause: "OldAge", age: 160, children: 4 },
			],
		}),
	);
	assert.equal(res.status, 200);
	const b = calls[0].body;
	assert.equal(b[`runs/${RUN}/lineage/c101`].cause, "Predation");
	assert.equal(b[`runs/${RUN}/lineage/c101`].species, "Rabbit");
	assert.equal(b[`runs/${RUN}/lineage/c7/cause`], "OldAge");
	assert.equal(b[`runs/${RUN}/lineage/c7/children`], 4);
	// No path may be inside another path in one Firebase multi-path update.
	const keys = Object.keys(b);
	for (const a of keys) for (const c of keys) if (a !== c) assert.ok(!c.startsWith(a + "/"), `${a} contains ${c}`);
});

test("lineage with empty [] lists is fine", async () => {
	assert.equal((await post(msg("lineage", 6, { time: 60, births: [], deaths: [] }))).status, 200);
});

test("run_end marks the run as ended", async () => {
	assert.equal((await post(msg("run_end", 99, { time: 1500, reason: "server_closed" }))).status, 200);
	const b = calls[0].body;
	assert.equal(b[`runIndex/${RUN}/status`], "ended");
	assert.equal(b[`runs/${RUN}/end`].reason, "server_closed");
});

test("a Firebase outage returns 502 (Roblox retries); bad data returns 422 (Roblox drops)", async () => {
	firebaseStatus = 503;
	assert.equal((await post(msg("snapshot", 2, { time: 20 }))).status, 502);
	firebaseStatus = 400;
	assert.equal((await post(msg("snapshot", 2, { time: 20 }))).status, 422);
});

test("missing configuration is reported as 500", async () => {
	const res = await worker.fetch(
		new Request("https://proxy.example/ingest", { method: "POST", body: "{}" }),
		{ ...env, FIREBASE_SECRET: "" },
	);
	assert.equal(res.status, 500);
});
