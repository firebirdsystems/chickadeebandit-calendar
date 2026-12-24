/**
 * Pure business logic for the Calendar app.
 * No DOM, no fetch — importable in both browser and test environments.
 */

export const MONTHS       = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export const DAYS_SHORT   = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
export const DAYS_ABBR    = ["Su","Mo","Tu","We","Th","Fr","Sa"];
export const DAY_NAMES    = ["sun","mon","tue","wed","thu","fri","sat"];
export const EVENT_COLORS = ["#0f766e","#4f46e5","#0891b2","#16a34a","#d97706","#dc2626","#7c3aed","#db2777"];

// ── Date helpers ──────────────────────────────────────────────────────────────

export const p2 = n => String(n).padStart(2, "0");

export function toDateStr(d) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

export function parseLD(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDaysObj(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

export function addDayStr(s, n) {
  return toDateStr(addDaysObj(parseLD(s), n));
}

export function todayStr() {
  return toDateStr(new Date());
}

export function daysBetween(a, b) {
  return Math.round((parseLD(b) - parseLD(a)) / 86400000);
}

export function getWeekStart(d) {
  const r = new Date(d);
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7)); // Monday
  return r;
}

// ── Time helpers ──────────────────────────────────────────────────────────────

export function timeToMins(t) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

export function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ampm = h < 12 ? "AM" : "PM";
  const hr = h % 12 || 12;
  return m === 0 ? `${hr} ${ampm}` : `${hr}:${p2(m)} ${ampm}`;
}

export function fmtDate(s, { weekday = false } = {}) {
  const d = parseLD(s);
  const opts = { month: "short", day: "numeric", year: "numeric" };
  if (weekday) opts.weekday = "long";
  return d.toLocaleDateString("en-US", opts);
}

export function fmtDateShort(s) {
  return parseLD(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ── Normalization ─────────────────────────────────────────────────────────────

export function normalizeDate(iso, fallback = todayStr()) {
  if (!iso) return fallback;
  return iso.includes("T") ? iso.split("T")[0] : iso.slice(0, 10);
}

export function normalizeTime(iso) {
  if (!iso || !iso.includes("T")) return null;
  const t = iso.split("T")[1];
  if (!t) return null;
  const [h, m] = t.split(":");
  return `${h}:${m}`;
}

/**
 * An absolute instant — a timestamp that names its own offset (`Z`, `+02:00`).
 * A string without one is a floating wall-clock time, already on the
 * household's calendar, and must be read as written.
 */
const INSTANT_RE = /T.*(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/**
 * One formatter per zone, kept: building an Intl.DateTimeFormat is the
 * expensive half of a conversion, and a calendar converts every synced event
 * it loads. "" is the device's zone, and what an unusable zone resolves to.
 */
const zoneFormatters = new Map();
function zoneFormatter(timeZone) {
  const key = typeof timeZone === "string" ? timeZone : "";
  let formatter = zoneFormatters.get(key);
  if (!formatter) {
    const fields = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    try {
      formatter = new Intl.DateTimeFormat("en-US", key ? { ...fields, timeZone: key } : fields);
    } catch {
      formatter = zoneFormatter("");
    }
    zoneFormatters.set(key, formatter);
  }
  return formatter;
}

/**
 * The household-calendar date and wall-clock time of an instant, or null when
 * `iso` is not one.
 *
 * `normalizeDate`/`normalizeTime` cut the digits out of the string, which is
 * right for a floating time and wrong for an instant: a 2 pm event in Denver
 * is stored as 20:00Z and was drawn at 8 pm, and an evening one landed on the
 * next day. `timeZone` is the household's (`hubTimeZone()`); without one the
 * device's zone stands in, as it does for `hubToday()`.
 */
export function zonedDateTime(iso, timeZone) {
  if (typeof iso !== "string" || !INSTANT_RE.test(iso)) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  let year = "", month = "", day = "", hour = "", minute = "";
  for (const part of zoneFormatter(timeZone).formatToParts(at)) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "hour") hour = part.value;
    else if (part.type === "minute") minute = part.value;
  }
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

/**
 * The last day an all-day event covers.
 *
 * A synced all-day event is date-anchored — midnight UTC, whatever the zone —
 * and its end is EXCLUSIVE: one day runs from the 4th to the 5th. Read as an
 * ordinary end date it would cover two.
 */
export function allDayEndDate(startIso, endIso, fallback = todayStr()) {
  const start = normalizeDate(startIso, fallback);
  if (typeof endIso !== "string" || !INSTANT_RE.test(endIso)) return normalizeDate(endIso, start);
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return start;
  const last = new Date(end.getTime() - 1).toISOString().slice(0, 10);
  return last < start ? start : last;
}

/** The last day an expanded event covers. A timed event that ends at midnight
 *  ends WITH the day before: 22:00 to 00:00 is one evening, not two days. */
function lastDayCovered(ev, first) {
  const end = typeof ev.end_date === "string" && ev.end_date ? ev.end_date : first;
  if (!ev.all_day && end > first && /^00:00(:00)?$/.test(ev.end_time ?? "")) return addDayStr(end, -1);
  return end;
}

/**
 * Put every event on every day it covers.
 *
 * The views group by `_date`, and an expanded event carries only the day it
 * STARTS on — so a trip from the 3rd to the 6th was drawn on the 3rd alone,
 * and nowhere at all once the 3rd was off screen. Each later day inside the
 * range gets an entry of its own, marked `_continued` and shown as ALL-DAY:
 * the start time belongs to the first day only, and an all-day entry is one
 * no view offers to drag, so a continuation cannot be mistaken for the event's
 * start and moved. An entry whose own day is outside the range is dropped.
 *
 * The copies share the event's id, `_primaryId` and `_occDate`, so opening one
 * opens the event.
 */
export function spreadAcrossDays(events, rangeStart, rangeEnd) {
  const out = [];
  for (const ev of events) {
    const first = ev._date ?? ev.start_date;
    if (typeof first !== "string" || !first) { out.push(ev); continue; }
    if (first >= rangeStart && first <= rangeEnd) out.push(ev);
    const last = lastDayCovered(ev, first);
    if (!(last > first)) continue;
    const stop = last < rangeEnd ? last : rangeEnd;
    for (let day = first < rangeStart ? rangeStart : addDayStr(first, 1); day <= stop; day = addDayStr(day, 1)) {
      out.push({ ...ev, _date: day, _continued: true, all_day: 1 });
    }
  }
  return out;
}

// ── Recurrence ────────────────────────────────────────────────────────────────

export function describeRecurrence(rule) {
  if (!rule) return "";
  const { freq, interval = 1, days } = rule;
  if (!Number.isInteger(interval) || interval < 1) return "";   // it does not repeat
  const n = interval === 1 ? "" : `${interval} `;
  if (freq === "daily")   return interval === 1 ? "Daily" : `Every ${interval} days`;
  if (freq === "weekly") {
    const dayStr = days?.length ? days.map(d => d[0].toUpperCase() + d[1]).join(", ") : "";
    return interval === 1
      ? `Weekly${dayStr ? " on " + dayStr : ""}`
      : `Every ${n}weeks${dayStr ? " on " + dayStr : ""}`;
  }
  if (freq === "monthly") return interval === 1 ? "Monthly" : `Every ${n}months`;
  if (freq === "yearly")  return interval === 1 ? "Yearly"  : `Every ${n}years`;
  return "";
}

/** Which of the form's "Repeats" choices a rule opens on. */
export function repeatChoice(rule) {
  if (!rule) return "none";
  return rule.freq === "weekly" && rule.interval === 2 ? "biweekly" : rule.freq;
}

/**
 * The rule an event form says, or null. `from` is the rule it was opened on:
 * the form offers only some of what a rule can hold, so while its choice is
 * left alone the interval and days it cannot show are kept.
 *
 * `openedOn` is the start the form opened with. While that and the choice are
 * left alone, so is the `month_day` of a series split at a short month.
 */
export function ruleFromForm({ repeat, days = [], endType, count, startDate, endDate, from = null, openedOn = null }) {
  if (repeat === "none") return null;
  const rule = { freq: repeat, interval: 1 };
  if (repeat === "weekdays") Object.assign(rule, { freq: "weekly", days: ["mon", "tue", "wed", "thu", "fri"] });
  if (repeat === "biweekly") Object.assign(rule, { freq: "weekly", interval: 2 });
  if (from && repeatChoice(from) === repeat) {
    rule.interval = from.interval ?? 1;
    // One day says no more than the start does, and would hold the start to it.
    if (from.days?.length > 1) rule.days = from.days;
    if (from.month_day && startDate === openedOn) rule.month_day = from.month_day;
  }
  // The only choice that shows the day buttons.
  if (repeat === "weekly") {
    delete rule.days;
    if (days.length) rule.days = days;
  }
  rule.end_type = endType;
  // A limit that leaves nothing would make an event no view ever draws.
  if (endType === "count") rule.count = Math.max(1, parseInt(count, 10) || 10);
  if (endType === "date") rule.end_date = endDate > startDate ? endDate : startDate;
  return rule;
}

/**
 * The first day from `startDate` that a weekly rule's chosen days include: a
 * series "on Tue" starts on a Tuesday, not on whatever day the form was opened.
 */
export function firstChosenDay(startDate, rule) {
  if (rule?.freq !== "weekly" || !rule.days?.length) return startDate;
  for (let i = 0; i < 7; i++) {
    const day = addDayStr(startDate, i);
    if (rule.days.includes(DAY_NAMES[parseLD(day).getDay()])) return day;
  }
  return startDate;
}

// ── Members & conflicts ───────────────────────────────────────────────────────

/** Every member attached to an event: organizer plus attendees. */
export function memberIdsOf(ev) {
  const ids = new Set(attendeeIds(ev));
  if (ev.organizer_id) ids.add(ev.organizer_id);
  return ids;
}

/** The stored attendee list; empty when what is stored is not one. */
export function attendeeIds(ev) {
  try {
    const ids = JSON.parse(ev.attendee_ids || "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && id) : [];
  } catch { return []; }
}

/**
 * Whether two events occupy overlapping time. All-day events block every day
 * they cover; timed ones run from their start to their end, over midnight if
 * they do (a missing end is an hour, or the end of the last day).
 */
export function eventsOverlap(a, b) {
  const span = (ev) => {
    const first = daysBetween("2000-01-01", ev.start_date) * DAY_MINS;
    const last = ev.end_date ? daysBetween("2000-01-01", ev.end_date) * DAY_MINS : first;
    if (ev.all_day || !ev.start_time) return [first, last + DAY_MINS];
    const start = first + timeToMins(ev.start_time);
    if (ev.end_time) {
      const end = last + timeToMins(ev.end_time);
      return [start, end < start ? start + DEFAULT_DURATION_MINS : end];   // stored to end before it starts
    }
    return [start, last > first ? last + DAY_MINS : start + DEFAULT_DURATION_MINS];
  };
  const [aStart, aEnd] = span(a), [bStart, bEnd] = span(b);
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Conflicts a candidate event creates for the given members, against a pool
 * of already-expanded events (each with concrete dates). `excludeIds` skips
 * the event being edited and its series overrides.
 */
export function findMemberConflicts(candidate, memberIds, events, excludeIds = new Set()) {
  const conflicts = [];
  for (const ev of events) {
    if (excludeIds.has(ev.id) || (ev._primaryId && excludeIds.has(ev._primaryId))) continue;
    if (ev.is_cancelled) continue;
    if (!eventsOverlap(candidate, ev)) continue;
    const evMembers = memberIdsOf(ev);
    const hits = memberIds.filter(id => evMembers.has(id));
    if (hits.length) conflicts.push({ event: ev, memberIds: hits });
  }
  return conflicts;
}

/**
 * Fields the in-app search matches against (see hub-sdk `searchMatch`).
 * Location and description count as well as the title — "where was
 * that appointment" is the question, and the answer is in the location.
 */
export function searchableFields(item) {
  return [item.title, item.description, item.location];
}

// ── Time-grid drag geometry ───────────────────────────────────────────────────
// Pure pixel↔minute math for dragging and resizing an event in the Day/Week
// time grid. Kept here (and not inline in the grid renderer) so the arithmetic
// that decides what gets WRITTEN is testable without a DOM.

/** Drag resolution. Finer than this is noise at 56px/hour. */
export const SNAP_MINS = 15;

/**
 * What the grid draws for an event whose `end_time` is NULL.
 *
 * The renderer no longer carries its own copy of this rule — it reads
 * eventSpanMins like the drag math does — so this is the one place the implied
 * hour is defined.
 */
export const DEFAULT_DURATION_MINS = 60;

const DAY_MINS = 24 * 60;

/**
 * The latest end a drag may produce.
 *
 * `end_time` is a within-day clock string, so midnight has no spelling — "24:00"
 * is not a time fmtTime can read (it renders as "12 PM"). Rather than write a
 * value the rest of the app misreads, a drag stops one snap short of midnight.
 * The edit form still reaches 23:59 by typing.
 */
export const MAX_END_MINS = DAY_MINS - SNAP_MINS;

export function minsToTime(m) {
  const c = Math.max(0, Math.min(DAY_MINS - 1, Math.round(m)));
  return `${p2(Math.floor(c / 60))}:${p2(c % 60)}`;
}

export function snapMins(m, snap = SNAP_MINS) {
  return Math.round(m / snap) * snap;
}

export function pxToMins(px, hourH) {
  return (px / hourH) * 60;
}

/**
 * The span the grid draws, with the implicit default duration materialized.
 *
 * This is the SINGLE definition of an event's drawn extent — renderTimeGrid
 * lays out boxes from it and the drag handlers compute from it. Two copies of
 * this rule drifted once already: the renderer clamped an inverted span to its
 * 18px minimum while the drag math read the same row as a full hour, so moving
 * such an event rewrote its duration to 60 minutes.
 *
 * Only a NULL end_time gets the default. An end at or before the start is a
 * row the grid genuinely cannot draw; it is reported as stored and
 * isDraggableEvent refuses to drag it, rather than being quietly repaired into
 * an hour by a gesture that was only meant to move it.
 */
export function eventSpanMins(ev) {
  const start = timeToMins(ev.start_time) ?? 0;
  const end = timeToMins(ev.end_time);
  return { start, end: end === null ? start + DEFAULT_DURATION_MINS : end };
}

/**
 * The span an event's box is DRAWN with on the day it starts.
 *
 * `eventSpanMins` reads `end_time` as a time on the same day, which it is not
 * for an event that runs past it: 14:00 on the 4th to 11:00 on the 6th came
 * out as a span that ends before it starts, and was drawn as a stub. On its
 * first day such an event runs to midnight; the days after are entries of
 * their own (`spreadAcrossDays`). Only the drawing is clipped — the event's
 * own fields are what the detail view and the form read.
 */
export function drawnSpanMins(ev) {
  const span = eventSpanMins(ev);
  const runsOn = typeof ev.start_date === "string" && typeof ev.end_date === "string" && ev.end_date > ev.start_date;
  return runsOn ? { start: span.start, end: 24 * 60 } : span;
}

/**
 * Whether a drag can move this span without altering it.
 *
 * Two separate requirements, both of which a real row can fail:
 *
 *  - `end > start`. A row the grid cannot draw has no duration to preserve.
 *
 *  - `end <= MAX_END_MINS`. A span reaching past the last representable slot
 *    cannot survive being written back — the clamps would have to shorten it,
 *    or shove the whole event earlier to make it fit. A 23:30 event with no
 *    end_time implies 24:30 and was doing exactly that: a five-pixel nudge
 *    rewrote it to 22:45–23:45, an hour EARLIER than the drag asked for. A
 *    stored 22:00–23:50 did the same. Neither is a move; both are corruption,
 *    so neither event is draggable and the form stays the way to edit it.
 */
export function isDraggableSpan({ start, end }) {
  return end > start && end <= MAX_END_MINS;
}

/**
 * Move an event by a vertical pixel delta, preserving its duration.
 *
 * Clamped so the whole event stays inside the day — dragging past the bottom
 * parks it against the last slot rather than truncating it, which is what every
 * other calendar does and what stops a fling from destroying a duration.
 */
export function applyMove(ev, deltaPx, hourH, snap = SNAP_MINS) {
  // Precondition: isDraggableEvent(ev). It guarantees end > start and
  // end <= MAX_END_MINS, which is what makes the upper clamp below an upper
  // bound rather than a relocation — for a span that already ends past
  // MAX_END_MINS, `MAX_END_MINS - dur` sits BEFORE the event's own start and
  // every drag, in either direction, drags it backwards.
  const { start, end } = eventSpanMins(ev);
  const dur = end - start;
  const raw = snapMins(start + pxToMins(deltaPx, hourH), snap);
  const newStart = Math.max(0, Math.min(MAX_END_MINS - dur, raw));
  return { start_time: minsToTime(newStart), end_time: minsToTime(newStart + dur) };
}

/**
 * Which day column a pointer is over.
 *
 * `columns` are the grid's day columns in left-to-right order, each
 * `{ date, left, right }` in viewport coordinates. Measuring them is the DOM's
 * only contribution to a cross-day drag, so the choice itself stays testable.
 *
 * A pointer outside the grid clamps to the nearest edge column rather than
 * returning nothing: dragging off the side of the week is a gesture toward
 * that edge, and refusing it there would snap the event back to its own column
 * for no reason the member can see.
 */
export function pickColumnDate(clientX, columns) {
  if (!columns?.length) return null;
  for (const col of columns) {
    if (clientX >= col.left && clientX < col.right) return col.date;
  }
  return clientX < columns[0].left ? columns[0].date : columns[columns.length - 1].date;
}

/**
 * Move an event to another day as well as another time.
 *
 * The time half is applyMove unchanged — the vertical clamp still keeps the
 * whole event inside whichever day it lands on. The date half shifts
 * start_date and end_date by the SAME number of days, which is what keeps them
 * equal for the single-day events isDraggableEvent admits. Shifting only
 * start_date would manufacture a multi-day event out of a sideways drag, and
 * multi-day events are precisely what that guard excludes — the drag would
 * create the row it refuses to move.
 *
 * A `targetDate` of null means "same day": day view has one column, and a
 * pointer the grid cannot place should not move the event off its date. Both
 * reduce this to applyMove with the dates carried through unchanged.
 */
export function applyMoveAcrossDays(ev, deltaPx, hourH, targetDate, snap = SNAP_MINS) {
  const times = applyMove(ev, deltaPx, hourH, snap);
  const startDate = ev.start_date;
  const endDate = ev.end_date ?? startDate;
  const dayDelta = targetDate && startDate ? daysBetween(startDate, targetDate) : 0;
  if (!dayDelta) return { ...times, start_date: startDate, end_date: endDate };
  return {
    ...times,
    start_date: addDayStr(startDate, dayDelta),
    end_date: addDayStr(endDate, dayDelta),
  };
}

/**
 * Resize from one edge, holding the other fixed.
 *
 * An event may not collapse past a single snap: dragging the bottom edge above
 * the top would otherwise write an end BEFORE the start, which eventSpanMins
 * then reads back as the 60-minute default — a resize to nothing silently
 * becoming a resize to an hour.
 */
export function applyResize(ev, edge, deltaPx, hourH, snap = SNAP_MINS) {
  const { start, end } = eventSpanMins(ev);
  if (edge === "start") {
    const raw = snapMins(start + pxToMins(deltaPx, hourH), snap);
    const newStart = Math.max(0, Math.min(end - snap, raw));
    return { start_time: minsToTime(newStart), end_time: minsToTime(end) };
  }
  const raw = snapMins(end + pxToMins(deltaPx, hourH), snap);
  const newEnd = Math.min(MAX_END_MINS, Math.max(start + snap, raw));
  return { start_time: minsToTime(start), end_time: minsToTime(newEnd) };
}

/**
 * Whether a gesture moved the event to a different day.
 *
 * What the drag WRITES is narrowed to this: a resize, and a move that stayed
 * on its own day, must not send the date columns at all. They would carry the
 * row as it looked when the gesture began, and a concurrent day move made
 * while a finger was down would be silently undone by a resize that never
 * meant to touch a date.
 *
 * A patch with no dates cannot have changed them — that is a resize, which
 * holds the event on its day by construction.
 */
export function dragChangesDate(ev, patch) {
  if (!ev || !patch) return false;
  return (patch.start_date ?? ev.start_date) !== ev.start_date
    || (patch.end_date ?? ev.end_date) !== ev.end_date;
}

/**
 * Whether a finished gesture would write anything at all.
 *
 * A drag that ends within a snap of where it started produces a patch equal to
 * the row, and committing it costs a round-trip, bumps updated_at, and can pop
 * the attendee-conflict dialog — all for a nudge the member did not mean as a
 * move.
 *
 * Materializing the default duration is NOT a no-op: an event stored with a
 * null end_time comes back with one, which is a real change and the whole
 * reason a resize can grab an edge that was never stored.
 */
export function isNoopDragPatch(ev, patch) {
  if (!ev || !patch) return true;
  return patch.start_time === ev.start_time
    && patch.end_time === ev.end_time
    && (patch.start_date ?? ev.start_date) === ev.start_date
    && (patch.end_date ?? ev.end_date) === ev.end_date;
}

/** How close to an edge of the scroller a drag starts pulling it. */
export const AUTOSCROLL_ZONE_PX = 48;
/** The fastest that pull gets, in pixels per animation frame. */
export const AUTOSCROLL_MAX_PX = 14;

/**
 * How far to scroll the grid this frame, for a pointer at `clientY`.
 *
 * Ramps from nothing at the inner edge of the zone to AUTOSCROLL_MAX_PX
 * against the rim, so a drag parked just inside the zone creeps and one held
 * hard against the edge moves quickly. Negative scrolls up.
 *
 * The zone shrinks to a third of the viewport on a short one. A fixed 48px at
 * each end of a 100px-tall grid would leave no neutral band between them, and
 * every drag anywhere in it would scroll.
 */
export function autoScrollVelocity(
  clientY, top, bottom, zone = AUTOSCROLL_ZONE_PX, max = AUTOSCROLL_MAX_PX,
) {
  const height = bottom - top;
  if (height <= 0) return 0;
  const z = Math.min(zone, height / 3);
  if (z <= 0) return 0;
  if (clientY < top + z) {
    const depth = Math.min(z, top + z - clientY);
    return -Math.ceil((depth / z) * max);
  }
  if (clientY > bottom - z) {
    const depth = Math.min(z, clientY - (bottom - z));
    return Math.ceil((depth / z) * max);
  }
  return 0;
}

/**
 * Whether this row is one occurrence of a recurring series.
 *
 * Covers all three shapes the expansion produces, because a drop has to treat
 * them alike: the series PRIMARY carrying the rule (which the grid only ever
 * draws through a virtual occurrence), a `_virtual` occurrence generated from
 * that rule, and a stored EXCEPTION row (`recurring_event_id`) standing in for
 * one date. `_primaryId` is on both of the latter and is the marker the drag
 * actually leans on; the other three are here so a row reaching this function
 * from outside the expansion is still classified correctly.
 */
export function isSeriesOccurrence(ev) {
  return Boolean(
    ev && (ev.recurrence || ev.recurring_event_id || ev._virtual || ev._primaryId),
  );
}

/**
 * The row a recurring drop should be checked for conflicts against.
 *
 * Not the occurrence under the finger — the row the chosen scope will actually
 * WRITE, which is not the same thing for a split.
 *
 * "This and following" creates a new series from the PRIMARY's columns, so it
 * carries the primary's attendees. An override, meanwhile, may have attendees
 * of its own: the edit form's "this" scope writes whatever the form says, so
 * one occurrence can involve entirely different people from the series it
 * belongs to. Checking the override's attendees for a split would then warn
 * about people the new series does not involve, and say nothing about the ones
 * it does — a double-booking waved through by the one scope most likely to
 * create several of them.
 *
 * Every other scope writes the occurrence itself ("this") or the series at the
 * occurrence's own time ("all", which is checked on the dropped date only), so
 * the occurrence is the right candidate for both.
 *
 * `occDate` is pinned LAST, after the patch, because a split happens at the
 * date the RULE generated — an override dragged to another day still splits
 * the series where its own occurrence was.
 */
export function seriesConflictCandidate({ scope, wholeSeries, ev, primary, patch, occDate }) {
  if (scope === "following" && !wholeSeries) {
    return { ...primary, ...patch, start_date: occDate, end_date: addDayStr(occDate, seriesDays(primary)) };
  }
  return { ...ev, ...patch };
}

/**
 * Whether this occurrence is backed by a STORED row of its own, rather than
 * generated from the rule.
 *
 * Read off `recurring_event_id`, the column that MAKES a row an exception —
 * the expansion spreads the stored row into the occurrence it emits, so the
 * column survives into the expanded object, while a virtual occurrence is
 * spread from the primary and carries it null.
 *
 * A stored exception's own times outrank the series', which is what makes this
 * a write decision and not a cosmetic one: a series-wide change that skipped
 * the exception would leave that date where it was.
 */
export function isSeriesException(ev) {
  return Boolean(ev?.recurring_event_id);
}

/**
 * The exception that applies to each occurrence: series id -> the occurrence's
 * date (`occurrenceOf`; its own `original_date` where it stands for none) ->
 * row. Two members can each have written one for the same date; the one that
 * applies is the later-edited, then the greater id, never the one that happens
 * to be listed first or last. The hub's calendar feed and external calendar
 * sync choose by the same rule (`exceptionsBySeries` in its
 * calendar-feed.ts), so change both or neither.
 */
export function exceptionsBySeries(rows) {
  const rank = (ev) => String(ev.updated_at) + String(ev.id);
  const series = new Map();
  for (const ev of rows) {
    const rule = ev.recurring_event_id || !isDateStr(ev.start_date) ? null : parseRule(ev.recurrence);
    if (rule) series.set(ev.id, seriesDates(ev.start_date, rule));
  }
  const bySeries = new Map();
  for (const ev of rows) {
    if (!ev.recurring_event_id || !ev.original_date) continue;
    let byDate = bySeries.get(ev.recurring_event_id);
    if (!byDate) bySeries.set(ev.recurring_event_id, byDate = new Map());
    const date = series.get(ev.recurring_event_id)?.occurrenceOf(ev.original_date) ?? ev.original_date;
    const held = byDate.get(date);
    if (!held || rank(ev) > rank(held)) byDate.set(date, ev);
  }
  return bySeries;
}

/** How many times a rule repeats, or null for no limit: a number or its text.
 *  The hub's function of this name is the same (calendar-feed.ts). */
export function ruleCount(rule) {
  if (typeof rule.count !== "number" && typeof rule.count !== "string") return null;
  const count = Number(rule.count);
  return Number.isFinite(count) ? count : null;
}

/**
 * A stored rule, or null when there is none or it is not one. The one way in:
 * the text can be any member's, so days it does not know are dropped here, and
 * `end_type`, which only this app's form writes, is filled in from the limit
 * the rule has. An object where a rule holds a number or a date is read as
 * null: the first sum or comparison would throw on it, and take every view
 * down. (`storedRule` in the hub's calendar-feed.ts does the same.)
 */
export function parseRule(recurrence) {
  let rule;
  try { rule = JSON.parse(recurrence || "null"); } catch { return null; }
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return null;
  const known = Object.fromEntries(Object.entries(rule).map(([key, value]) => [key, typeof value === "object" ? null : value]));
  if (Array.isArray(rule.days)) known.days = rule.days.filter((d) => DAY_NAMES.includes(d));
  else delete known.days;
  const count = ruleCount(rule);
  if (count === null) delete known.count;
  else known.count = count;
  known.end_type ??= count !== null ? "count" : isDateStr(rule.end_date) ? "date" : "never";
  return known;
}

/**
 * Every event that touches [rangeStart, rangeEnd], ONCE each, whichever day it
 * starts on: one-off rows, the occurrences each series' rule makes, and the
 * exceptions that replace some of them. The one answer to "what is on these
 * days" — the views spread it over the days (`spreadAcrossDays`), the clash
 * check reads it as it is.
 *
 * An exception takes its occurrence away from `original_date` and is placed by
 * its OWN dates, which can be in a range its occurrence was never in. One whose
 * date the rule no longer makes stands for nothing and is left out.
 *
 * The hub's feed and Today carry a port (`expandAppEvents` in its
 * calendar-feed.ts): keep the two in step.
 */
export function expandEvents(rows, rangeStart, rangeEnd) {
  const out = [];
  // Under its own dates, or not at all: a row without a date is on no day, and
  // one stored to end before it starts is on the day it starts.
  const place = (ev, more) => {
    if (!isDateStr(ev.start_date)) return;
    const end_date = addDayStr(ev.start_date, seriesDays(ev));
    if (ev.start_date <= rangeEnd && end_date >= rangeStart) out.push({ ...ev, end_date, _date: ev.start_date, ...more });
  };
  const exceptions = exceptionsBySeries(rows);
  for (const ev of rows) {
    // Cancelled: removed by a rule or an assistant.
    if (ev.recurring_event_id || ev.is_cancelled) continue;
    if (!ev.recurrence) {
      place(ev);
      continue;
    }
    const rule = parseRule(ev.recurrence);
    if (!rule || !isDateStr(ev.start_date)) continue;
    const series = seriesDates(ev.start_date, rule);
    const byDate = exceptions.get(ev.id) ?? new Map();
    const days = seriesDays(ev);
    // An occurrence that began before the range can still reach into it.
    for (const occ of series.touching(rangeStart, rangeEnd, days, (day) => byDate.has(day), 10000)) {
      out.push({ ...ev, start_date: occ, end_date: addDayStr(occ, days), _date: occ, _virtual: true, _primaryId: ev.id, _occDate: occ });
    }
    for (const [occ, ex] of byDate) {
      if (!ex.is_cancelled && series.has(occ)) place(ex, { _primaryId: ev.id, _occDate: occ });
    }
  }
  return out;
}

/**
 * The first `maxDays` days from `today` on that have something on them, as
 * day → events, all-day events first. Series are looked at 400 days ahead, a
 * one-off event however far off it is, as in the hub's `repeating` reads; and
 * nothing past `through`: the last day the caller holds every one-off event for.
 */
export function upcomingDays(rows, today, maxDays, through = null) {
  const furthest = through ?? "9999-12-31";
  const upTo = (day) => (day.length > 10 || day > furthest ? furthest : day);
  const days = new Map();
  const add = (from, to, wanted = () => true) => {
    const entries = spreadAcrossDays(expandEvents(rows, from, to).filter(wanted), from, to);
    entries.sort((a, b) => a._date.localeCompare(b._date)
      || (b.all_day ? 1 : 0) - (a.all_day ? 1 : 0)
      || (a.start_time ?? "").localeCompare(b.start_time ?? ""));
    for (const ev of entries) {
      if (!days.has(ev._date)) {
        if (days.size === maxDays) break;
        days.set(ev._date, []);
      }
      days.get(ev._date).push(ev);
    }
  };
  let end;
  for (const ahead of [14, 90, 400]) {
    end = upTo(addDayStr(today, ahead));
    days.clear();
    add(today, end);
    if (days.size === maxDays || end === furthest) return days;
  }
  // Past there, one-off events and whatever is still running: a few days at a
  // time, and over the empty years between them.
  const horizon = end;
  const known = (ev) => !ev._primaryId || ev._date <= horizon;
  const starts = rows.filter((ev) => !ev.recurrence && !ev.recurring_event_id && !ev.is_cancelled && isDateStr(ev.start_date))
    .map((ev) => ev.start_date).sort();
  while (days.size < maxDays && end !== furthest) {
    const from = addDayStr(end, 1);
    const found = days.size;
    end = upTo(addDayStr(from, maxDays - 1));
    add(from, end, known);
    if (days.size > found) continue;
    const next = starts.find((day) => day > end);
    if (next === undefined || next > furthest) break;
    end = addDayStr(next, -1);
  }
  return days;
}

/** How many days past its first an event, or each one of a series, runs. */
function seriesDays(ev) {
  return isDateStr(ev.end_date) ? Math.max(0, daysBetween(ev.start_date, ev.end_date)) : 0;
}

/**
 * Whether a drag of this event may land it on a different DAY.
 *
 * Yes for a standalone event; no for a recurring occurrence, and the asymmetry
 * is not a simplification — it is that "which day" has no single answer across
 * the three scopes a recurring drop offers. Under "this event" a new date is
 * well defined: the exception row carries its own start_date while
 * `original_date` keeps it pinned to the occurrence it replaces. Under "all
 * events" it is not a move at all but a RULE change — a weekly series dragged
 * from Monday to Wednesday has to be rewritten, `days` and anchor together —
 * and under "this and following" it is that same rewrite applied to the tail.
 *
 * Offering a day change that two of the three scopes cannot honour would make
 * the preview a promise the scope picker then breaks, so the day is held for
 * the whole gesture and the picker only ever decides WHICH occurrences take
 * the new time.
 */
export function dragMayChangeDay(ev) {
  return !isSeriesOccurrence(ev);
}

/**
 * The two rules a "this and following" split leaves behind.
 *
 * `head` keeps the original series and stops the day before `occDate`; `tail`
 * is the rule the new series carries from `occDate` onwards.
 *
 * `count` is the reason this is a function rather than one spread. A rule
 * counted in occurrences, split in two, must not hand BOTH halves the original
 * total — that is how a 10-week series becomes a 13-week one. The tail keeps
 * only what the head did not use, and the head drops its count entirely: with
 * `end_date` now set, the head's extent is fully determined by the date, and
 * leaving a second, differently-shaped bound on the same rule is an invitation
 * for the two to disagree later.
 *
 * `precedingCount` is how many occurrences fall strictly before `occDate`, which
 * only the expansion can answer — so the caller counts and this function
 * arithmetic.
 *
 * `end_type` is set on the head as well, and it is not decoration. The
 * expansion reads `end_date` and so the cap works immediately; the EDIT FORM
 * reads `end_type` to choose its control, and rebuilds the rule from whatever
 * that control then says. A head capped by date but still labelled "never"
 * therefore loses its cap the first time anyone opens it and presses Save —
 * and the series it was split away from starts generating over the top of the
 * tail again, which is the overlapping-series state the split exists to avoid.
 */
export function splitRecurrence(rule, occDate, precedingCount = 0) {
  const head = { ...(rule ?? {}), end_date: addDayStr(occDate, -1), end_type: "date" };
  delete head.count;
  const tail = { ...(rule ?? {}) };
  if (typeof rule?.count === "number") {
    tail.count = Math.max(1, rule.count - precedingCount);
  }
  return { head, tail };
}

/** `splitRecurrence` for a stored series: the rules of its two halves, as JSON. */
export function splitSeriesAt(primary, occDate) {
  const rule = parseRule(primary.recurrence) ?? {};
  const before = occurrencesInRange(primary.start_date, rule, primary.start_date, addDayStr(occDate, -1)).length;
  const { head, tail } = splitRecurrence(rule, occDate, before);
  // Split at 28 February, a series on the 31st stays on it.
  const day = monthDayOf(primary.start_date, rule);
  if (day > 28 && (rule.freq === "monthly" || rule.freq === "yearly")) tail.month_day = day;
  return { head: JSON.stringify(head), tail: JSON.stringify(tail) };
}

/**
 * The scope a choice comes to. "This and following" from the FIRST occurrence
 * is every occurrence: split there, the original would be left as a series that
 * ends before it starts, drawn nowhere and impossible to delete.
 */
export function effectiveScope(scope, primary, occDate) {
  return scope === "following" && occDate === primary.start_date ? "all" : scope;
}

/**
 * Whether the time grid offers drag/resize for this event.
 *
 * Only the simple case is draggable. Each exclusion is a write this code could
 * not make correctly:
 *  - not `canWrite`: the row policy (steward_writes_only in a roster) refuses
 *    the UPDATE as a WHERE-guard, so the drag would appear to work and silently
 *    revert on the next load.
 *  - `source !== 'local'`: synced and cross-app rows are read-only projections
 *    of someone else's calendar; the app only offers to hide them.
 *  - all-day / no start_time: not in the timed grid at all.
 *  - multi-day: applyMoveAcrossDays shifts start_date and end_date together,
 *    which is only the right answer while they are the same day.
 *  - cancelled: the guarded UPDATE excludes it anyway.
 *
 * A recurring occurrence IS draggable, and is the one case whose drop is not a
 * single UPDATE: which occurrences move is a this/following/all question, so
 * the drop asks it. What such a drag may change is narrower than a simple
 * event's — see dragMayChangeDay.
 */
export function isDraggableEvent(ev, { canWrite } = {}) {
  if (!canWrite || !ev) return false;
  if ((ev.source ?? "local") !== "local") return false;
  if (ev.all_day || !ev.start_time) return false;
  // A span the drag math cannot move without changing it — inverted, or
  // reaching past the last representable slot. Both are reachable rows (the
  // form validates neither), and both are fixed in the form, not by dragging.
  if (!isDraggableSpan(eventSpanMins(ev))) return false;
  if (ev.start_date !== ev.end_date) return false;
  return !ev.is_cancelled;
}

// ── In-flight drag bookkeeping ───────────────────────────────────────────────

/**
 * The registry of drag writes that have not settled yet.
 *
 * Extracted from the view for one reason: every concurrency defect this
 * feature has had lived in these few lines, and none of them were reachable by
 * a test while they were tangled up with the DOM. Nothing here touches a
 * document, a database, or a clock — the body of a drag write is injected.
 *
 * Each entry is `{ patch, done }` and does three jobs:
 *
 *  - Blocking. A second drag of the same event while the first is unresolved
 *    is two requests that can land out of order, so `has()` keeps the event
 *    from being dragged again until its write settles.
 *
 *  - Remembering (`patch`). Different events DO save concurrently, and any
 *    full re-read taken while one is in flight sees that event's OLD row;
 *    `apply()` puts the optimistic position back. `patch` stays null until the
 *    move is actually on screen — never during a confirmation dialog that may
 *    precede it, or a reload landing mid-dialog would show an event moved to a
 *    position its owner has not confirmed.
 *
 *  - Serializing (`done`). Dragging is not the only way to change an event's
 *    times; the edit form writes the same columns. A form save that reached
 *    the database FIRST would be overwritten by a drag landing after it — the
 *    row ending up dragged while the screen showed the form's values, with
 *    nothing to reconcile them. Every other mutation of an event awaits
 *    `settle()` instead of racing it.
 */
export function createPendingDrags() {
  const entries = new Map();

  const api = {
    /** Register a drag before its write begins. */
    begin(id) {
      const entry = { patch: null, done: null };
      entries.set(id, entry);
      return entry;
    },

    /**
     * Retire an entry — but only if it is still the one that registered.
     *
     * Identity-checked rather than a bare delete: a drag that has already been
     * superseded must not remove its successor's registration on the way out,
     * which would leave a live write invisible to every check here.
     */
    end(id, entry) {
      if (entries.get(id) === entry) entries.delete(id);
    },

    has(id) { return entries.has(id); },

    /** Testing seam. */
    get size() { return entries.size; },

    /**
     * Run a drag write under registration.
     *
     * `done` is filled in BEFORE the body runs. Calling the body directly
     * would execute its synchronous prefix — which in the app reaches an
     * optimistic re-render — while `done` was still null, so a waiter arriving
     * in that window would see a pending drag it could not wait on. That holds
     * only as long as nothing in that prefix ever looks at this registry,
     * which is not a property worth depending on; the microtask hop makes it
     * structural.
     *
     * The body is expected to handle its own failures: nothing awaits the
     * returned promise to learn of them.
     */
    run(id, body) {
      const entry = api.begin(id);
      entry.done = Promise.resolve()
        .then(() => body(entry))
        .finally(() => api.end(id, entry));
      return entry.done;
    },

    /**
     * Wait for an in-flight drag on this event to settle.
     *
     * A rejection is swallowed: the write's own handler has already reported
     * it, and a caller waiting its turn should proceed either way rather than
     * inherit a failure that was not theirs.
     */
    async settle(id) {
      const done = entries.get(id)?.done;
      if (!done) return;
      try { await done; } catch { /* reported by the write's own handler */ }
    },

    /**
     * Rows with every pending optimistic position reapplied.
     *
     * `exceptId` names an event whose stored row should win over its pending
     * patch — the one being authoritatively re-read after its own write turned
     * out not to apply. A row that has since been deleted is simply absent; a
     * patch never resurrects one.
     */
    apply(rows, exceptId = null) {
      if (!entries.size) return rows;
      return rows.map(row => {
        const patch = row.id === exceptId ? null : entries.get(row.id)?.patch;
        return patch ? { ...row, ...patch } : row;
      });
    },
  };

  return api;
}

// ─── Event write statements ───────────────────────────────────────────────
// Every write to app_calendar__events is built here rather than spelled out at
// the call site. The reason is a defect that recurred through five review
// rounds and was never once novel: a guard present on one write path and
// missing from the copy beside it — requireChanges on one cap but not the
// other, `updated_at` on the drag but not the form, `visibility` carried by
// three derived INSERTs and dropped by the fourth. Seventeen hand-written
// statements for six logical operations is what made that possible, and the
// fix is not to review the copies harder but to stop having copies: a guard
// written once cannot be missing from a caller that does not spell it.
//
// These are pure — no DOM, no `crypto`, no session — so the guards are
// assertable in unit tests instead of only through the browser lane, which is
// what previously made each one cost a ~30s scenario to prove.

/** The columns a derived row copies, in statement order. */
const CONTENT_COLUMNS = [
  "title", "description", "location", "start_date", "start_time",
  "end_date", "end_time", "all_day", "color", "organizer_id", "attendee_ids",
];

/**
 * A guarded UPDATE of one event row.
 *
 * The predicate is the point, and it is not optional: `id` alone says "this
 * row", which is not the claim any of these writes actually needs to make.
 * They need "this row, as I last saw it" —
 *
 *  - `source='local'`   a synced row is not ours to rewrite
 *  - `is_cancelled=0`   a cancelled row is not on screen to have been acted on
 *  - `updated_at=?`     the version the patch was COMPUTED FROM
 *
 * That last one carries the weight. Most of these writes are arithmetic on a
 * value they read earlier (a drag adds an hour to the start_time it saw at
 * pointerdown; a form replays the times it was opened with), so a row someone
 * else has moved since makes the result arithmetic on a number that is no
 * longer there. Without the predicate the write lands anyway and silently
 * discards the other change.
 *
 * `version` is the caller's snapshot, never a value re-read at write time —
 * re-reading returns whatever overwrote it and passes its own guard.
 *
 * A refusal is not an error: the hub answers a predicate that matches nothing
 * with HTTP 200 and `changed: 0`. Single-statement callers must test that;
 * inside a batch, guardedBatch makes it roll the transaction back instead.
 */
export function updateEvent({ id, version, now, set = {} }) {
  const columns = Object.keys(set);
  const assignments = [...columns.map(c => `${c}=?`), "updated_at=?"].join(",");
  return {
    sql: `UPDATE app_calendar__events SET ${assignments} WHERE id=? AND source='local' AND is_cancelled=0 AND updated_at=?`,
    params: [...columns.map(c => set[c]), now, id, version],
  };
}

/**
 * Touch the series to claim it, changing nothing else.
 *
 * An INSERT has nothing to guard on — there is no row yet to narrow a
 * predicate against — so a batch that creates a row derived from a series
 * claims the series first, and that one statement does two jobs.
 *
 * It asserts the parent is still there. An override is only ever drawn
 * THROUGH its parent, so one whose series was deleted between the read and
 * the write is invisible in every view and impossible to remove.
 *
 * And it SERIALIZES creation. `(recurring_event_id, original_date)` carries
 * only a non-unique index, so nothing in the schema stops two members creating
 * an override for the same occurrence at once — and because the expansion keys
 * by that date, the loser is not a visible duplicate but a row that silently
 * vanishes. Matching `updated_at` and then bumping it makes the series the row
 * they contend on: the first batch moves the version, the second no longer
 * matches and rolls back.
 *
 * The bump is not a side effect to apologize for. The series did just change:
 * it acquired an override.
 */
export function claimSeries(primary, now, version = primary.updated_at) {
  return updateEvent({ id: primary.id, version, now });
}

/**
 * An exception row standing in for one date of a series.
 *
 * `primary` is taken whole, not as an id, because two of these columns are
 * invariants rather than inputs and a caller must not be able to supply them:
 * `recurring_event_id` is what makes the row an override at all, and
 * `visibility` is inherited because the column DEFAULTS to 'everyone' and the
 * row policy reads it — so an override of a private series that omits it
 * publishes that date to the whole household. That omission has been written
 * four separate times in this file's history, which is why it is no longer
 * possible to write here.
 */
export function insertOverride({ id, primary, occDate, actor, now, values, cancelled = false }) {
  const columns = [...CONTENT_COLUMNS, "recurring_event_id", "original_date",
    ...(cancelled ? ["is_cancelled"] : []), "visibility"];
  return {
    sql: `INSERT INTO app_calendar__events (id,${columns.join(",")},source,created_by,created_at,updated_at)
          VALUES (${["?", ...columns.map(() => "?")].join(",")},'local',?,?,?)`,
    params: [id, ...CONTENT_COLUMNS.map(c => values[c]), primary.id, occDate,
      ...(cancelled ? [1] : []), primary.visibility, actor, now, now],
  };
}

/**
 * A new series split off an existing one, carrying its own rule.
 *
 * Inherits `visibility` from the series it was split from for the same reason
 * an override does: the tail of a private series must not become public
 * because someone dragged it.
 */
export function insertSeries({ id, primary, actor, now, values }) {
  const columns = [...CONTENT_COLUMNS, "recurrence", "visibility"];
  return {
    sql: `INSERT INTO app_calendar__events (id,${columns.join(",")},source,created_by,created_at,updated_at)
          VALUES (${["?", ...columns.map(() => "?")].join(",")},'local',?,?,?)`,
    params: [id, ...CONTENT_COLUMNS.map(c => values[c]), values.recurrence,
      primary.visibility, actor, now, now],
  };
}

/**
 * Hands a split series' later exceptions to its new half, so a cancelled date
 * stays cancelled and one edited on its own keeps its edit. The one on the
 * split date itself goes: that occurrence is what the member has just changed.
 * Either may match nothing, which is the ordinary case. One for the split date
 * can be stored up to three days after it, when it is that late in a month
 * (`occurrenceOf`).
 */
export function moveExceptions(primary, newId, occDate) {
  const rule = parseRule(primary.recurrence);
  const series = rule && seriesDates(primary.start_date, rule);
  const dates = [0, 1, 2, 3].map((n) => addDayStr(occDate, n)).filter((day) => day === occDate || series?.occurrenceOf(day) === occDate);
  return [
    { sql: `DELETE FROM app_calendar__events WHERE recurring_event_id=? AND original_date IN (${dates.map(() => "?").join(",")})`, params: [primary.id, ...dates] },
    { sql: `UPDATE app_calendar__events SET recurring_event_id=? WHERE recurring_event_id=? AND original_date>?`,
      params: [newId, primary.id, occDate], requireChanges: false },
  ];
}

/**
 * The row an edit form should be built from.
 *
 * "This event" on a date that already has an override must open THAT row: its
 * title, times and attendees are what the member last set for that date, and
 * the save path writes to it. A form built from the series instead shows
 * values that were never on screen for this occurrence and then saves them
 * over the member's own — which is what happened while this decision was a
 * `recurring_event_id` test against a row that is always the primary.
 *
 * The lesson is why this is a function and not an expression: the caller
 * supplies the override it FOUND, so there is no row-shape test left to get
 * wrong, and the choice is assertable without a browser.
 *
 * With no override, a scoped edit still opens on the occurrence's own dates
 * rather than the series' start, so the form describes the date the member
 * clicked, over as many days as it covers. "This and following" carries the
 * rule the new series will have: ten lessons split at the fourth are seven.
 */
export function editTargetFor({ primary, override, scope, occDate }) {
  if (scope === "this" && override) return override;
  if (scope === "all") return primary;
  const occurrence = { ...primary, start_date: occDate, end_date: addDayStr(occDate, seriesDays(primary)) };
  // One date does not repeat: with the series' rule still on it, the form would
  // move a new date on to the next day that rule allows.
  return { ...occurrence, recurrence: scope === "following" ? splitSeriesAt(primary, occDate).tail : null };
}

/**
 * Whether a drop's snapshot still describes the rows it is about to write.
 *
 * A drop carries an ABSOLUTE patch — times computed from the row as it was at
 * pointerdown — and the scope picker then sits open for as long as the member
 * takes to decide. Re-reading the rows before writing is necessary (a split
 * writes the series' rule back verbatim, so a stale copy would restore a rule
 * someone has just removed) but it must not be mistaken for making the drop
 * valid again: the patch cannot be recomputed once the finger is up.
 *
 * So a refreshed version is a reason to STOP, never a fresher credential to
 * write with. Pairing the old patch with the new version is what lets a drag
 * overwrite an edit it never saw.
 */
export function dropIsStale(drop, primary, ev) {
  return primary?.updated_at !== drop?.primary?.updated_at
      || ev?.updated_at !== drop?.ev?.updated_at;
}

/** Occurrences that began before a range and are still running in it, at most:
 *  a daily event a year long is not 365 events on every day. */
const MAX_RUNNING_OCCURRENCES = 7;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDateStr = (s) => typeof s === "string" && DATE_RE.test(s);

/**
 * The dates of a series, each worked out from its START: the k-th is `k` steps
 * from it, never one step from the last. A date is then the same whichever
 * range asks for it, and a month too short for the day (the 31st, 29 February)
 * takes its last day without moving the ones after it. `month_day` is that day
 * where the start cannot say it: a series split at 28 February is still on the
 * 31st.
 *
 * `count` belongs to the SERIES: "ten lessons" is the first ten, not ten in
 * whatever range is asked for. A weekly rule on several days is the start, the
 * chosen days after it in its own Sunday-to-Saturday week, then every chosen
 * day of every `interval`-th week after that.
 *
 * `rule` is stored text any member could have written. A step it cannot take
 * (an unknown `freq`, an interval that is not a whole number) makes an event
 * that does not repeat; an end or a count that is not one is no limit.
 *
 * The same function is in the hub (packages/hub/src/cloudflare/calendar-feed.ts):
 * change both or neither.
 */
/** The day of the month a series is on: its start's, or `month_day` when the
 *  start is the last day of a month too short for that. */
function monthDayOf(startDate, rule) {
  const start = parseLD(startDate);
  const day = rule.month_day;
  const held = Number.isInteger(day) && day <= 31
    && start.getDate() === Math.min(day, daysInMonth(start.getFullYear(), start.getMonth()));
  return held ? day : start.getDate();
}

const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

export function seriesDates(startDate, rule) {
  const start = parseLD(startDate);
  const interval = rule.interval === undefined ? 1 : rule.interval;
  const repeats = Number.isInteger(interval) && interval >= 1;
  const listed = Array.isArray(rule.days) ? rule.days : [];
  const chosen = [...new Set(listed.map((x) => DAY_NAMES.indexOf(x)).filter((x) => x >= 0))].sort((a, b) => a - b);
  const several = rule.freq === "weekly" && chosen.length > 1;
  const restOfWeek = chosen.filter((x) => x > start.getDay());
  const last = isDateStr(rule.end_date) ? rule.end_date : null;
  const count = ruleCount(rule) ?? Infinity;
  const stepDays = rule.freq === "daily" ? interval : interval * 7;
  const stepMonths = rule.freq === "monthly" ? interval : rule.freq === "yearly" ? interval * 12 : 0;

  const monthDay = monthDayOf(startDate, rule);

  /** The k-th date, whether or not the series gets that far. */
  const step = (k) => {
    let d = start;
    if (k > 0) {
      if (!repeats) return null;
      if (stepMonths) {
        const month = start.getMonth() + k * stepMonths;
        d = new Date(start.getFullYear(), month, Math.min(monthDay, daysInMonth(start.getFullYear(), month)));
      } else if (several) {
        const later = k - 1 - restOfWeek.length;
        const day = later < 0 ? restOfWeek[k - 1] : (Math.floor(later / chosen.length) + 1) * stepDays + chosen[later % chosen.length];
        d = addDaysObj(start, day - start.getDay());
      } else if (rule.freq === "daily" || rule.freq === "weekly") {
        d = addDaysObj(start, k * stepDays);
      } else return null;
    }
    const day = toDateStr(d).padStart(10, "0");
    return isDateStr(day) ? day : null;   // not a date, or past the year 9999
  };
  const nth = (k) => {
    const day = k >= 0 && k < count ? step(k) : null;
    return day !== null && last !== null && day > last ? null : day;
  };
  /** The first k whose date is `day` or later; one past the end if none is. */
  const indexFrom = (day) => {
    const to = last !== null && day > last ? addDayStr(last, 1) : day;
    const days = daysBetween(startDate, to);
    if (!repeats || !(days > 0)) return days > 0 ? 1 : 0;
    // Never past the answer, and close enough to walk the rest.
    const until = parseLD(to);
    let k = stepMonths
      ? Math.floor(((until.getFullYear() - start.getFullYear()) * 12 + until.getMonth() - start.getMonth()) / stepMonths) - 1
      : several
        ? 1 + restOfWeek.length + (Math.floor((days + start.getDay()) / stepDays) - 2) * chosen.length
        : Math.floor(days / stepDays) - 1;
    k = Math.max(0, k);
    for (let at = step(k); k < count && at !== null && at < to; at = step(k)) k++;
    return Math.min(k, Math.max(0, count));
  };
  /** The dates in [from, to], at most `max`. */
  const between = (from, to, max = Infinity) => {
    const out = [];
    let k = indexFrom(from);
    for (let day = nth(k); day !== null && day <= to && out.length < max; day = nth(++k)) out.push(day);
    return out;
  };
  const has = (day) => isDateStr(day) && nth(indexFrom(day)) === day;
  return {
    between,
    /** Whether the series has an occurrence on `day`. */
    has,
    /**
     * The occurrence an exception saved for `day` stands for, or null.
     *
     * That day, or for a series past the 28th one of the first three of the
     * next month: until December 2026 a month too short for the day ran over
     * into the next, and exceptions were saved against 3 March for the 31st of
     * February. The series has nothing else that early in a month.
     */
    occurrenceOf(day) {
      if (has(day)) return day;
      if (!stepMonths || !isDateStr(day) || Number(day.slice(8)) > monthDay - 28) return null;
      const monthEnd = parseLD(addDayStr(day, -Number(day.slice(8))));
      const meant = toDateStr(new Date(monthEnd.getFullYear(), monthEnd.getMonth(), Math.min(monthDay, monthEnd.getDate())));
      return has(meant) ? meant : null;
    },
    /** `between`, and before them the occurrences `days` long still running at
     *  `from`, without those `replaced` by an exception: one that is cancelled
     *  or moved must not take the place of one that is on. */
    touching(from, to, days, replaced, max = Infinity) {
      const running = [];
      for (let k = indexFrom(from) - 1; k >= 0 && running.length < MAX_RUNNING_OCCURRENCES; k--) {
        const day = nth(k);
        if (day === null) continue;
        if (addDayStr(day, days) < from) break;   // and so has every one before it
        if (!replaced(day)) running.unshift(day);
      }
      return running.concat(between(from, to, max).filter((day) => !replaced(day)));
    },
  };
}

/** The dates a rule lands on inside [rangeStart, rangeEnd]. */
export function occurrencesInRange(startDate, rule, rangeStart, rangeEnd) {
  return seriesDates(startDate, rule).between(rangeStart, rangeEnd, 10000);
}

/**
 * A reader for a table that may outgrow one answer. The hub refuses a read of
 * more than 5,000 rows or 2 MB (HTTP 413), and a refused read shows nothing at
 * all. `whole()` asks for everything at once, as the page always has; once that
 * is refused, `page(afterId, limit)` is asked for the rows in id order, a page
 * at a time, and from then on. A page that is itself too large is asked for
 * again at half the size. Paged rows come back in id order: sort them.
 */
export function makeRowReader(whole, page, size = 1000) {
  let fits = true;
  return async () => {
    if (fits) {
      try { return await whole(); } catch (err) {
        if (err?.status !== 413) throw err;
        fits = false;
      }
    }
    const rows = [];
    for (let after = ""; ;) {
      let got;
      try { got = await page(after, size); } catch (err) {
        if (err?.status !== 413 || size <= 1) throw err;
        size = Math.floor(size / 2);
        continue;
      }
      rows.push(...got);
      if (got.length < size) return rows;
      after = got[got.length - 1].id;
    }
  };
}

// ─── What a load returns ──────────────────────────────────────────────────
/** The order the events are read in: by day, all-day before timed, then by clock. */
export function byStart(a, b) {
  return (a.start_date ?? "").localeCompare(b.start_date ?? "")
    || (a.start_time == null ? 0 : 1) - (b.start_time == null ? 0 : 1)
    || (a.start_time ?? "").localeCompare(b.start_time ?? "");
}

/**
 * What to tell the member about events that were not read, or null. The hub
 * says when a fan-out was cut at its ceilings or a source failed; a short list
 * would otherwise look complete. The same for the household's synced
 * calendars: unread is not "none".
 */
export function shortfallNote(partial, errors) {
  const apps = partial.includes("cross.calendar_events")
    ? "Some events from other apps aren't shown — the hub served a partial list."
    : errors.includes("cross.calendar_events")
      ? "Events from other apps couldn't be loaded right now."
      : null;
  if (!errors.includes("family.calendar")) return apps;
  if (errors.includes("cross.calendar_events")) return "Synced events and events from other apps couldn't be loaded right now.";
  return ["Synced calendar events couldn't be loaded right now.", apps].filter(Boolean).join(" ");
}

/**
 * A synced or cross-app event as a calendar row. Sources name their fields
 * differently, so each is looked for under every name in use.
 *
 * A synced event's times are instants (UTC); the calendar is drawn on the
 * household's. An all-day one is a DATE, and is never shifted by a zone.
 */
export function syncedEventOf(ev, { timeZone, today }) {
  const allDay = Boolean(ev.all_day ?? ev.allDay);
  const startDay = ev.start ?? ev.startAt ?? ev.start_at ?? ev.start_date ?? ev.date ?? ev.scheduled_at;
  const startClock = ev.start ?? ev.startAt ?? ev.start_at ?? ev.scheduled_at;
  const endDay = ev.end ?? ev.endAt ?? ev.end_at ?? ev.end_date ?? ev.date ?? ev.scheduled_at;
  const endClock = ev.end ?? ev.endAt ?? ev.end_at;
  // The day and the clock are usually read from the same string: each is
  // converted once.
  const converted = new Map();
  const local = iso => {
    if (allDay) return null;
    if (!converted.has(iso)) converted.set(iso, zonedDateTime(iso, timeZone));
    return converted.get(iso);
  };
  return {
    id: ev.id ?? crypto.randomUUID(), title: ev.title ?? ev.summary ?? "Event",
    description: ev.description ?? "", location: ev.location ?? "",
    start_date: local(startDay)?.date ?? normalizeDate(startDay, today),
    start_time: local(startClock)?.time ?? normalizeTime(startClock),
    end_date: allDay ? allDayEndDate(startDay, endDay, today) : local(endDay)?.date ?? normalizeDate(endDay, today),
    end_time: local(endClock)?.time ?? normalizeTime(endClock), all_day: allDay ? 1 : 0,
    color: "#6b7280", organizer_id: (ev.member_ids?.[0]) ?? ev.familyMemberId ?? ev.family_member_id ?? null,
    calendar_name: ev.calendarName ?? ev.calendar_name ?? null,
    attendee_ids: ev.member_ids ? JSON.stringify(ev.member_ids) : "[]",
  };
}

// ─── What a view draws ────────────────────────────────────────────────────
/** The events any of these members is on; all of them when none is picked. */
export function eventsOfMembers(events, picked) {
  if (!picked.size) return events;
  return events.filter(ev => { const ids = memberIdsOf(ev); return [...picked].some(id => ids.has(id)); });
}

/** The order of drawn entries: by the day drawn on, all-day first, then by clock. */
export function byDrawnOrder(a, b) {
  const dc = a._date.localeCompare(b._date);
  if (dc !== 0) return dc;
  if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
  if (a.start_time && b.start_time) return a.start_time.localeCompare(b.start_time);
  return 0;
}

/** The heading over a view: the month, week or day it shows. */
export function periodTitle(viewMode, pivot) {
  if (viewMode === "month") return `${MONTHS[pivot.getMonth()]} ${pivot.getFullYear()}`;
  if (viewMode === "week") {
    const ws = getWeekStart(pivot), we = addDaysObj(ws, 6);
    const from = `${MONTHS_SHORT[ws.getMonth()]} ${ws.getDate()}`;
    return ws.getMonth() === we.getMonth()
      ? `${from} – ${we.getDate()}, ${ws.getFullYear()}`
      : `${from} – ${MONTHS_SHORT[we.getMonth()]} ${we.getDate()}`;
  }
  if (viewMode === "day") return pivot.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return "Upcoming";
}

/** One day's timed events in side-by-side columns, so no two in a column overlap. */
export function overlapColumns(dayEvs) {
  const cols = [];
  const sorted = [...dayEvs].sort((a, b) => (timeToMins(a.start_time) ?? 0) - (timeToMins(b.start_time) ?? 0));
  for (const ev of sorted) {
    const startM = timeToMins(ev.start_time) ?? 0;
    const col = cols.find(c => {
      const last = c[c.length - 1];
      // An event that runs past the day occupies its column to midnight.
      const lastEnd = last.end_date > last.start_date ? 24 * 60
        : timeToMins(last.end_time) ?? ((timeToMins(last.start_time) ?? 0) + 60);
      return startM >= lastEnd;
    });
    if (col) col.push(ev); else cols.push([ev]);
  }
  return cols;
}

// ─── Clashes and saves ────────────────────────────────────────────────────
/** What a clash warning was shown for: the same times and people again is a yes to it. */
export const clashKey = (d) => JSON.stringify([d.start_date, d.start_time, d.end_date, d.end_time, d.all_day, d.attendee_ids]);

/** One conflict as plain text. Escaped by the caller that needs markup. */
export function conflictLine({ event: ev, memberIds }, members) {
  const names = memberIds.map(id => members.find(m => m.id === id)?.name ?? "Someone").join(", ");
  const time = (ev.all_day || !ev.start_time) ? "all day"
    : [fmtTime(ev.start_time), fmtTime(ev.end_time)].filter(Boolean).join(" – ");
  return `${names}: ${ev.title} (${fmtDateShort(ev._date ?? ev.start_date)}, ${time})`;
}

/** The conflict list as the hub confirm dialog's plain-text description. */
export function describeConflicts(conflicts, members) {
  const lines = conflicts.slice(0, 4).map(c => conflictLine(c, members));
  if (conflicts.length > 4) lines.push(`…and ${conflicts.length - 4} more`);
  return lines.join("\n");
}

/** Whether a stored row already says everything the form does. */
export const sameContent = (row, data) => Object.keys(data).every(k => (row[k] ?? null) === (data[k] ?? null));

/** A series and its exceptions, by id: the rows a write to it never clashes with. */
export function seriesRowIds(events, primaryId) {
  return new Set([primaryId, ...events.filter(e => e.recurring_event_id === primaryId).map(e => e.id)]);
}

/**
 * The batch with every UPDATE required to match a row.
 *
 * A multi-statement batch is always a set of writes that only mean anything
 * together — cap a series and create its tail, claim a parent and insert its
 * override — and a batch is atomic against ERRORS, not against a statement
 * matching nothing. So an unflagged UPDATE in one of these is never a
 * deliberate "may match zero"; it is the bug, twice found by review and once by
 * a mutation. Making it the batch's property rather than the caller's is what
 * stops there being a third.
 *
 * UPDATE only, deliberately. DELETE is the one shape here that IS allowed to
 * match nothing: "this and following" clears the overrides at or after the
 * split, and a series that simply has none is the ordinary case, not a lost
 * race. INSERTs are skipped because requireChanges is UPDATE/DELETE-only and
 * the hub rejects it on anything else. A statement that says requireChanges
 * itself keeps what it says.
 */
export function requireEveryUpdate(statements) {
  return statements.map(st =>
    /^\s*UPDATE\b/i.test(st.sql) && st.requireChanges === undefined
      ? { ...st, requireChanges: true } : st);
}

// ─── Writes to a series ───────────────────────────────────────────────────
// Each returns the statements of one batch. The page adds requireEveryUpdate,
// and passes the id a new row gets and the member (`actor`) writing it.

/**
 * A dragged series, and the occurrence under the finger with it when that is a
 * stored exception. Without this, the one box the member actually dragged is
 * the one box that does not move — its own times outrank the series' — and
 * "all events" visibly skips it. Two statements, one transaction: a series
 * moved without its exception is exactly the half-state this avoids.
 */
export function moveSeriesStatements(primary, ev, patch, now) {
  return (isSeriesException(ev) ? [primary, ev] : [primary]).map(row => updateEvent({
    id: row.id, version: row.updated_at, now,
    set: { start_time: patch.start_time, end_time: patch.end_time },
  }));
}

/**
 * One dragged date. The primary is claimed first either way.
 *
 * With an override already there: an override only means anything while the
 * series that generates its date still stands, so a parent dissolved or
 * truncated while the picker was open would leave this write succeeding
 * against a row that is no longer drawn anywhere — an override is only ever
 * drawn THROUGH its parent.
 *
 * Without one, the INSERT has nothing to guard on — there is no row yet to
 * narrow a predicate against — so the claim does two jobs. It asserts the
 * parent is still there: refreshDrop checked that against the LOCAL rows, a
 * snapshot. And it SERIALIZES override creation: `original_date` carries only
 * a non-unique index, so nothing in the schema stops two members creating an
 * override for the same occurrence at once, and the expansion draws one per
 * date, so the loser silently disappears. The first batch moves the version;
 * the second no longer matches it and rolls back. The bump is not a side
 * effect to apologize for: the series did just change, by acquiring an
 * override.
 *
 * `visibility` comes with `...primary` and is not optional (insertOverride).
 */
export function moveDateStatements({ primary, existing, ev, occDate, patch, now, id, actor }) {
  const times = { start_time: patch.start_time, end_time: patch.end_time };
  return [
    claimSeries(primary, now),
    existing
      ? updateEvent({ id: existing.id, version: existing.updated_at, now, set: times })
      : insertOverride({ id, primary, occDate, actor, now, values: { ...primary, start_date: ev.start_date, end_date: ev.end_date, ...times } }),
  ];
}

/**
 * A series dragged from one date on: capped before it, and a new one from it.
 *
 * The cap must match a row: atomic is not the same as all-or-nothing, and a
 * cap that matches none — the series deleted, cancelled, or re-sourced since
 * the grid was drawn — is not an error, so the INSERT would still commit and
 * the member be told the move failed while a brand new series quietly appears
 * beside the one they were looking at.
 */
export function moveFollowingStatements({ primary, occDate, patch, now, id, actor }) {
  const { head, tail } = splitSeriesAt(primary, occDate);
  const { start_date, end_date } = editTargetFor({ primary, scope: "following", occDate });
  return [
    updateEvent({ id: primary.id, version: primary.updated_at, now, set: { recurrence: head } }),
    insertSeries({ id, primary, actor, now,
      values: { ...primary, start_date, end_date, start_time: patch.start_time, end_time: patch.end_time, recurrence: tail } }),
    ...moveExceptions(primary, id, occDate),
  ];
}

/**
 * The form's contents for one date of a series.
 *
 * Claimed against the PARENT as well as the override itself. Guarding only the
 * override asks "is this row still as I found it", which stays true after
 * someone dissolves or re-splits the series out from under it — and an
 * override whose parent no longer generates that date is drawn nowhere, so the
 * save would report success for an edit no one can see.
 */
export function saveDateStatements({ primary, existing, occDate, data, parentVersion, overrideVersion, now, id, actor }) {
  const { recurrence: _rule, ...set } = data;   // one date has no rule of its own
  return [
    claimSeries(primary, now, parentVersion),
    existing
      ? updateEvent({ id: existing.id, version: overrideVersion, now, set })
      : insertOverride({ id, primary, occDate, actor, now, values: { ...data, organizer_id: primary.organizer_id } }),
  ];
}

/**
 * The form's contents as a new series from `occDate` on, and the old one
 * capped before it. The form opened on the tail's rule and the occurrence's
 * own dates (editTargetFor), so what it says is the new series as it stands.
 */
export function saveFollowingStatements({ primary, occDate, data, parentVersion, now, id, actor }) {
  return [
    updateEvent({ id: primary.id, version: parentVersion, now, set: { recurrence: splitSeriesAt(primary, occDate).head } }),
    insertSeries({ id, primary, actor, now, values: { ...data, organizer_id: primary.organizer_id } }),
    ...moveExceptions(primary, id, occDate),
  ];
}

/**
 * Whether a series re-started at `startDate` would be drawn on top of dates the
 * old one keeps, i.e. its own before `occDate` that were not deleted.
 * `overrideOn` gives the exception standing in for a date, if there is one.
 */
export function startsOnKeptDates(primary, startDate, occDate, overrideOn) {
  return occurrencesInRange(primary.start_date, parseRule(primary.recurrence), startDate, addDayStr(occDate, -1))
    .some(day => !overrideOn(day)?.is_cancelled);
}

/**
 * An event and any exceptions it has. Two statements, because one `id=? OR
 * recurring_event_id=?` cannot carry a version: the predicate would have to
 * match the primary's `updated_at` against the overrides too, and they keep
 * their own. So the series is deleted under its version and its overrides
 * follow unconditionally.
 *
 * requireChanges is spelled here because requireEveryUpdate flags UPDATEs
 * only — a DELETE is normally allowed to match nothing, and the second
 * statement relies on that (a series with no overrides is the ordinary case).
 * The first is the exception: no primary matched means the version moved, and
 * the overrides must not be deleted anyway.
 */
export function deleteSeriesStatements(primaryId, version) {
  return [
    { sql: `DELETE FROM app_calendar__events WHERE id=? AND updated_at=?`, params: [primaryId, version], requireChanges: true },
    { sql: `DELETE FROM app_calendar__events WHERE recurring_event_id=?`, params: [primaryId] },
  ];
}

/**
 * One date of a series, deleted: its override is cancelled, or a cancelled one
 * is added. Claims the parent too, as saveDateStatements does.
 *
 * A cancellation is still an override row, and it carries the series' title,
 * description and location, so `visibility` comes from the series: the column
 * defaults to 'everyone', and never being RENDERED is not the same as never
 * being readable.
 */
export function cancelDateStatements({ primary, existing, occDate, parentVersion, overrideVersion, now, id, actor }) {
  return [
    claimSeries(primary, now, parentVersion),
    existing
      ? updateEvent({ id: existing.id, version: overrideVersion, now, set: { is_cancelled: 1 } })
      : insertOverride({ id, primary, occDate, actor, now, cancelled: true,
          values: { ...primary, start_date: occDate, end_date: occDate, organizer_id: actor, attendee_ids: "[]" } }),
  ];
}

/** A series ended before `occDate`, with its exceptions from there on. */
export function deleteFollowingStatements({ primary, occDate, parentVersion, now }) {
  return [
    updateEvent({ id: primary.id, version: parentVersion, now, set: { recurrence: splitSeriesAt(primary, occDate).head } }),
    { sql: `DELETE FROM app_calendar__events WHERE recurring_event_id=? AND original_date>=?`, params: [primary.id, occDate] },
  ];
}
