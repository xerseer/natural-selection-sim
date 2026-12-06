// Where the site reads its data. This is the public, read-only Firebase URL
// (writes only happen through the Cloudflare Worker, so it's safe to publish).
export const DB_URL = "https://goobler-default-rtdb.firebaseio.com";

// How often an open live run checks for new snapshots (ms).
export const POLL_MS = 5000;

// A run still marked "running" with no new data for this long is shown as "stopped"
// (Studio was closed without sending run_end).
export const STALE_MS = 3 * 60 * 1000;
