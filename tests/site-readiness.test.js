const assert = require("node:assert/strict");
const fs = require("node:fs");

const home = fs.readFileSync("index.html", "utf8");
const work = fs.readFileSync("workbench.html", "utf8");
const statement = fs.readFileSync("statement-reconciliation.html", "utf8");
const statementCore = fs.readFileSync("statement-reconciliation-core.js", "utf8");
const statementDocs = fs.readFileSync("SUPPLIER-STATEMENT-RECONCILIATION.md", "utf8");
const logo = fs.readFileSync("assets/caseweft-monogram.svg", "utf8");
const archive = fs.readFileSync("assets/ledgertrace-cycle-archive.js", "utf8");

for (const [name, html] of [["home", home], ["workbench", work], ["statement review", statement]]) {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, name + " IDs unique");
  for (const anchor of [...html.matchAll(/\bhref=["']#([^"']+)["']/g)].map(match => match[1])) {
    assert.ok(ids.includes(anchor), name + " anchor " + anchor);
  }
}

assert.ok(home.includes("Caseweft — AP exception evidence control"));
assert.ok(home.includes("VENDOR-NEUTRAL CSV INPUT"));
assert.ok(home.includes("A case a finance reviewer can challenge."));
assert.ok(home.includes("Resolve the case behind the"));
assert.ok(home.toLowerCase().includes("accounts payable / exception evidence control"));
assert.ok(home.includes("INTERACTIVE EXAMPLE"));
assert.ok(home.includes('href="/statement-reconciliation.html"'));
assert.ok(home.includes("Supplier statement-to-AP-ledger review"));
assert.ok(home.includes("Not implemented"));
assert.ok(home.includes('fetch("/api/inquiries"'));

assert.ok(work.includes("recovery-core.js"));
assert.ok(work.includes("ledgertrace-cycle-archive.js"));
assert.ok(work.includes("reviewPeriod"));
assert.ok(work.includes("Save encrypted cycle"));
assert.ok(work.includes("LedgerTrace"));
assert.ok(work.includes("repeatable monthly AP control"));
assert.ok(archive.includes("AES-256-GCM"));
assert.ok(archive.includes("function compare"));

assert.ok(statement.includes('<script src="./statement-reconciliation-core.js"></script>'));
for (const required of [
  'id="statementFile"',
  'id="ledgerFile"',
  'id="statementSign"',
  'id="ledgerSign"',
  'id="statementMapping"',
  'id="ledgerMapping"',
  'id="runReview"',
  'id="exportCsv"',
  'id="printReport"',
  'id="balanceResults"'
]) {
  assert.ok(statement.includes(required), "statement review control missing: " + required);
}
assert.ok(statement.includes("does not upload files"));
assert.ok(statement.includes("No currency conversion"));
assert.ok(statement.includes("No finding is labelled"));
assert.ok(statement.includes("Load synthetic example"));
assert.ok(statement.includes("alternate-reference candidate"));
assert.ok(statementCore.includes("CaseweftStatementCore"));
for (const rule of [
  "possible_reference_mismatch",
  "duplicate_candidate",
  "potential_unallocated_payment",
  "potential_unapplied_credit",
  "unresolved_record",
  "computeBalanceBridge",
  "function toCSV"
]) {
  assert.ok(statementCore.includes(rule), "core rule missing: " + rule);
}
assert.ok(statementDocs.includes("Explicit first-version exclusions"));
assert.ok(statementDocs.includes("convert currencies"));
assert.ok(statementDocs.includes("physical CSV line numbers"));
assert.ok(logo.includes("Caseweft mark"));
assert.ok(home.includes("Caseweft") && home.includes("CASEWEFT"));
assert.ok(work.includes("Caseweft") && work.includes("CASEWEFT"));
assert.ok(!home.includes("duplicate supplier payments, missed supplier credits"));

console.log("Caseweft site readiness passed: existing parked-invoice workflow and separate supplier-statement review are represented with bounded claims.");
