// Small helpers shared by every view.

/** Roblox sends empty tables as [] and Firebase drops empty values entirely. */
export function obj(x) {
  if (x == null) return {};
  if (Array.isArray(x)) {
    if (x.length === 0) return {};
    // Firebase turns {0:..,1:..} into arrays; keep it indexable as an object.
    return Object.assign({}, x);
  }
  return x;
}
export function arr(x) {
  if (x == null) return [];
  if (Array.isArray(x)) return x.filter((v) => v != null);
  if (typeof x === "object") return Object.values(x);
  return [];
}

/** Create an element: h("div", {class: "card"}, child, "text", ...) */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "html") el.innerHTML = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVGNS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVGNS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Format a number for people: 1234 -> "1,234", 0.12345 -> "0.123". */
export function fmt(n, digits) {
  if (n == null || Number.isNaN(n)) return "–";
  if (typeof n !== "number") return String(n);
  if (digits != null) return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const a = Math.abs(n);
  if (a >= 1000) return Math.round(n).toLocaleString();
  if (a >= 100) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (a >= 10) return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (a >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (a === 0) return "0";
  return n.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

/** Sim seconds -> "m:ss" (or "h:mm:ss"). */
export function simTime(sec) {
  if (sec == null || Number.isNaN(sec)) return "–";
  sec = Math.max(0, Math.round(sec));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  const p = (x) => String(x).padStart(2, "0");
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

export function dateTime(unixSec) {
  if (!unixSec) return "–";
  return new Date(unixSec * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function ago(ms) {
  const d = Date.now() - ms;
  if (d < 60e3) return "just now";
  if (d < 3600e3) return `${Math.round(d / 60e3)} min ago`;
  if (d < 86400e3) return `${Math.round(d / 3600e3)} h ago`;
  return `${Math.round(d / 86400e3)} days ago`;
}

/** "reproductionThreshold" -> "Reproduction threshold" */
export function label(key) {
  const k = String(key).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return k.charAt(0).toUpperCase() + k.slice(1);
}

export function sum(values) {
  let t = 0;
  for (const v of values) t += v || 0;
  return t;
}

export function download(filename, text, type = "text/csv") {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

export function toCSV(columns, rows) {
  const cell = (v) => {
    const t = v == null ? "" : String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [columns.map(cell).join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n");
}
