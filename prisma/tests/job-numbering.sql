-- Test číselné řady: prázdná firma, importovaný doklad a další souběžně bezpečný krok.
BEGIN;
DO $sequence_test$
DECLARE
  test_company uuid := '00000000-0000-0000-0000-000000000900';
  test_customer uuid := '00000000-0000-0000-0000-000000000901';
  test_job uuid := '00000000-0000-0000-0000-000000000902';
  year_value integer := EXTRACT(YEAR FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Prague'))::integer;
  allocated integer;
BEGIN
  INSERT INTO companies(id, name) VALUES (test_company, 'Test číslování');

  INSERT INTO customers(id, company_id, type, name)
  VALUES (test_customer, test_company, 'company', 'Testovací zákazník');

  INSERT INTO number_sequences(company_id, key, year, next_value)
  VALUES (
    test_company, 'job', year_value,
    COALESCE((
      SELECT MAX(CASE
        WHEN job_number ~ ('^' || year_value::text || '-[0-9]+$')
        THEN substring(job_number from 6)::integer
      END)
      FROM jobs WHERE company_id = test_company
    ), 0) + 1
  )
  ON CONFLICT (company_id, key, year)
  DO UPDATE SET next_value = GREATEST(
    number_sequences.next_value + 1,
    COALESCE((
      SELECT MAX(CASE
        WHEN job_number ~ ('^' || year_value::text || '-[0-9]+$')
        THEN substring(job_number from 6)::integer
      END)
      FROM jobs WHERE company_id = test_company
    ), 0) + 1
  )
  RETURNING next_value INTO allocated;

  IF allocated <> 1 THEN
    RAISE EXCEPTION 'First job number should be 1, got %', allocated;
  END IF;

  -- Simulace již existující/importované zakázky s číslem 004.
  INSERT INTO jobs(id, company_id, job_number, title, customer_id, customer_snapshot)
  VALUES (test_job, test_company, year_value || '-004', 'Importovaná zakázka', test_customer, '{"name":"Testovací zákazník"}');

  INSERT INTO number_sequences(company_id, key, year, next_value)
  VALUES (
    test_company, 'job', year_value,
    COALESCE((
      SELECT MAX(CASE
        WHEN job_number ~ ('^' || year_value::text || '-[0-9]+$')
        THEN substring(job_number from 6)::integer
      END)
      FROM jobs WHERE company_id = test_company
    ), 0) + 1
  )
  ON CONFLICT (company_id, key, year)
  DO UPDATE SET next_value = GREATEST(
    number_sequences.next_value + 1,
    COALESCE((
      SELECT MAX(CASE
        WHEN job_number ~ ('^' || year_value::text || '-[0-9]+$')
        THEN substring(job_number from 6)::integer
      END)
      FROM jobs WHERE company_id = test_company
    ), 0) + 1
  )
  RETURNING next_value INTO allocated;

  IF allocated <> 5 THEN
    RAISE EXCEPTION 'Next number after imported 004 should be 5, got %', allocated;
  END IF;

  INSERT INTO number_sequences(company_id, key, year, next_value)
  VALUES (test_company, 'job', year_value, 1)
  ON CONFLICT (company_id, key, year)
  DO UPDATE SET next_value = GREATEST(
    number_sequences.next_value + 1,
    COALESCE((
      SELECT MAX(CASE
        WHEN job_number ~ ('^' || year_value::text || '-[0-9]+$')
        THEN substring(job_number from 6)::integer
      END)
      FROM jobs WHERE company_id = test_company
    ), 0) + 1
  )
  RETURNING next_value INTO allocated;

  IF allocated <> 6 THEN
    RAISE EXCEPTION 'Following number should be 6, got %', allocated;
  END IF;
END
$sequence_test$;
ROLLBACK;
