import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { renderApp } from "../src/render.js";
import {
  OWNER_ID,
  adminAccess,
  canSendData,
  displayTier,
  groupAdminMatches,
  isLiveLocked,
  isOwner,
  liveOptInPayload,
  parseAdminParam,
} from "../src/admin.js";

const SAMPLE = {
  v: 1,
  matches: [
    {
      id: "fixture:arsenal:2026-12-03:brentford",
      team: "arsenal",
      home: "Арсенал",
      away: "Брентфорд",
      comp: "АПЛ",
      kickoff: "2026-12-03T22:30:00+03:00",
      live: false,
    },
  ],
};

function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

test("admin param decodes the bot JSON, including Cyrillic names", async () => {
  const parsed = await parseAdminParam(b64url(Buffer.from(JSON.stringify(SAMPLE), "utf8")));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.matches.length, 1);
  assert.equal(parsed.matches[0].id, SAMPLE.matches[0].id);
  assert.equal(parsed.matches[0].home, "Арсенал");
  assert.equal(parsed.matches[0].away, "Брентфорд");
  assert.equal(parsed.matches[0].comp, "АПЛ");
  assert.equal(parsed.matches[0].live, false);
  assert.equal(parsed.matches[0].kickoff, Date.parse(SAMPLE.matches[0].kickoff));
});

test("admin live payload keeps only first-line matches", async () => {
  const parsed = await parseAdminParam(b64url(Buffer.from(JSON.stringify({
    v: 1,
    matches: [
      SAMPLE.matches[0],
      {
        id: "fixture:inter:2027-01-10:juventus",
        team: "Интер",
        home: "Интер",
        away: "Ювентус",
        comp: "Серия А",
        kickoff: "2027-01-10T22:45:00+03:00",
        live: false,
      },
      {
        id: "fixture:england:2027-03-25:france",
        team: "Англия",
        home: "Англия",
        away: "Франция",
        comp: "Лига наций",
        kickoff: "2027-03-25T22:45:00+03:00",
        live: false,
      },
      {
        id: "fixture:england:2027-06-01:brazil",
        team: "Англия",
        home: "Англия",
        away: "Бразилия",
        comp: "Товарищеский матч",
        kickoff: "2027-06-01T21:00:00+03:00",
        live: false,
      },
    ],
  }), "utf8")));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.matches.map((match) => match.id), [
    SAMPLE.matches[0].id,
    "fixture:england:2027-03-25:france",
  ]);
});

test("admin param accepts gzip when the plain URL would be too long", async () => {
  const parsed = await parseAdminParam(b64url(gzipSync(Buffer.from(JSON.stringify(SAMPLE), "utf8"))));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.matches[0].away, "Брентфорд");
});

test("admin param rejects a bad version and garbage", async () => {
  const wrong = await parseAdminParam(b64url(Buffer.from(JSON.stringify({ v: 2, matches: [] }), "utf8")));
  assert.equal(wrong.ok, false);
  const garbage = await parseAdminParam("not-json");
  assert.equal(garbage.ok, false);
  const missing = await parseAdminParam("");
  assert.equal(missing.ok, false);
});

test("only the owner id sees the admin tools", () => {
  assert.equal(OWNER_ID, 132058094);
  assert.equal(isOwner(132058094), true);
  assert.equal(isOwner("132058094"), true);
  assert.equal(isOwner(1), false);
  assert.equal(isOwner(undefined), false);
});

test("a match locks less than five minutes before kickoff", () => {
  const kickoff = Date.parse("2026-12-03T22:30:00+03:00");
  assert.equal(isLiveLocked(kickoff, kickoff - 5 * 60 * 1000), false);
  assert.equal(isLiveLocked(kickoff, kickoff - 5 * 60 * 1000 + 1), true);
  assert.equal(isLiveLocked(kickoff, kickoff + 60_000), true);
});

test("matches group by the Moscow date", async () => {
  const parsed = await parseAdminParam(b64url(Buffer.from(JSON.stringify({
    v: 1,
    matches: [
      { ...SAMPLE.matches[0], id: "late-utc", kickoff: "2026-12-03T22:30:00Z", live: true },
      SAMPLE.matches[0],
    ],
  }), "utf8")));
  const groups = groupAdminMatches(parsed.matches, Date.parse("2026-11-01T00:00:00Z"));
  assert.deepEqual(groups.map((group) => group.date), ["2026-12-03", "2026-12-04"]);
  assert.equal(groups[1].matches[0].id, "late-utc");
  assert.equal(groups[0].matches[0].locked, false);
});

test("sendData payload is the live opt-in map and stays within 4096 bytes", async () => {
  const parsed = await parseAdminParam(b64url(Buffer.from(JSON.stringify({
    v: 1,
    matches: [
      SAMPLE.matches[0],
      { ...SAMPLE.matches[0], id: "fixture:psg:2026-12-04:nice", live: true },
    ],
  }), "utf8")));
  const payload = liveOptInPayload(parsed.matches);
  assert.equal(payload.ok, true);
  assert.deepEqual(JSON.parse(payload.json), {
    v: 1,
    type: "live_optin",
    sel: {
      "fixture:arsenal:2026-12-03:brentford": false,
      "fixture:psg:2026-12-04:nice": true,
    },
  });
  assert.ok(payload.bytes <= 4096);
  const huge = Array.from({ length: 80 }, (_, index) => ({
    id: `fixture:${"x".repeat(40)}:${index}`,
    live: true,
    kickoff: 0,
  }));
  const overflow = liveOptInPayload(huge);
  assert.equal(overflow.ok, false);
});

test("sendData is available only when the client exposes it", () => {
  assert.equal(canSendData(null), false);
  assert.equal(canSendData({ sendData() {}, isVersionAtLeast: () => false }), false);
  assert.equal(canSendData({ sendData() {}, isVersionAtLeast: (version) => version === "6.0" }), true);
  assert.equal(canSendData({ isVersionAtLeast: () => true }), false);
});

test("keyboard launch shows the live tab when the user id is missing", () => {
  assert.equal(adminAccess({ admin: "1", payloadOk: true, userId: null }), "matches");
  assert.equal(adminAccess({ admin: "1", payloadOk: true, userId: undefined }), "matches");
  assert.equal(adminAccess({ admin: "1", payloadOk: true, userId: OWNER_ID }), "matches");
  assert.equal(adminAccess({ admin: "1", payloadOk: true, userId: 1 }), "hidden");
  assert.equal(adminAccess({ admin: "1", payloadOk: false, userId: null }), "diagnostic");
  assert.equal(adminAccess({ admin: "0", payloadOk: true, userId: null }), "hidden");
});

test("tier badge uses the payload and diamond overrides both favourites", async () => {
  const parsed = await parseAdminParam(b64url(Buffer.from(JSON.stringify({
    v: 1,
    matches: [{ ...SAMPLE.matches[0], tier: "gold", home: "Арсенал", away: "Барселона" }],
  }), "utf8")));
  assert.equal(parsed.matches[0].tier, "gold");
  assert.equal(displayTier(parsed.matches[0], []), "gold");
  assert.equal(displayTier(parsed.matches[0], ["arsenal"]), "gold");
  assert.equal(displayTier(parsed.matches[0], ["arsenal", "barcelona"]), "diamond");
  assert.equal(displayTier({ home: "Арсенал", away: "Брентфорд", tournament: "АПЛ" }, ["arsenal"]), "bronze");
  assert.equal(displayTier({ team: "Арсенал", opponent: "Барселона" }, []), "platinum");
  assert.equal(displayTier({ team: "Арсенал", opponent: "Барселона", tier: "gold" }, []), "gold");
  assert.equal(displayTier({ team: "Галатасарай", opponent: "ПСЖ" }, ["galatasaray", "psg"]), "diamond");
  const ranked = groupAdminMatches([
    { ...parsed.matches[0], id: "low", tier: "bronze", kickoff: 1 },
    { ...parsed.matches[0], id: "high", tier: "platinum", home: "Арсенал", away: "Брентфорд", kickoff: 2 },
  ], 0, { sort: "tier", favourites: ["arsenal", "barcelona"] });
  assert.deepEqual(ranked[0].matches.map((match) => match.id), ["low", "high"]);
});

test("the admin tab is owner-only and locks a match inside five minutes", () => {
  const now = Date.parse("2026-12-03T22:26:00+03:00");
  const matches = [
    {
      id: SAMPLE.matches[0].id,
      team: "arsenal",
      home: "Арсенал",
      away: "Брентфорд",
      comp: "АПЛ",
      kickoff: Date.parse("2026-12-03T22:30:00+03:00"),
      live: false,
    },
    {
      id: "fixture:psg:2026-12-04:nice",
      team: "psg",
      home: "Ницца",
      away: "ПСЖ",
      comp: "Лига 1",
      kickoff: Date.parse("2026-12-04T19:00:00+03:00"),
      live: true,
    },
  ];
  const ownerHtml = renderApp({
    status: "ready",
    tab: "live",
    view: null,
    adminOwner: true,
    admin: { mode: "ready", matches, error: "" },
    matches: [],
    filter: [],
    favourites: [],
    year: 2026,
    month: 12,
    mode: "month",
  }, {}, now);
  assert.match(ownerHtml, /Эфир/);
  assert.match(ownerHtml, /data-action="live-save"/);
  const keyboardHtml = renderApp({
    status: "ready",
    tab: "live",
    view: null,
    adminVisible: true,
    admin: {
      mode: "ready",
      sort: "time",
      matches: [{ ...matches[1], tier: "silver", kickoff: matches[1].kickoff }],
      error: "",
    },
    matches: [],
    filter: [],
    favourites: [],
    year: 2026,
    month: 12,
    mode: "month",
  }, {}, now);
  assert.match(keyboardHtml, /data-tab="live"/);
  assert.match(keyboardHtml, /class="tier-icon tier-silver"/);
  assert.match(keyboardHtml, /aria-label="Класс: серебро"/);
  assert.doesNotMatch(keyboardHtml, /class="card[^"]*tier-/);
  const diagnosticHtml = renderApp({
    status: "ready",
    tab: "live",
    view: null,
    adminVisible: true,
    admin: { mode: "hint", sort: "time", matches: [], text: "Нет данных о матчах в ссылке.", error: "" },
    matches: [],
    filter: ["arsenal"],
    favourites: [],
    year: 2026,
    month: 12,
    mode: "month",
  }, {}, now);
  assert.match(diagnosticHtml, /Нет данных о матчах в ссылке/);
  assert.match(ownerHtml, /Арсенал/);
  assert.match(ownerHtml, /aria-disabled="true"/);
  assert.match(ownerHtml, /aria-checked="true"/);
  const strangerHtml = renderApp({
    status: "ready",
    tab: "home",
    view: null,
    adminOwner: false,
    admin: { mode: "ready", matches, error: "" },
    matches: [],
    filter: ["arsenal"],
    favourites: [],
    year: 2026,
    month: 12,
    mode: "month",
  }, {}, now);
  assert.doesNotMatch(strangerHtml, /data-action="live-save"/);
  assert.doesNotMatch(strangerHtml, /data-tab="live"/);
});
