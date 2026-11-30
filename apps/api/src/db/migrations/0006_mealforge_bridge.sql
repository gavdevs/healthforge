CREATE TABLE `recipes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`mealforge_recipe_id` integer NOT NULL,
	`title` text NOT NULL,
	`servings` integer NOT NULL,
	`cooked_weight_grams` real,
	`match_state` text DEFAULT 'needs-mapping' NOT NULL,
	`synced_at` integer NOT NULL,
	`food_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_profile_mealforge_unique` ON `recipes` (`profile_id`,`mealforge_recipe_id`);--> statement-breakpoint
CREATE TABLE `recipe_ingredient_map` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`recipe_id` integer NOT NULL,
	`ingredient_text` text NOT NULL,
	`quantity` real,
	`unit` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`food_id` integer,
	`grams` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `foods`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_ingredient_map_recipe_idx` ON `recipe_ingredient_map` (`recipe_id`);--> statement-breakpoint
PRAGMA user_version = 6;