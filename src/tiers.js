import tiers from "./data/match_tiers.json" with { type: "json" };

const TRACKED = new Set(["arsenal", "barcelona", "real_madrid", "galatasaray", "rostov", "psg", "spain", "france"]);
const FAVOURITE_ID = { real_madrid: "real" };
const LEVEL = ["bronze", "silver", "gold"];

function fold(value) {
  return String(value ?? "")
    .replace(/ё/gi, "е")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function normName(value) {
  return fold(value)
    .replace(/[^a-z0-9а-я]+/gi, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normText(value) {
  return fold(value).replace(/\s+/g, " ").trim();
}

const aliasMap = new Map();
for (const [id, names] of Object.entries(tiers.aliases)) {
  aliasMap.set(normName(id.replaceAll("_", " ")), id);
  for (const name of names) aliasMap.set(normName(name), id);
}

const elite = new Set(tiers.elite);
const strong = new Set(tiers.strong);
const rivalries = new Set(tiers.rivalries.map((pair) => pair.slice().sort().join("|")));
const knockoutKeywords = tiers.knockout_keywords.map(normText);
const majorKeywords = tiers.major_competition_keywords.map(normText);

function resolveName(value) {
  const key = normName(value);
  if (!key) return null;
  if (aliasMap.has(key)) return aliasMap.get(key);
  if (key === "real") return "real_madrid";
  const prefixed = [];
  for (const [alias, id] of aliasMap) {
    if (!TRACKED.has(id)) continue;
    if (alias === key || alias.startsWith(`${key} `)) prefixed.push(id);
  }
  const unique = [...new Set(prefixed)];
  return unique.length === 1 ? unique[0] : null;
}

function sideIds(match) {
  const names = [match.home, match.away, match.team, match.opponent];
  const ids = names.map(resolveName).filter(Boolean);
  return [...new Set(ids)];
}

function favouriteId(id) {
  return FAVOURITE_ID[id] || id;
}

function band(id) {
  if (elite.has(id)) return 2;
  if (strong.has(id)) return 1;
  return 0;
}

function isRivalry(left, right) {
  return rivalries.has([left, right].sort().join("|"));
}

function competitionBoost(text) {
  const value = normText(text);
  if (!value) return 0;
  if (knockoutKeywords.some((keyword) => keyword && value.includes(keyword))) return 2;
  if (majorKeywords.some((keyword) => keyword && value.includes(keyword))) return 1;
  return 0;
}

function capped(score) {
  if (score <= 0) return "bronze";
  if (score === 1) return "silver";
  return "gold";
}

export function computeTier(match, favouriteIds = []) {
  const ids = sideIds(match);
  const favourites = new Set(favouriteIds);
  const favouriteSides = ids.map(favouriteId);
  if (favouriteSides.length >= 2 && favouriteSides.every((id) => favourites.has(id))) return "diamond";
  if (LEVEL.includes(match.tier) || match.tier === "platinum" || match.tier === "diamond") return match.tier;
  if (ids.filter((id) => TRACKED.has(id)).length >= 2) return "platinum";
  const opponents = ids.filter((id) => !TRACKED.has(id));
  const base = opponents.length === 0 ? 0 : Math.max(...opponents.map(band));
  const rivalry = ids.some((left, index) => ids.slice(index + 1).some((right) => isRivalry(left, right))) ? 1 : 0;
  const boost = competitionBoost(match.tournament || match.comp || match.competition || "");
  return capped(base + rivalry + boost);
}
