import "./style.css";
import manifest from "./crest-manifest.json";
import { adminAccess, canSendData, isLiveLocked, liveOptInPayload, parseAdminParam } from "./admin.js";
import { buildCalendar, matchCalendarName, saveCalendarFile, selectionCalendarName, staticSelectionAvailable } from "./ics.js";
import { renderApp, shiftMonth, updateCountdowns } from "./render.js";
import { applyFilter, compareMatches, featuredMatch, isOnCalendarList, loadSchedule, moscowParts } from "./schedule.js";
import { loadPrefs, savePrefs, syncCloudPrefs } from "./storage.js";
import { teamBySheetName, TEAMS } from "./teams.js";
import {
  haptic,
  initTelegram,
  openChannel,
  openExternal,
  shareMatch,
  syncChrome,
  telegramApp,
} from "./telegram.js";

const app = document.getElementById("app");
const opening = moscowParts();
const allTeams = TEAMS.map((team) => team.id);

const state = {
  status: "loading",
  error: "",
  matches: [],
  tab: "home",
  view: null,
  year: opening.year,
  month: opening.month,
  mode: "month",
  filter: allTeams.slice(),
  favourites: [],
  onMain: null,
  keepScroll: false,
  adminOwner: false,
  adminVisible: false,
  tierById: {},
  admin: { mode: "loading", matches: [], text: "", error: "", sort: "time" },
};

let depth = 0;
let booted = false;
let bootGeneration = 0;

function prefsStamp() {
  return JSON.stringify([state.filter, state.favourites]);
}

function parseHash(hash) {
  const raw = hash.replace(/^#\/?/, "");
  const cut = raw.indexOf("/");
  const head = decodeURIComponent(cut === -1 ? raw : raw.slice(0, cut));
  const tail = cut === -1 ? "" : decodeURIComponent(raw.slice(cut + 1));
  if (head === "calendar") return { tab: "calendar", view: null };
  if (head === "teams") return { tab: "teams", view: null };
  if (head === "more") return { tab: "more", view: null };
  if (head === "live") return { tab: "live", view: null };
  if (head === "team" && tail) return { tab: "teams", view: { type: "team", id: tail } };
  if (head === "day" && /^\d{4}-\d{2}-\d{2}$/.test(tail)) {
    return { tab: "calendar", view: { type: "day", date: tail } };
  }
  if (head === "match" && tail) return { tab: null, view: { type: "match", id: tail } };
  return { tab: "home", view: null };
}

function applyRoute() {
  const parsed = parseHash(location.hash);
  if (parsed.view?.type === "match") {
    if (!booted) state.tab = "calendar";
    state.view = parsed.view;
  } else {
    state.tab = parsed.tab === "live" && !(state.adminVisible ?? state.adminOwner) ? "home" : parsed.tab;
    state.view = parsed.view;
  }
  if (state.view?.type === "day") {
    const [year, month] = state.view.date.split("-").map(Number);
    state.year = year;
    state.month = month;
  }
  booted = true;
}

function parentHash() {
  if (state.view?.type === "team" || state.tab === "teams") return "teams";
  if (state.tab === "calendar" || state.view?.type === "day") return "calendar";
  if (state.tab === "more") return "more";
  return "";
}

function go(hash, mode) {
  const url = `#/${hash}`;
  if (mode === "push") {
    depth += 1;
    history.pushState({ app: true }, "", url);
  } else {
    history.replaceState({ app: true }, "", url);
  }
  applyRoute();
  render();
}

function goBack() {
  haptic("light");
  if (depth > 0) {
    history.back();
    return;
  }
  depth = 0;
  go(parentHash(), "replace");
}

function openTab(tab) {
  depth = 0;
  go(tab === "home" ? "" : tab, "replace");
}

function persist() {
  savePrefs({ filter: state.filter, favourites: state.favourites });
}

function upcomingFor(matches) {
  return matches.filter((match) => isOnCalendarList(match)).sort(compareMatches);
}

function saveMatches(matches, filename, staticFile = true) {
  if (matches.length === 0) return;
  saveCalendarFile({ filename, content: buildCalendar(matches), staticFile });
  haptic("medium");
}

function mainSpec() {
  if (state.status !== "ready") return null;
  if (state.view?.type === "match") {
    const match = state.matches.find((item) => item.id === state.view.id);
    if (!match) return null;
    return { text: "Скачать .ics", run: () => saveMatches([match], matchCalendarName(match)) };
  }
  if (state.view?.type === "team") {
    const teamId = state.view.id;
    return {
      text: "Скачать .ics",
      run: () => {
        const matches = upcomingFor(state.matches.filter((match) => teamBySheetName(match.team)?.id === teamId));
        saveMatches(matches, selectionCalendarName([teamId], allTeams));
      },
    };
  }
  if (!state.view && state.tab === "live" && state.admin.mode === "ready" && state.admin.matches.length > 0) {
    return { text: "Сохранить", run: () => saveLive() };
  }
  if (!state.view && (state.tab === "home" || state.tab === "more")) {
    return { text: "Открыть канал", run: () => openChannel() };
  }
  if (!state.view && state.tab === "calendar") {
    return { text: "Скачать .ics", run: () => saveMatches(upcomingFor(applyFilter(state.matches, state.filter)), selectionCalendarName(state.filter, allTeams), staticSelectionAvailable(state.filter, allTeams)) };
  }
  return null;
}

function render() {
  const previous = app.querySelector(".main");
  const scroll = state.keepScroll ? previous?.scrollTop ?? 0 : 0;
  state.keepScroll = false;
  const spec = mainSpec();
  state.onMain = spec?.run ?? null;
  app.innerHTML = renderApp(state, manifest, Date.now());
  if (scroll) {
    const main = app.querySelector(".main");
    if (main) main.scrollTop = scroll;
  }
  syncChrome(spec, Boolean(state.view));
  updateCountdowns(Date.now());
  lastFeatured = featuredKey();
}

function featuredKey() {
  const pool = state.filter.length === allTeams.length ? state.matches : applyFilter(state.matches, state.filter);
  const featured = featuredMatch(pool);
  return featured ? `${featured.match.id}:${featured.phase}` : "none";
}

app.addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el || !app.contains(el) || el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") return;
  const action = el.dataset.action;
  if (action === "nav") {
    event.preventDefault();
    haptic("select");
    go(el.dataset.hash, "push");
    return;
  }
  if (action === "tab") {
    haptic("select");
    openTab(el.dataset.tab);
    return;
  }
  if (action === "month") {
    haptic("light");
    const next = shiftMonth(state.year, state.month, Number(el.dataset.dir));
    state.year = next.year;
    state.month = next.month;
    render();
    return;
  }
  if (action === "mode") {
    haptic("select");
    state.mode = el.dataset.mode === "list" ? "list" : "month";
    render();
    return;
  }
  if (action === "filter") {
    haptic("light");
    const id = el.dataset.team;
    state.filter = state.filter.includes(id) ? state.filter.filter((item) => item !== id) : [...state.filter, id];
    persist();
    state.keepScroll = true;
    render();
    return;
  }
  if (action === "filter-all") {
    haptic("light");
    state.filter = allTeams.slice();
    persist();
    state.keepScroll = true;
    render();
    return;
  }
  if (action === "fav") {
    const id = el.dataset.team;
    const has = state.favourites.includes(id);
    state.favourites = has ? state.favourites.filter((item) => item !== id) : [...state.favourites, id];
    persist();
    haptic(has ? "light" : "success");
    state.keepScroll = true;
    render();
    return;
  }
  if (action === "channel") {
    haptic("medium");
    openChannel();
    return;
  }
  if (action === "link") {
    haptic("light");
    openExternal(el.dataset.url);
    return;
  }
  if (action === "share") {
    const match = state.matches.find((item) => item.id === el.dataset.id);
    if (!match) return;
    haptic("light");
    shareMatch(match);
    return;
  }
  if (action === "ics-one") {
    const match = state.matches.find((item) => item.id === el.dataset.id);
    if (!match) return;
    saveMatches([match], matchCalendarName(match));
    return;
  }
  if (action === "ics-filter") {
    saveMatches(upcomingFor(applyFilter(state.matches, state.filter)), selectionCalendarName(state.filter, allTeams), staticSelectionAvailable(state.filter, allTeams));
    return;
  }
  if (action === "ics-team") {
    const teamId = el.dataset.team;
    const matches = upcomingFor(state.matches.filter((match) => teamBySheetName(match.team)?.id === teamId));
    saveMatches(matches, selectionCalendarName([teamId], allTeams));
    return;
  }
  if (action === "retry") {
    boot();
    return;
  }
  if (action === "live") {
    const match = state.admin.matches.find((item) => item.id === el.dataset.id);
    if (!match || isLiveLocked(match.kickoff, Date.now())) return;
    match.live = !match.live;
    state.admin.error = "";
    haptic("select");
    state.keepScroll = true;
    render();
    return;
  }
  if (action === "live-save") {
    saveLive();
    return;
  }
  if (action === "live-sort") {
    state.admin.sort = el.dataset.sort === "tier" ? "tier" : "time";
    state.keepScroll = true;
    render();
  }
});

document.addEventListener(
  "error",
  (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const wrap = img.closest(".crest");
    if (!wrap || wrap.classList.contains("crest-fallback")) return;
    wrap.classList.add("crest-fallback");
    wrap.textContent = wrap.dataset.fallback || "";
  },
  true,
);

window.addEventListener("popstate", () => {
  if (depth > 0) depth -= 1;
  applyRoute();
  render();
});

window.addEventListener("hashchange", () => {
  applyRoute();
  render();
});

async function adoptCloudPrefs(generation, stamp) {
  try {
    const cloud = await syncCloudPrefs();
    if (!cloud || generation !== bootGeneration || state.status !== "ready") return;
    if (prefsStamp() !== stamp) return;
    const next = {
      filter: cloud.filter ?? state.filter,
      favourites: cloud.favourites ?? state.favourites,
    };
    if (JSON.stringify([next.filter, next.favourites]) === stamp) return;
    state.filter = next.filter;
    state.favourites = next.favourites;
    savePrefs(next, { cloud: false });
    state.keepScroll = true;
    render();
  } catch {
    /* cloud settings are optional */
  }
}

const ADMIN_HINT = "Откройте этот экран кнопкой в уведомлении бота. Список матчей и сохранение работают только оттуда.";
const ADMIN_BAD = "Нет данных о матчах в ссылке.";

function readUserId() {
  try {
    const id = telegramApp()?.initDataUnsafe?.user?.id;
    if (id == null || id === "") return null;
    return id;
  } catch {
    return null;
  }
}

function openAdminFromQuery() {
  if (!(state.adminVisible ?? state.adminOwner)) return;
  const params = new URLSearchParams(location.search);
  if (params.get("admin") !== "1") return;
  if (location.hash && location.hash !== "#" && location.hash !== "#/") return;
  history.replaceState({ app: true }, "", `${location.pathname}${location.search}#/live`);
}

async function loadAdmin() {
  const params = new URLSearchParams(location.search);
  const raw = params.get("m");
  const parsed = raw ? await parseAdminParam(raw) : { ok: false };
  const payloadOk = parsed.ok === true && parsed.matches.length > 0;
  const access = adminAccess({ admin: params.get("admin"), payloadOk, userId: readUserId() });
  state.adminVisible = access !== "hidden";
  state.adminOwner = state.adminVisible;
  if (access === "hidden") {
    state.admin = { mode: "hidden", matches: [], text: "", error: "", sort: "time" };
    state.tierById = {};
    if (state.tab === "live") state.tab = "home";
    render();
    return;
  }
  openAdminFromQuery();
  applyRoute();
  if (access === "diagnostic") {
    state.admin = { mode: "hint", matches: [], text: ADMIN_BAD, error: "", sort: "time" };
    state.tierById = {};
  } else {
    state.admin = { mode: "ready", matches: parsed.matches, text: "", error: "", sort: state.admin.sort || "time" };
    state.tierById = Object.fromEntries(parsed.matches.filter((match) => match.tier).map((match) => [match.id, match.tier]));
  }
  render();
}

function saveLive() {
  if (state.admin.mode !== "ready") return;
  const payload = liveOptInPayload(state.admin.matches);
  if (!payload.ok) {
    state.admin.error = "Слишком много матчей, выбор не помещается в сообщение боту.";
    render();
    return;
  }
  const tg = telegramApp();
  if (!canSendData(tg)) {
    state.admin = { mode: "hint", matches: state.admin.matches, text: ADMIN_HINT, error: "" };
    render();
    return;
  }
  try {
    tg.sendData(payload.json);
  } catch {
    state.admin.error = "Не удалось отправить выбор. Откройте экран кнопкой в уведомлении бота.";
    render();
  }
}

async function boot() {
  const generation = ++bootGeneration;
  state.status = "loading";
  state.error = "";
  render();
  const prefs = loadPrefs();
  try {
    const matches = await loadSchedule();
    if (generation !== bootGeneration) return;
    state.matches = matches;
    state.filter = prefs.filter ?? allTeams.slice();
    state.favourites = prefs.favourites ?? [];
    state.status = "ready";
  } catch {
    if (generation !== bootGeneration) return;
    state.status = "error";
    state.error = "Не удалось загрузить расписание. Проверьте соединение и нажмите «Повторить».";
  }
  render();
  if (state.status === "ready") void adoptCloudPrefs(generation, prefsStamp());
}

let lastFeatured = "";

try {
  initTelegram({
    onBack: goBack,
    onMain: () => state.onMain?.(),
  });
} catch {
  /* old client */
}
const earlyAccess = adminAccess({
  admin: new URLSearchParams(location.search).get("admin"),
  payloadOk: true,
  userId: readUserId(),
});
state.adminVisible = earlyAccess !== "hidden";
state.adminOwner = state.adminVisible;
openAdminFromQuery();
applyRoute();
void loadAdmin();
boot();

let lockSignature = "";

setInterval(() => {
  if (state.tab === "live" && state.admin.mode === "ready") {
    const next = state.admin.matches.map((match) => (isLiveLocked(match.kickoff, Date.now()) ? "1" : "0")).join("");
    if (next !== lockSignature) {
      lockSignature = next;
      state.keepScroll = true;
      render();
    }
    return;
  }
  if (state.status !== "ready") return;
  const next = featuredKey();
  if (next !== lastFeatured) {
    lastFeatured = next;
    render();
    return;
  }
  updateCountdowns(Date.now());
}, 1000);
