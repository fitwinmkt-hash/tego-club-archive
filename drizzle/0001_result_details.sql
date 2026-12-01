ALTER TABLE results ADD COLUMN photo_id TEXT REFERENCES photos(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE results ADD COLUMN member_names TEXT;
--> statement-breakpoint
CREATE INDEX results_photo ON results(photo_id) WHERE photo_id IS NOT NULL;
