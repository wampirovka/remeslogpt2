-- Rozšíření metadat souborů a příloh pro bezpečný upload.
-- Samotný storage provider ani upload endpoint se zde ještě nekonfiguruje.

ALTER TABLE files
  ADD COLUMN storage_provider varchar(32) NOT NULL DEFAULT 'legacy',
  ADD COLUMN original_filename varchar(255),
  ADD COLUMN status varchar(16) NOT NULL DEFAULT 'ready',
  ADD COLUMN verified_at timestamptz(3),
  ADD COLUMN deleted_at timestamptz(3),
  ADD COLUMN created_at timestamptz(3) NOT NULL DEFAULT now();

ALTER TABLE files
  ADD CONSTRAINT files_status_chk
  CHECK (status IN ('ready', 'quarantined', 'deleted'));

ALTER TABLE files
  ADD CONSTRAINT files_lifecycle_chk
  CHECK (
    (status = 'deleted' AND deleted_at IS NOT NULL)
    OR (status <> 'deleted' AND deleted_at IS NULL)
  );

CREATE INDEX files_company_status_created_idx
  ON files (company_id, status, created_at);

ALTER TABLE file_attachments
  ADD COLUMN created_by uuid,
  ADD COLUMN created_at timestamptz(3) NOT NULL DEFAULT now(),
  ADD COLUMN caption varchar(500),
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN customer_visible boolean NOT NULL DEFAULT false;

ALTER TABLE file_attachments
  ADD CONSTRAINT file_attachments_creator_fk
  FOREIGN KEY (company_id, created_by)
  REFERENCES memberships (company_id, id)
  ON DELETE RESTRICT;

ALTER TABLE file_attachments
  ADD CONSTRAINT file_attachments_sort_order_chk CHECK (sort_order >= 0);

CREATE INDEX file_attachments_diary_order_idx
  ON file_attachments (company_id, diary_entry_id, sort_order);

CREATE INDEX file_attachments_customer_visible_idx
  ON file_attachments (company_id, customer_visible);
