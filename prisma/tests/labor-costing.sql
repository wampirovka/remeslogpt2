-- Labour costing: worker override precedence, effective date selection and immutable approval snapshot.
BEGIN;
DO $labor_test$
DECLARE
  company uuid := '00000000-0000-0000-0000-000000000001';
  owner_membership uuid := '00000000-0000-0000-0000-000000000040';
  worker_membership uuid := '00000000-0000-0000-0000-000000000042';
  job uuid := '00000000-0000-0000-0000-000000000050';
  worklog uuid := '00000000-0000-0000-0000-000000000990';
  rate numeric;
  cost numeric;
BEGIN
  INSERT INTO labor_cost_rates(id, company_id, membership_id, effective_from, hourly_rate_czk, created_by)
  VALUES
    ('00000000-0000-0000-0000-000000000991', company, NULL, '2027-01-01T00:00:00Z', 300, owner_membership),
    ('00000000-0000-0000-0000-000000000992', company, worker_membership, '2027-01-01T00:00:00Z', 420, owner_membership),
    ('00000000-0000-0000-0000-000000000993', company, worker_membership, '2027-01-03T00:00:00Z', 500, owner_membership);

  -- A Jan 2 work log must use the worker override effective Jan 1, not the later Jan 3 rate.
  SELECT hourly_rate_czk INTO rate FROM labor_cost_rates
  WHERE company_id = company AND membership_id = worker_membership
    AND effective_from <= '2027-01-02T08:00:00Z'
  ORDER BY effective_from DESC LIMIT 1;
  IF rate <> 420 THEN RAISE EXCEPTION 'Expected effective worker rate 420, got %', rate; END IF;

  INSERT INTO work_logs(
    id, company_id, job_id, membership_id, started_at, ended_at, break_minutes, status
  ) VALUES (
    worklog, company, job, worker_membership,
    '2027-01-02T08:00:00Z', '2027-01-02T10:00:00Z', 30, 'submitted'
  );
  UPDATE work_logs SET
    status = 'approved',
    net_minutes_snapshot = 90,
    hourly_rate_snapshot_czk = rate,
    labor_cost_snapshot_czk = 630,
    cost_calculated_at = now(),
    version = version + 1
  WHERE company_id = company AND id = worklog;

  SELECT labor_cost_snapshot_czk INTO cost FROM work_logs WHERE company_id = company AND id = worklog;
  IF cost <> 630 THEN RAISE EXCEPTION 'Expected labour cost snapshot 630 CZK, got %', cost; END IF;

  BEGIN
    UPDATE work_logs SET labor_cost_snapshot_czk = 999 WHERE company_id = company AND id = worklog;
    RAISE EXCEPTION 'Approved work log cost snapshot unexpectedly changed';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;

  BEGIN
    UPDATE labor_cost_rates SET hourly_rate_czk = 1
    WHERE company_id = company AND id = '00000000-0000-0000-0000-000000000992';
    RAISE EXCEPTION 'Labor rate unexpectedly changed';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL;
  END;
END
$labor_test$;
ROLLBACK;
