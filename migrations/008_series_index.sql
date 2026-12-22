-- Series, by themselves. The home glance, the widget and the assistant's
-- queries want every series whatever its first date, and must not read a long
-- calendar's one-off events to find them.
CREATE INDEX IF NOT EXISTS idx_events_series
  ON app_calendar__events (start_date) WHERE recurrence IS NOT NULL;
