ALTER TABLE `link_meta` ADD `checked_at` integer;--> statement-breakpoint
ALTER TABLE `notes` ADD `refresh_hours` integer;--> statement-breakpoint
CREATE INDEX `notes_refresh_idx` ON `notes` (`refresh_hours`) WHERE "notes"."refresh_hours" is not null;