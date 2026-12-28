-- Shared by anonymous install counters and daily IP budgets. A zero day
-- denotes a lifetime counter. No chat, raw IP or device identifier is stored.
CREATE TABLE IF NOT EXISTS trial_counters (
  day INTEGER NOT NULL CHECK (day >= 0),
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  used INTEGER NOT NULL CHECK (used >= 0),
  PRIMARY KEY (day, digest)
) WITHOUT ROWID;
