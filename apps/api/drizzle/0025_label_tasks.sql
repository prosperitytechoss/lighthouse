CREATE TABLE "label_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"labeler" text NOT NULL,
	"category" text NOT NULL,
	"level" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "label_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch" text NOT NULL,
	"source" text NOT NULL,
	"ref" text,
	"lang" text,
	"payload" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "label_answers" ADD CONSTRAINT "label_answers_task_id_label_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."label_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "label_answers_task_labeler_idx" ON "label_answers" USING btree ("task_id","labeler");--> statement-breakpoint
CREATE INDEX "label_tasks_batch_idx" ON "label_tasks" USING btree ("batch","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "label_tasks_batch_ref_idx" ON "label_tasks" USING btree ("batch","ref");