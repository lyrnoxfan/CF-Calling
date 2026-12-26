-- Caller-scoped recent history. No new personal data is stored.
CREATE INDEX IF NOT EXISTS recent_calls_by_session
ON call_participants(session_id, joined DESC, call_id DESC);
