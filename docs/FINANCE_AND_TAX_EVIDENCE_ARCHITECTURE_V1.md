# Finance and tax-evidence module – architecture V1

Status: implementation baseline for the Řemeslo finance module. This document deliberately separates commercial documents from real money movements. It is not a claim that the current application already implements the described models.

## Product scope

The finance module is part of each company's operational record. It should cover the practical needs of a small Czech trade business and remain useful to companies with different tax/VAT regimes. It is not double-entry accounting, payroll, or a full ERP.

V1 implementation order:
1. Company finance and invoicing settings, numbering sequences, bank and cash accounts, income/expense categories.
2. Issued documents: advance requests, invoices, tax documents for received advances where applicable, final invoices, credit notes. Versioned draft editing and immutable issued snapshots.
3. Received supplier documents: invoices and receipts, item rows, attachments, tax treatment, job and stock allocations.
4. Actual financial movements: bank/cash income and expense, partial payments, payment allocations, cash receipt/payment vouchers.
5. Receivables/payables and tax-evidence reports/exports.
6. Job-to-invoice workflow, customer portal publication of issued documents and payment state.

The implementation can be staged, but the schema must not conflate documents with cash movements.

## Core accounting rules

- An issued invoice is a receivable document, not income by itself.
- A supplier invoice is a payable document, not an expense paid by itself.
- Income/expense cash-basis evidence originates from actual bank/cash movements and their allocations/categories.
- A single payment may settle multiple documents; one document may be settled by multiple payments.
- A non-cash offset between documents is a settlement, not a bank/cash movement.
- A cash receipt/payment voucher documents a cash transaction and must reference the corresponding cash-account movement. It must not create a second independent income/expense entry.
- A credit note is its own issued document and must preserve its relationship to the credited document.
- Posted financial movements are immutable and corrected by reversal plus replacement. Issued billing documents and their line items can be corrected retrospectively, but every update/removal requires a reason and stores before/after values in append-only history; linked payment and advance balances are revalidated.
- Tax evidence must not double count a movement because it is linked to both a document and a job.

## Data model boundaries

### Company finance settings
One company-scoped settings record:
- legal/business identity snapshot source (name, address, IČO, DIČ, VAT payer state and applicable regime);
- default currency, payment terms, invoice due days;
- document numbering series and prefixes;
- default bank account and cash account;
- invoice footer, payment instructions, logo/file reference;
- tax evidence preferences and fiscal-year start if required.

The company/customer/supplier data may change later. An issued document stores immutable snapshots of issuer and recipient details.

### Issued documents
billing_documents is the commercial document header with a typed discriminator, company, customer, optional job, document number, issue/taxable-supply/due dates, currency, totals, status, and immutable issuer/recipient snapshots.

billing_document_items stores document lines. Drafts and issued documents can be corrected in place only through a reason-required operation; a database trigger records every header/item insertion, update and deletion, including before/after values. Document identity, customer, type and currency stay stable so payment and advance references cannot silently change.

Initial document kinds:
- advance payment request (proforma; not itself a tax document);
- issued invoice;
- tax document for a received advance, when applicable;
- final invoice with advance settlement lines;
- credit note.

Exact document semantics and mandatory fields must be validated against current Czech legislation before production release. The schema must not assume that every advance request is a VAT tax document.

### Received supplier documents
received_documents (or the existing purchase document model after a controlled migration) stores supplier invoices, receipts, and credit notes, including:
- supplier identity snapshot and supplier document number;
- issue, taxable-supply and due dates;
- currency and totals, VAT breakdown and tax-deductibility classification;
- attachment references and item rows;
- allocations to one or more jobs and/or stock receipts.

Do not silently reinterpret existing purchase_documents. Audit its actual fields and historic data before any rename or consolidation. Keep purchase allocation and physical stock movement distinct.

### Financial accounts and movements
A company has bank and cash accounts. Account balances are derived from opening/adjustment entries plus posted movements; never maintain an independently editable balance.

financial_movements records the actual receipt/payment:
- account, income/expense direction, amount, currency, occurred date;
- counterparty, category, note, optional job;
- source/import reference and status;
- optional reversal link and audit metadata.

A posted movement is immutable. A correction is a reversal plus a replacement movement, linked to the original.

### Settlement and allocation
payment_allocations joins a financial movement to an issued or received document, with an allocated amount and direction. It supports partial settlement and one payment allocated to multiple documents.

document_settlements records non-cash offsets between documents separately from payment allocations.

The same amount cannot be allocated beyond the source movement or beyond the remaining open balance of a document. These checks must be transactional and protected against concurrent writes at database level.

### Cash vouchers
cash_documents represents numbered income and expense cash vouchers, with date, amount, counterparty, purpose, linked cash account and exactly one corresponding cash movement. It is a supporting document for the movement, not a second posting.

### Categories and tax evidence
Company-scoped income/expense categories include tax deductibility and classification metadata. The tax-evidence report is derived from actual financial movements and their allocations/categories. If a movement is split across categories or documents, allocations must preserve the exact total.

Do not encode current tax rates or legal conclusions as permanent hardcoded assumptions. Keep VAT rates and tax classifications configurable/versioned and validate Czech legal requirements before production use.

## Security and audit

- Every row is company-scoped with composite tenant foreign keys and forced RLS, following the existing database pattern.
- Server actions enforce fine-grained permissions; OWNER/ADMIN retain the agreed full company-management rights.
- Financial access is separate from general job access. Employees must not automatically see invoice totals, purchase costs, margin, or tax evidence.
- Publishing, posting, voiding, reversing, allocating, and changing finance settings are audited.
- Published documents, posted movements, payment allocations, and cash vouchers must have database-level integrity guards, not only UI restrictions.
- File binaries stay in private storage outside the public web root. Database rows retain metadata and references only.

## Integration with jobs and customer portal

- A job may produce a draft invoice from approved work, material consumption, direct costs, and accepted offer values. The user can edit line descriptions, quantities, prices, discounts, and additional work before publication.
- Planned, actual, and billed values remain distinct.
- Customer portal shows only documents explicitly published to that customer, plus their settlement state. Internal purchase prices, cost rates, margins, and tax categories are never exposed.
- Portal document downloads use the existing scoped private-file access pattern.

## Explicit non-goals for V1

Double-entry bookkeeping, payroll, bank-feed automation, automatic FX conversion, complex EDI, foreign VAT workflows, and full warehouse ERP. CSV/Excel/PDF exports are in scope; direct bank integrations can follow later.

## Acceptance invariants

1. Creating an invoice does not create an income movement.
2. Recording a supplier invoice does not create an expense movement.
3. Recording a payment creates one movement; allocations never duplicate it.
4. Partial and split allocations cannot exceed either side's remaining amount.
5. A non-cash offset never changes a bank/cash account balance.
6. A cash voucher maps to one cash movement, not two.
7. Posted movements cannot be edited or deleted; document content corrections are reason-required and fully versioned in the append-only change history.
8. Reversals preserve original history and require a reason.
9. Tenant isolation and role checks are enforced at both application and database boundaries.
10. Tax reports reconcile to the underlying movements and show unallocated/unclassified amounts instead of silently inventing classifications.


## Current implementation slice

The following implementation slices are present on branch architecture/database-v2:
- company-scoped bank/cash accounts with currency and bank identifiers;
- optional opening balance represented as a ledger movement, not an editable account balance;
- company-scoped income/expense categories with a three-state tax treatment (unknown, deductible, non-deductible); unknown is the default and no tax conclusion is inferred;
- immutable financial movements for opening balances and actual income/expense entries;
- database checks for account currency, category direction, one opening balance per account, and exact one-time reversal linkage;
- balances are calculated from the movement ledger;
- server-side permissions, tenant RLS, audit events, and SQL invariant tests;
- initial Finance page with account/cashbox, category, movement forms and recent movement list;
- issued customer documents: invoices, advance requests, final invoices, advance tax documents and credit notes;
- partial incoming payment allocations and advance deductions, with database guards against double use and over-allocation;
- reason-required corrections to issued document fields, items, payment allocations and advance applications, with before/after snapshots and audit events;
- CSV tax-evidence exports from actual bank/cash movements, plus a category summary;
- supplier payment allocations linking received purchase documents to actual outgoing movements, including partial payments, one movement split across documents, reason-required amount corrections/removal, and immutable change history;
- reason-required reversals of bank/cash movements, one reversal per original movement, preserving the original row and blocking reversal while an issued invoice or supplier document still references the payment;
- supplier payment allocation page at /finance/payables.

Supplier payment allocations never create another expense movement. They only explain which received document an already-recorded outgoing movement paid. Allocations are constrained by supplier document total and source movement amount, currency and direction. An allocated movement cannot be reversed until its document allocation is removed or corrected. The original money movement remains intact when an allocation is removed.

Not yet implemented: numbered cash vouchers, non-cash settlements, supplier document edit/version history, receivables/payables ageing and reminders, richer tax report classifications and annual export mapping, and customer portal invoice publication. These remain subsequent finance stages.


## Pokladní doklady V1

- Každý skutečný příjem nebo výdaj na účtu typu `cash` automaticky vytvoří právě jeden pokladní doklad. Vzniká databázovým triggerem ve stejné transakci jako finanční pohyb, takže nevznikne doklad bez pohybu ani pohyb bez dokladu.
- Počáteční zůstatek pokladny pokladní doklad nevytváří. Bankovní pohyby rovněž nevytvářejí pokladní doklady.
- Příjmové doklady používají číselnou řadu `PPD-YYYY-NNNN`, výdajové `VPD-YYYY-NNNN`. Číslování je oddělené podle firmy, roku a typu a je bezpečné při souběžném vkládání.
- Storno hotovostního pohybu vytvoří opačný pokladní doklad, který je propojený s původním dokladem. Původní doklad ani pohyb se nemažou.
- Částka, měna, datum, typ, číslo a vazba na pohyb jsou neměnné. Opravit lze protistranu a účel platby, vždy s povinným důvodem, samostatným change logem a auditní událostí.
- Pokladní doklad má tiskovou obrazovku pro tisk nebo uložení do PDF přes prohlížeč. Samostatný binární PDF archiv zatím nevzniká.
- Přístup je tenant-scoped přes RLS. Aplikační role nemůže doklady přímo vytvářet ani mazat; vznikají automaticky při vložení finančního pohybu.
