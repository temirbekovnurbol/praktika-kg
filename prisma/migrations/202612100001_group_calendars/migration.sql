ALTER TABLE "calendar_days" ADD COLUMN "group_id" TEXT;
ALTER TABLE "calendar_days" DROP CONSTRAINT IF EXISTS "calendar_days_institution_id_date_key";
CREATE UNIQUE INDEX "calendar_days_institution_group_date_key" ON "calendar_days" ("institution_id","group_id","date");
CREATE UNIQUE INDEX "calendar_days_default_institution_date_key" ON "calendar_days" ("institution_id","date") WHERE "group_id" IS NULL;
ALTER TABLE "calendar_days" ADD CONSTRAINT "fk_calendar_days_group" FOREIGN KEY ("group_id","institution_id") REFERENCES "groups" ("id","institution_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
