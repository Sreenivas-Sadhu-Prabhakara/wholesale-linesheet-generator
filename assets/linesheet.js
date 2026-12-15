/* Wholesale linesheet generator — pure logic, no DOM, no network.
   Money is held as integer minor units (paise / centavos) in BigInt, so a 7.5% break
   on ₹1,249.00 is an exact division with an explicit rounding rule, never a binary float.
   Works as a browser global (window.LS) and as a CommonJS module for `node --test`. */
(function (root) {
  "use strict";

  var CUR = {
    INR: { sym: "₹", code: "INR", locale: "en-IN", exp: 2, minorName: "paise" },
    PHP: { sym: "₱", code: "PHP", locale: "en-PH", exp: 2, minorName: "centavos" }
  };

  var ROW_FIELDS = ["sku", "name", "category", "colours", "sizes", "hs",
    "wholesale", "msrp", "moq", "lead", "note", "img"];

  var CSV_COLS = ["sku", "name", "category", "colours", "sizes", "hs",
    "wholesale", "msrp", "moq", "lead", "note"];

  var HEADER_FIELDS = ["brand", "collection", "currency", "validUntil", "contact",
    "terms", "shipFrom", "intro", "layout", "cols"];

  var UNGROUPED = "Uncategorised";

  function str(v) { return v == null ? "" : String(v); }
  function trim(v) { return str(v).trim(); }

  /* ---------- exact decimal money ---------- */

  // "1,249.50" -> 124950n (exp 2). Blank, negative, non-numeric or too many decimals -> null.
  // Over-precise input is refused rather than rounded: a price is a quoted figure, not an estimate.
  function parseMoney(text, exp) {
    if (exp == null) exp = 2;
    var t = trim(text).replace(/[, \s₹₱]/g, "").replace(/−/g, "-");
    if (t === "") return null;
    var m = /^(\d*)(?:\.(\d*))?$/.exec(t);
    if (!m || (m[1] === "" && !m[2])) return null;
    var frac = m[2] || "";
    if (frac.length > exp) return null;
    while (frac.length < exp) frac += "0";
    return BigInt(m[1] || "0") * pow10(exp) + BigInt(frac || "0");
  }

  function pow10(n) {
    var p = 1n;
    for (var i = 0; i < n; i++) p *= 10n;
    return p;
  }

  // 124950n -> "1249.50" (plain, ungrouped — formatting for display is money()).
  function decStr(minor, exp) {
    if (exp == null) exp = 2;
    if (typeof minor !== "bigint") return "";
    var neg = minor < 0n;
    var a = neg ? -minor : minor;
    var p = pow10(exp);
    var whole = (a / p).toString();
    if (exp === 0) return (neg ? "-" : "") + whole;
    var frac = (a % p).toString();
    while (frac.length < exp) frac = "0" + frac;
    return (neg ? "-" : "") + whole + "." + frac;
  }

  // Group the integer part the way the market writes it: India groups the last three
  // digits then in twos (1,24,950), the Philippines in threes (124,950). Grouping is done
  // on the digit string, so the amount is never converted to a float to be displayed.
  function groupInt(s, locale) {
    var t = str(s);
    if (locale === "en-IN" && t.length > 3) {
      var head = t.slice(0, -3), tail = t.slice(-3), parts = [];
      while (head.length > 2) { parts.unshift(head.slice(-2)); head = head.slice(0, -2); }
      if (head) parts.unshift(head);
      return parts.join(",") + "," + tail;
    }
    return t.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  // 124950n -> "₹1,249.50". Not an amount -> an em dash, so a gap reads as a gap.
  function money(minor, cur) {
    var c = CUR[cur] || CUR.INR;
    if (typeof minor !== "bigint") return "—";
    var d = decStr(minor < 0n ? -minor : minor, c.exp).split(".");
    return (minor < 0n ? "-" : "") + c.sym + groupInt(d[0], c.locale) + (d[1] ? "." + d[1] : "");
  }

  // Round half away from zero. Half-up on the minor unit is what a price list does:
  // the quoted break price is what the buyer pays, so it must be a whole paisa/centavo.
  function divRound(n, d) {
    var neg = (n < 0n) !== (d < 0n);
    var a = n < 0n ? -n : n, b = d < 0n ? -d : d;
    if (b === 0n) return 0n;
    var q = (2n * a + b) / (2n * b);
    return neg ? -q : q;
  }

  /* ---------- percentages as basis points ---------- */

  // "7.5" -> 750 bps. Blank -> 0. Negative, >100% or more than 2 decimals -> null.
  function parsePct(text) {
    var t = trim(text).replace(/%/g, "").replace(/−/g, "-");
    if (t === "") return 0;
    var m = /^(\d*)(?:\.(\d*))?$/.exec(t);
    if (!m || (m[1] === "" && !m[2])) return null;
    var frac = (m[2] || "").slice(0, 3);
    if ((m[2] || "").length > 2) return null;
    while (frac.length < 2) frac += "0";
    var bps = Number(m[1] || "0") * 100 + Number(frac);
    return bps > 10000 ? null : bps;
  }

  function pctStr(bps) {
    if (bps == null) return "";
    var whole = Math.trunc(bps / 100), frac = Math.abs(bps % 100);
    if (frac === 0) return String(whole);
    var f = frac < 10 ? "0" + frac : String(frac);
    return whole + "." + f.replace(/0$/, "");
  }

  // price less a discount of `bps` basis points, exact then rounded to the minor unit.
  function applyOffBps(minor, bps) {
    if (typeof minor !== "bigint" || !bps) return minor;
    return divRound(minor * BigInt(10000 - bps), 10000n);
  }

  /* ---------- quantity breaks ---------- */

  // Normalise the break table: whole positive quantities, each with a discount in bps.
  // Always starts at qty 1 with no discount (the list price), duplicates keep the deeper
  // discount, and a shallower discount at a higher quantity is dropped — a break table
  // that gets *worse* as you buy more is a data-entry slip, not a price.
  function normTiers(list) {
    var seen = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (t) {
      var q = Number(t && t.minQty);
      var bps = t && t.offBps;
      if (!Number.isInteger(q) || q < 1) return;
      if (!Number.isInteger(bps) || bps < 0 || bps > 10000) return;
      if (seen[q] != null) { out[seen[q]].offBps = Math.max(out[seen[q]].offBps, bps); return; }
      seen[q] = out.length;
      out.push({ minQty: q, offBps: bps });
    });
    out.sort(function (a, b) { return a.minQty - b.minQty; });
    if (!out.length || out[0].minQty !== 1) out.unshift({ minQty: 1, offBps: 0 });
    var best = -1;
    return out.filter(function (t) {
      if (t.offBps <= best) return t.minQty === 1 && best < 0;
      best = t.offBps;
      return true;
    });
  }

  // The break that applies at `qty` — the deepest one whose minimum it reaches.
  function tierFor(tiers, qty) {
    var t = normTiers(tiers), hit = t[0];
    for (var i = 0; i < t.length; i++) if (qty >= t[i].minQty) hit = t[i];
    return hit;
  }

  // The per-unit price at every break, for the printed price-break columns.
  function tierPrices(wholesale, tiers) {
    return normTiers(tiers).map(function (t) {
      return {
        minQty: t.minQty,
        offBps: t.offBps,
        unit: typeof wholesale === "bigint" ? applyOffBps(wholesale, t.offBps) : null
      };
    });
  }

  function lineTotal(unit, qty) {
    if (typeof unit !== "bigint" || !Number.isFinite(qty) || qty <= 0) return 0n;
    return unit * BigInt(Math.trunc(qty));
  }

  /* ---------- retail margin ---------- */

  // The retailer's margin on the recommended retail price: (msrp - wholesale) / msrp.
  // That is the number a buyer checks first; null when either side is missing or msrp is 0.
  function marginBps(wholesale, msrp) {
    if (typeof wholesale !== "bigint" || typeof msrp !== "bigint" || msrp <= 0n) return null;
    return Number(divRound((msrp - wholesale) * 10000n, msrp));
  }

  // Markup as a multiple of wholesale, to 2 decimals: 2.00 is "keystone".
  function markupStr(wholesale, msrp) {
    if (typeof wholesale !== "bigint" || typeof msrp !== "bigint" || wholesale <= 0n) return "";
    var x = divRound(msrp * 100n, wholesale);
    return decStr(x, 2) + "×";
  }

  /* ---------- rows ---------- */

  function emptyRow() {
    var r = {};
    ROW_FIELDS.forEach(function (f) { r[f] = ""; });
    return r;
  }

  // One row, priced. Pure: takes the row's text fields and the break table, returns figures.
  function evalRow(row, tiers, exp) {
    var r = row || {};
    var wholesale = parseMoney(r.wholesale, exp);
    var msrp = parseMoney(r.msrp, exp);
    var moqRaw = trim(r.moq);
    var moq = /^\d+$/.test(moqRaw) ? parseInt(moqRaw, 10) : null;
    var breaks = tierPrices(wholesale, tiers);
    var atMoq = moq && moq > 0 ? tierFor(tiers, moq) : null;
    return {
      sku: trim(r.sku),
      name: trim(r.name),
      category: trim(r.category) || UNGROUPED,
      wholesale: wholesale,
      msrp: msrp,
      moq: moq,
      moqBad: moqRaw !== "" && (moq === null || moq < 1),
      wholesaleBad: trim(r.wholesale) !== "" && wholesale === null,
      msrpBad: trim(r.msrp) !== "" && msrp === null,
      marginBps: marginBps(wholesale, msrp),
      markup: markupStr(wholesale, msrp),
      breaks: breaks,
      // What the buyer actually pays per unit if they order exactly the MOQ.
      moqUnit: atMoq && typeof wholesale === "bigint" ? applyOffBps(wholesale, atMoq.offBps) : null,
      moqTotal: atMoq && typeof wholesale === "bigint"
        ? lineTotal(applyOffBps(wholesale, atMoq.offBps), moq) : null
    };
  }

  /* ---------- grouping ---------- */

  // Group rows for the sheet by a field, keeping first-appearance order of the groups and
  // the original order of rows inside each — predictable for someone reordering by hand.
  // Blank values collect into one "Uncategorised" group, placed last.
  function groupRows(rows, key) {
    var k = key || "category";
    var index = {}, out = [];
    (Array.isArray(rows) ? rows : []).forEach(function (r, i) {
      var label = trim(r && r[k]) || UNGROUPED;
      if (index[label] == null) { index[label] = out.length; out.push({ key: label, rows: [] }); }
      out[index[label]].rows.push({ row: r, i: i });
    });
    var plain = out.filter(function (g) { return g.key !== UNGROUPED; });
    var rest = out.filter(function (g) { return g.key === UNGROUPED; });
    return plain.concat(rest);
  }

  // Per-group figures printed under the group heading: styles, and the wholesale price span.
  function groupSummary(group, exp) {
    var rows = (group && group.rows) || [];
    var lo = null, hi = null, priced = 0;
    rows.forEach(function (e) {
      var w = parseMoney(e.row && e.row.wholesale, exp);
      if (w === null) return;
      priced++;
      if (lo === null || w < lo) lo = w;
      if (hi === null || w > hi) hi = w;
    });
    return { styles: rows.length, priced: priced, low: lo, high: hi };
  }

  /* ---------- checks ---------- */

  // What gets a linesheet bounced by a buyer, or quietly loses the order.
  function check(sheet) {
    var s = sheet || {};
    var rows = Array.isArray(s.rows) ? s.rows : [];
    var exp = expOf(s.currency);
    var issues = [];
    function add(level, text) { issues.push({ level: level, text: text }); }

    if (!trim(s.brand)) add("error", "No brand or workshop name in the header.");
    if (!trim(s.contact)) add("warn", "No contact line — a buyer cannot reply to a sheet without one.");
    if (!trim(s.validUntil)) add("warn", "No “prices valid until” date; wholesale prices are normally time-boxed.");

    var filled = [];
    rows.forEach(function (r, i) { if (trim(r.sku) || trim(r.name)) filled.push({ row: r, i: i }); });
    if (!filled.length) add("error", "No products yet — add a row or import a CSV.");

    var seen = {};
    filled.forEach(function (entry) {
      var r = entry.row;
      var who = trim(r.sku) || trim(r.name) || "Row " + (entry.i + 1);
      var e = evalRow(r, s.tiers, exp);
      if (!trim(r.sku)) add("error", "“" + trim(r.name) + "” has no SKU; buyers order by SKU.");
      else {
        var k = trim(r.sku).toUpperCase();
        if (seen[k]) add("error", "SKU " + trim(r.sku) + " is used by more than one product.");
        seen[k] = true;
      }
      if (!trim(r.name)) add("warn", who + " has no product name.");
      if (e.wholesaleBad) add("error", who + ": wholesale price is not a plain amount.");
      else if (e.wholesale === null) add("error", who + " has no wholesale price.");
      else if (e.wholesale === 0n) add("warn", who + " is priced at zero.");
      if (e.msrpBad) add("error", who + ": MSRP is not a plain amount.");
      else if (e.msrp !== null && e.wholesale !== null && e.msrp <= e.wholesale) {
        add("error", who + ": MSRP is not above the wholesale price, so the retailer has no margin.");
      }
      if (e.moqBad) add("error", who + ": MOQ must be a whole number of units.");
      else if (e.moq === null) add("warn", who + " has no MOQ.");
      if (!trim(r.lead)) add("warn", who + " has no lead time.");
      var hs = trim(r.hs).replace(/[\s.]/g, "");
      if (hs && !/^\d{6,10}$/.test(hs)) {
        add("warn", who + ": HSN/HS code “" + trim(r.hs) + "” is not 6–10 digits.");
      }
      if (!trim(r.img)) add("warn", who + " has no photo; a linesheet without photos rarely gets read.");
    });

    if (!issues.length) add("ok", "Ready to send: every product has a SKU, a price, an MOQ and a photo.");
    return issues;
  }

  function worstLevel(issues) {
    var l = (issues || []).map(function (i) { return i.level; });
    if (l.indexOf("error") >= 0) return "error";
    if (l.indexOf("warn") >= 0) return "warn";
    return "ok";
  }

  /* ---------- CSV ---------- */

  // A leading =, +, - or @ makes a spreadsheet treat the cell as a formula, so prefix a quote.
  function csvCell(v) {
    var t = str(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  function toCSV(rows) {
    var out = [CSV_COLS.join(",")];
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      out.push(CSV_COLS.map(function (c) { return csvCell(r && r[c]); }).join(","));
    });
    return out.join("\r\n") + "\r\n";
  }

  // RFC4180-ish: quoted fields, doubled quotes, CRLF or LF, no embedded-newline surprises.
  function splitCSV(text) {
    var rows = [], field = "", row = [], q = false, t = str(text);
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) {
        if (c === '"') { if (t[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && t[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += c;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return trim(c) !== ""; }); });
  }

  // Import a spreadsheet export. A recognised header row maps columns by name (any order,
  // extra columns ignored); without one, columns are taken in CSV_COLS order.
  function parseCSV(text) {
    var rows = splitCSV(text);
    if (!rows.length) return [];
    var head = rows[0].map(function (c) { return trim(c).toLowerCase().replace(/[^a-z]/g, ""); });
    var alias = {
      sku: "sku", style: "sku", stylecode: "sku", code: "sku", itemcode: "sku",
      name: "name", product: "name", productname: "name", description: "name", item: "name",
      category: "category", collection: "category", group: "category", range: "category",
      colours: "colours", colors: "colours", colour: "colours", color: "colours",
      sizes: "sizes", size: "sizes",
      hs: "hs", hsn: "hs", hscode: "hs", hsncode: "hs", hsnsac: "hs",
      wholesale: "wholesale", wholesaleprice: "wholesale", price: "wholesale", cost: "wholesale",
      msrp: "msrp", rrp: "msrp", mrp: "msrp", retail: "msrp", retailprice: "msrp",
      moq: "moq", minorder: "moq", minimum: "moq", minimumorder: "moq", minqty: "moq",
      lead: "lead", leadtime: "lead", delivery: "lead",
      note: "note", notes: "note", remarks: "note", material: "note"
    };
    var map = head.map(function (h) { return alias[h] || null; });
    var hasHeader = map.filter(Boolean).length >= 2;
    var body = hasHeader ? rows.slice(1) : rows;
    var order = hasHeader ? map : CSV_COLS.slice();
    return body.map(function (r) {
      var out = emptyRow();
      for (var i = 0; i < r.length; i++) {
        var f = order[i];
        if (f && ROW_FIELDS.indexOf(f) >= 0 && f !== "img") out[f] = trim(r[i]);
      }
      return out;
    }).filter(function (r) {
      return CSV_COLS.some(function (c) { return r[c] !== ""; });
    });
  }

  /* ---------- sheet ---------- */

  function expOf(cur) { return (CUR[cur] || CUR.INR).exp; }

  function emptySheet() {
    return {
      brand: "", collection: "", currency: "INR", validUntil: "", contact: "",
      terms: "", shipFrom: "", intro: "", layout: "linesheet", cols: 2,
      tiers: [{ minQty: 1, offBps: 0 }],
      rows: [emptyRow()]
    };
  }

  // Accept a saved file or an older one without crashing the page: unknown fields are
  // dropped, missing ones filled, and the row cap keeps a stray file from freezing print.
  function normalizeSheet(o) {
    var s = emptySheet();
    var src = o && typeof o === "object" ? o : {};
    HEADER_FIELDS.forEach(function (f) {
      if (f === "cols") return;
      if (src[f] != null) s[f] = str(src[f]);
    });
    if (!CUR[s.currency]) s.currency = "INR";
    if (["linesheet", "lookbook"].indexOf(s.layout) < 0) s.layout = "linesheet";
    s.cols = [2, 3].indexOf(Number(src.cols)) >= 0 ? Number(src.cols) : 2;
    s.tiers = normTiers(src.tiers);
    s.rows = (Array.isArray(src.rows) ? src.rows : []).slice(0, 500).map(function (r) {
      var out = emptyRow();
      ROW_FIELDS.forEach(function (f) { if (r && r[f] != null) out[f] = str(r[f]); });
      if (!/^data:image\//.test(out.img)) out.img = "";
      return out;
    });
    if (!s.rows.length) s.rows = [emptyRow()];
    return s;
  }

  var api = {
    CUR: CUR, ROW_FIELDS: ROW_FIELDS, CSV_COLS: CSV_COLS, HEADER_FIELDS: HEADER_FIELDS,
    UNGROUPED: UNGROUPED,
    parseMoney: parseMoney, decStr: decStr, divRound: divRound, pow10: pow10,
    groupInt: groupInt, money: money,
    parsePct: parsePct, pctStr: pctStr, applyOffBps: applyOffBps,
    normTiers: normTiers, tierFor: tierFor, tierPrices: tierPrices, lineTotal: lineTotal,
    marginBps: marginBps, markupStr: markupStr,
    emptyRow: emptyRow, evalRow: evalRow, groupRows: groupRows, groupSummary: groupSummary,
    check: check, worstLevel: worstLevel,
    csvCell: csvCell, toCSV: toCSV, splitCSV: splitCSV, parseCSV: parseCSV,
    expOf: expOf, emptySheet: emptySheet, normalizeSheet: normalizeSheet
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LS = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
