// Colour roles. Every categorical list here was checked with a colour-vision-deficiency
// validator (adjacent pairs, light and dark mode). Colour follows the ENTITY: a species
// keeps its colour on every chart, whatever the filter.

// Species, in run_start order (Grass, Rabbit, Boar, Fox, Beetle):
// green, blue, orange, violet, magenta, then aqua, yellow, red for extra species.
const SPECIES = {
  light: ["#008a17", "#257de0", "#f47230", "#6a4ce2", "#ee7fac", "#00b894", "#f2a600", "#ec4647"],
  dark: ["#0aac23", "#338ced", "#e76624", "#9887ef", "#e24d8b", "#00a888", "#d28e05", "#eb6263"],
};

// Other entity sets (death causes, S/I/R, runs) use the reference order:
// blue, orange, aqua, yellow, magenta, green, violet, red.
const GENERIC = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};

export const OTHER = { light: "#9a9a9a", dark: "#6e6e6e" };

export function mode() {
  const t = document.documentElement.dataset.theme;
  if (t === "light" || t === "dark") return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function speciesColor(index) {
  const p = SPECIES[mode()];
  return index >= 0 && index < p.length ? p[index] : OTHER[mode()];
}

export function genericColor(index) {
  const p = GENERIC[mode()];
  return index >= 0 && index < p.length ? p[index] : OTHER[mode()];
}
