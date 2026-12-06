import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCalendar, matchCalendarName, selectionCalendarName } from "../src/ics.js";
import { isOnCalendarList } from "../src/schedule.js";
import { teamBySheetName, TEAMS } from "../src/teams.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public/calendars");

export function subsets(ids) {
  const lists = [[]];
  for (const id of ids) {
    const next = lists.map((list) => [...list, id]);
    lists.push(...next);
  }
  return lists.filter((list) => list.length > 0);
}

export function planCalendars(matches, now = Date.now()) {
  const teamIds = TEAMS.map((team) => team.id);
  const upcoming = matches.filter((match) => isOnCalendarList(match, now));
  const files = new Map();
  const add = (filename, list) => {
    files.set(filename, buildCalendar(list, now));
  };
  for (const selection of subsets(teamIds)) {
    const chosen = new Set(selection);
    const list = upcoming.filter((match) => {
      const team = teamBySheetName(match.team);
      return team ? chosen.has(team.id) : false;
    });
    add(selectionCalendarName(selection, teamIds), list);
  }
  for (const match of matches) add(matchCalendarName(match), [match]);
  return [...files.entries()].map(([filename, content]) => ({ filename, content }));
}

function main() {
  const source = path.join(ROOT, "public/data/schedule.json");
  const matches = JSON.parse(fs.readFileSync(source, "utf8"));
  const files = planCalendars(matches);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const file of files) {
    fs.writeFileSync(path.join(OUT, file.filename), file.content);
  }
  console.log(`Записано ${files.length} календарей в ${OUT}`);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
