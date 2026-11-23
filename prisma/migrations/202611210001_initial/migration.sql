CREATE TABLE "institutions" (
"id" TEXT NOT NULL PRIMARY KEY,
"name" TEXT NOT NULL,
"active" BOOLEAN NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "groups" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"name" TEXT NOT NULL,
"archived" BOOLEAN NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("id","institution_id"),
UNIQUE ("institution_id","name")
);
CREATE TABLE "users" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT,
"group_id" TEXT,
"name" TEXT NOT NULL,
"email" TEXT NOT NULL,
"role" TEXT NOT NULL,
"password_hash" TEXT NOT NULL,
"active" BOOLEAN NOT NULL,
"session_version" INTEGER NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
"updated_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("email"),
UNIQUE ("id","institution_id"),
CHECK (role IN ('SUPERADMIN','ADMIN','MASTER','EMPLOYER','STUDENT')),
CHECK ((role='SUPERADMIN' AND institution_id IS NULL) OR (role<>'SUPERADMIN' AND institution_id IS NOT NULL)),
CHECK (email=lower(email))
);
CREATE TABLE "practice_bases" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"name" TEXT NOT NULL,
"address" TEXT NOT NULL,
"archived" BOOLEAN NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("id","institution_id")
);
CREATE TABLE "master_assignments" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"master_id" TEXT NOT NULL,
"group_id" TEXT NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("master_id","group_id")
);
CREATE TABLE "employer_assignments" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"employer_id" TEXT NOT NULL,
"base_id" TEXT NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("employer_id","base_id")
);
CREATE TABLE "practices" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"student_id" TEXT NOT NULL,
"master_id" TEXT NOT NULL,
"base_id" TEXT NOT NULL,
"group_id" TEXT NOT NULL,
"name" TEXT NOT NULL,
"start_date" DATE NOT NULL,
"end_date" DATE NOT NULL,
"status" TEXT NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("id","institution_id"),
CHECK (status IN ('DRAFT','ACTIVE','COMPLETED','FAILED')),
CHECK (start_date<=end_date)
);
CREATE TABLE "calendar_days" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"date" DATE NOT NULL,
"is_working" BOOLEAN NOT NULL,
"hours" DOUBLE PRECISION NOT NULL,
"version" INTEGER NOT NULL,
UNIQUE ("institution_id","date"),
CHECK (hours BETWEEN 0 AND 12),
CHECK ((is_working=true AND hours>0) OR (is_working=false AND hours=0))
);
CREATE TABLE "attendance" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"practice_id" TEXT NOT NULL,
"date" DATE NOT NULL,
"status" TEXT,
"marked_by" TEXT NOT NULL,
"marked_at" TIMESTAMPTZ(3) NOT NULL,
"source" TEXT NOT NULL,
"zone_version" INTEGER,
"distance_meters" DOUBLE PRECISION,
"accuracy_meters" DOUBLE PRECISION,
"version" INTEGER NOT NULL,
UNIQUE ("practice_id","date"),
CHECK (status IS NULL OR status IN ('PRESENT','ABSENT')),
CHECK (source IN ('QR','MANUAL'))
);
CREATE TABLE "attendance_events" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"attendance_id" TEXT NOT NULL,
"actor_id" TEXT NOT NULL,
"old_status" TEXT,
"new_status" TEXT,
"reason" TEXT NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "diaries" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"practice_id" TEXT NOT NULL,
"status" TEXT NOT NULL,
"comment" TEXT,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("practice_id"),
UNIQUE ("id","institution_id"),
CHECK (status IN ('DRAFT','REVISION','SUBMITTED','ACCEPTED'))
);
CREATE TABLE "diary_entries" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"diary_id" TEXT NOT NULL,
"date" DATE NOT NULL,
"description" TEXT NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
"updated_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("diary_id","date"),
CHECK (length(description) BETWEEN 10 AND 2000)
);
CREATE TABLE "location_zones" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"base_id" TEXT NOT NULL,
"latitude" DOUBLE PRECISION,
"longitude" DOUBLE PRECISION,
"radius_meters" INTEGER NOT NULL,
"version" INTEGER NOT NULL,
"updated_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("base_id"),
CHECK (radius_meters BETWEEN 20 AND 2000),
CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL))
);
CREATE TABLE "zone_changes" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"base_id" TEXT NOT NULL,
"actor_id" TEXT NOT NULL,
"old_value" TEXT NOT NULL,
"new_value" TEXT NOT NULL,
"reason" TEXT NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "qr_credentials" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"base_id" TEXT NOT NULL,
"token_hash" TEXT NOT NULL,
"encrypted_token" TEXT NOT NULL,
"revoked_at" TIMESTAMPTZ(3),
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("token_hash")
);
CREATE TABLE "sessions" (
"id" TEXT NOT NULL PRIMARY KEY,
"user_id" TEXT NOT NULL,
"token_hash" TEXT NOT NULL,
"session_version" INTEGER NOT NULL,
"expires_at" TIMESTAMPTZ(3) NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("token_hash")
);
CREATE TABLE "invitations" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"email" TEXT NOT NULL,
"role" TEXT NOT NULL,
"group_id" TEXT,
"token_hash" TEXT NOT NULL,
"created_by" TEXT NOT NULL,
"expires_at" TIMESTAMPTZ(3) NOT NULL,
"consumed_at" TIMESTAMPTZ(3),
"revoked_at" TIMESTAMPTZ(3),
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("token_hash"),
CHECK (role IN ('ADMIN','MASTER','EMPLOYER','STUDENT'))
);
CREATE TABLE "password_resets" (
"id" TEXT NOT NULL PRIMARY KEY,
"email" TEXT NOT NULL,
"code_hash" TEXT NOT NULL,
"attempts" INTEGER NOT NULL,
"locked_until" TIMESTAMPTZ(3),
"expires_at" TIMESTAMPTZ(3) NOT NULL,
"consumed_at" TIMESTAMPTZ(3),
"created_at" TIMESTAMPTZ(3) NOT NULL,
CHECK (attempts BETWEEN 0 AND 5)
);
CREATE TABLE "rate_limits" (
"id" TEXT NOT NULL PRIMARY KEY,
"key_hash" TEXT NOT NULL,
"window" INTEGER NOT NULL,
"count" INTEGER NOT NULL,
"expires_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("key_hash","window")
);
CREATE TABLE "idempotency" (
"id" TEXT NOT NULL PRIMARY KEY,
"user_id" TEXT NOT NULL,
"key" TEXT NOT NULL,
"request_hash" TEXT NOT NULL,
"response" TEXT NOT NULL,
"expires_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("user_id","key")
);
CREATE TABLE "audit_logs" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT,
"actor_id" TEXT,
"action" TEXT NOT NULL,
"entity_type" TEXT NOT NULL,
"entity_id" TEXT NOT NULL,
"details" TEXT NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "notifications" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"user_id" TEXT NOT NULL,
"title" TEXT NOT NULL,
"message" TEXT NOT NULL,
"read_at" TIMESTAMPTZ(3),
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "email_outbox" (
"id" TEXT NOT NULL PRIMARY KEY,
"recipient" TEXT NOT NULL,
"encrypted_payload" TEXT NOT NULL,
"attempts" INTEGER NOT NULL,
"next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
"sent_at" TIMESTAMPTZ(3),
"last_error" TEXT,
"lease_until" TIMESTAMPTZ(3),
"created_at" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "documents" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"practice_id" TEXT,
"uploaded_by" TEXT NOT NULL,
"title" TEXT NOT NULL,
"object_key" TEXT NOT NULL,
"mime" TEXT NOT NULL,
"size_bytes" INTEGER NOT NULL,
"sha256" TEXT NOT NULL,
"status" TEXT NOT NULL,
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL,
UNIQUE ("object_key"),
CHECK (status IN ('PENDING','AVAILABLE','DELETED','FAILED')),
CHECK (size_bytes BETWEEN 1 AND 10485760)
);
CREATE TABLE "import_jobs" (
"id" TEXT NOT NULL PRIMARY KEY,
"institution_id" TEXT NOT NULL,
"created_by" TEXT NOT NULL,
"encrypted_rows" TEXT NOT NULL,
"expires_at" TIMESTAMPTZ(3) NOT NULL,
"consumed_at" TIMESTAMPTZ(3),
"version" INTEGER NOT NULL,
"created_at" TIMESTAMPTZ(3) NOT NULL
);
ALTER TABLE "groups" ADD CONSTRAINT "fk_groups_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "users" ADD CONSTRAINT "fk_users_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "users" ADD CONSTRAINT "fk_users_1" FOREIGN KEY (group_id,institution_id) REFERENCES groups (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practice_bases" ADD CONSTRAINT "fk_practice_bases_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "master_assignments" ADD CONSTRAINT "fk_master_assignments_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "master_assignments" ADD CONSTRAINT "fk_master_assignments_1" FOREIGN KEY (master_id,institution_id) REFERENCES users (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "master_assignments" ADD CONSTRAINT "fk_master_assignments_2" FOREIGN KEY (group_id,institution_id) REFERENCES groups (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "employer_assignments" ADD CONSTRAINT "fk_employer_assignments_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "employer_assignments" ADD CONSTRAINT "fk_employer_assignments_1" FOREIGN KEY (employer_id,institution_id) REFERENCES users (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "employer_assignments" ADD CONSTRAINT "fk_employer_assignments_2" FOREIGN KEY (base_id,institution_id) REFERENCES practice_bases (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practices" ADD CONSTRAINT "fk_practices_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practices" ADD CONSTRAINT "fk_practices_1" FOREIGN KEY (student_id,institution_id) REFERENCES users (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practices" ADD CONSTRAINT "fk_practices_2" FOREIGN KEY (master_id,institution_id) REFERENCES users (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practices" ADD CONSTRAINT "fk_practices_3" FOREIGN KEY (base_id,institution_id) REFERENCES practice_bases (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "practices" ADD CONSTRAINT "fk_practices_4" FOREIGN KEY (group_id,institution_id) REFERENCES groups (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "calendar_days" ADD CONSTRAINT "fk_calendar_days_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "attendance" ADD CONSTRAINT "fk_attendance_0" FOREIGN KEY (practice_id,institution_id) REFERENCES practices (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "attendance" ADD CONSTRAINT "fk_attendance_1" FOREIGN KEY (marked_by) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "attendance_events" ADD CONSTRAINT "fk_attendance_events_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "attendance_events" ADD CONSTRAINT "fk_attendance_events_1" FOREIGN KEY (attendance_id) REFERENCES attendance (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "attendance_events" ADD CONSTRAINT "fk_attendance_events_2" FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "diaries" ADD CONSTRAINT "fk_diaries_0" FOREIGN KEY (practice_id,institution_id) REFERENCES practices (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "diary_entries" ADD CONSTRAINT "fk_diary_entries_0" FOREIGN KEY (diary_id,institution_id) REFERENCES diaries (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "location_zones" ADD CONSTRAINT "fk_location_zones_0" FOREIGN KEY (base_id,institution_id) REFERENCES practice_bases (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "zone_changes" ADD CONSTRAINT "fk_zone_changes_0" FOREIGN KEY (base_id,institution_id) REFERENCES practice_bases (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "zone_changes" ADD CONSTRAINT "fk_zone_changes_1" FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "qr_credentials" ADD CONSTRAINT "fk_qr_credentials_0" FOREIGN KEY (base_id,institution_id) REFERENCES practice_bases (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "sessions" ADD CONSTRAINT "fk_sessions_0" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "invitations" ADD CONSTRAINT "fk_invitations_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "invitations" ADD CONSTRAINT "fk_invitations_1" FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "invitations" ADD CONSTRAINT "fk_invitations_2" FOREIGN KEY (group_id,institution_id) REFERENCES groups (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "idempotency" ADD CONSTRAINT "fk_idempotency_0" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_1" FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "notifications" ADD CONSTRAINT "fk_notifications_0" FOREIGN KEY (user_id,institution_id) REFERENCES users (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "documents" ADD CONSTRAINT "fk_documents_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "documents" ADD CONSTRAINT "fk_documents_1" FOREIGN KEY (practice_id,institution_id) REFERENCES practices (id,institution_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "documents" ADD CONSTRAINT "fk_documents_2" FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "import_jobs" ADD CONSTRAINT "fk_import_jobs_0" FOREIGN KEY (institution_id) REFERENCES institutions (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "import_jobs" ADD CONSTRAINT "fk_import_jobs_1" FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE UNIQUE INDEX one_superadmin ON users(role) WHERE role='SUPERADMIN';
CREATE UNIQUE INDEX one_active_qr ON qr_credentials(base_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_sessions ON sessions (user_id,expires_at);
CREATE INDEX idx_invitations ON invitations (email,expires_at);
CREATE INDEX idx_password_resets ON password_resets (email,created_at);
CREATE INDEX idx_practices ON practices (institution_id,student_id,start_date,end_date);
CREATE INDEX idx_audit_logs ON audit_logs (institution_id,created_at);
CREATE INDEX idx_email_outbox ON email_outbox (sent_at,next_attempt_at);