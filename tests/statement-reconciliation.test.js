const assert = require("node:assert/strict");
const core = require("../statement-reconciliation-core.js");

const MAPPING = {
  supplier: "supplier",
  reference: "reference",
  type: "type",
  amount: "amount",
  currency: "currency",
  date: "date"
};

function analyze(statementCsv, ledgerCsv, extra) {
  return core.analyze(Object.assign({
    statementRows: core.parseCSV(statementCsv),
    ledgerRows: core.parseCSV(ledgerCsv),
    statementMapping: MAPPING,
    ledgerMapping: MAPPING,
    statementSign: 1,
    ledgerSign: 1
  }, extra || {}));
}

function byStatus(output, status) {
  return output.findings.filter(function (finding) { return finding.status === status; });
}

const header = "supplier,reference,type,amount,currency,date\n";
const exact = header + "Acme Components,INV-1001,invoice,1250.00,USD,2026-10-31\n";
let output = analyze(exact, exact);
assert.equal(output.summary.statementRows, 1);
assert.equal(output.summary.ledgerRows, 1);
assert.equal(output.summary.counts.matched, 1);
assert.deepEqual(byStatus(output, "matched")[0].statementRows, [2]);
assert.deepEqual(byStatus(output, "matched")[0].ledgerRows, [2]);

const amountMismatch = analyze(
  header + "Acme Components,INV-1002,invoice,1250.00,USD,2026-10-31\n",
  header + "Acme Components,INV-1002,invoice,1200.00,USD,2026-10-31\n"
);
assert.equal(byStatus(amountMismatch, "amount_mismatch").length, 1);
assert.equal(byStatus(amountMismatch, "amount_mismatch")[0].difference, 50);
assert.match(byStatus(amountMismatch, "amount_mismatch")[0].details, /statement minus ledger/i);

const currencyMismatch = analyze(
  header + "Acme Components,INV-1003,invoice,1250.00,USD,2026-10-31\n",
  header + "Acme Components,INV-1003,invoice,1250.00,EUR,2026-10-31\n"
);
assert.equal(byStatus(currencyMismatch, "currency_mismatch").length, 1);
assert.equal(byStatus(currencyMismatch, "currency_mismatch")[0].difference, null);
assert.equal(byStatus(currencyMismatch, "currency_mismatch")[0].statementAmount, 1250);
assert.equal(byStatus(currencyMismatch, "currency_mismatch")[0].ledgerAmount, 1250);

const typeMismatch = analyze(
  header + "Acme Components,REF-1,invoice,125.00,USD,2026-10-31\n",
  header + "Acme Components,REF-1,credit note,125.00,USD,2026-10-31\n"
);
assert.equal(byStatus(typeMismatch, "transaction_type_mismatch").length, 1);
assert.equal(byStatus(typeMismatch, "transaction_type_mismatch")[0].difference, null);

const alternateReference = analyze(
  header + "Acme Components,STMT-REF-2,invoice,300.00,USD,2026-10-29\n",
  header + "Acme Components,AP-REF-2,invoice,300.00,USD,2026-10-29\n"
);
assert.equal(byStatus(alternateReference, "possible_reference_mismatch").length, 1);
assert.equal(byStatus(alternateReference, "possible_reference_mismatch")[0].difference, null);
assert.match(byStatus(alternateReference, "possible_reference_mismatch")[0].details, /not automatically linked/i);

const duplicates = analyze(
  header + "Acme Components,DUP-1,invoice,100.00,USD,2026-10-28\nAcme Components,DUP-1,invoice,100.00,USD,2026-10-28\n",
  header + "Acme Components,DUP-1,invoice,100.00,USD,2026-10-28\n"
);
assert.equal(byStatus(duplicates, "duplicate_candidate").length, 1);
assert.deepEqual(byStatus(duplicates, "duplicate_candidate")[0].statementRows, [2, 3]);
assert.deepEqual(byStatus(duplicates, "duplicate_candidate")[0].ledgerRows, [2]);
assert.equal(byStatus(duplicates, "duplicate_candidate")[0].difference, null);

const unmatched = analyze(
  header + "Beta Materials,INV-ONLY,invoice,780.00,EUR,2026-10-30\n",
  header + "Gamma Industrial,PAY-ONLY,payment,-225.00,USD,2026-10-28\n"
);
assert.equal(byStatus(unmatched, "statement_only").length, 1);
assert.equal(byStatus(unmatched, "potential_unallocated_payment").length, 1);
assert.equal(byStatus(unmatched, "potential_unallocated_payment")[0].ledgerRows[0], 2);

const credit = analyze(
  header + "Acme Components,CN-1003,credit note,-50.00,USD,2026-10-31\n",
  header
);
assert.equal(byStatus(credit, "potential_unapplied_credit").length, 1);
assert.match(byStatus(credit, "potential_unapplied_credit")[0].details, /check whether it is valid/i);

const missingSupplier = analyze(
  header + ",INV-MISSING,invoice,10.00,USD,2026-10-31\n",
  header + "Acme Components,INV-MISSING,invoice,10.00,USD,2026-10-31\n"
);
assert.equal(byStatus(missingSupplier, "unresolved_record").length, 1);
assert.deepEqual(byStatus(missingSupplier, "unresolved_record")[0].statementRows, [2]);
assert.match(byStatus(missingSupplier, "unresolved_record")[0].details, /supplier is missing/i);

const invalidData = analyze(
  header + "Acme Components,INV-BAD,invoice,12 34,USDX,31/10/2026\n",
  header + "Acme Components,INV-BAD,invoice,1234.00,USD,2026-10-31\n"
);
assert.equal(byStatus(invalidData, "unresolved_record").length, 1);
assert.match(byStatus(invalidData, "unresolved_record")[0].details, /invalid|missing/i);
assert.equal(byStatus(invalidData, "unresolved_record")[0].difference, null);

const signInversion = analyze(
  header + "Acme Components,CREDIT-1,credit note,-125.00,USD,2026-10-31\n",
  header + "Acme Components,CREDIT-1,credit note,125.00,USD,2026-10-31\n",
  { ledgerSign: -1 }
);
assert.equal(byStatus(signInversion, "matched").length, 1);
assert.equal(byStatus(signInversion, "matched")[0].ledgerAmount, -125);

const balanceBalanced = analyze(
  header + "Acme Components,INV-1,invoice,100.00,USD,2026-10-31\nAcme Components,PAY-1,payment,-40.00,USD,2026-10-31\n",
  header + "Acme Components,INV-1,invoice,100.00,USD,2026-10-31\nAcme Components,PAY-1,payment,-40.00,USD,2026-10-31\n",
  {
    statementBalance: { opening: "200.00", closing: "260.00", currency: "USD" },
    ledgerBalance: { opening: "200.00", closing: "261.00", currency: "USD" }
  }
);
assert.equal(balanceBalanced.balanceBridge.statement.status, "balanced");
assert.equal(balanceBalanced.balanceBridge.statement.movement, 60);
assert.equal(balanceBalanced.balanceBridge.ledger.status, "mismatch");
assert.equal(balanceBalanced.balanceBridge.ledger.variance, 1);

const malformedCurrencyBridge = analyze(
  header + "Acme Components,INV-1,invoice,100.00,USDX,2026-10-31\n",
  header + "Acme Components,INV-1,invoice,100.00,USD,2026-10-31\n",
  { statementBalance: { opening: "0", closing: "100", currency: "USD" } }
);
assert.equal(malformedCurrencyBridge.balanceBridge.statement.status, "withheld");
assert.match(malformedCurrencyBridge.balanceBridge.statement.reason, /invalid currency codes/i);

const mixedCurrencies = analyze(
  header + "Acme Components,INV-USD,invoice,100.00,USD,2026-10-31\nBeta Materials,INV-EUR,invoice,100.00,EUR,2026-10-31\n",
  header + "Acme Components,INV-USD,invoice,100.00,USD,2026-10-31\nBeta Materials,INV-EUR,invoice,100.00,EUR,2026-10-31\n"
);
assert.deepEqual(mixedCurrencies.summary.currencies, ["EUR", "USD"]);
assert.equal(mixedCurrencies.balanceBridge.statement, null);

const blankLines = core.parseCSV("supplier,reference,type,amount,currency,date\n\nAcme Components,INV-ROW-3,invoice,10.00,USD,2026-10-31\n");
assert.equal(blankLines[0].__row, 3, "physical CSV line numbers must survive blank lines");
assert.equal(core.parseCSV("supplier,description\nAcme,\"Valve, brass\"")[0].description, "Valve, brass");
assert.equal(core.parseCSV('supplier,description\nAcme,"line one\nline two"')[0].__row, 2);
assert.equal(core.parseCSV('supplier,description\nAcme,"quoted ""part"""')[0].description, 'quoted "part"');
assert.throws(function () { core.parseCSV('supplier,reference\nAcme,"unfinished'); }, /unclosed quoted field/i);
assert.throws(function () { core.parseCSV('supplier,reference\nAcme,Inva"lid'); }, /quote inside an unquoted field/i);
assert.throws(function () { core.parseCSV("supplier, supplier \nAcme,Acme"); }, /duplicate column names/i);
assert.equal(core.parseAmount("1,234.56"), 1234.56);
assert.equal(core.parseAmount("$ 1,234.56"), 1234.56);
assert.ok(Number.isNaN(core.parseAmount("12 34")), "embedded whitespace must not be silently removed");
assert.ok(Number.isNaN(core.parseAmount("12,34")), "European decimal punctuation must not be guessed");
assert.ok(Number.isNaN(core.parseAmount("1$23")), "currency symbols are accepted only as a prefix");
assert.equal(core.normalizeDate("2026-10-31"), "2026-10-31");
assert.equal(core.normalizeDate("31/10/2026"), "");

const badMapping = Object.assign({}, MAPPING, { date: "not_a_column" });
assert.throws(function () {
  core.analyze({
    statementRows: core.parseCSV(exact),
    ledgerRows: core.parseCSV(exact),
    statementMapping: badMapping,
    ledgerMapping: MAPPING,
    statementSign: 1,
    ledgerSign: 1
  });
}, /Map the statement date field/i);

const headerOnlyLedger = analyze(
  header + "Acme Components,CN-EMPTY-SIDE,credit note,-15.00,USD,2026-10-31\n",
  header
);
assert.equal(byStatus(headerOnlyLedger, "potential_unapplied_credit").length, 1, "a header-only export is valid when the other side contains transactions");

const exportCsv = core.toCSV([{
  status: "unresolved_record",
  label: "Unresolved, inspect",
  supplier: "Acme",
  reference: 'He said "check"',
  statementReference: "S-1",
  ledgerReference: "",
  statementType: "invoice",
  ledgerType: "",
  currency: "USD",
  statementAmount: 100,
  ledgerAmount: null,
  statementAmountRaw: "100",
  ledgerAmountRaw: "",
  difference: null,
  statementDate: "2026-10-31",
  ledgerDate: "",
  statementRows: [2, 3],
  ledgerRows: [],
  issueCodes: ["amount_invalid"],
  details: 'A reviewer said "check" again.'
}]);
assert.match(exportCsv, /"Unresolved, inspect"/);
assert.match(exportCsv, /"He said ""check"""/);
assert.match(exportCsv, /"2; 3"/);

console.log("Caseweft statement reconciliation tests passed: exact and alternate references, amount/type/currency differences, duplicates, unmatched entries, source-row trace, sign handling, balance bridges, parser guards and CSV export.");
