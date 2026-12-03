-- v2.4 in-app feedback inbox (temporary dev tool): reports from the dashboard
-- widget (screenshot, notes, client context), triaged in /admin/feedback and
-- pulled by the developer agent (GET /v1/admin/feedback/export).
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_status ON feedback(status, created_at);
CREATE INDEX IF NOT EXISTS feedback_created ON feedback(created_at);
CREATE TABLE IF NOT EXISTS feedback_images (
  feedback_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  data BYTEA NOT NULL,
  PRIMARY KEY (feedback_id, n)
);
