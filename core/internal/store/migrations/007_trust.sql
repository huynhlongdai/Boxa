-- v2.2 trust & safety (M18): abuse reports from the detector, the public
-- abuse form (abuse@) and platform admins, the review queue of the ops console.
CREATE TABLE IF NOT EXISTS abuse_reports (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT '',
  box_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  dedupe_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  doc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS abuse_reports_status ON abuse_reports(status, created_at);
CREATE INDEX IF NOT EXISTS abuse_reports_ws ON abuse_reports(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS abuse_reports_dedupe ON abuse_reports(dedupe_key, status)
