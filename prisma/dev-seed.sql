-- POUZE PRO VÝVOJ: ukázková data a přihlašovací role aplikace
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='remeslo_web') THEN
  CREATE ROLE remeslo_web LOGIN PASSWORD 'dev_web' IN ROLE remeslo_app; END IF; END $$;
INSERT INTO companies(id,name) VALUES ('00000000-0000-0000-0000-000000000001','Ukázková firma') ON CONFLICT DO NOTHING;
INSERT INTO customers(id,company_id,type,name) VALUES ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','person','Novákovi') ON CONFLICT DO NOTHING;
INSERT INTO jobs(id,company_id,job_number,title,status,customer_id,customer_snapshot) VALUES ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','2027-001','Koupelna','in_progress','00000000-0000-0000-0000-000000000002','{"name":"Novákovi"}') ON CONFLICT DO NOTHING;
