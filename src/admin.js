import { moscowParts } from "./schedule.js";
import { teamById, teamBySheetName, FIRST_LINE_IDS } from "./teams.js";
import { computeTier } from "./tiers.js";

export const OWNER_ID = 132058094;
export const LOCK_MS = 5 * 60 * 1000;
export const SEND_LIMIT = 4096;

export const TIER_RANK = { bronze: 1, silver: 2, gold: 3, platinum: 4, diamond: 5 };

export function isOwner(userId) {
  return Number(userId) === OWNER_ID;
}

export function adminAccess({ admin, payloadOk, userId }) {
  const requested = admin === true || admin === "1" || admin === 1;
  if (!requested) return "hidden";
  const hasUser = userId != null && userId !== "";
  if (hasUser && !isOwner(userId)) return "hidden";
  return payloadOk ? "matches" : "diagnostic";
}

function trackedId(value) {
  if (!value) return null;
  if (teamById(value)) return value;
  return teamBySheetName(value)?.id ?? null;
}

export function isFirstLineSide(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "real_madrid") return true;
  const id = trackedId(value);
  return id !== null && FIRST_LINE_IDS.includes(id);
}

export function isFirstLineMatch(match) {
  return [match.team, match.home, match.away].some(isFirstLineSide);
}

export function trackedSides(match) {
  const ids = [match.home, match.away, match.team, match.opponent].map(trackedId).filter(Boolean);
  return [...new Set(ids)];
}

export function displayTier(match, favouriteIds = []) {
  return computeTier(match, favouriteIds);
}

export function canSendData(tg) {
  try {
    if (!tg || typeof tg.sendData !== "function") return false;
    if (typeof tg.isVersionAtLeast === "function" && !tg.isVersionAtLeast("6.0")) return false;
    return true;
  } catch {
    return false;
  }
}

export function isLiveLocked(kickoff, now) {
  return kickoff - now < LOCK_MS;
}

function base64UrlToBytes(value) {
  const cleaned = String(value).trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!cleaned) throw new Error("empty");
  const pad = cleaned.length % 4 === 0 ? "" : "=".repeat(4 - (cleaned.length % 4));
  const binary = atob(cleaned + pad);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function textFromBytes(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const buffer = await new Response(stream).arrayBuffer();
    return new TextDecoder("utf-8").decode(buffer);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function normalizeMatches(data) {
  if (!data || data.v !== 1 || !Array.isArray(data.matches)) return null;
  const seen = new Set();
  const matches = [];
  for (const item of data.matches) {
    if (!item || typeof item.id !== "string" || item.id.length === 0 || seen.has(item.id)) continue;
    const kickoff = Date.parse(item.kickoff);
    if (!Number.isFinite(kickoff)) continue;
    seen.add(item.id);
    matches.push({
      id: item.id,
      team: typeof item.team === "string" ? item.team : "",
      home: String(item.home ?? ""),
      away: String(item.away ?? ""),
      comp: String(item.comp ?? ""),
      kickoff,
      live: item.live === true,
      tier: TIER_RANK[item.tier] ? item.tier : null,
    });
  }
  return matches;
}

export async function parseAdminParam(raw) {
  if (!raw) return { ok: false };
  try {
    const data = JSON.parse(await textFromBytes(base64UrlToBytes(raw)));
    const matches = normalizeMatches(data);
    if (!matches) return { ok: false };
    // Live — только по матчам первой линии; вторая линия в выбор live не попадает.
    return { ok: true, matches: matches.filter(isFirstLineMatch) };
  } catch {
    return { ok: false };
  }
}

function byKickoff(left, right) {
  if (left.kickoff !== right.kickoff) return left.kickoff - right.kickoff;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

export function groupAdminMatches(matches, now, options = {}) {
  const favourites = options.favourites ?? [];
  const prepared = matches.map((match) => ({
    ...match,
    shownTier: displayTier(match, favourites),
    locked: isLiveLocked(match.kickoff, now),
  }));
  if (options.sort === "tier") {
    prepared.sort((left, right) => {
      const rank = (TIER_RANK[right.shownTier] || 0) - (TIER_RANK[left.shownTier] || 0);
      if (rank !== 0) return rank;
      return byKickoff(left, right);
    });
    return [{ date: "", matches: prepared }];
  }
  prepared.sort(byKickoff);
  const groups = [];
  for (const match of prepared) {
    const date = moscowParts(new Date(match.kickoff)).key;
    const last = groups[groups.length - 1];
    const group = last && last.date === date ? last : { date, matches: [] };
    if (group !== last) groups.push(group);
    group.matches.push(match);
  }
  return groups;
}

export function liveOptInPayload(matches) {
  const sel = {};
  for (const match of matches) sel[match.id] = match.live === true;
  const json = JSON.stringify({ v: 1, type: "live_optin", sel });
  const bytes = new TextEncoder().encode(json).length;
  return { ok: bytes <= SEND_LIMIT, bytes, json };
}
