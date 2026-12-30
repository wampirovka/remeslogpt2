# Job costing V1 – weighted-average design

## Status
Approved direction: use a moving weighted-average cost for internal job costing. This document defines the first implementation boundary; it does not change the tax-evidence or cash-accounting model.

## Three separate ledgers

1. **Tax evidence / cash flow** – an expense is recognized according to the company's tax-evidence rules and the actual payment. A purchase document or stock receipt is not itself a second cash expense.
2. **Physical stock** – the append-only stock ledger remains the source of quantities.
3. **Internal job costing** – material consumption and approved work time are assigned internal costs for comparing estimate, actual cost and billing. These values never create financial movements or tax-evidence entries.

The same purchase must therefore never be counted once as a paid expense and again as a second cash expense when material is consumed. Consumption only transfers an internal stock value to a job-cost entry.

## Material valuation

- Valuation key: company + material + stock location. The current UI has one default location, but the key supports multiple locations.
- Method: moving weighted average (vážený aritmetický průměr).
- Every valued receipt increases quantity and value. The new average is (previous stock value + receipt value) / (previous quantity + receipt quantity).
- Consumption captures the current average unit cost in an immutable snapshot on the consumption line and creates an internal material cost for the selected job.
- A return from a job reverses the value originally assigned to that job where the source consumption can be identified. If a return cannot be linked to a specific consumption, it must be valued at the current stock average and explicitly marked as such.
- Inventory adjustments require an explicit valuation amount or a controlled carry-forward rule; they must not silently introduce zero-cost stock.
- Corrections are compensating movements. Historical snapshots are never rewritten.

### Cost basis and currencies

A purchase item's total and VAT rate alone do not prove whether the entered amount is net or gross, nor whether VAT is recoverable for the company. Foreign-currency documents also need an explicit CZK conversion basis. Therefore:
- do not silently assume that a purchase item total is a net cost or a gross cost;
- add a company costing setting for the internal material cost basis (gross / net where applicable) and the conversion source/rate for foreign-currency receipts;
- until a receipt has a reliable CZK unit cost, quantity stock may be received but its value is marked unvalued; affected stock and job-cost totals must visibly report incomplete valuation;
- no tax classification or tax deduction is inferred from this internal cost.

## Labour costing

- Approved work logs contribute hours only; submitted and rejected logs do not.
- Store a company-configurable hourly internal cost rate with effective dates, optionally overridden per worker. No default rate is invented.
- When a work log is approved, its cost is calculated from net minutes (elapsed minutes minus break) and the applicable rate for the work date.
- Rate changes do not rewrite previously approved work-log cost snapshots. Corrections use an audited correction entry.
- Employee-facing views must not expose internal rates, margins or profit unless explicitly authorized.

## Job-cost projection

The job-cost view groups immutable source entries by job and category:
- materials consumed;
- approved labour;
- other direct costs, when supported later.

It must show quantity/hours, unit, source reference, cost basis, valuation completeness and the time of calculation. Estimate, actual cost, customer billing and cash/tax evidence remain separate figures.

## Implementation status

### Implemented: material valuation foundation
- `stock_movement_lines.cost_total_czk` stores an immutable CZK value snapshot.
- `stock_valuation_balances` is a tenant-scoped projection maintained by a database trigger; the web role can read it but cannot write it directly.
- A receipt form accepts an optional explicit total internal valuation in CZK for the received quantity. Blank means unvalued stock.
- Consumption and stock-out adjustments use the current moving weighted average when the balance is complete. Returns use the current average only when a positive, complete balance exists.
- Legacy stock is marked incomplete because historical purchase data does not establish a reliable CZK cost.
- SQL regression tests cover a two-receipt weighted-average calculation and consumption snapshots.

### Implemented: labour rate snapshots and first job-cost overview
- Owner/admin can create an effective-dated company default rate and worker-specific overrides.
- Worker-specific rates take precedence over the company rate. The rate applicable at the work-log start time is used.
- Rates are append-only. A later rate is a new row and does not rewrite approved work logs.
- Approval snapshots net minutes, hourly rate and calculated labour cost in the same transaction as the approval. If no applicable rate exists, the approved time is retained and marked as unvalued.
- The database blocks changes to labour-cost snapshots after approval.
- The job detail shows valued material consumption net of linked returns, approved labour cost, and counts of unvalued source entries. Only OWNER/ADMIN can see these amounts.
- New material returns must reference the exact original consumption line. The database limits cumulative returns to that line's quantity and restores its exact cost snapshot; partial-return rounding residue is assigned to the final return.
- Historical returns created before source linking remain unlinked. Their job/material is blocked from additional linked returns until reconciliation, and the cost overview flags them as incomplete.

### Remaining stages
1. Add SQL regression tests for rate precedence, effective dates, missing rates and approved-snapshot immutability.
2. Add controlled stock adjustments and a workflow for resolving unvalued legacy stock without rewriting history.
3. Add audited correction entries for approved work logs and cost snapshots.
4. Compare estimate vs actual when estimate models are implemented. Later connect job-cost outputs to billing suggestions, never automatically creating an invoice or financial movement.

## Security and integrity

- All new tables/columns remain tenant-scoped with forced RLS and composite tenant foreign keys.
- Stock ledger remains append-only. Cost snapshots are written atomically with the stock movement.
- Financial and cost entries are audited in the same transaction as their source action.
- A job-cost query must enforce company scope and job access independently of UI filtering.
- Monetary values use fixed-precision decimals; no JavaScript floating-point arithmetic for authoritative calculations.
- Weighted-average updates for the same company/material/location must serialize to prevent race conditions.
- Historical values are immutable; rate or valuation corrections append a new correction record.
