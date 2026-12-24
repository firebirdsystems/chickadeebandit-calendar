/**
 * A calendar too big for one read is loaded over many requests, and a member
 * can save in the middle. These run the page's own load functions, cut from
 * index.html, against a hub that answers a page at a time.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import * as logic from "../src/logic.js";

const { addDayStr, attendeeIds, byStart, DAY_NAMES, daysBetween, deleteSeriesStatements, effectiveScope, expandEvents, findMemberConflicts, isDateStr, makeRowReader, moveExceptions, parseLD, sameContent, updateEvent } = logic;

const src = readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`not found in index.html: ${a < 0 ? from : to}`);
  return src.slice(a, b);
};
const code = cut("let writes = 0;", "/**\n * The hub's refusal")
  + cut("const HELD_DAYS", "async function loadSyncedEvents");

const row = (id, day) => ({ id, start_date: day, end_date: day });

/** The page over `table`; `onPage(n)` runs before the nth page is answered. */
function page(table, onPage = () => {}) {
  let n = 0;
  const fetch = async (_url, { body }) => {
    const { sql, params } = JSON.parse(body);
    const answer = (status, json) => ({ ok: status === 200, status, json: async () => json });
    if (!/^SELECT/.test(sql)) {
      table.push(row(params[0], params[1]));
      return answer(200, { changed: 1 });
    }
    if (!sql.includes("LIMIT")) return answer(413, { error: "too many rows" });
    const [after, from, limit] = params;
    const rows = table.filter((r) => r.id > after && r.end_date >= from)
      .sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit);
    await onPage(++n);
    return answer(200, { rows });
  };
  return new Function("fetch", "makeRowReader", "findMemberConflicts", "expandEvents", "attendeeIds", "isDateStr", "byStart", `
    const DB = "/db", dbError = (res) => Object.assign(new Error("refused"), { status: res.status });
    const addDayStr = () => "2025-11-16", hubToday = () => "2026-12-21";
    const withPendingDrags = (rows) => rows, renderCrossNotice = () => {}, renderPreservingScroll = () => {};
    let localEvents = [], loadFailed = false;
    ${code}
    const syncedEvents = [];
    ${cut("function eventsTouching(", "/** What a view draws")}
    ${cut("async function findConflictsFor(", "/** True when the save is not to go ahead")}
    return { db, fail: () => { loadFailed = true; }, open: () => { firstRead = loadLocalEvents(); return firstRead; }, findConflictsFor, loadLocalEvents, loadOlderEvents, ids: () => localEvents.map((e) => e.id) };
  `)(fetch, makeRowReader, findMemberConflicts, expandEvents, attendeeIds, isDateStr, byStart);
}

const old = Array.from({ length: 2_500 }, (_, i) => row(`m${String(i).padStart(5, "0")}`, "2020-01-01"));

describe("loading a large calendar", () => {
  it("opens on the recent days, and has everything once older ones are asked for", async () => {
    const p = page([...old, row("soon", "2026-12-24")]);
    await p.loadLocalEvents();
    expect(p.ids()).toEqual(["soon"]);
    await p.loadOlderEvents();
    expect(p.ids()).toHaveLength(2_501);
  });

  it("keeps an event saved while the older ones were being read", async () => {
    let p;
    // Sorts before every other id, so its page has already been read.
    p = page([...old, row("soon", "2026-12-24")], async (n) => {
      if (n === 3) await p.db("INSERT INTO app_calendar__events (id, start_date) VALUES (?, ?)", ["a-new", "2026-12-25"]);
    });
    await p.loadLocalEvents();   // page 1
    await p.loadOlderEvents();
    expect(p.ids()).toContain("a-new");
    expect(p.ids()).toHaveLength(2_502);
  });

  it("a load of the recent days that finishes last does not drop the older ones", async () => {
    let p, older;
    p = page([...old, row("soon", "2026-12-24")], async (n) => {
      if (n === 1) { older = p.loadOlderEvents(); await older; }
    });
    await p.loadLocalEvents();
    await older;
    expect(p.ids()).toHaveLength(2_501);
  });
});

describe("deleting an event", () => {
  /** The page's deleteEvent, with the hub's answer decided by `write(page)`. */
  function deleting(write) {
    const shown = [];
    const p = new Function("write", "shown", "effectiveScope", "deleteSeriesStatements", `
      let localEvents = [{ id: "a", updated_at: "1" }, { id: "b", updated_at: "1" }];
      const settlePendingDrag = async () => {}, closeModal = () => {}, render = () => {}, renderPreservingScroll = () => {};
      const withPendingDrags = (rows) => rows, showWriteError = (m) => shown.push(m), writeFailed = () => null;
      const page = { set: (ids) => { localEvents = ids.map((id) => ({ id, updated_at: "1" })); }, ids: () => localEvents.map((e) => e.id).sort() };
      const guardedBatch = async () => write(page);
      const loadLocalEvents = async () => { throw new Error("down"); };
      ${cut("async function reloadEvents()", "function renderDay()")}
      ${cut("async function deleteEvent(", "// ─── Scope picker")}
      page.remove = (id) => deleteEvent(id, "2026-01-01", "all", "1");
      return page;
    `)(write, shown, effectiveScope, deleteSeriesStatements);
    return { p, shown };
  }

  it("stays deleted when a load brought it back before the answer", async () => {
    const { p } = deleting((page) => { page.set(["a", "b", "older"]); return true; });
    await p.remove("a");
    expect(p.ids()).toEqual(["b", "older"]);
  });

  it("comes back alone when the delete fails, beside what was loaded meanwhile", async () => {
    const { p } = deleting(async (page) => { page.set(["b", "older"]); throw new Error("down"); });
    await p.remove("a");
    expect(p.ids()).toEqual(["a", "b", "older"]);
  });

  it("says so when it was refused and the calendar could not be re-read", async () => {
    const { p, shown } = deleting(() => false);
    await p.remove("a");
    expect(shown).toEqual([expect.stringMatching(/not deleted.*reload/i)]);
  });
});

describe("a save that fails after its form was closed", () => {
  it("does not touch the form opened since", () => {
    const run = new Function(`
      const shown = [], button = { disabled: true, textContent: "Saving…", dataset: { label: "Create" } };
      const showWriteError = (m) => shown.push(m);
      const document = { getElementById: () => null };
      const mine = {}, other = { querySelector: () => button };
      let modalEl = other;
      ${cut("function formSaveFailed(", "// The other half")}
      formSaveFailed(mine);
      return { shown, button };
    `)();
    expect(run.shown).toHaveLength(1);
    expect(run.button.disabled).toBe(true);
  });
});

describe("the clash check for a day before the ones held", () => {
  const visit = { start_date: "2020-01-01", end_date: "2020-01-01", all_day: 1, attendee_ids: '["mia"]' };
  const clash = { id: "zz-clash", ...visit, title: "Recital" };

  it("reads the older events first", async () => {
    const p = page([...old, clash]);
    await p.loadLocalEvents();
    expect(p.ids()).toEqual([]);
    expect((await p.findConflictsFor(visit)).map((c) => c.event.id)).toEqual(["zz-clash"]);
  });

  it("waits for a read of them already under way", async () => {
    const p = page([...old, clash]);
    await p.loadLocalEvents();
    p.loadOlderEvents();
    expect(await p.findConflictsFor(visit)).toHaveLength(1);
  });

  it("does not answer 'no clash' when they cannot be read", async () => {
    let down = false;
    const p = page([...old, clash], () => { if (down) throw new Error("down"); });
    await p.loadLocalEvents();
    down = true;
    await expect(p.findConflictsFor(visit)).rejects.toThrow("down");
    down = false;
    expect(await p.findConflictsFor(visit)).toHaveLength(1);
  });
});

describe("the clash check while the calendar is still opening", () => {
  it("waits for the first read, however many pages it takes", async () => {
    const soon = { start_date: "2026-12-24", end_date: "2026-12-24", all_day: 1, attendee_ids: '["mia"]' };
    const many = Array.from({ length: 2_500 }, (_, i) => row(`m${String(i).padStart(5, "0")}`, "2026-12-01"));
    const p = page([...many, { id: "zz-clash", ...soon, title: "Recital" }]);
    p.open();
    expect((await p.findConflictsFor(soon)).map((c) => c.event.id)).toEqual(["zz-clash"]);
  });
});

describe("the clash check after the calendar failed to load", () => {
  const visit = { start_date: "2020-01-01", end_date: "2020-01-01", all_day: 1, attendee_ids: '["mia"]' };

  it("reads on to the older events when the retry loads only the recent days", async () => {
    const p = page([...old, { id: "zz-clash", ...visit, title: "Recital" }]);
    p.fail();
    expect((await p.findConflictsFor(visit)).map((c) => c.event.id)).toEqual(["zz-clash"]);
  });

  it("gives up when the older events then cannot be read", async () => {
    // Page 1 is the retry's; every later one fails.
    const p = page([...old, { id: "zz-clash", ...visit }], (n) => { if (n > 1) throw new Error("down"); });
    p.fail();
    await expect(p.findConflictsFor(visit)).rejects.toThrow("down");
  });
});

describe("creating an event when the answer is lost", () => {
  /** The page's submitCreate over `table`; `answers` says what happens to each insert. */
  function creating(answers, { lookups = [] } = {}) {
    const table = [], ids = [];
    const form = { title: "Dentist" };
    const fakeDb = async (sql, params) => {
      if (/^SELECT/.test(sql) && lookups.shift() === "down") throw new Error("down");
      if (/^SELECT/.test(sql)) return { rows: table.filter((r) => r.id === params[0]).map((r) => ({ ...r })) };
      if (/^\s*UPDATE/.test(sql)) { table[0].title = params[0]; table[0].updated_at = "later"; return { changed: 1 }; }
      ids.push(params[0]);
      const answer = answers.shift() ?? "ok";
      if (answer === "refused") throw new Error("refused");
      if (table.some((r) => r.id === params[0])) throw new Error("UNIQUE constraint failed");
      table.push({ id: params[0], title: params[1], start_date: params[4], updated_at: params.at(-1) });
      if (answer === "lost") throw new Error("no answer");
      return { changed: 1 };
    };
    const p = new Function("db", "updateEvent", "sameContent", "form", `
      let writes = 0, excluded = [], localEvents = [], failed = 0, published = [], told = 0, open = true, modalEl = {};
      const window = {}, ME = { id: "m" }, console = { error() {} };
      const collectFormData = () => ({ title: form.title, start_date: "2026-12-24" }), formSaving = () => modalEl, warnConflicts = async (_f, _d, ids) => { excluded = [...ids]; return false; };
      const formSaveFailed = () => { failed++; }, closeForm = () => { open = false; }, render = () => {}, publishEvent = async (_t, _id, p) => { published.push(p.title); }, showWriteError = () => { told++; };
      ${cut("async function settleCreate(", "// ─── Edit ───")}
      return { press: () => window.submitCreate(), writes: () => writes, excluded: () => excluded, told: () => told, published: () => published, state: () => ({ failed, published: published.length, open, shown: localEvents.map((e) => e.title) }) };
    `)(fakeDb, updateEvent, sameContent, form);
    return { p, table, ids, form };
  }

  it("finds the event stored and finishes", async () => {
    const { p, table } = creating(["lost"]);
    await p.press();
    expect(table).toHaveLength(1);
    expect(p.state()).toEqual({ failed: 0, published: 1, open: false, shown: ["Dentist"] });
    // A load under way starts over, and the event never clashes with itself.
    expect(p.writes()).toBe(1);
    expect(p.excluded()).toEqual([table[0].id]);
  });

  it("sends the same id again after a failure, and adds one event", async () => {
    const { p, table, ids } = creating(["refused"]);
    await p.press();
    expect(p.state()).toMatchObject({ failed: 1, open: true, shown: [] });
    await p.press();
    expect(ids[0]).toBe(ids[1]);
    expect(table).toHaveLength(1);
    expect(p.state()).toMatchObject({ published: 1, open: false, shown: ["Dentist"] });
  });

  it("brings an earlier copy up to what the form says now", async () => {
    const { p, table, form } = creating([]);
    // Landed, but its form never heard: the check failed too.
    await p.press();
    form.title = "Orthodontist";
    await p.press();
    expect(table.map((r) => r.title)).toEqual(["Orthodontist"]);
    expect(p.state().shown).toEqual(["Orthodontist"]);
  });

  it("does not bring back an event removed in between; the next press adds a new one", async () => {
    const { p, table, ids } = creating(["lost"]);
    await p.press();
    Object.assign(table[0], { is_cancelled: 1, updated_at: "theirs" });
    const before = p.state();
    await p.press();
    expect(p.state()).toEqual({ ...before, failed: 1 });   // nothing drawn again, nothing published
    await p.press();
    expect(ids[2]).not.toBe(ids[0]);
    expect(table.map((r) => r.is_cancelled ?? 0)).toEqual([1, 0]);
  });

  it("keeps an edit someone else made in between, shows it, and is done", async () => {
    const { p, table, form } = creating(["lost"], { lookups: ["down"] });
    await p.press();
    expect(p.state()).toMatchObject({ failed: 1, open: true });
    Object.assign(table[0], { title: "Dentist, 2nd floor", updated_at: "theirs" });
    form.title = "Orthodontist";
    await p.press();
    expect(table.map((r) => r.title)).toEqual(["Dentist, 2nd floor"]);
    expect(p.state()).toEqual({ failed: 1, published: 1, open: false, shown: ["Dentist, 2nd floor"] });
    expect(p.published()).toEqual(["Dentist, 2nd floor"]);
    expect(p.told()).toBe(1);
  });
});

describe("saving one or more dates of a series from the form", () => {
  const primary = {
    id: "s", title: "Camp", start_date: "2026-09-07", end_date: "2026-09-08", updated_at: "1", visibility: "everyone", organizer_id: "alice",
    recurrence: '{"freq":"weekly","interval":1,"end_type":"count","count":10}',
  };
  const typed = { title: "Camp", start_date: "2026-09-30", end_date: "2026-10-02", all_day: 1, recurrence: '{"freq":"weekly","interval":1}' };

  /** The rows the page's submitEdit inserts, by column, and the rule it leaves on the series. */
  async function saved(scope, start_date = typed.start_date, deleted = null) {
    let sent, refused;
    const submit = new Function("logic", "deps", `
      const { saveDateStatements, saveFollowingStatements, seriesRowIds, startsOnKeptDates } = logic;
      const formSaveFailed = (_form, why) => deps.refused(why), fmtDateShort = (d) => d;
      const window = {}, ME = { id: "m" }, form = {}, modalEl = { edit: deps.edit };
      let localEvents = [deps.primary];
      const settlePendingDrag = async () => {}, collectFormData = () => deps.typed, formSaving = () => form, closeForm = () => {};
      const warnConflicts = async () => false, findOverride = (_id, day) => (day === deps.deleted ? { is_cancelled: 1 } : undefined), finishSeriesWrite = async () => {};
      const guardedBatch = async (statements) => { deps.sent(statements); return true; };
      ${cut("window.submitEdit = async function", "// ─── Delete ───")}
      return window.submitEdit;
    `)(logic, {
      primary, deleted, typed: { ...typed, start_date }, sent: (s) => { sent = s; }, refused: (why) => { refused = why; },
      edit: { primaryId: "s", scope, occDate: "2026-09-28", parentVersion: "1", overrideVersion: "" },
    });
    await submit();
    if (refused) return { refused, sent };
    const [first, insert, ...rest] = sent;
    const columns = insert.sql.match(/\((id,[^)]*)\)/)[1].split(",");
    return { first, rest, row: Object.fromEntries(columns.map((c, i) => [c, insert.params[i]])) };
  }

  it("keeps the dates typed for this and following, and ends the old series before them", async () => {
    const { first, rest, row } = await saved("following");
    // The later exceptions go with it, and whoever ran the series still does.
    expect(rest).toEqual(moveExceptions(primary, row.id, "2026-09-28"));
    expect(row).toMatchObject({ organizer_id: "alice", start_date: "2026-09-30", end_date: "2026-10-02", recurrence: typed.recurrence });
    expect(JSON.parse(first.params[0])).toMatchObject({ end_type: "date", end_date: "2026-09-27" });
  });

  it("may start this and following a little early, but not on top of dates the old series keeps", async () => {
    expect((await saved("following", "2026-09-22")).row.start_date).toBe("2026-09-22");
    expect(await saved("following", "2026-09-21")).toMatchObject({ refused: expect.stringContaining("already happens"), sent: undefined });
    // A date that was deleted is not in the way.
    expect((await saved("following", "2026-09-21", "2026-09-21")).row.start_date).toBe("2026-09-21");
  });

  it("keeps the dates typed for this event, in the place of the one it replaces", async () => {
    const { row } = await saved("this");
    expect(row).toMatchObject({ organizer_id: "alice", start_date: "2026-09-30", end_date: "2026-10-02", recurring_event_id: "s", original_date: "2026-09-28" });
  });
});

describe("the page's script", () => {
  it("imports everything of logic.js that it calls", async () => {
    const [, imported] = src.match(/import \{([^}]*)\} from "\.\/logic\.js"/);
    const names = new Set(imported.split(",").map((n) => n.trim()));
    const script = src.replace(imported, "").replace(/^\s*(\/\/|\/?\*).*$/gm, "");   // comments name functions too
    const missing = Object.keys(await import("../src/logic.js"))
      .filter((n) => !names.has(n) && new RegExp(`(?:\\.{3}|(?<![.\\w]))${n}\\(`).test(script) && !new RegExp(`function ${n}\\(|const ${n} =`).test(script));
    expect(missing).toEqual([]);
  });
});

describe("text any member can store, in the markup of the page", () => {
  it("is never put into a value or a handler as it is", () => {
    // Dates and colours are drawn only once expandEvents has checked them, or escaped.
    const form = cut("function buildEventForm(", "window.toggleAllDay");
    for (const [, inside] of form.matchAll(/value="\$\{([^}]*)/g)) {
      expect(inside, inside).toMatch(/^(esc\(|v$)/);
    }
    for (const [handler] of src.matchAll(/onclick="[^"]*\$\{[^"]*"/g)) {
      expect(handler, handler).not.toMatch(/\bid\b|\.id|primaryId|updated_at|occDate/);
    }
  });
});

describe("the page's own pieces of a repeating event", () => {
  const series = { id: "s", start_date: "2026-09-07", end_date: "2026-09-07", recurrence: '{"freq":"weekly","interval":1}' };
  const gone = { id: "x", recurring_event_id: "s", original_date: "2026-09-07", start_date: "2026-09-07", end_date: "2026-09-07", is_cancelled: 1 };

  async function follow(rows) {
    const shown = [];
    await new Function("localEvents", "shown", "expandEvents", "addDayStr", `
      const window = { location: { search: "?eventId=s" } }, syncedEvents = [], modalEl = null, panelEl = null;
      const loadOlderEvents = async () => {}, showEvent = (...a) => { shown.push(a); };
      ${cut("async function handleDeepLink(", "// ─── Init")}
      return handleDeepLink();
    `)(rows, shown, expandEvents, addDayStr);
    return shown;
  }

  it("a link to the series opens its first date, or the next when that one was deleted", async () => {
    expect(await follow([series])).toEqual([["s", "2026-09-07", "s", "2026-09-07"]]);
    expect(await follow([series, gone])).toEqual([["s", "2026-09-14", "s", "2026-09-14"]]);
    const last = { ...series, recurrence: '{"freq":"weekly","interval":1,"count":1}' };
    expect(await follow([last, gone])).toEqual([]);   // every date of it was deleted
    const moved = { ...gone, start_date: "2026-09-09", end_date: "2026-09-09", is_cancelled: 0 };
    expect(await follow([series, moved])).toEqual([["x", "2026-09-09", "s", "2026-09-07"]]);
  });

  it("moving the start moves the one chosen weekday with it, and leaves several alone", () => {
    const move = (days, was, value) => {
      const button = (day) => {
        const b = { dataset: { day }, on: days.includes(day) };
        b.classList = { add: () => { b.on = true; }, remove: () => { b.on = false; } };
        return b;
      };
      const buttons = DAY_NAMES.map(button), input = { value, dataset: { was } };
      const document = {
        getElementById: () => ({ value: was }),
        querySelectorAll: () => buttons.filter((b) => b.on),
        querySelector: (sel) => buttons.find((b) => sel.includes(`"${b.dataset.day}"`)),
      };
      new Function("document", "addDayStr", "daysBetween", "DAY_NAMES", "parseLD", `
        const window = {};
        ${cut("window.startDateChanged = function", "window.selectColor")}
        return window.startDateChanged;
      `)(document, addDayStr, daysBetween, DAY_NAMES, parseLD)(input);
      return buttons.filter((b) => b.on).map((b) => b.dataset.day);
    };
    expect(move(["tue"], "2027-01-19", "2027-01-20")).toEqual(["wed"]);
    expect(move(["tue"], "2027-01-18", "2027-01-20")).toEqual(["tue"]);   // not the day it began on
    expect(move(["tue", "thu"], "2027-01-19", "2027-01-20")).toEqual(["tue", "thu"]);
    expect(move([], "2027-01-19", "2027-01-20")).toEqual([]);
  });
});
