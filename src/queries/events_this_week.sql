SELECT
  id,
  title,
  start_date,
  start_time,
  end_date,
  all_day,
  location,
  organizer_id,
  attendee_ids,
  recurrence,
  recurring_event_id,
  original_date,
  is_cancelled,
  updated_at
FROM app_calendar__events
-- Put on their dates by the hub, as in upcoming_events.sql. `:today` is the
-- household's own date, where CURRENT_DATE and date('now') are UTC.
-- `> ''` is IS NOT NULL in a form SQLite looks up in an index inside an OR.
-- A start that is no date is on no day, and must not use up the LIMIT. An end
-- before the start still shows on the day it starts, as in the app.
WHERE (recurrence > '' AND start_date > '' AND date(start_date) = start_date)
  OR (recurring_event_id > '' AND (end_date >= :today OR original_date >= date(:today, '-1 year')))
  OR (recurring_event_id IS NULL AND is_cancelled = 0
      AND date(start_date) = start_date
      AND (end_date >= :today OR start_date >= :today) AND start_date <= date(:today, '+7 days'))
ORDER BY (recurrence IS NULL AND recurring_event_id IS NULL), start_date, start_time
LIMIT 2000
