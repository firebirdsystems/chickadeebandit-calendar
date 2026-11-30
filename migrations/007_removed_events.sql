-- Who can read an event, for the row policy: its `visibility`, until it is
-- removed. A removed event is kept so that the app that made it can bring it
-- back, but the household can no longer read it. That app may have removed it
-- because it became private. Whoever created an event can still read it, but an
-- automation's event has no such member.
--
-- Worked out rather than saved, so it covers events already removed, and one
-- that comes back is readable again. VIRTUAL, because SQLite cannot add a
-- STORED generated column. A cancelled override (one date of a repeating event)
-- keeps its visibility: the page needs it to hide that date.
ALTER TABLE app_calendar__events
  ADD COLUMN audience TEXT GENERATED ALWAYS AS (
    CASE WHEN is_cancelled = 1 AND recurring_event_id IS NULL THEN 'removed' ELSE visibility END
  ) VIRTUAL;
