CREATE TABLE `api_configs` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`provider` text NOT NULL,
	`name` text NOT NULL,
	`api_key` text NOT NULL,
	`base_url` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `image_records` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`style_name` text NOT NULL,
	`engine` text NOT NULL,
	`original_url` text NOT NULL,
	`result_url` text NOT NULL,
	`content_path` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `image_date` ON `image_records` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `knowledge_items` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`tool_id` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`sort_order` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `knowledge_order` ON `knowledge_items` (`user_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `notes` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`content_path` text,
	`pinned` integer NOT NULL,
	`attachments` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `note_date` ON `notes` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `tools` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`icon` text NOT NULL,
	`sort_order` integer NOT NULL,
	`source_id` text,
	`customized` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tool_type` ON `tools` (`user_id`,`type`);--> statement-breakpoint
CREATE TABLE `vault_files` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`path` text NOT NULL,
	`storage` text DEFAULT 'bucket' NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vault_path` ON `vault_files` (`user_id`,`path`);