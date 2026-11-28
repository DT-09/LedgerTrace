/* Caseweft supplier statement / AP ledger reconciliation.
   Deterministic, browser-local comparison. No currency conversion, fuzzy joins,
   assumed debit/credit semantics, automatic allocation, or accounting actions. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.CaseweftStatementCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const REQUIRED_FIELDS = ["supplier", "reference", "type", "amount", "currency", "date"];
  const LABELS = {
    matched: "Matched",
    amount_mismatch: "Amount mismatch",
    currency_mismatch: "Currency mismatch",
    transaction_type_mismatch: "Transaction-type mismatch",
    possible_reference_mismatch: "Possible reference mismatch",
    duplicate_candidate: "Duplicate-reference candidate",
    statement_only: "Statement-only entry",
    ledger_only: "Ledger-only entry",
    potential_unallocated_payment: "Potential unallocated payment",
    potential_unapplied_credit: "Potential missing / unapplied credit",
    unresolved_record: "Unresolved record"
  };

  function normalizeHeader(value) {
    return String(value == null ? "" : value)
      .trim()
      .toLowerCase()
      .replace(/[\s.-]+/g, "_")
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  function normalizeText(value) {
    return String(value == null ? "" : value)
      .normalize("NFKC")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function parseCSV(text) {
    const source = String(text == null ? "" : text).replace(/^\uFEFF/, "");
    if (source.length > 10 * 1024 * 1024) {
      throw new Error("CSV exceeds the 10 MB per-file limit.");
    }

    const parsed = [];
    let row = [];
    let cell = "";
    let quoted = false;
    let quoteClosed = false;
    let physicalLine = 1;
    let rowStartLine = 1;

    function finishRow() {
      row.push(cell);
      if (row.some(function (value) { return String(value).trim() !== ""; })) {
        parsed.push({ cells: row, line: rowStartLine });
      }
      row = [];
      cell = "";
      quoteClosed = false;
      rowStartLine = physicalLine;
    }

    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      const next = source[i + 1];

      if (quoted) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          quoted = false;
          quoteClosed = true;
        } else {
          cell += ch;
          if (ch === "\n") physicalLine += 1;
        }
      } else if (ch === '"') {
        if (cell !== "") {
          throw new Error("CSV contains a quote inside an unquoted field near line " + physicalLine + ".");
        }
        quoted = true;
        quoteClosed = false;
      } else if (ch === ",") {
        row.push(cell);
        cell = "";
        quoteClosed = false;
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && next === "\n") i += 1;
        physicalLine += 1;
        finishRow();
      } else if (quoteClosed) {
        if (!/\s/.test(ch)) {
          throw new Error("CSV contains unexpected text after a closing quote near line " + physicalLine + ".");
        }
      } else {
        cell += ch;
      }
    }

    if (quoted) {
      throw new Error("CSV contains an unclosed quoted field near line " + rowStartLine + ".");
    }

    row.push(cell);
    if (row.some(function (value) { return String(value).trim() !== ""; })) {
      parsed.push({ cells: row, line: rowStartLine });
    }

    if (parsed.length === 0) {
      const empty = [];
      Object.defineProperty(empty, "headers", { value: [], enumerable: false });
      return empty;
    }
    if (parsed.length > 50001) {
      throw new Error("CSV exceeds the 50,000 data-row limit.");
    }

    const headers = parsed.shift().cells.map(normalizeHeader);
    if (headers.some(function (header) { return !header; })) {
      throw new Error("CSV contains an empty column name.");
    }
    if (new Set(headers).size !== headers.length) {
      throw new Error("CSV contains duplicate column names after normalization.");
    }

    const records = parsed.map(function (record) {
      if (record.cells.length > headers.length) {
        throw new Error("CSV row " + record.line + " contains more values than the header row.");
      }
      const output = { __row: record.line };
      headers.forEach(function (header, index) {
        output[header] = record.cells[index] == null ? "" : record.cells[index];
      });
      return output;
    });
    Object.defineProperty(records, "headers", { value: headers, enumerable: false });
    return records;
  }

  function parseAmount(value) {
    if (value == null || String(value).trim() === "") return NaN;
    const source = String(value).trim();
    const raw = source.replace(/^[$£€₹]\s*/, "");
    if (/\s/.test(raw)) return NaN;
    if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return NaN;
    const number = Number(raw.replace(/,/g, ""));
    return Number.isFinite(number) ? number : NaN;
  }

  function normalizeDate(value) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return "";
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/);
    if (!match) return "";
    const date = new Date(match[1] + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) return "";
    return match[1];
  }

  function normalizeRecords(rows, mapping, multiplier, side) {
    if (!Array.isArray(rows)) {
      throw new Error("Load a " + side + " CSV before running the review.");
    }
    const headers = Array.isArray(rows.headers) ? rows.headers : Object.keys(rows[0] || {});
    if (!headers.length) {
      throw new Error("The " + side + " CSV must contain a header row, even when there are no transaction rows.");
    }
    REQUIRED_FIELDS.forEach(function (field) {
      const column = mapping && mapping[field];
      if (!column || headers.indexOf(column) < 0) {
        throw new Error("Map the " + side + " " + field + " field to a valid CSV column.");
      }
    });

    return rows.map(function (raw) {
      const get = function (field) {
        return String(raw[mapping[field]] == null ? "" : raw[mapping[field]]).trim();
      };
      const supplierRaw = get("supplier");
      const referenceRaw = get("reference");
      const typeRaw = get("type");
      const amountRaw = get("amount");
      const currencyRaw = get("currency");
      const dateRaw = get("date");
      const parsedAmount = parseAmount(amountRaw);
      const currency = currencyRaw.toUpperCase();
      const date = normalizeDate(dateRaw);
      const issues = [];

      if (!supplierRaw) issues.push("supplier_missing");
      if (!referenceRaw) issues.push("reference_missing");
      if (!typeRaw) issues.push("transaction_type_missing");
      if (!Number.isFinite(parsedAmount)) issues.push("amount_invalid");
      if (!/^[A-Z]{3}$/.test(currency)) issues.push(currency ? "currency_invalid" : "currency_missing");
      if (!date) issues.push(dateRaw ? "date_invalid" : "date_missing");

      return {
        side: side,
        sourceRow: Number(raw.__row) || 0,
        supplierRaw: supplierRaw,
        supplierNorm: normalizeText(supplierRaw),
        referenceRaw: referenceRaw,
        referenceNorm: normalizeText(referenceRaw),
        typeRaw: typeRaw,
        typeNorm: normalizeText(typeRaw),
        amountRaw: amountRaw,
        amount: Number.isFinite(parsedAmount) ? parsedAmount * multiplier : NaN,
        currency: currency,
        dateRaw: dateRaw,
        date: date,
        issues: issues
      };
    });
  }

  function issueDetails(rows) {
    const descriptions = {
      supplier_missing: "supplier is missing",
      reference_missing: "transaction reference is missing",
      transaction_type_missing: "transaction type is missing",
      amount_invalid: "amount is missing or invalid",
      currency_missing: "currency is missing",
      currency_invalid: "currency must be a three-letter code such as USD or EUR",
      date_missing: "transaction date is missing",
      date_invalid: "date must be an unambiguous ISO date (YYYY-MM-DD)"
    };
    const unique = [];
    rows.forEach(function (row) {
      row.issues.forEach(function (code) {
        if (unique.indexOf(code) < 0) unique.push(code);
      });
    });
    return unique.map(function (code) { return descriptions[code] || code; }).join("; ");
  }

  function identityKey(record) {
    return JSON.stringify([record.supplierNorm, record.referenceNorm]);
  }

  function groupBy(rows, keyFn) {
    const groups = new Map();
    rows.forEach(function (row) {
      const key = keyFn(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    return groups;
  }

  function amountText(value) {
    return Number.isFinite(value) ? value.toFixed(8) : "";
  }

  function alternateKey(record) {
    if (record.issues.length) return "";
    return JSON.stringify([
      record.supplierNorm,
      record.typeNorm,
      record.currency,
      amountText(record.amount),
      record.date
    ]);
  }

  function unmatchedStatus(record, side) {
    if (/\bcredit\b|credit.?note|credit.?memo/.test(record.typeNorm)) {
      return "potential_unapplied_credit";
    }
    if (/payment|remit|transfer|cash/.test(record.typeNorm)) {
      return "potential_unallocated_payment";
    }
    return side === "statement" ? "statement_only" : "ledger_only";
  }

  function makeFinding(status, statementRows, ledgerRows, details, difference) {
    const statement = statementRows.length === 1 ? statementRows[0] : null;
    const ledger = ledgerRows.length === 1 ? ledgerRows[0] : null;
    const currencies = [];
    statementRows.concat(ledgerRows).forEach(function (record) {
      if (record.currency && currencies.indexOf(record.currency) < 0) currencies.push(record.currency);
    });
    const issues = [];
    statementRows.concat(ledgerRows).forEach(function (record) {
      record.issues.forEach(function (issue) {
        if (issues.indexOf(issue) < 0) issues.push(issue);
      });
    });

    const statementReference = statementRows[0] ? statementRows[0].referenceRaw : "";
    const ledgerReference = ledgerRows[0] ? ledgerRows[0].referenceRaw : "";
    let reference = statementReference || ledgerReference;
    if (statementReference && ledgerReference && normalizeText(statementReference) !== normalizeText(ledgerReference)) {
      reference = statementReference + " ↔ " + ledgerReference;
    }

    return {
      status: status,
      label: LABELS[status] || status,
      supplier: (statementRows[0] && statementRows[0].supplierRaw) || (ledgerRows[0] && ledgerRows[0].supplierRaw) || "",
      reference: reference,
      statementReference: statementReference,
      ledgerReference: ledgerReference,
      statementType: statementRows.length === 1 ? statementRows[0].typeRaw : "",
      ledgerType: ledgerRows.length === 1 ? ledgerRows[0].typeRaw : "",
      currency: currencies.length === 1 ? currencies[0] : currencies.join(" / "),
      statementAmount: statement ? statement.amount : null,
      ledgerAmount: ledger ? ledger.amount : null,
      statementAmountRaw: statement ? statement.amountRaw : "",
      ledgerAmountRaw: ledger ? ledger.amountRaw : "",
      difference: Number.isFinite(difference) ? difference : null,
      statementDate: statement ? statement.date : "",
      ledgerDate: ledger ? ledger.date : "",
      statementRows: statementRows.map(function (record) { return record.sourceRow; }),
      ledgerRows: ledgerRows.map(function (record) { return record.sourceRow; }),
      issueCodes: issues,
      details: details
    };
  }

  function computeBalanceBridge(records, settings, multiplier, side) {
    const config = settings || {};
    const openingRaw = String(config.opening == null ? "" : config.opening).trim();
    const closingRaw = String(config.closing == null ? "" : config.closing).trim();
    if (!openingRaw && !closingRaw && !String(config.currency || "").trim()) return null;
    if (!openingRaw || !closingRaw) {
      return { side: side, status: "incomplete", reason: "Provide both opening and closing balances, or leave both blank.", currency: "", movement: null, expectedClosing: null, closing: null, variance: null, excludedRows: 0 };
    }

    const currency = String(config.currency || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      return { side: side, status: "withheld", reason: "Choose a three-letter currency code for the balance bridge.", currency: currency, movement: null, expectedClosing: null, closing: null, variance: null, excludedRows: 0 };
    }

    const openingValue = parseAmount(openingRaw);
    const closingValue = parseAmount(closingRaw);
    if (!Number.isFinite(openingValue) || !Number.isFinite(closingValue)) {
      return { side: side, status: "withheld", reason: "Opening and closing balances must be valid numeric amounts.", currency: currency, movement: null, expectedClosing: null, closing: null, variance: null, excludedRows: 0 };
    }

    const incomplete = records.filter(function (record) {
      return !/^[A-Z]{3}$/.test(record.currency) || !Number.isFinite(record.amount);
    });
    if (incomplete.length) {
      return { side: side, status: "withheld", reason: incomplete.length + " row(s) have missing or invalid currency codes, or invalid amounts. The bridge cannot be complete.", currency: currency, movement: null, expectedClosing: null, closing: null, variance: null, excludedRows: 0 };
    }

    const eligible = records.filter(function (record) { return record.currency === currency; });
    const excludedRows = records.length - eligible.length;
    if (!eligible.length) {
      return { side: side, status: "withheld", reason: "No transaction rows use " + currency + ".", currency: currency, movement: null, expectedClosing: null, closing: null, variance: null, excludedRows: excludedRows };
    }

    const opening = openingValue * multiplier;
    const closing = closingValue * multiplier;
    const movement = eligible.reduce(function (sum, record) { return sum + record.amount; }, 0);
    const expectedClosing = opening + movement;
    const variance = closing - expectedClosing;
    return {
      side: side,
      status: Math.abs(variance) < 0.00000001 ? "balanced" : "mismatch",
      reason: "",
      currency: currency,
      opening: opening,
      movement: movement,
      expectedClosing: expectedClosing,
      closing: closing,
      variance: variance,
      excludedRows: excludedRows
    };
  }

  function analyze(input) {
    const data = input || {};
    const statementSign = Number(data.statementSign);
    const ledgerSign = Number(data.ledgerSign);
    if (statementSign !== 1 && statementSign !== -1) throw new Error("Statement sign handling must be Keep or Invert.");
    if (ledgerSign !== 1 && ledgerSign !== -1) throw new Error("Ledger sign handling must be Keep or Invert.");

    const statement = normalizeRecords(data.statementRows, data.statementMapping, statementSign, "statement");
    const ledger = normalizeRecords(data.ledgerRows, data.ledgerMapping, ledgerSign, "ledger");
    const statementGroups = groupBy(statement.filter(function (record) { return record.supplierNorm && record.referenceNorm; }), identityKey);
    const ledgerGroups = groupBy(ledger.filter(function (record) { return record.supplierNorm && record.referenceNorm; }), identityKey);
    const findings = [];

    statement.concat(ledger).filter(function (record) {
      return !record.supplierNorm || !record.referenceNorm;
    }).forEach(function (record) {
      findings.push(makeFinding(
        "unresolved_record",
        record.side === "statement" ? [record] : [],
        record.side === "ledger" ? [record] : [],
        issueDetails([record]) || "Supplier and reference are required to establish an identity.",
        null
      ));
    });

    const unmatchedStatement = [];
    const unmatchedLedger = [];
    const keys = new Set(Array.from(statementGroups.keys()).concat(Array.from(ledgerGroups.keys())));

    keys.forEach(function (key) {
      const statementRows = statementGroups.get(key) || [];
      const ledgerRows = ledgerGroups.get(key) || [];

      if (statementRows.length > 1 || ledgerRows.length > 1) {
        findings.push(makeFinding(
          "duplicate_candidate",
          statementRows,
          ledgerRows,
          "The same supplier/reference occurs more than once on at least one side. No line allocation or duplicate conclusion is made; inspect every listed source row.",
          null
        ));
        return;
      }

      if (statementRows.length === 1 && ledgerRows.length === 1) {
        const s = statementRows[0];
        const l = ledgerRows[0];
        if (s.issues.length || l.issues.length) {
          findings.push(makeFinding(
            "unresolved_record",
            statementRows,
            ledgerRows,
            "Comparison withheld because required evidence is incomplete: " + issueDetails([s, l]) + ".",
            null
          ));
        } else if (s.currency !== l.currency) {
          findings.push(makeFinding(
            "currency_mismatch",
            statementRows,
            ledgerRows,
            "The supplier/reference is present on both sides, but currencies differ. Amounts are not compared or converted.",
            null
          ));
        } else if (s.typeNorm !== l.typeNorm) {
          findings.push(makeFinding(
            "transaction_type_mismatch",
            statementRows,
            ledgerRows,
            "The supplier/reference and currency agree, but transaction-type labels differ. No amount conclusion is made until the types are reconciled.",
            null
          ));
        } else if (Math.abs(s.amount - l.amount) < 0.00000001) {
          const dateNote = s.date === l.date ? "" : " Transaction dates differ (" + s.date + " versus " + l.date + "); verify the posting period.";
          findings.push(makeFinding(
            "matched",
            statementRows,
            ledgerRows,
            "Supplier, reference, transaction type, currency and signed amount agree." + dateNote,
            0
          ));
        } else {
          findings.push(makeFinding(
            "amount_mismatch",
            statementRows,
            ledgerRows,
            "Supplier, reference, transaction type and currency agree, but signed amounts differ. Difference is statement minus ledger.",
            s.amount - l.amount
          ));
        }
      } else if (statementRows.length === 1) {
        if (statementRows[0].issues.length) {
          findings.push(makeFinding(
            "unresolved_record",
            statementRows,
            [],
            "Statement row cannot be safely classified: " + issueDetails(statementRows) + ".",
            null
          ));
        } else {
          unmatchedStatement.push(statementRows[0]);
        }
      } else if (ledgerRows.length === 1) {
        if (ledgerRows[0].issues.length) {
          findings.push(makeFinding(
            "unresolved_record",
            [],
            ledgerRows,
            "Ledger row cannot be safely classified: " + issueDetails(ledgerRows) + ".",
            null
          ));
        } else {
          unmatchedLedger.push(ledgerRows[0]);
        }
      }
    });

    const statementAltGroups = groupBy(unmatchedStatement, alternateKey);
    const ledgerAltGroups = groupBy(unmatchedLedger, alternateKey);
    const pairedStatement = new Set();
    const pairedLedger = new Set();

    statementAltGroups.forEach(function (statementRows, key) {
      if (!key || statementRows.length !== 1) return;
      const ledgerRows = ledgerAltGroups.get(key) || [];
      if (ledgerRows.length !== 1) return;
      const s = statementRows[0];
      const l = ledgerRows[0];
      pairedStatement.add(s);
      pairedLedger.add(l);
      findings.push(makeFinding(
        "possible_reference_mismatch",
        [s],
        [l],
        "A unique record on each side has the same supplier, transaction type, currency, signed amount and date, but different references. This is a review candidate only; the references are not automatically linked.",
        null
      ));
    });

    unmatchedStatement.forEach(function (record) {
      if (pairedStatement.has(record)) return;
      const status = unmatchedStatus(record, "statement");
      findings.push(makeFinding(
        status,
        [record],
        [],
        status === "potential_unallocated_payment"
          ? "Payment-like entry appears on the supplier statement without an exact AP-ledger reference match. Check allocation and posting evidence; no liability or recovery is inferred."
          : status === "potential_unapplied_credit"
            ? "Credit-like entry appears on the supplier statement without an exact AP-ledger reference match. Check whether it is valid and already applied elsewhere."
            : "Entry appears on the supplier statement without an exact AP-ledger reference match. It may be timing, scope, reference or data-quality related.",
        null
      ));
    });

    unmatchedLedger.forEach(function (record) {
      if (pairedLedger.has(record)) return;
      const status = unmatchedStatus(record, "ledger");
      findings.push(makeFinding(
        status,
        [],
        [record],
        status === "potential_unallocated_payment"
          ? "Payment-like entry appears in the AP ledger without an exact supplier-statement reference match. Check remittance and allocation evidence; no accounting action is inferred."
          : status === "potential_unapplied_credit"
            ? "Credit-like entry appears in the AP ledger without an exact supplier-statement reference match. Check whether it is valid and awaiting statement presentation or application."
            : "Entry appears in the AP ledger without an exact supplier-statement reference match. It may be a timing, scope, reference or data-quality difference.",
        null
      ));
    });

    findings.sort(function (a, b) {
      const rank = {
        amount_mismatch: 0,
        currency_mismatch: 1,
        transaction_type_mismatch: 2,
        duplicate_candidate: 3,
        unresolved_record: 4,
        potential_unallocated_payment: 5,
        potential_unapplied_credit: 6,
        possible_reference_mismatch: 7,
        statement_only: 8,
        ledger_only: 9,
        matched: 10
      };
      return (rank[a.status] == null ? 99 : rank[a.status]) - (rank[b.status] == null ? 99 : rank[b.status])
        || String(a.supplier).localeCompare(String(b.supplier))
        || String(a.reference).localeCompare(String(b.reference));
    });

    const counts = {};
    Object.keys(LABELS).forEach(function (status) { counts[status] = 0; });
    findings.forEach(function (finding) { counts[finding.status] = (counts[finding.status] || 0) + 1; });

    const currencies = Array.from(new Set(statement.concat(ledger).map(function (record) {
      return record.currency;
    }).filter(Boolean))).sort();

    return {
      findings: findings,
      summary: {
        statementRows: statement.length,
        ledgerRows: ledger.length,
        findingCount: findings.length,
        counts: counts,
        currencies: currencies,
        statementCurrencies: Array.from(new Set(statement.map(function (record) { return record.currency; }).filter(Boolean))).sort(),
        ledgerCurrencies: Array.from(new Set(ledger.map(function (record) { return record.currency; }).filter(Boolean))).sort()
      },
      balanceBridge: {
        statement: computeBalanceBridge(statement, data.statementBalance, statementSign, "statement"),
        ledger: computeBalanceBridge(ledger, data.ledgerBalance, ledgerSign, "ledger")
      }
    };
  }

  function csvEscape(value) {
    const text = Array.isArray(value) ? value.join("; ") : (value == null ? "" : String(value));
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function toCSV(findings) {
    const columns = [
      "status", "label", "supplier", "reference",
      "statement_reference", "ledger_reference",
      "statement_type", "ledger_type", "currency",
      "statement_amount_normalized", "ledger_amount_normalized",
      "statement_amount_raw", "ledger_amount_raw",
      "difference_statement_minus_ledger",
      "statement_date", "ledger_date",
      "statement_source_rows", "ledger_source_rows",
      "issue_codes", "details"
    ];
    const rows = (findings || []).map(function (finding) {
      return [
        finding.status, finding.label, finding.supplier, finding.reference,
        finding.statementReference, finding.ledgerReference,
        finding.statementType, finding.ledgerType, finding.currency,
        finding.statementAmount, finding.ledgerAmount,
        finding.statementAmountRaw, finding.ledgerAmountRaw,
        finding.difference, finding.statementDate, finding.ledgerDate,
        finding.statementRows, finding.ledgerRows,
        finding.issueCodes, finding.details
      ];
    });
    return [columns].concat(rows).map(function (row) {
      return row.map(csvEscape).join(",");
    }).join("\r\n") + "\r\n";
  }

  return {
    parseCSV: parseCSV,
    parseAmount: parseAmount,
    normalizeDate: normalizeDate,
    analyze: analyze,
    toCSV: toCSV,
    labels: LABELS
  };
});