import { moscowParts } from "./schedule.js";

export const OWNER_ID = 132058094;
export const LOCK_MS = 5 * 60 * 1000;
export const SEND_LIMIT = 4096;

export function isOwner(userId) {
  return Number(userId) === OWNER_ID;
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
    return new TextDecoder().decode(buffer);
  }
  return new TextDecoder().decode(bytes);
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
    return { ok: true, matches };
  } catch {
    return { ok: false };
  }
}

export function groupAdminMatches(matches, now) {
  const sorted = matches.slice().sort((left, right) => {
    if (left.kickoff !== right.kickoff) return left.kickoff - right.kickoff;
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  });
  const groups = [];
  for (const match of sorted) {
    const date = moscowParts(new Date(match.kickoff)).key;
    const locked = isLiveLocked(match.kickoff, now);
    const last = groups[groups.length - 1];
    const group = last && last.date === date ? last : { date, matches: [] };
    if (group !== last) groups.push(group);
    group.matches.push({ ...match, locked });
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
