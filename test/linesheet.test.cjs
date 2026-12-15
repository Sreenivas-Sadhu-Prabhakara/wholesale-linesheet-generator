"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../assets/linesheet.js");

const row = (o) => Object.assign(L.emptyRow(), o);

/* ---------- money ---------- */

test("parseMoney reads exact decimals and refuses anything it would have to round", () => {
  assert.equal(L.parseMoney("1249.50"), 124950n);
  assert.equal(L.parseMoney("1,249.5"), 124950n);          // grouped, one decimal
  assert.equal(L.parseMoney(" ₹1,249 "), 124900n);     // symbol and spaces
  assert.equal(L.parseMoney("₱980.00"), 98000n);
  assert.equal(L.parseMoney(".5"), 50n);
  assert.equal(L.parseMoney("0"), 0n);
  assert.equal(L.parseMoney("1249.555"), null);             // 3 decimals: refuse, don't round
  assert.equal(L.parseMoney("-5"), null);                   // a price is not negative
  assert.equal(L.parseMoney("1e3"), null);
  assert.equal(L.parseMoney("abc"), null);
  assert.equal(L.parseMoney(""), null);
  assert.equal(L.parseMoney("."), null);
  assert.equal(L.parseMoney(null), null);
});

test("decStr renders minor units back exactly, padding the fraction", () => {
  assert.equal(L.decStr(124950n, 2), "1249.50");
  assert.equal(L.decStr(50n, 2), "0.50");
  assert.equal(L.decStr(5n, 2), "0.05");
  assert.equal(L.decStr(0n, 2), "0.00");
  assert.equal(L.decStr(1250n, 0), "1250");
  assert.equal(L.decStr(-5n, 2), "-0.05");
});

test("a round trip through parseMoney and decStr changes nothing", () => {
  ["0.01", "9.99", "1249.50", "100000.00", "7.05"].forEach((s) => {
    assert.equal(L.decStr(L.parseMoney(s), 2), s);
  });
});

test("divRound rounds half away from zero", () => {
  assert.equal(L.divRound(5n, 2n), 3n);      // 2.5 -> 3
  assert.equal(L.divRound(7n, 2n), 4n);      // 3.5 -> 4
  assert.equal(L.divRound(4n, 2n), 2n);
  assert.equal(L.divRound(1n, 3n), 0n);
  assert.equal(L.divRound(-5n, 2n), -3n);
  assert.equal(L.divRound(5n, 0n), 0n);      // no divide-by-zero crash
});

/* ---------- percentages ---------- */

test("parsePct reads percentages as basis points, blank as zero", () => {
  assert.equal(L.parsePct("7.5"), 750);
  assert.equal(L.parsePct("12.25"), 1225);
  assert.equal(L.parsePct("5"), 500);
  assert.equal(L.parsePct("0.5"), 50);
  assert.equal(L.parsePct("100"), 10000);
  assert.equal(L.parsePct("15%"), 1500);
  assert.equal(L.parsePct(""), 0);
  assert.equal(L.parsePct("100.01"), null);  // over 100% off
  assert.equal(L.parsePct("7.555"), null);   // finer than a basis point
  assert.equal(L.parsePct("-5"), null);
  assert.equal(L.parsePct("abc"), null);
});

test("pctStr is the inverse for display, without trailing zeros", () => {
  assert.equal(L.pctStr(750), "7.5");
  assert.equal(L.pctStr(1225), "12.25");
  assert.equal(L.pctStr(500), "5");
  assert.equal(L.pctStr(50), "0.5");
  assert.equal(L.pctStr(1205), "12.05");
  assert.equal(L.pctStr(0), "0");
});

test("applyOffBps discounts exactly and rounds to the whole minor unit", () => {
  assert.equal(L.applyOffBps(124950n, 750), 115579n);  // 1155.7875 -> 1155.79
  assert.equal(L.applyOffBps(100000n, 1000), 90000n);
  assert.equal(L.applyOffBps(99n, 500), 94n);          // 0.9405 -> 0.94
  assert.equal(L.applyOffBps(101n, 500), 96n);         // 0.9595 -> 0.96
  assert.equal(L.applyOffBps(124950n, 0), 124950n);
  assert.equal(L.applyOffBps(124950n, 10000), 0n);
  assert.equal(L.applyOffBps(null, 500), null);
});

test("a discounted price never drifts: 1/3 off three times is still exact integer arithmetic", () => {
  // 10.00 less 33.33% = 6.667 -> 6.67 exactly, not 6.669999999999999
  assert.equal(L.applyOffBps(1000n, 3333), 667n);
  assert.equal(L.decStr(L.applyOffBps(1000n, 3333), 2), "6.67");
});

/* ---------- quantity breaks ---------- */

test("normTiers always starts at one unit with the list price", () => {
  assert.deepEqual(L.normTiers([]), [{ minQty: 1, offBps: 0 }]);
  assert.deepEqual(L.normTiers(null), [{ minQty: 1, offBps: 0 }]);
  assert.deepEqual(L.normTiers([{ minQty: 12, offBps: 500 }]), [
    { minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }
  ]);
});

test("normTiers sorts, drops junk, and refuses a break that gets worse as you buy more", () => {
  assert.deepEqual(
    L.normTiers([
      { minQty: 48, offBps: 1000 },
      { minQty: 12, offBps: 500 },
      { minQty: 1, offBps: 0 },
      { minQty: 0, offBps: 200 },        // qty must be at least 1
      { minQty: 2.5, offBps: 200 },      // whole units only
      { minQty: 96, offBps: 800 },       // shallower than the 48 break: data slip
      { minQty: 120, offBps: 20000 }     // over 100% off
    ]),
    [{ minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }, { minQty: 48, offBps: 1000 }]
  );
});

test("normTiers keeps the deeper discount when a quantity is entered twice", () => {
  assert.deepEqual(
    L.normTiers([{ minQty: 24, offBps: 300 }, { minQty: 24, offBps: 900 }]),
    [{ minQty: 1, offBps: 0 }, { minQty: 24, offBps: 900 }]
  );
});

test("tierFor picks the deepest break the quantity reaches", () => {
  const t = [{ minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }, { minQty: 48, offBps: 1000 }];
  assert.deepEqual(L.tierFor(t, 1), { minQty: 1, offBps: 0 });
  assert.deepEqual(L.tierFor(t, 11), { minQty: 1, offBps: 0 });
  assert.deepEqual(L.tierFor(t, 12), { minQty: 12, offBps: 500 });   // inclusive at the break
  assert.deepEqual(L.tierFor(t, 47), { minQty: 12, offBps: 500 });
  assert.deepEqual(L.tierFor(t, 480), { minQty: 48, offBps: 1000 });
  assert.deepEqual(L.tierFor(t, 0), { minQty: 1, offBps: 0 });        // below the table
});

test("tierPrices gives the per-unit price at every break", () => {
  const p = L.tierPrices(124950n, [{ minQty: 12, offBps: 500 }, { minQty: 48, offBps: 1250 }]);
  assert.deepEqual(p.map((x) => [x.minQty, x.unit]), [
    [1, 124950n], [12, 118703n], [48, 109331n]   // 1187.025 -> 1187.03, 1093.3125 -> 1093.31
  ]);
  assert.equal(L.tierPrices(null, [])[0].unit, null);
});

test("lineTotal multiplies in minor units and ignores nonsense quantities", () => {
  assert.equal(L.lineTotal(118703n, 12), 1424436n);
  assert.equal(L.lineTotal(118703n, 0), 0n);
  assert.equal(L.lineTotal(118703n, -3), 0n);
  assert.equal(L.lineTotal(null, 12), 0n);
});

/* ---------- retail margin ---------- */

test("marginBps is the retailer's margin on MSRP, and keystone reads as 2.00x", () => {
  assert.equal(L.marginBps(50000n, 100000n), 5000);         // 50%
  assert.equal(L.markupStr(50000n, 100000n), "2.00×");
  assert.equal(L.marginBps(124950n, 299900n), 5834);        // 58.34% (58.3361 rounded)
  assert.equal(L.markupStr(124950n, 299900n), "2.40×");
  assert.equal(L.marginBps(100000n, 100000n), 0);
  assert.equal(L.marginBps(100000n, 0n), null);
  assert.equal(L.marginBps(100000n, null), null);
  assert.equal(L.markupStr(0n, 100000n), "");
});

/* ---------- rows ---------- */

test("evalRow prices one product, including what the MOQ actually costs", () => {
  const tiers = [{ minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }];
  const e = L.evalRow(row({
    sku: " WLS-01 ", name: "Kantha throw", category: "Throws",
    wholesale: "1,249.50", msrp: "2999", moq: "12", lead: "21 days"
  }), tiers);
  assert.equal(e.sku, "WLS-01");
  assert.equal(e.category, "Throws");
  assert.equal(e.wholesale, 124950n);
  assert.equal(e.msrp, 299900n);
  assert.equal(e.moq, 12);
  assert.equal(e.moqUnit, 118703n);                 // the 12+ break applies at the MOQ
  assert.equal(e.moqTotal, 1424436n);
  assert.equal(e.marginBps, 5834);
  assert.equal(e.breaks.length, 2);
  assert.equal(e.moqBad, false);
  assert.equal(e.wholesaleBad, false);
});

test("evalRow flags unusable figures instead of guessing", () => {
  const e = L.evalRow(row({ sku: "X", wholesale: "ask", msrp: "1.234", moq: "a dozen" }));
  assert.equal(e.wholesale, null);
  assert.equal(e.wholesaleBad, true);
  assert.equal(e.msrpBad, true);
  assert.equal(e.moq, null);
  assert.equal(e.moqBad, true);
  assert.equal(e.moqUnit, null);
});

test("evalRow files a product with no category under Uncategorised", () => {
  assert.equal(L.evalRow(row({ sku: "X", wholesale: "10" })).category, L.UNGROUPED);
  assert.equal(L.evalRow(row({ sku: "X", category: "   " })).category, L.UNGROUPED);
});

/* ---------- grouping ---------- */

test("groupRows keeps first-appearance order of groups and the row order inside them", () => {
  const rows = [
    row({ sku: "A", category: "Throws" }),
    row({ sku: "B", category: "Cushions" }),
    row({ sku: "C", category: "Throws" }),
    row({ sku: "D", category: "" })
  ];
  const g = L.groupRows(rows, "category");
  assert.deepEqual(g.map((x) => x.key), ["Throws", "Cushions", L.UNGROUPED]);
  assert.deepEqual(g[0].rows.map((e) => e.row.sku), ["A", "C"]);
  assert.deepEqual(g[0].rows.map((e) => e.i), [0, 2]);   // original indexes survive
  assert.deepEqual(g[2].rows.map((e) => e.row.sku), ["D"]);
});

test("groupRows puts Uncategorised last even when it came first", () => {
  const g = L.groupRows([row({ sku: "A" }), row({ sku: "B", category: "Throws" })], "category");
  assert.deepEqual(g.map((x) => x.key), ["Throws", L.UNGROUPED]);
});

test("groupRows can group by any field and copes with no rows", () => {
  const g = L.groupRows([row({ sku: "A", sizes: "S-M-L" }), row({ sku: "B", sizes: "S-M-L" })], "sizes");
  assert.deepEqual(g.map((x) => x.key), ["S-M-L"]);
  assert.deepEqual(L.groupRows(null, "category"), []);
  assert.deepEqual(L.groupRows([], "category"), []);
});

test("groupSummary spans only the rows that carry a price", () => {
  const g = L.groupRows([
    row({ sku: "A", category: "T", wholesale: "1249.50" }),
    row({ sku: "B", category: "T", wholesale: "980" }),
    row({ sku: "C", category: "T", wholesale: "" })
  ], "category")[0];
  const s = L.groupSummary(g, 2);
  assert.deepEqual(s, { styles: 3, priced: 2, low: 98000n, high: 124950n });
  assert.deepEqual(L.groupSummary({ rows: [] }, 2), { styles: 0, priced: 0, low: null, high: null });
});

/* ---------- checks ---------- */

const sheetWith = (rows, extra) => Object.assign(L.emptySheet(), {
  brand: "Nilaya Crafts", contact: "orders@example.com", validUntil: "2026-03-31", rows: rows
}, extra || {});

const goodRow = (o) => row(Object.assign({
  sku: "WLS-01", name: "Kantha throw", category: "Throws",
  wholesale: "1249.50", msrp: "2999", moq: "12", lead: "21 days", img: "data:image/png;base64,AA"
}, o));

test("check passes a complete sheet", () => {
  const issues = L.check(sheetWith([goodRow()]));
  assert.equal(L.worstLevel(issues), "ok");
  assert.match(issues[0].text, /Ready to send/);
});

test("check catches duplicate SKUs regardless of case", () => {
  const issues = L.check(sheetWith([goodRow(), goodRow({ sku: "wls-01" })]));
  assert.ok(issues.some((i) => i.level === "error" && /used by more than one/.test(i.text)));
});

test("check refuses an MSRP that leaves the retailer no margin", () => {
  const issues = L.check(sheetWith([goodRow({ msrp: "1249.50" })]));
  assert.ok(issues.some((i) => i.level === "error" && /no margin/.test(i.text)));
  assert.equal(L.worstLevel(issues), "error");
});

test("check wants a SKU, a price and an MOQ, and only warns about the soft things", () => {
  const issues = L.check(sheetWith([goodRow({ sku: "", wholesale: "", moq: "", lead: "", img: "" })]));
  const errs = issues.filter((i) => i.level === "error").map((i) => i.text).join(" | ");
  assert.match(errs, /no SKU/);
  assert.match(errs, /no wholesale price/);
  const warns = issues.filter((i) => i.level === "warn").map((i) => i.text).join(" | ");
  assert.match(warns, /lead time/);
  assert.match(warns, /photo/);
  assert.ok(issues.some((i) => i.level === "error" && /MOQ/.test(i.text)) === false); // blank MOQ is a warning
  assert.ok(issues.some((i) => i.level === "warn" && /has no MOQ/.test(i.text)));
});

test("check validates the HS code as 6-10 digits but does not invent one", () => {
  assert.ok(L.check(sheetWith([goodRow({ hs: "6304.92" })])).every((i) => i.level === "ok" || !/HS/.test(i.text)));
  assert.ok(L.check(sheetWith([goodRow({ hs: "63" })])).some((i) => /HSN\/HS code/.test(i.text)));
  assert.ok(L.check(sheetWith([goodRow({ hs: "abc123" })])).some((i) => /HSN\/HS code/.test(i.text)));
});

test("check names the header gaps and an empty sheet", () => {
  const issues = L.check(Object.assign(L.emptySheet(), { rows: [L.emptyRow()] }));
  const errs = issues.filter((i) => i.level === "error").map((i) => i.text).join(" | ");
  assert.match(errs, /brand or workshop name/);
  assert.match(errs, /No products yet/);
});

/* ---------- CSV ---------- */

test("parseCSV maps a spreadsheet header row by name, in any order", () => {
  const rows = L.parseCSV(
    "Style Code,Product Name,Collection,Wholesale Price,MRP,Min Order,Lead Time,HSN Code\r\n" +
    "WLS-01,Kantha throw,Throws,1249.50,2999,12,21 days,63049290\r\n" +
    "WLS-02,Block cushion,Cushions,480,1190,24,21 days,63049290\r\n"
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].sku, "WLS-01");
  assert.equal(rows[0].category, "Throws");
  assert.equal(rows[0].wholesale, "1249.50");
  assert.equal(rows[0].msrp, "2999");
  assert.equal(rows[0].moq, "12");
  assert.equal(rows[0].hs, "63049290");
  assert.equal(rows[1].name, "Block cushion");
});

test("parseCSV falls back to fixed column order when there is no header", () => {
  const rows = L.parseCSV("WLS-01,Kantha throw,Throws,Indigo,180x240,63049290,1249.50,2999,12,21 days,Hand quilted");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sku, "WLS-01");
  assert.equal(rows[0].colours, "Indigo");
  assert.equal(rows[0].sizes, "180x240");
  assert.equal(rows[0].note, "Hand quilted");
});

test("parseCSV handles quotes, commas inside fields, CRLF and blank lines", () => {
  const rows = L.parseCSV('sku,name,wholesale\r\n"WLS-03","Throw, large",1249.50\r\n\r\n"WLS-04","He said ""hi""",980\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Throw, large");
  assert.equal(rows[1].name, 'He said "hi"');
});

test("parseCSV never imports an image and drops rows that are entirely empty", () => {
  const rows = L.parseCSV("sku,name,img\nWLS-05,Napkin,data:image/png;base64,AAA\n,,\n");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].img, "");
  assert.equal(rows[0].sku, "WLS-05");
});

test("csvCell quotes the dangerous characters and defuses spreadsheet formulas", () => {
  assert.equal(L.csvCell("plain"), "plain");
  assert.equal(L.csvCell("a,b"), '"a,b"');
  assert.equal(L.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(L.csvCell("=1+1"), "'=1+1");
  assert.equal(L.csvCell("-SUM(A1)"), "'-SUM(A1)");
  assert.equal(L.csvCell("@cmd"), "'@cmd");
});

test("a sheet exported to CSV and imported back keeps every text field", () => {
  const rows = [goodRow({ colours: "Indigo, Madder", sizes: "180×240", note: "Hand quilted" })];
  const back = L.parseCSV(L.toCSV(rows));
  assert.equal(back.length, 1);
  L.CSV_COLS.forEach((c) => assert.equal(back[0][c], rows[0][c], c));
});

/* ---------- sheet file ---------- */

test("normalizeSheet repairs a hand-edited or older file instead of crashing on it", () => {
  const s = L.normalizeSheet({
    brand: "Nilaya", currency: "XXX", layout: "poster", cols: 9,
    tiers: [{ minQty: 12, offBps: 500 }],
    rows: [{ sku: "A", wholesale: "10", img: "https://evil.example/x.png", bogus: 1 }],
    extra: "ignored"
  });
  assert.equal(s.currency, "INR");          // unknown currency falls back
  assert.equal(s.layout, "linesheet");
  assert.equal(s.cols, 2);
  assert.deepEqual(s.tiers, [{ minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }]);
  assert.equal(s.rows[0].img, "");          // only inline data: images survive a reload
  assert.equal(s.rows[0].bogus, undefined);
  assert.deepEqual(Object.keys(s.rows[0]).sort(), L.ROW_FIELDS.slice().sort());
});

test("normalizeSheet of junk still gives a usable empty sheet", () => {
  [null, 42, "x", [], {}].forEach((bad) => {
    const s = L.normalizeSheet(bad);
    assert.equal(s.rows.length, 1);
    assert.equal(s.currency, "INR");
    assert.deepEqual(s.tiers, [{ minQty: 1, offBps: 0 }]);
  });
});

test("normalizeSheet caps the row count so a stray file cannot freeze printing", () => {
  const many = Array.from({ length: 700 }, (_, i) => ({ sku: "S" + i }));
  assert.equal(L.normalizeSheet({ rows: many }).rows.length, 500);
});

test("every currency declares a minor unit, so money never has to be a float", () => {
  Object.keys(L.CUR).forEach((k) => {
    assert.equal(L.CUR[k].exp, 2);
    assert.equal(L.expOf(k), 2);
  });
  assert.equal(L.expOf("nope"), 2);
});

/* ---------- display ---------- */

test("groupInt writes lakhs the Indian way and thousands the Philippine way", () => {
  assert.equal(L.groupInt("124950", "en-IN"), "1,24,950");
  assert.equal(L.groupInt("124950", "en-PH"), "124,950");
  assert.equal(L.groupInt("1249", "en-IN"), "1,249");
  assert.equal(L.groupInt("10000000", "en-IN"), "1,00,00,000");   // one crore
  assert.equal(L.groupInt("10000000", "en-PH"), "10,000,000");
  assert.equal(L.groupInt("999", "en-IN"), "999");
  assert.equal(L.groupInt("0", "en-IN"), "0");
});

test("money formats straight from the integer minor units, never through a float", () => {
  assert.equal(L.money(124950n, "INR"), "₹1,249.50");
  assert.equal(L.money(12495000n, "INR"), "₹1,24,950.00");
  assert.equal(L.money(12495000n, "PHP"), "₱124,950.00");
  assert.equal(L.money(5n, "INR"), "₹0.05");
  assert.equal(L.money(0n, "INR"), "₹0.00");
  assert.equal(L.money(null, "INR"), "—");       // a gap reads as a gap
  assert.equal(L.money(124950n, "nope"), "₹1,249.50");
});
