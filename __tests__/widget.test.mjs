/** The widget's own script, run against a real table. */
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect } from "vitest";
import * as logic from "../src/logic.js";

const html = readFileSync(new URL("../src/widget.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, "");
const migrations = new URL("../migrations/", import.meta.url);
const TODAY = "2026-12-22"; // a Tuesday

async function draw(rows, { refuseWhole = false } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(migrations).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, migrations), "utf8"));
  for (const r of rows) {
    const row = { end_date: r.start_date, all_day: 1, created_by: "m", created_at: "2026-01-01", updated_at: "2026-01-01", ...r };
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO app_calendar__events (${cols}) VALUES (${cols.map(() => "?")})`).run(...Object.values(row));
  }
  const fetch = async (_url, { body }) => {
    const { sql, params } = JSON.parse(body);
    if (refuseWhole && !/LIMIT/.test(sql)) return { ok: false, status: 413, json: async () => ({ error: "too large" }) };
    return { ok: true, status: 200, json: async () => ({ rows: db.prepare(sql).all(...params) }) };
  };
  const document = { body: { innerHTML: "" } };
  await new Function("fetch", "document", "window", "hubToday", "logic", `
    const { upcomingDays, makeRowReader } = logic;
    ${script.replace(/^load\(\)\.catch/m, "return load().catch")}
  `)(fetch, document, { __DB_URL: "/db" }, () => TODAY, logic);
  return [...document.body.innerHTML.matchAll(/class="(?:day-label|event-title)">([^<]*)</g)].map((m) => m[1]);
}

const weekly = { id: "s", title: "Swimming", start_date: "2025-01-07", recurrence: '{"freq":"weekly","interval":1}' };

describe("the widget's next days", () => {
  it("shows a series that began long ago, on its coming dates", async () => {
    const shown = await draw([weekly]);
    expect(shown.filter((t) => t === "Swimming")).toHaveLength(4);
    expect(shown[0]).toBe("Today");
  });

  it("leaves out a cancelled date and shows a moved one where it was moved to", async () => {
    const ex = { recurring_event_id: "s", title: "Swimming" };
    const shown = await draw([weekly,
      { ...ex, id: "x1", original_date: TODAY, start_date: TODAY, is_cancelled: 1 },
      { ...ex, id: "x2", original_date: "2026-12-29", start_date: "2026-12-23", title: "Swimming (moved)" }]);
    expect(shown.slice(0, 2)).toEqual(["Tomorrow", "Swimming (moved)"]);
    expect(shown).not.toContain("Today");
  });

  it("shows an event under way, all-day before timed, and nothing that is over", async () => {
    const shown = await draw([
      { id: "a", title: "Dentist", start_date: TODAY, start_time: "09:00", all_day: 0 },
      { id: "b", title: "Trip", start_date: "2026-12-20", end_date: "2026-12-22" },
      { id: "c", title: "Over", start_date: "2026-12-20" }]);
    expect(shown).toEqual(["Today", "Trip", "Dentist"]);
  });

  it("draws no day past the last one-off it read, where others may be missing", async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ id: `o${i}`, title: "One", start_date: i < 49 ? TODAY : "2026-12-23" }));
    const shown = await draw([...many, weekly]);
    expect(shown).toContain("Tomorrow");
    expect(shown.filter((t) => t === "Swimming")).toHaveLength(1);
  });

  it("shows an event stored to end before it starts, on the day it starts", async () => {
    expect(await draw([{ id: "a", title: "Backwards", start_date: "2026-12-23", end_date: "2026-12-01" }])).toEqual(["Tomorrow", "Backwards"]);
  });

  it("is not filled up by rows that have no date", async () => {
    const undated = Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, title: "x", start_date: i % 2 ? "" : "2026-12-22x", end_date: "z" }));
    expect(await draw([...undated, { id: "r", title: "Real", start_date: "2026-12-23" }])).toEqual(["Tomorrow", "Real"]);
  });

  it("is not filled up by past rows whose end is no date", async () => {
    const past = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, title: "x", start_date: "2000-01-01", end_date: "zzz" }));
    expect(await draw([...past, { id: "r", title: "Real", start_date: TODAY, end_date: "zzz" }])).toEqual(["Today", "Real"]);
  });

  it("still shows the series when they are too many for one read", async () => {
    expect(await draw([weekly], { refuseWhole: true })).toContain("Swimming");
  });

  it("shows a one-off event however far off it is, with its year", async () => {
    const far = { id: "w", title: "Wedding", start_date: "2028-06-10", end_date: "2028-06-11" };
    const shown = await draw([{ id: "p", title: "Party", start_date: "2026-12-23" }, far,
      { id: "end", title: "Last day", start_date: "9999-12-31" }, { ...far, id: "off", title: "Off", is_cancelled: 1 }]);
    expect(shown.filter((t) => !/\d/.test(t))).toEqual(["Tomorrow", "Party", "Wedding", "Wedding", "Last day"]);
    expect(shown[2]).toContain("2028");
  });

  it("looks as far ahead as a yearly event", async () => {
    const shown = await draw([{ ...weekly, title: "Birthday", start_date: "2020-12-01", recurrence: '{"freq":"yearly","interval":1}' }]);
    expect(shown.filter((t) => t === "Birthday")).toHaveLength(1);
  });
});
