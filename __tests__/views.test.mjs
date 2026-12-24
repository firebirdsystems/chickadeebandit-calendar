/** What a load returns, how the views order and place it, and the words over it. */
import { describe, it, expect } from "vitest";
import {
  allDayEndDate, byDrawnOrder, byStart, conflictLine, DAYS_ABBR, DAYS_SHORT, describeConflicts, describeRecurrence, drawnSpanMins,
  eventsOfMembers, eventsOverlap, exceptionsBySeries, expandEvents, findMemberConflicts, fmtDate, isDateStr, isDraggableEvent, isNoopDragPatch,
  makeRowReader, MONTHS, MONTHS_SHORT, normalizeDate, normalizeTime, overlapColumns, parseLD, parseRule, periodTitle, repeatChoice, ruleFromForm,
  seriesDates, shortfallNote, spreadAcrossDays, syncedEventOf, upcomingDays, zonedDateTime,
} from "../src/logic.js";

describe("names of days and months", () => {
  it("are in calendar order", () => {
    expect(MONTHS.join(" ")).toBe("January February March April May June July August September October November December");
    expect(MONTHS_SHORT).toEqual(MONTHS.map((m) => m.slice(0, 3)));
    expect(DAYS_SHORT.join(" ")).toBe("Sun Mon Tue Wed Thu Fri Sat");
    expect(DAYS_ABBR).toEqual(DAYS_SHORT.map((d) => d.slice(0, 2)));
  });
});

describe("the order of events", () => {
  const at = (id, day, time, more) => ({ id, start_date: day, _date: day, start_time: time, all_day: time ? 0 : 1, ...more });
  const ids = (list, order) => [...list].sort(order).map((e) => e.id).join("");
  const day1 = "2026-09-07", day2 = "2026-09-08";

  it("byStart: by day, then the ones without a time, then by clock", () => {
    const list = [at("e", day2, null), at("d", day2, "00:00"), at("c", day1, "17:00"), at("b", day1, "09:00"), at("a", day1, null)];
    expect(ids(list, byStart)).toBe("abced");
    expect(ids([...list].reverse(), byStart)).toBe("abced");
    expect(ids([at("b", day1, null), { id: "a" }], byStart)).toBe("ab");
    expect(byStart(at("a", day1, "09:00"), at("b", day1, "09:00"))).toBe(0);
    expect(byStart({}, {})).toBe(0);
  });

  it("byDrawnOrder: by the day drawn on, all-day first, then by clock", () => {
    const list = [at("e", day2, null), at("c", day1, "17:00"), at("b", day1, "09:00"), at("a", day1, null, { start_date: "2026-09-30" })];
    expect(ids(list, byDrawnOrder)).toBe("abce");
    expect(ids([...list].reverse(), byDrawnOrder)).toBe("abce");
    expect(byDrawnOrder(at("a", day1, null), at("b", day1, null))).toBe(0);
    expect(byDrawnOrder(at("a", day1, "09:00"), { _date: day1, all_day: 0 })).toBe(0);
  });
});

describe("shortfallNote", () => {
  const apps = "cross.calendar_events", synced = "family.calendar";
  it("says which events are missing, and nothing when none are", () => {
    expect(shortfallNote([], [])).toBeNull();
    expect(shortfallNote(["something.else"], ["something.else"])).toBeNull();
    expect(shortfallNote([apps], [])).toBe("Some events from other apps aren't shown — the hub served a partial list.");
    expect(shortfallNote([], [apps])).toBe("Events from other apps couldn't be loaded right now.");
    expect(shortfallNote([], [synced])).toBe("Synced calendar events couldn't be loaded right now.");
    expect(shortfallNote([], [synced, apps])).toBe("Synced events and events from other apps couldn't be loaded right now.");
    expect(shortfallNote([apps], [synced]))
      .toBe("Synced calendar events couldn't be loaded right now. Some events from other apps aren't shown — the hub served a partial list.");
  });
});

describe("syncedEventOf", () => {
  const read = (ev, timeZone = "America/New_York") => syncedEventOf(ev, { timeZone, today: "2026-01-01" });

  it("draws a synced event on the household's day and clock", () => {
    // Half past ten in the evening in New York is already the next day in UTC.
    expect(read({ id: "g1", title: "Fireworks", description: "On the pier", location: "Pier 4", startAt: "2026-07-04T02:30:00Z", endAt: "2026-07-04T04:00:00Z",
      calendarName: "Family", familyMemberId: "mum" })).toEqual({
      id: "g1", title: "Fireworks", description: "On the pier", location: "Pier 4",
      start_date: "2026-07-03", start_time: "22:30", end_date: "2026-07-04", end_time: "00:00", all_day: 0,
      color: "#6b7280", organizer_id: "mum", calendar_name: "Family", attendee_ids: "[]",
    });
  });

  it("never shifts an all-day event, and takes its end as the day after", () => {
    for (const flag of [{ all_day: 1 }, { allDay: true }]) {
      expect(read({ id: "h", startAt: "2026-07-04T00:00:00Z", endAt: "2026-07-05T00:00:00Z", ...flag }))
        .toMatchObject({ start_date: "2026-07-04", end_date: "2026-07-04", all_day: 1 });
    }
  });

  it("finds the start and end under every name in use", () => {
    const span = { start_date: "2026-03-02", start_time: "09:15", end_date: "2026-03-03", end_time: "10:45" };
    for (const [from, to] of [["start", "end"], ["startAt", "endAt"], ["start_at", "end_at"]]) {
      expect(read({ [from]: "2026-03-02T09:15", [to]: "2026-03-03T10:45" })).toMatchObject(span);
    }
    expect(read({ start_date: "2026-03-02", end_date: "2026-03-03" })).toMatchObject({ start_date: "2026-03-02", end_date: "2026-03-03", start_time: null, end_time: null });
    expect(read({ date: "2026-03-02" })).toMatchObject({ start_date: "2026-03-02", end_date: "2026-03-02", start_time: null });
    expect(read({ scheduled_at: "2026-03-02T09:15" })).toMatchObject({ start_date: "2026-03-02", start_time: "09:15", end_date: "2026-03-02", end_time: null });
  });

  it("names the people and the calendar however the source does", () => {
    expect(read({ date: "2026-03-02", member_ids: ["a", "b"], family_member_id: "c" })).toMatchObject({ organizer_id: "a", attendee_ids: '["a","b"]' });
    expect(read({ date: "2026-03-02", family_member_id: "c", calendar_name: "Work" })).toMatchObject({ organizer_id: "c", calendar_name: "Work" });
    expect(read({ date: "2026-03-02", member_ids: [] })).toMatchObject({ organizer_id: null, attendee_ids: "[]", calendar_name: null });
  });

  it("fills in what the source leaves out", () => {
    const bare = read({});
    expect(bare).toMatchObject({ title: "Event", description: "", location: "", start_date: "2026-01-01", end_date: "2026-01-01", all_day: 0 });
    expect(bare.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(read({ summary: "Dentist" }).title).toBe("Dentist");
  });
});

describe("eventsOfMembers", () => {
  const events = [{ id: "1", organizer_id: "mum", attendee_ids: "[]" }, { id: "2", organizer_id: "dad", attendee_ids: '["mia"]' }, { id: "3" }];
  const ids = (...picked) => eventsOfMembers(events, new Set(picked)).map((e) => e.id);
  it("is everything until someone is picked, then what any of them is on", () => {
    expect(ids()).toEqual(["1", "2", "3"]);
    expect(ids("mia")).toEqual(["2"]);
    expect(ids("mum", "mia")).toEqual(["1", "2"]);
    expect(ids("nobody")).toEqual([]);
  });
});

describe("periodTitle", () => {
  it("names the month, week or day shown", () => {
    const wed = parseLD("2026-12-23");
    expect(periodTitle("month", wed)).toBe("December 2026");
    expect(periodTitle("week", wed)).toBe("Dec 21 – 27, 2026");
    expect(periodTitle("week", parseLD("2026-12-30"))).toBe("Dec 28 – Jan 3");
    expect(periodTitle("day", wed)).toBe("Wednesday, December 23");
    expect(periodTitle("agenda", wed)).toBe("Upcoming");
  });
});

describe("overlapColumns", () => {
  const ev = (id, start_time, end_time, end_date = "2026-09-07") => ({ id, start_date: "2026-09-07", end_date, start_time, end_time });
  const cols = (...evs) => overlapColumns(evs).map((c) => c.map((e) => e.id).join(""));

  it("puts what overlaps side by side and what follows on underneath", () => {
    expect(cols(ev("c", "10:00", "11:00"), ev("b", "09:30", "10:30"), ev("a", "09:00", "10:00"))).toEqual(["ac", "b"]);
    expect(cols(ev("a", "09:00", "12:00"), ev("b", "09:30", "10:00"), ev("c", "11:00", "13:00"), ev("d", "12:30", "13:00"))).toEqual(["ad", "bc"]);
    expect(cols()).toEqual([]);
  });

  it("takes an event without an end as an hour", () => {
    expect(cols(ev("a", "09:00", null), ev("b", "09:59", "10:30"))).toEqual(["a", "b"]);
    expect(cols(ev("a", "09:00", null), ev("b", "10:00", "10:30"))).toEqual(["ab"]);
  });

  it("holds the column to midnight for one that runs into the next day", () => {
    expect(cols(ev("a", "20:00", "01:00", "2026-09-08"), ev("b", "22:00", "23:00"))).toEqual(["a", "b"]);
  });

  it("does not change the list it was given", () => {
    const list = [ev("b", "10:00"), ev("a", "09:00")];
    overlapColumns(list);
    expect(list.map((e) => e.id)).toEqual(["b", "a"]);
  });
});

describe("clash warnings", () => {
  const members = [{ id: "mia", name: "Mia" }, { id: "leo", name: "Leo" }];
  const event = { title: "Swim", start_date: "2026-09-07", start_time: "16:00", end_time: "17:30", all_day: 0 };

  it("says who, what and when", () => {
    expect(conflictLine({ event, memberIds: ["mia", "leo"] }, members)).toBe("Mia, Leo: Swim (Sep 7, 4 PM – 5:30 PM)");
    expect(conflictLine({ event: { ...event, end_time: null, _date: "2026-09-14" }, memberIds: ["gone"] }, members)).toBe("Someone: Swim (Sep 14, 4 PM)");
    expect(conflictLine({ event: { ...event, all_day: 1 }, memberIds: ["mia"] }, members)).toBe("Mia: Swim (Sep 7, all day)");
    expect(conflictLine({ event: { ...event, start_time: null }, memberIds: ["mia"] }, members)).toBe("Mia: Swim (Sep 7, all day)");
  });

  it("lists four and counts the rest", () => {
    const clashes = (n) => Array.from({ length: n }, () => ({ event, memberIds: ["mia"] }));
    const line = "Mia: Swim (Sep 7, 4 PM – 5:30 PM)";
    expect(describeConflicts(clashes(4), members)).toBe([line, line, line, line].join("\n"));
    expect(describeConflicts(clashes(6), members)).toBe([line, line, line, line, "…and 2 more"].join("\n"));
  });

  it("only counts what overlaps", () => {
    const on = (start_time, end_time, more) => ({ id: "x", organizer_id: "mia", start_date: "2026-09-07", end_date: "2026-09-07", start_time, end_time, ...more });
    const swim = on("16:00", "17:00");
    expect(eventsOverlap(swim, on("15:00", "16:00"))).toBe(false);
    expect(eventsOverlap(swim, on("17:00", "18:00"))).toBe(false);
    expect(eventsOverlap(swim, on("08:00", "09:00", { all_day: 1 }))).toBe(true);
    expect(eventsOverlap(swim, on(null, null))).toBe(true);
    expect(findMemberConflicts(swim, ["mia"], [on("08:00", "09:00"), on("20:00", "21:00")])).toEqual([]);
  });
});

describe("the days an event covers", () => {
  const spread = (ev) => spreadAcrossDays([{ start_date: "2026-09-07", end_date: "2026-09-08", all_day: 0, ...ev }], "2026-09-01", "2026-09-30").map((e) => e._date ?? e.start_date);

  it("ends with the day before only for a timed event that ends at midnight", () => {
    expect(spread({ end_time: "00:00:00" })).toEqual(["2026-09-07"]);
    expect(spread({ end_time: "10:00:00" })).toEqual(["2026-09-07", "2026-09-08"]);
    expect(spread({ end_time: null })).toEqual(["2026-09-07", "2026-09-08"]);
    expect(spread({ end_time: "00:00", all_day: 1 })).toEqual(["2026-09-07", "2026-09-08"]);
  });

  it("leaves out an event wholly before or after the range", () => {
    expect(spread({ start_date: "2026-10-01", end_date: "2026-10-02" })).toEqual([]);
    expect(spread({ start_date: "2026-08-01", end_date: "2026-08-02" })).toEqual([]);
    const row = { id: "a", start_date: "2026-08-01", end_date: "2026-08-02" };
    expect(expandEvents([row], "2026-08-03", "2026-08-30")).toEqual([]);
    expect(expandEvents([row], "2026-08-02", "2026-08-30")).toHaveLength(1);
  });

  it("is drawn to midnight on its first day only when it runs on", () => {
    expect(drawnSpanMins({ start_time: "09:00", end_time: "10:00", start_date: "2026-09-07", end_date: null })).toEqual({ start: 540, end: 600 });
    expect(drawnSpanMins({ start_time: "09:00", end_time: "10:00", start_date: "2026-09-07", end_date: "2026-09-08" })).toEqual({ start: 540, end: 1440 });
  });
});

describe("upcomingDays within one day", () => {
  it("lists all-day events first, then by clock, one without a time before the rest", () => {
    const ev = (id, start_time, all_day = 0) => ({ id, start_date: "2026-12-24", end_date: "2026-12-24", start_time, all_day });
    for (const rows of [["late", "early", "loose", "all"], ["all", "loose", "early", "late"]]) {
      const events = { late: ev("late", "18:00"), early: ev("early", "08:00"), loose: ev("loose", null), all: ev("all", null, 1) };
      expect([...upcomingDays(rows.map((id) => events[id]), "2026-12-22", 3)].map(([day, evs]) => [day, evs.map((e) => e.id)]))
        .toEqual([["2026-12-24", ["all", "loose", "early", "late"]]]);
    }
  });

  it("leaves out cancelled events and exceptions of no series, near or far", () => {
    const row = (id, day, more) => ({ id, start_date: day, end_date: day, ...more });
    const rows = [row("gone", "2028-06-01", { is_cancelled: 1 }), row("orphan", "2028-07-01", { recurring_event_id: "x", original_date: "2028-07-01" }),
      row("undated", "soon"), row("trip", "2029-01-01")];
    expect([...upcomingDays(rows, "2026-12-22", 3).keys()]).toEqual(["2029-01-01"]);
    expect([...upcomingDays(rows, "2026-12-22", 3, "2028-12-31").keys()]).toEqual([]);
    expect([...upcomingDays(rows, "2026-12-22", 3, "2029-01-01").keys()]).toEqual(["2029-01-01"]);
  });
});

describe("a repeat rule in words and in the form", () => {
  it("says nothing for a rule that makes no repeats", () => {
    for (const rule of [{ freq: "daily", interval: 0 }, { freq: "weekly", interval: 1.5 }, { freq: "hourly" }]) expect(describeRecurrence(rule)).toBe("");
    expect(describeRecurrence({ freq: "weekly", interval: 3, days: ["tue"] })).toBe("Every 3 weeks on Tu");
  });

  it("opens on the choice the rule came from", () => {
    expect(["weekly", "monthly"].map((freq) => repeatChoice({ freq, interval: 1 }))).toEqual(["weekly", "monthly"]);
    expect(["weekly", "monthly"].map((freq) => repeatChoice({ freq, interval: 2 }))).toEqual(["biweekly", "monthly"]);
  });

  it("writes the rule each choice stands for", () => {
    const form = (o) => ruleFromForm({ endType: "never", startDate: "2026-09-07", ...o });
    expect(form({ repeat: "none" })).toBeNull();
    expect(form({ repeat: "weekdays" })).toEqual({ freq: "weekly", interval: 1, days: ["mon", "tue", "wed", "thu", "fri"], end_type: "never" });
    expect(form({ repeat: "biweekly" })).toEqual({ freq: "weekly", interval: 2, end_type: "never" });
    expect(form({ repeat: "weekly" })).toEqual({ freq: "weekly", interval: 1, end_type: "never" });
    expect(form({ repeat: "weekly", days: ["mon", "thu"] }).days).toEqual(["mon", "thu"]);
    expect(form({ repeat: "daily", endType: "date", endDate: "2026-09-10" }).end_date).toBe("2026-09-10");
    expect(form({ repeat: "daily", endType: "date", endDate: "2026-09-01" }).end_date).toBe("2026-09-07");
  });

  it("drops what a stored rule cannot mean", () => {
    expect(parseRule('{"freq":"weekly","days":["mon","someday",3]}')).toEqual({ freq: "weekly", days: ["mon"], end_type: "never" });
    expect(parseRule('{"freq":"weekly","days":"mon"}')).toEqual({ freq: "weekly", end_type: "never" });
    for (const text of [null, "", "null", "[]", "7", "{"]) expect(parseRule(text)).toBeNull();
  });
});

describe("the dates of a series", () => {
  const all = (start, rule, from = "2026-01-01", to = "2027-12-31", max) => seriesDates(start, rule).between(from, to, max);

  it("takes several days a week in week order, every second week", () => {
    // Wednesday 9 September, then Friday; the next week on is the one of 20 September.
    const rule = { freq: "weekly", interval: 2, days: ["fri", "mon", "wed"] };
    expect(all("2026-09-09", rule, "2026-09-01", "2026-10-07"))
      .toEqual(["2026-09-09", "2026-09-11", "2026-09-21", "2026-09-23", "2026-09-25", "2026-10-05", "2026-10-07"]);
    expect(all("2026-09-09", rule, "2026-09-24", "2026-10-06")).toEqual(["2026-09-25", "2026-10-05"]);
    expect(all("2026-09-09", rule, "2026-09-10", "2026-09-20")).toEqual(["2026-09-11"]);
  });

  it("passes over day names it does not know, and days on a rule that is not weekly", () => {
    expect(all("2026-09-08", { freq: "weekly", days: ["someday", "tue"] }, "2026-09-01", "2026-09-22")).toEqual(["2026-09-08", "2026-09-15", "2026-09-22"]);
    expect(all("2026-09-08", { freq: "daily", days: ["mon", "wed"] }, "2026-09-01", "2026-09-10")).toEqual(["2026-09-08", "2026-09-09", "2026-09-10"]);
  });

  it("is held to its start by a single day name, which the form keeps to that day", () => {
    expect(all("2026-09-07", { freq: "weekly", days: ["tue"] }, "2026-09-01", "2026-09-21")).toEqual(["2026-09-07", "2026-09-14", "2026-09-21"]);
  });

  it("has its last day, and nothing after it", () => {
    const daily = { freq: "daily", end_date: "2026-09-10" };
    expect(all("2026-09-08", daily)).toEqual(["2026-09-08", "2026-09-09", "2026-09-10"]);
    expect(all("2026-09-08", daily, "2026-09-10")).toEqual(["2026-09-10"]);
    expect(all("2026-09-08", daily, "2026-09-11")).toEqual([]);
    const s = seriesDates("2026-09-08", daily);
    expect(["2026-09-07", "2026-09-08", "2026-09-10", "2026-09-11", "2026-09", null].map(s.has)).toEqual([false, true, true, false, false, false]);
  });

  it("counts from its start, whatever is asked for", () => {
    const three = { freq: "weekly", count: 3 };
    expect(all("2026-09-07", three)).toEqual(["2026-09-07", "2026-09-14", "2026-09-21"]);
    expect(all("2026-09-07", three, "2026-09-15")).toEqual(["2026-09-21"]);
    expect(all("2026-09-07", three, "2026-09-22")).toEqual([]);
    expect(all("2026-09-07", { freq: "weekly" }, "2026-09-01", "2026-12-31", 2)).toEqual(["2026-09-07", "2026-09-14"]);
  });

  it("is one date for a step it cannot take", () => {
    for (const rule of [{ freq: "weekly", interval: 1.5 }, { freq: "daily", interval: 0 }, { freq: "hourly" }]) {
      expect(all("2026-09-07", rule)).toEqual(["2026-09-07"]);
      expect(all("2026-09-07", rule, "2026-09-08")).toEqual([]);
    }
  });

  it("finds a monthly or yearly date from any point in a year", () => {
    expect(all("2024-11-30", { freq: "monthly", interval: 3 }, "2026-02-01", "2026-09-01")).toEqual(["2026-02-28", "2026-05-30", "2026-08-30"]);
    expect(all("2020-02-29", { freq: "yearly" }, "2023-01-01", "2024-12-31")).toEqual(["2023-02-28", "2024-02-29"]);
  });

  it("holds a day of the month only where the start is on the last day short of it", () => {
    const from = (start, month_day) => all(start, { freq: "monthly", month_day }, "2026-01-01", "2026-04-30");
    expect(from("2026-02-28", 30)).toEqual(["2026-02-28", "2026-03-30", "2026-04-30"]);
    for (const day of [32, 30.5, "30", 28]) expect(from("2026-02-28", day)).toEqual(["2026-02-28", "2026-03-28", "2026-04-28"]);
  });

  it("reads an exception saved in the first days of a month as the end of the one before, for that series alone", () => {
    const monthly = (start) => seriesDates(start, { freq: "monthly" });
    expect(monthly("2026-01-29").occurrenceOf("2026-03-01")).toBe("2026-02-28");
    expect(monthly("2026-01-29").occurrenceOf("2026-03-02")).toBeNull();
    expect(monthly("2026-01-31").occurrenceOf("2026-03-03")).toBe("2026-02-28");
    expect(monthly("2026-01-31").occurrenceOf("2026-05-04")).toBeNull();
    expect(monthly("2026-01-31").occurrenceOf("2026-03-31")).toBe("2026-03-31");
    expect(monthly("2026-01-31").occurrenceOf("not a date")).toBeNull();
    expect(monthly("2026-01-31").occurrenceOf("2026-01-01")).toBeNull();
    expect(seriesDates("2026-01-31", { freq: "weekly" }).occurrenceOf("2026-02-01")).toBeNull();
  });

  it("does not take text around a date for one", () => {
    expect(["2026-09-07", "x2026-09-07", "2026-09-07T10:00", "2026-9-7"].map(isDateStr)).toEqual([true, false, false, false]);
  });

  it("keeps an exception without a date, or of another series, out of a series", () => {
    const rows = [{ id: "s", start_date: "2026-09-07", recurrence: '{"freq":"daily"}' }, { id: "a", recurring_event_id: "s" }, { id: "b", original_date: "2026-09-08" }];
    expect(exceptionsBySeries(rows).size).toBe(0);
  });
});

describe("times read from a source", () => {
  it("keeps the digits of a floating time and converts one with an offset", () => {
    expect(normalizeDate("2026-09-07T10:00")).toBe("2026-09-07");
    expect(normalizeDate("2026-09-07 10:00")).toBe("2026-09-07");
    expect(normalizeTime("2026-09-07T")).toBeNull();
    expect(zonedDateTime("2026-09-07T10:00:00+0200", "UTC")).toEqual({ date: "2026-09-07", time: "08:00" });
    expect(zonedDateTime(20260907, "UTC")).toBeNull();
    expect(zonedDateTime("2026-09-07T10:00", "UTC")).toBeNull();
  });

  it("gives an all-day event one day at least", () => {
    expect(allDayEndDate("2026-09-07", null)).toBe("2026-09-07");
    expect(allDayEndDate("2026-09-07", "2026-09-07T00:00:00Z")).toBe("2026-09-07");
    expect(allDayEndDate("2026-09-07", "2026-09-10T00:00:00Z")).toBe("2026-09-09");
  });

  it("names the weekday only when asked", () => {
    expect(fmtDate("2026-09-07")).toBe("Sep 7, 2026");
    expect(fmtDate("2026-09-07", {})).toBe("Sep 7, 2026");
    expect(fmtDate("2026-09-07", { weekday: true })).toBe("Monday, Sep 7, 2026");
  });

  it("lets a row that names no source be dragged as the calendar's own", () => {
    const ev = { id: "e", start_time: "09:00", end_time: "10:00", start_date: "2026-09-07", end_date: "2026-09-07" };
    expect(isDraggableEvent(ev, { canWrite: true })).toBe(true);
    expect(isDraggableEvent({ ...ev, source: "google" }, { canWrite: true })).toBe(false);
  });

  it("writes a drag that moved only the start", () => {
    const ev = { start_time: "09:00", end_time: "10:00", start_date: "2026-09-07", end_date: "2026-09-07" };
    expect(isNoopDragPatch(ev, { start_time: "09:15", end_time: "10:00" })).toBe(false);
    expect(isNoopDragPatch(ev, { start_time: "09:00", end_time: "10:00" })).toBe(true);
  });
});

describe("makeRowReader", () => {
  const refused = (status) => Object.assign(new Error("refused"), { status });

  it("reads page by page only once the whole is refused for its size", async () => {
    const asked = [];
    const rows = ["a", "b", "c"].map((id) => ({ id }));
    const read = makeRowReader(async () => { throw refused(413); }, async (after, size) => { asked.push([after, size]); return rows.filter((r) => r.id > after).slice(0, size); }, 2);
    expect(await read()).toEqual(rows);
    expect(asked).toEqual([["", 2], ["b", 2]]);
  });

  it("passes on any other failure, of the whole or of a page", async () => {
    await expect(makeRowReader(async () => { throw refused(500); }, async () => [])()).rejects.toMatchObject({ status: 500 });
    const page = makeRowReader(async () => { throw refused(413); }, async () => { throw refused(403); });
    await expect(page()).rejects.toMatchObject({ status: 403 });
  });
});
