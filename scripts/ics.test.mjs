import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendar, calendarPath, matchCalendarName, saveCalendarFile, selectionCalendarName, shareText } from "../src/ics.js";
import { featuredMatch, phaseOf } from "../src/schedule.js";
import { TEAMS } from "../src/teams.js";
import { planCalendars } from "./build-calendars.mjs";

const sample = {
  id: "fixture:galatasaray:2026-11-21:samsunspor",
  date: "2026-11-21",
  time_msk: "16:00",
  team: "Галатасарай",
  opponent: "Самсунспор",
  tournament: "Суперлига Турции",
  venue: "дома",
  status: "назначен",
  source_url: "https://www.tff.org/default.aspx?pageID=600",
};

test("ics uses Moscow time and folds long lines", () => {
  const ics = buildCalendar([sample], Date.UTC(2026, 10, 21, 6, 0, 0));
  assert.match(ics, /DTSTART;TZID=Europe\/Moscow:20261121T160000/);
  assert.match(ics, /DTEND;TZID=Europe\/Moscow:20261121T180000/);
  assert.match(ics, /SUMMARY:Галатасарай — Самсунспор/);
  assert.match(ics, /\r\n/);
  assert.ok(!ics.split("\r\n").some((line) => new TextEncoder().encode(line).length > 75));
});

test("featured match skips a kickoff that already passed", () => {
  const now = Date.UTC(2026, 10, 21, 7, 0, 0);
  const matches = [
    { ...sample, id: "past", date: "2026-11-20", time_msk: "19:30", team: "Ростов", opponent: "Крылья Советов" },
    sample,
  ];
  const featured = featuredMatch(matches, now);
  assert.equal(featured.match.id, sample.id);
  assert.equal(featured.phase, "upcoming");
  assert.equal(phaseOf(matches[0], now), "past");
});

test("calendar files are named for a match, a team, or every team", () => {
  assert.equal(matchCalendarName(sample), "avari-fc-fixture-galatasaray-2026-11-21-samsunspor.ics");
  assert.equal(selectionCalendarName(["psg"], TEAMS.map((team) => team.id)), "avari-fc-psg.ics");
  assert.equal(selectionCalendarName(TEAMS.map((team) => team.id), TEAMS.map((team) => team.id)), "avari-fc-all.ics");
});

test("static calendars are valid ics for all teams and one match", () => {
  const files = new Map(planCalendars([sample], Date.UTC(2026, 10, 1)).map((file) => [file.filename, file.content]));
  const all = files.get("avari-fc-all.ics");
  const one = files.get(matchCalendarName(sample));
  for (const ics of [all, one]) {
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /BEGIN:VEVENT/);
    assert.match(ics, new RegExp(`UID:${sample.id}@avarifc`));
    assert.match(ics, /DTSTART;TZID=Europe\/Moscow:/);
    assert.match(ics, /DTEND;TZID=Europe\/Moscow:/);
    assert.match(ics, /SUMMARY:Галатасарай — Самсунспор/);
    assert.match(ics, /END:VCALENDAR/);
  }
});

test("download uses Telegram downloadFile, then openLink, then an anchor", () => {
  const calls = [];
  globalThis.location = { origin: "https://ostkost.github.io" };
  globalThis.window = globalThis;
  const link = { click() { calls.push("click"); } };
  globalThis.document = {
    createElement() { return link; },
    body: { appendChild() {}, removeChild() {} },
  };
  link.remove = () => {};
  globalThis.Telegram = {
    WebApp: {
      isVersionAtLeast(version) { return version === "8.0" || version === "6.1"; },
      downloadFile(params) { calls.push(params); },
      openLink(url) { calls.push(["open", url]); },
    },
  };
  assert.equal(saveCalendarFile({ filename: "avari-fc-all.ics", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" }), "downloadFile");
  assert.deepEqual(calls[0], {
    url: new URL(calendarPath("avari-fc-all.ics"), "https://ostkost.github.io").href,
    file_name: "avari-fc-all.ics",
  });

  globalThis.Telegram.WebApp.downloadFile = () => { throw new Error("unsupported"); };
  assert.equal(saveCalendarFile({ filename: "avari-fc-arsenal.ics", content: "x" }), "openLink");
  assert.equal(calls.at(-1)[0], "open");

  globalThis.Telegram.WebApp.openLink = () => { throw new Error("no"); };
  assert.equal(saveCalendarFile({ filename: "avari-fc-arsenal.ics", content: "x" }), "anchor");
  assert.equal(link.download, "avari-fc-arsenal.ics");
  assert.equal(link.href, new URL(calendarPath("avari-fc-arsenal.ics"), "https://ostkost.github.io").href);
});

test("share text is russian and names the channel", () => {
  const text = shareText(sample);
  assert.match(text, /Галатасарай — Самсунспор/);
  assert.match(text, /16:00 МСК/);
  assert.match(text, /t\.me\/AvariFC/);
});
