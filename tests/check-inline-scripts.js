const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('workbench.html', 'utf8');
const statementHtml = fs.readFileSync('statement-reconciliation.html', 'utf8');
const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(match => !/\bsrc\s*=/.test(match[1]) && !/\btype\s*=\s*["']application\/ld\+json["']/i.test(match[1]));
const statementInlineScripts = [...statementHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(match => !/\bsrc\s*=/.test(match[1]) && !/\btype\s*=\s*["']application\/ld\+json["']/i.test(match[1]));
if (statementInlineScripts.length < 1) throw new Error('Expected statement reconciliation application script');
statementInlineScripts.forEach((match, index) => new vm.Script(match[2], { filename: 'statement-reconciliation-' + index + '.js' }));
if (!statementHtml.includes('<script src="./statement-reconciliation-core.js"></script>')) throw new Error('Statement reconciliation engine is not loaded by statement-reconciliation.html');
if (inlineScripts.length < 2) throw new Error('Expected both primary and recovery inline script blocks');
inlineScripts.forEach((match, index) => {
  const id = (match[1].match(/\bid="([^"]+)"/) || [])[1] || 'primary-inline-script';
  new vm.Script(match[2], { filename: id + '-' + index + '.js' });
});
if (!html.includes('<script id="ledgertrace-recovery-extension">') || html.includes('<script id="proofrail-recovery-extension">')) {
  throw new Error('Recovery extension script block is missing');
}
const primaryReconcile = html.slice(html.indexOf('function reconcile(){'), html.indexOf('function renderResults(){'));
for (const required of ['po_ambiguous', 'receipt_supplier_mismatch', 'supplierConflict', 'supplier_missing', 'currency_mismatch']) {
  if (!primaryReconcile.includes(required)) throw new Error('Primary reconciliation safety guard missing: ' + required);
}
if (primaryReconcile.includes('po=pls[0]')) throw new Error('Primary reconciliation must not silently select the first ambiguous PO row');
if (html.includes("style:'currency',currency:'USD'")) throw new Error('Primary workbench must not silently label input amounts as USD');
if (html.includes("fixed fee")) throw new Error('Public evaluation copy must not imply a fixed fee');
if (/\$100/.test(html)) throw new Error('Public evaluation copy must not publish the private minimum fee');
if (!html.includes('Fees are negotiated privately based on queue size, data quality, selected checks and review effort')) throw new Error('Negotiated commercial terms must be stated clearly');
for (const sampleCount of ['Sample invoices · 8 rows', 'Sample POs · 6 rows', 'Sample receipts · 5 rows']) {
  if (!html.includes(sampleCount)) throw new Error('Sample row count label is missing or incorrect: ' + sampleCount);
}
const requiredExistingIds = [
  'sampleBtn', 'resetBtn', 'invoiceFile', 'poFile',
  'receiptFile', 'runBtn', 'clearBtn', 'results', 'evidencePdfBtn',
  'exportBtn', 'reportExport', 'inspector', 'reviewStatus', 'saveReview',
  'contactForm', 'generateBrief', 'contactFromBuilder'
];
for (const id of requiredExistingIds) {
  if (!html.includes('id="' + id + '"')) throw new Error('Existing engineered feature missing: ' + id);
}

const documentIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]));
for (const match of html.matchAll(/\$\(['"]([^'"]+)['"]\)(\?)?\.addEventListener/g)) {
  if (!documentIds.has(match[1]) && match[2] !== '?') {
    throw new Error('Un guarded event binding targets a missing element: ' + match[1]);
  }
}
const recoveryIds = [
  'recovery-investigation', 'recInvoices', 'recPos', 'recReceipts',
  'recPayments', 'recCredits', 'recAmendments', 'recRunBtn',
  'recCaseFindings', 'recSaveCase', 'recExportCase', 'recExportAll'
];
for (const id of recoveryIds) {
  if (!html.includes('id="' + id + '"')) throw new Error('Recovery workflow feature missing: ' + id);
}
if (!html.includes('<script src="./recovery-core.js"></script>')) {
  throw new Error('Recovery analysis engine is not loaded by workbench.html');
}

if (!html.includes("clearIllustrativeInputs(t)")) throw new Error('Recovery uploads must not mix buyer files with illustrative sample records');
if (!html.includes("duplicate_invoice_line")) throw new Error('Primary workbench must distinguish duplicate lines from multi-line invoices');
if (!html.includes('money(flaggedValue,currencyCode)')) throw new Error('Primary flagged-value summary must display its currency code');
if (!html.includes('function refreshInquiryStatus()')) throw new Error('Inquiry panel must report live inbox readiness');
if (!html.includes('data.inboxConfigured')) throw new Error('Inquiry panel must not imply that an unconfigured inbox stores inquiries');
if (!html.includes("s.currencyUnresolved?'Currency unresolved'")) throw new Error('Recovery summary must withhold mixed-currency totals');
if (!html.includes("File exceeds the 10 MB limit.")) throw new Error('Primary upload size guard is missing');
console.log('HTML checks passed: recovery script parses; original workbench, evidence inspector, report, review workflow, contact builder and recovery workflow are present.');
