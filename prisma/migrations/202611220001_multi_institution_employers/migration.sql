BEGIN;
CREATE TABLE employer_institutions (
 id TEXT PRIMARY KEY,
 employer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 institution_id TEXT NOT NULL REFERENCES institutions(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
 created_at TIMESTAMPTZ(3) NOT NULL,
 UNIQUE(employer_id,institution_id)
);
INSERT INTO employer_institutions(id,employer_id,institution_id,created_at)
SELECT 'legacy-'||id,id,institution_id,created_at FROM users WHERE role='EMPLOYER' AND institution_id IS NOT NULL;
ALTER TABLE employer_assignments DROP CONSTRAINT fk_employer_assignments_1;
ALTER TABLE employer_assignments ADD CONSTRAINT fk_employer_assignments_1 FOREIGN KEY(employer_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE practices DROP CONSTRAINT practice_employer_fk;
ALTER TABLE practices ADD CONSTRAINT practice_employer_fk FOREIGN KEY(employer_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE notifications DROP CONSTRAINT fk_notifications_0;
ALTER TABLE notifications ADD CONSTRAINT fk_notifications_0 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE NO ACTION;
DO $$ DECLARE x RECORD; BEGIN
 FOR x IN SELECT conname FROM pg_constraint WHERE conrelid='users'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%role%' AND pg_get_constraintdef(oid) LIKE '%institution_id%' LOOP
 EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I',x.conname);
 END LOOP;
END; $$;
UPDATE users SET institution_id=NULL,group_id=NULL,session_version=session_version+1,version=version+1 WHERE role='EMPLOYER';
ALTER TABLE users ADD CONSTRAINT user_role_institution CHECK (
 (role IN ('SUPERADMIN','EMPLOYER') AND institution_id IS NULL AND group_id IS NULL)
 OR (role IN ('ADMIN','MASTER','STUDENT') AND institution_id IS NOT NULL)
);
CREATE INDEX idx_employer_membership_institution ON employer_institutions(institution_id);
COMMIT;
