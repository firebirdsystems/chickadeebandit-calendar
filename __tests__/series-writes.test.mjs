/**
 * The statements a save, drag or delete sends for a repeating event. Each batch
 * is checked whole: what it changes, which version it insists on, and that it
 * leaves nothing out, because a missing statement here loses a member's events.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  cancelDateStatements, clashKey, deleteFollowingStatements, deleteSeriesStatements, moveDateStatements, moveExceptions,
  moveFollowingStatements, moveSeriesStatements, requireEveryUpdate, sameContent, saveDateStatements,
  saveFollowingStatements, seriesRowIds, splitSeriesAt, startsOnKeptDates,
} from "../src/logic.js";

const NOW = "2026-09-01T12:00:00.000Z";

/** The guarded UPDATE of one row at the version it was read at. */
const updated = (id, version, set) => ({
  sql: `UPDATE app_calendar__events SET ${[...Object.keys(set), "updated_at"].map((c) => `${c}=?`).join(",")} WHERE id=? AND source='local' AND is_cancelled=0 AND updated_at=?`,
  params: [...Object.values(set), NOW, id, version],
});

/** The row an INSERT stores, by column. */
function inserted({ sql, params }) {
  const [, columns, values] = /^INSERT INTO app_calendar__events \(([^)]*)\)\s+VALUES \(([^)]*)\)$/.exec(sql);
  const names = columns.split(","), slots = values.split(","), left = [...params];
  expect(slots).toHaveLength(names.length);
  const row = Object.fromEntries(names.map((name, i) => [name, slots[i] === "?" ? left.shift() : slots[i]]));
  expect(left).toEqual([]);
  return row;
}

let primary, override;
beforeEach(() => {
  // Mondays, ten of them, over two days each.
  primary = {
    id: "series", updated_at: "v1", visibility: "adults", title: "Swim", description: "Bring goggles", location: "Pool",
    start_date: "2026-09-07", end_date: "2026-09-08", start_time: "16:00", end_time: "17:00", all_day: 0,
    color: "#16a34a", organizer_id: "mum", attendee_ids: '["mia"]',
    recurrence: '{"freq":"weekly","interval":1,"end_type":"count","count":10}', source: "local", created_by: "mum",
  };
  override = { ...primary, id: "moved", updated_at: "o1", recurrence: null, recurring_event_id: "series", original_date: "2026-09-21", start_date: "2026-09-22", end_date: "2026-09-23" };
});

const CONTENT = ["title", "description", "location", "all_day", "color", "organizer_id", "attendee_ids"];
const content = (row) => Object.fromEntries(CONTENT.map((k) => [k, row[k]]));
const stored = { source: "'local'", created_by: "dad", created_at: NOW, updated_at: NOW, visibility: "adults" };
const times = { start_time: "18:00", end_time: "19:00" };

describe("moveExceptions", () => {
  it("drops the one on the split date and hands the later ones to the new series", () => {
    expect(moveExceptions(primary, "new", "2026-09-28")).toEqual([
      { sql: "DELETE FROM app_calendar__events WHERE recurring_event_id=? AND original_date IN (?)", params: ["series", "2026-09-28"] },
      { sql: "UPDATE app_calendar__events SET recurring_event_id=? WHERE recurring_event_id=? AND original_date>?",
        params: ["new", "series", "2026-09-28"], requireChanges: false },
    ]);
  });

  it("drops one stored under a date a short month ran over to as well", () => {
    const monthly = { ...primary, start_date: "2026-01-31", recurrence: '{"freq":"monthly"}' };
    expect(moveExceptions(monthly, "new", "2026-04-30")[0]).toEqual({
      sql: "DELETE FROM app_calendar__events WHERE recurring_event_id=? AND original_date IN (?,?,?,?)",
      params: ["series", "2026-04-30", "2026-05-01", "2026-05-02", "2026-05-03"],
    });
  });

  it("still clears the split date of a series whose rule cannot be read", () => {
    expect(moveExceptions({ ...primary, recurrence: "not json" }, "new", "2026-09-28")[0].params).toEqual(["series", "2026-09-28"]);
  });
});

describe("dragging a series", () => {
  it("moves the series alone when the box dragged has no row of its own", () => {
    const occurrence = { ...primary, _virtual: true, _primaryId: "series" };
    expect(moveSeriesStatements(primary, occurrence, times, NOW)).toEqual([updated("series", "v1", times)]);
  });

  it("moves the dragged exception with it, each at its own version", () => {
    expect(moveSeriesStatements(primary, override, times, NOW)).toEqual([updated("series", "v1", times), updated("moved", "o1", times)]);
  });

  it("moves one date by changing its override, claiming the series first", () => {
    expect(moveDateStatements({ primary, existing: override, ev: override, occDate: "2026-09-21", patch: times, now: NOW, id: "x", actor: "dad" }))
      .toEqual([updated("series", "v1", {}), updated("moved", "o1", times)]);
  });

  it("moves one date without an override by adding it, on the dates it was drawn on", () => {
    const ev = { ...primary, start_date: "2026-09-21", end_date: "2026-09-22" };
    const [claim, insert, ...rest] = moveDateStatements({ primary, existing: undefined, ev, occDate: "2026-09-21", patch: times, now: NOW, id: "x", actor: "dad" });
    expect(rest).toEqual([]);
    expect(claim).toEqual(updated("series", "v1", {}));
    expect(inserted(insert)).toEqual({ id: "x", ...content(primary), ...times, start_date: "2026-09-21", end_date: "2026-09-22",
      recurring_event_id: "series", original_date: "2026-09-21", ...stored });
  });

  it("moves this and following: the old series stops the day before, the rest is a new one", () => {
    const [cap, insert, ...exceptions] = moveFollowingStatements({ primary, occDate: "2026-09-28", patch: times, now: NOW, id: "new", actor: "dad" });
    expect(cap).toEqual(updated("series", "v1", { recurrence: '{"freq":"weekly","interval":1,"end_type":"date","end_date":"2026-09-27"}' }));
    // Three lessons came before, so seven of the ten are left.
    expect(inserted(insert)).toEqual({ id: "new", ...content(primary), ...times, start_date: "2026-09-28", end_date: "2026-09-29",
      recurrence: '{"freq":"weekly","interval":1,"end_type":"count","count":7}', ...stored });
    expect(exceptions).toEqual(moveExceptions(primary, "new", "2026-09-28"));
  });
});

describe("saving the form on a series", () => {
  let data;
  beforeEach(() => {
    data = { ...content(primary), title: "Gala", start_date: "2026-09-24", end_date: "2026-09-24", ...times, organizer_id: "dad", recurrence: '{"freq":"daily"}' };
  });

  it("changes a date's override at the version the form opened on, and gives it no rule", () => {
    const { recurrence: _rule, ...set } = data;
    expect(saveDateStatements({ primary, existing: override, occDate: "2026-09-21", data, parentVersion: "v0", overrideVersion: "o0", now: NOW, id: "x", actor: "dad" }))
      .toEqual([updated("series", "v0", {}), updated("moved", "o0", set)]);
  });

  it("adds an override for a date that has none, keeping the series' organizer", () => {
    const [claim, insert, ...rest] = saveDateStatements({ primary, existing: null, occDate: "2026-09-21", data, parentVersion: "v0", overrideVersion: null, now: NOW, id: "x", actor: "dad" });
    expect(rest).toEqual([]);
    expect(claim).toEqual(updated("series", "v0", {}));
    const { recurrence: _rule, ...set } = data;
    expect(inserted(insert)).toEqual({ id: "x", ...set, organizer_id: "mum", recurring_event_id: "series", original_date: "2026-09-21", ...stored });
  });

  it("starts a new series from the date on, with the form's own rule", () => {
    const [cap, insert, ...exceptions] = saveFollowingStatements({ primary, occDate: "2026-09-21", data, parentVersion: "v0", now: NOW, id: "new", actor: "dad" });
    expect(cap).toEqual(updated("series", "v0", { recurrence: '{"freq":"weekly","interval":1,"end_type":"date","end_date":"2026-09-20"}' }));
    expect(inserted(insert)).toEqual({ id: "new", ...data, organizer_id: "mum", ...stored });
    expect(exceptions).toEqual(moveExceptions(primary, "new", "2026-09-21"));
  });
});

describe("deleting from a series", () => {
  it("deletes the event only at the version seen, then everything that stood in for its dates", () => {
    expect(deleteSeriesStatements("series", "v1")).toEqual([
      { sql: "DELETE FROM app_calendar__events WHERE id=? AND updated_at=?", params: ["series", "v1"], requireChanges: true },
      { sql: "DELETE FROM app_calendar__events WHERE recurring_event_id=?", params: ["series"] },
    ]);
  });

  it("cancels the override a date already has", () => {
    expect(cancelDateStatements({ primary, existing: override, occDate: "2026-09-21", parentVersion: "v0", overrideVersion: "o0", now: NOW, id: "x", actor: "dad" }))
      .toEqual([updated("series", "v0", {}), updated("moved", "o0", { is_cancelled: 1 })]);
  });

  it("adds a cancelled row for a date that has none, on that one day, seen by whoever sees the series", () => {
    const [claim, insert, ...rest] = cancelDateStatements({ primary, existing: null, occDate: "2026-09-21", parentVersion: "v0", overrideVersion: null, now: NOW, id: "x", actor: "dad" });
    expect(rest).toEqual([]);
    expect(claim).toEqual(updated("series", "v0", {}));
    expect(inserted(insert)).toEqual({ id: "x", ...content(primary), start_time: "16:00", end_time: "17:00", start_date: "2026-09-21", end_date: "2026-09-21",
      organizer_id: "dad", attendee_ids: "[]", recurring_event_id: "series", original_date: "2026-09-21", is_cancelled: 1, ...stored });
  });

  it("ends the series before a date and clears its exceptions from that date on", () => {
    expect(deleteFollowingStatements({ primary, occDate: "2026-09-21", parentVersion: "v0", now: NOW })).toEqual([
      updated("series", "v0", { recurrence: '{"freq":"weekly","interval":1,"end_type":"date","end_date":"2026-09-20"}' }),
      { sql: "DELETE FROM app_calendar__events WHERE recurring_event_id=? AND original_date>=?", params: ["series", "2026-09-21"] },
    ]);
  });
});

describe("requireEveryUpdate", () => {
  it("makes every UPDATE match a row, unless it says otherwise itself", () => {
    const update = { sql: "UPDATE t SET a=1", params: [1] }, spaced = { sql: "\n  update t SET a=1", params: [] };
    const mayMiss = { sql: "UPDATE t SET a=2", params: [], requireChanges: false };
    const others = [{ sql: "DELETE FROM t", params: [] }, { sql: "INSERT INTO t VALUES ('UPDATE t')", params: [] }, { sql: "UPDATED", params: [] }];
    expect(requireEveryUpdate([update, spaced, mayMiss, ...others]))
      .toEqual([{ ...update, requireChanges: true }, { ...spaced, requireChanges: true }, mayMiss, ...others]);
  });
});

describe("startsOnKeptDates", () => {
  const from = (startDate, cancelled = []) =>
    startsOnKeptDates(primary, startDate, "2026-09-28", (day) => (cancelled.includes(day) ? { is_cancelled: 1 } : day === "2026-09-14" ? { is_cancelled: 0 } : undefined));

  it("is true while a date the old series keeps would be drawn twice", () => {
    expect(from("2026-09-14")).toBe(true);
    expect(from("2026-09-21")).toBe(true);
    expect(from("2026-09-14", ["2026-09-21"])).toBe(true);
  });

  it("is false once those dates are deleted, or start after the last one kept", () => {
    expect(from("2026-09-14", ["2026-09-14", "2026-09-21"])).toBe(false);
    expect(from("2026-09-22")).toBe(false);
    expect(from("2026-09-28")).toBe(false);
  });
});

describe("splitSeriesAt", () => {
  const tail = (start_date, recurrence, occDate) => JSON.parse(splitSeriesAt({ ...primary, start_date, recurrence }, occDate).tail);

  it("keeps a yearly 29 February on the 29th, and says nothing for a day every month has", () => {
    expect(tail("2024-02-29", '{"freq":"yearly"}', "2026-02-28").month_day).toBe(29);
    expect(tail("2026-01-28", '{"freq":"monthly"}', "2026-02-28")).not.toHaveProperty("month_day");
    expect(tail("2026-01-29", '{"freq":"daily"}', "2026-02-28")).not.toHaveProperty("month_day");
  });
});

describe("what a save compares", () => {
  it("clashKey changes with every time and person, and with nothing else", () => {
    const base = { start_date: "a", start_time: "b", end_date: "c", end_time: "d", all_day: 0, attendee_ids: "[]", title: "x" };
    for (const key of ["start_date", "start_time", "end_date", "end_time", "all_day", "attendee_ids"]) {
      expect(clashKey({ ...base, [key]: "other" })).not.toBe(clashKey(base));
    }
    expect(clashKey({ ...base, title: "y" })).toBe(clashKey(base));
  });

  it("sameContent takes an absent value and null as the same, and any other difference as one", () => {
    expect(sameContent({ title: "Swim", id: "s" }, { title: "Swim", location: null })).toBe(true);
    expect(sameContent({ title: "Swim", location: null }, { title: "Swim", location: undefined })).toBe(true);
    expect(sameContent({ title: "Swim", location: "Pool" }, { title: "Swim", location: null })).toBe(false);
    expect(sameContent({ title: "Swim" }, { title: "Gala" })).toBe(false);
    expect(sameContent({ all_day: null }, { all_day: 0 })).toBe(false);
  });

  it("seriesRowIds is the series and its own exceptions", () => {
    const events = [primary, override, { id: "other" }, { id: "theirs", recurring_event_id: "another" }];
    expect(seriesRowIds(events, "series")).toEqual(new Set(["series", "moved"]));
    expect(seriesRowIds([], "series")).toEqual(new Set(["series"]));
  });
});
