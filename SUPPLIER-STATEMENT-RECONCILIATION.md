# Supplier statement-to-AP ledger reconciliation

**Status:** First-stage implementation on a review branch  
**Tool:** statement-reconciliation.html and statement-reconciliation-core.js  
**Execution:** Browser-local; no source-file upload

## Purpose

Compare two authorized CSV exports:

1. A supplier statement.
2. The buyer's accounts-payable ledger.

The result is a traceable review register. It is not an accounting determination, an autonomous allocation engine, a recovery audit, or proof that a balance is owed.

## Required fields

Each input must map these six fields explicitly:

| Field | Meaning |
|---|---|
| Supplier | Supplier/account identity as represented in that export |
| Reference | Transaction or document reference |
| Transaction type | Invoice, payment, credit note, adjustment, or the source's own type label |
| Signed amount | Numeric amount including the source's debit/credit sign |
| Currency | Three-letter currency code |
| Date | ISO date (YYYY-MM-DD) or an ISO date-time |

Headers are normalized for spacing and punctuation. The user must confirm all mappings. Amount fields must contain numeric values; currency belongs in its own column. The parser accepts correctly grouped thousands separators and a leading common currency symbol, but does not guess decimal-comma conventions, parentheses for negatives, or embedded spaces.

## Sign handling

The statement and ledger each have an independent, explicit setting:

- **Keep reported signs**, or
- **Invert all signs**.

The selected transformation is applied to every amount in that source. The engine never infers whether a debit or credit should be positive. The reviewer must establish the source convention before running a comparison. Do not compare data until both sign conventions are understood.

## Matching and classification

The engine first groups records by normalized supplier identity and exact transaction reference. It does not use fuzzy similarity or silently select one record from a duplicate group.

For a unique supplier/reference pair:

1. Required fields must be valid.
2. Currency must agree. No conversion is attempted.
3. Transaction-type labels must agree after case and whitespace normalization.
4. Signed amounts are compared. A difference is reported as **statement amount minus ledger amount**.
5. Different dates are noted for review; the date is not silently used to rewrite a reference match.

Where no exact reference exists, a separate *possible reference mismatch* candidate is produced only when a unique statement entry and a unique ledger entry have the same supplier, transaction type, currency, signed amount and ISO date, but different references. They remain unlinked until a person confirms the relationship.

The engine also reports:

- Duplicate-reference candidates, with all source rows retained and no allocation.
- Statement-only and ledger-only entries.
- Payment-like unmatched entries as potential unallocated-payment review items.
- Credit-like unmatched entries as potential missing/unapplied-credit review items.
- Unresolved rows where required identity or transaction evidence is incomplete.

The payment/credit labels are based on the supplied transaction-type text. They are review prompts, not findings that money is recoverable or a credit was missed.

## Source-row evidence

Every output carries physical CSV line numbers. The header is line 1; blank lines and embedded newlines still affect the physical line count. A row reference is therefore a location in the original export, not a new sequential index assigned after parsing.

The findings CSV preserves raw amount text, normalized amounts, original references, source-row numbers, issue codes and the reason for each classification.

## Optional balance bridge

For either source, a reviewer may supply both an opening balance and a closing balance, together with one explicit currency.

The calculation is:

    expected closing = opening balance + signed transaction movement

The engine does not infer a missing opening balance, convert currencies, or add unlike currencies. It calculates the bridge for the selected currency and reports other valid currencies as excluded rows. If any row has an invalid amount or missing/malformed currency code, the bridge is withheld. The balance bridge does not allocate items or prove the cause of a variance.

## Input limits and processing

- CSV only.
- 10 MB maximum per file.
- 50,000 data rows maximum per file.
- Quoted fields, escaped quotes, commas and quoted newlines are supported.
- Empty or duplicate normalized headers, malformed quoting, over-wide rows and invalid required values are rejected or surfaced as unresolved evidence.
- The selected files are parsed and processed in the browser tab. They are not posted to the Caseweft inquiry API or another application endpoint by this page.
- The tool does not store uploaded source files in a cloud account.

Use only records that the reviewer is authorized to access and process. This local workflow does not replace the organization's data-handling approvals.

## Explicit first-version exclusions

This first slice accepts exactly two files: supplier statement and AP ledger. It does **not** yet accept a separate invoice register, payment export or credit-note export for supplementary allocation. It does not implement split/merged transaction allocation, fuzzy matching, cross-currency normalization, ERP connectors, shared review accounts, cloud persistence, journal posting, payment approval, payment blocking, supplier communications or autonomous recovery actions.

Do not describe any of those capabilities as live. Do not call an unmatched item a loss, overpayment, debt or recovery. Do not publish accuracy, savings or customer outcome claims based on synthetic fixtures.

## Verification

Run from the repository root:

    node --check statement-reconciliation-core.js
    node tests/statement-reconciliation.test.js
    node tests/site-readiness.test.js
    node tests/check-inline-scripts.js

The acceptance tests cover exact matches, possible alternate references, statement-only and ledger-only items, payment/credit review candidates, amount/type/currency differences, duplicate references, unresolved fields, physical source-line references, sign inversion, optional balance bridges, parser edge cases and findings CSV escaping.

Synthetic tests demonstrate deterministic behavior; they do not establish real-world precision, recall, buyer savings, or willingness to pay. Those require authorized, human-reviewed reference data and a genuine buyer evaluation.
