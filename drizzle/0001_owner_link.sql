CREATE TABLE `owner_link` (
	`slot` text PRIMARY KEY NOT NULL,
	`site_user_id` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owner_link_site_user_id_unique` ON `owner_link` (`site_user_id`);