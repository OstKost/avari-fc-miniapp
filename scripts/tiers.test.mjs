import assert from "node:assert/strict";
import test from "node:test";
import { computeTier } from "../src/tiers.js";

test("besiktas against galatasaray in the super lig is gold", () => {
  assert.equal(computeTier({
    home: "Бешикташ",
    away: "Галатасарай",
    tournament: "Суперлига",
  }), "gold");
});

test("real sociedad against real madrid in la liga is silver", () => {
  assert.equal(computeTier({
    home: "Реал Сосьедад",
    away: "Реал Мадрид",
    tournament: "Ла Лига",
  }), "silver");
});

test("brentford against arsenal in the premier league is bronze", () => {
  assert.equal(computeTier({
    home: "Брентфорд",
    away: "Арсенал",
    tournament: "АПЛ",
  }), "bronze");
});

test("barcelona against atletico in la liga is gold", () => {
  assert.equal(computeTier({
    home: "Барселона",
    away: "Атлетико",
    tournament: "Ла Лига",
  }), "gold");
});

test("barcelona against man city in the champions league is gold", () => {
  assert.equal(computeTier({
    home: "Барселона",
    away: "Ман Сити",
    tournament: "ЛЧ",
  }), "gold");
});

test("arsenal against real is platinum", () => {
  assert.equal(computeTier({
    team: "Арсенал",
    opponent: "Реал",
  }), "platinum");
});

test("a champions league group match is not treated as a knockout", () => {
  assert.equal(computeTier({
    team: "Арсенал",
    opponent: "Брентфорд",
    tournament: "Лига чемпионов, тур 4",
  }), "silver");
  assert.equal(computeTier({
    team: "Арсенал",
    opponent: "Брентфорд",
    tournament: "Лига чемпионов, 1/8 финала",
  }), "gold");
});

test("an explicit tier wins unless both sides are favourites", () => {
  const match = { team: "Арсенал", opponent: "Брентфорд", tournament: "АПЛ", tier: "gold" };
  assert.equal(computeTier(match, []), "gold");
  assert.equal(computeTier({
    team: "Арсенал",
    opponent: "Барселона",
    tier: "bronze",
  }, ["arsenal", "barcelona"]), "diamond");
});
