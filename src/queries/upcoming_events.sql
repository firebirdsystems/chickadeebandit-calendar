SELECT
  id,
  title,
  description,
  location,
  start_date,
  start_time,
  end_date,
  end_time,
  all_day,
  color,
  organizer_id,
  attendee_ids,
  source,
  created_by,
  recurrence,
  recurring_event_id,
  original_date,
  is_cancelled,
  updated_at
FROM app_calendar__events
-- The hub puts these rows on their dates and keeps the first hundred
-- (ai_access.repeating_exports): SQL cannot read a repeat rule. So every series
-- is wanted, whatever its first date, and every change to one date of it.
-- `> ''` is IS NOT NULL in a form SQLite looks up in an index inside an OR.
-- A start that is no date is on no day, and must not use up the LIMIT. An end
-- before the start still shows on the day it starts, as in the app.
WHERE (recurrence > '' AND start_date > '' AND date(start_date) = start_date)
  OR (recurring_event_id > '' AND (end_date >= :today OR original_date >= date(:today, '-1 year')))
-- end_date is a household-local calendar date. CURRENT_DATE is UTC.
  OR (recurring_event_id IS NULL AND is_cancelled = 0 AND date(start_date) = start_date
      AND (end_date >= :today OR start_date >= :today))
-- One-off events last, soonest first: the LIMIT may only ever cut those.
ORDER BY (recurrence IS NULL AND recurring_event_id IS NULL), start_date, start_time
LIMIT 2000
