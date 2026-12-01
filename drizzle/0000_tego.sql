CREATE TABLE members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','approved','revoked')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  source_id TEXT UNIQUE,
  owner_id TEXT,
  owner_name TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_type TEXT NOT NULL,
  thumb_key TEXT,
  thumb_type TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX photos_chronology ON photos(deleted,date DESC,id DESC);
--> statement-breakpoint
CREATE INDEX photos_category ON photos(deleted,category,date DESC,id DESC);
--> statement-breakpoint
CREATE INDEX photos_owner ON photos(owner_id,deleted,date DESC,id DESC);
--> statement-breakpoint
CREATE TABLE results (
  id TEXT PRIMARY KEY,
  source_id TEXT UNIQUE,
  owner_id TEXT,
  owner_name TEXT NOT NULL,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL,
  placing TEXT NOT NULL,
  youtube TEXT NOT NULL DEFAULT '',
  edited INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX results_chronology ON results(deleted,date DESC,id DESC);
--> statement-breakpoint
CREATE INDEX results_owner ON results(owner_id,deleted,date DESC,id DESC);
--> statement-breakpoint
CREATE TABLE launch_seed_versions (
  id TEXT PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE calendar_updates (
  id TEXT PRIMARY KEY,
  event_json TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  revised_at TEXT NOT NULL
);
