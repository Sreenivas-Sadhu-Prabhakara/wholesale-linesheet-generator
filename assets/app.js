/* Wholesale linesheet generator — page wiring. All pricing and grouping lives in
   linesheet.js (pure, tested with `node --test`). This file only moves values between
   the form, local storage and the printed sheet. No network calls of any kind. */
(function () {
  "use strict";

  var L = window.LS;
  var KEY = "omsme-linesheet-v1";
  var MAXPX = 1000;        // long edge of a stored photo: enough for a 20mm print cell at 300dpi
  var MAXROWS = 500;

  var sheet = L.emptySheet();
  var groupBy = "category";

  /* ---------- tiny DOM helpers ---------- */

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function txt(s) { return document.createTextNode(s == null ? "" : String(s)); }
  function id(s) { return document.getElementById(s); }
  function on(node, ev, fn) { if (node) node.addEventListener(ev, fn); }

  var noteEl = id("saved-note");
  function note(msg) { if (noteEl) noteEl.textContent = msg; }

  function money(m) { return L.money(m, sheet.currency); }
  function exp() { return L.expOf(sheet.currency); }
  function sym() { return (L.CUR[sheet.currency] || L.CUR.INR).sym; }

  /* ---------- storage ---------- */

  // Quiet on success: #saved-note carries the last thing that happened, so it must not be
  // overwritten by a "saved" message on every keystroke. A failed save is worth shouting about.
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(sheet)); }
    catch (e) {
      note("This browser's storage is full — use “Save sheet file” to keep your work. Photos are the usual cause.");
    }
  }
  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function load() {
    try {
      var raw = stored();
      if (raw) sheet = L.normalizeSheet(JSON.parse(raw));
    } catch (e) { /* a corrupt entry must not stop the page loading */ }
  }
  function download(name, text, mime) {
    var url = URL.createObjectURL(new Blob([text], { type: mime }));
    var a = el("a", { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ---------- render: quantity breaks ---------- */

  function renderTiers() {
    var body = id("tier-body");
    body.replaceChildren();
    sheet.tiers.forEach(function (t, i) {
      var base = i === 0;
      var qty = el("input", {
        type: "text", inputmode: "numeric", value: String(t.minQty),
        "aria-label": "From quantity", maxlength: "6"
      });
      if (base) { qty.readOnly = true; qty.title = "The list price always starts at one unit."; }
      var off = el("input", {
        type: "text", inputmode: "decimal", value: L.pctStr(t.offBps),
        "aria-label": "Discount percent", maxlength: "6"
      });
      var ex = el("td", { class: "num", text: money(L.applyOffBps(L.pow10(exp()) * 1000n, t.offBps)) });

      on(qty, "input", function () {
        var v = parseInt(qty.value.replace(/\D/g, ""), 10);
        t.minQty = Number.isInteger(v) && v > 0 ? v : 1;
        qty.classList.toggle("bad", !/^\d+$/.test(qty.value.trim()));
        touch();
      });
      on(off, "input", function () {
        var bps = L.parsePct(off.value);
        off.classList.toggle("bad", bps === null);
        if (bps !== null) t.offBps = bps;
        ex.textContent = money(L.applyOffBps(L.pow10(exp()) * 1000n, t.offBps));
        touch();
      });
      // Re-sort only when the field loses focus, so the row does not jump mid-typing.
      function settle() {
        var before = sheet.tiers.length;
        sheet.tiers = L.normTiers(sheet.tiers);
        if (sheet.tiers.length < before) {
          note("A break was dropped: a discount has to be deeper than the one below it.");
        }
        renderTiers(); touch();
      }
      on(qty, "change", settle);
      on(off, "change", settle);

      var rm = base ? el("td") : el("td", {}, [(function () {
        var b = el("button", { class: "btn ghost rm", type: "button", text: "Remove",
          "aria-label": "Remove the break at " + t.minQty + " units" });
        on(b, "click", function () {
          sheet.tiers = L.normTiers(sheet.tiers.filter(function (x, j) { return j !== i; }));
          renderTiers(); touch();
        });
        return b;
      })()]);

      body.appendChild(el("tr", { class: base ? "base" : null }, [
        el("td", {}, [qty]), el("td", {}, [off]), ex, rm
      ]));
    });
    document.querySelectorAll(".exsym").forEach(function (n) { n.textContent = sym(); });
    var mn = id("minor-name");
    if (mn) mn.textContent = (L.CUR[sheet.currency] || L.CUR.INR).minorName === "paise" ? "paisa" : "centavo";
  }

  /* ---------- render: products ---------- */

  var syncs = [];

  function photoCell(r) {
    var cell = el("td", { class: "pic" });
    var btn = el("button", { type: "button", "aria-label": "Choose a photo for " + (r.sku || "this product") });
    function paint() {
      btn.replaceChildren();
      if (r.img) btn.appendChild(el("img", { src: r.img, alt: "" }));
      else btn.appendChild(txt("Add photo"));
      drop.hidden = !r.img;
    }
    var file = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", class: "sr", tabindex: "-1", "aria-hidden": "true" });
    var drop = el("button", { class: "drop", type: "button", text: "remove", "aria-label": "Remove this photo" });
    on(btn, "click", function () { file.click(); });
    on(drop, "click", function () { r.img = ""; paint(); touch(); });
    on(file, "change", function () {
      var f = file.files && file.files[0];
      file.value = "";
      if (!f) return;
      note("Resizing the photo…");
      loadPhoto(f, function (dataUrl, err) {
        if (err) { note(err); return; }
        r.img = dataUrl; paint(); touch();
        note("Photo added and resized in this browser \u2014 it was not uploaded anywhere.");
      });
    });
    paint();
    cell.appendChild(btn); cell.appendChild(file); cell.appendChild(drop);
    return cell;
  }

  // Read, scale and re-encode in this browser. The file is never sent anywhere.
  function loadPhoto(f, cb) {
    var rd = new FileReader();
    rd.onerror = function () { cb(null, "Could not read that file."); };
    rd.onload = function () {
      var img = new Image();
      img.onerror = function () { cb(null, "That file is not an image this browser can read."); };
      img.onload = function () {
        var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) { cb(null, "That image has no size this browser can use."); return; }
        var s = Math.min(1, MAXPX / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
        var c = el("canvas"); c.width = cw; c.height = ch;
        var ctx = c.getContext("2d");
        if (!ctx) { cb(null, "This browser cannot resize images."); return; }
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, ch);   // JPEG has no transparency
        ctx.drawImage(img, 0, 0, cw, ch);
        try { cb(c.toDataURL("image/jpeg", 0.82)); }
        catch (e) { cb(null, "Could not convert that image."); }
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  }

  function field(r, f, cls, ph, aria) {
    var i = el("input", {
      type: "text", class: cls, value: r[f], placeholder: ph || "",
      "aria-label": aria || f, maxlength: f === "name" || f === "note" ? "120" : "40"
    });
    on(i, "input", function () { r[f] = i.value; touch(); });
    return i;
  }

  function prodRow(r, n) {
    var wholesale = field(r, "wholesale", "num w-money", "0.00", "Wholesale price");
    var msrp = field(r, "msrp", "num w-money", "0.00", "Recommended retail price");
    var moq = field(r, "moq", "num w-qty", "12", "Minimum order quantity");
    var atmoq = el("td", { class: "atmoq" });

    var rm = el("button", { class: "btn ghost rm", type: "button", text: "Remove",
      "aria-label": "Remove row " + (n + 1) });
    on(rm, "click", function () {
      sheet.rows = sheet.rows.filter(function (x) { return x !== r; });
      if (!sheet.rows.length) sheet.rows = [L.emptyRow()];
      renderProducts(); touch();
    });

    var tr = el("tr", {}, [
      photoCell(r),
      el("td", {}, [field(r, "sku", "w-sku", "WLS-01", "SKU")]),
      el("td", {}, [field(r, "name", "w-name", "Kantha throw", "Product name")]),
      el("td", {}, [field(r, "category", "w-cat", "Throws", "Collection or category")]),
      el("td", {}, [field(r, "colours", "w-col", "Indigo, Madder", "Colours")]),
      el("td", {}, [field(r, "sizes", "w-size", "180×240 cm", "Size")]),
      el("td", {}, [field(r, "hs", "num w-hs", "63049290", "HSN or HS code")]),
      el("td", {}, [wholesale]),
      el("td", {}, [msrp]),
      el("td", {}, [moq]),
      el("td", {}, [field(r, "lead", "w-lead", "21 days", "Lead time")]),
      atmoq,
      el("td", {}, [rm])
    ]);

    syncs.push(function () {
      var e = L.evalRow(r, sheet.tiers, exp());
      wholesale.classList.toggle("bad", e.wholesaleBad);
      msrp.classList.toggle("bad", e.msrpBad || (e.msrp !== null && e.wholesale !== null && e.msrp <= e.wholesale));
      moq.classList.toggle("bad", e.moqBad);
      atmoq.replaceChildren();
      if (e.moqUnit === null) { atmoq.appendChild(txt("—")); return; }
      atmoq.appendChild(txt(money(e.moqUnit)));
      var bits = [money(e.moqTotal) + " for " + e.moq];
      if (e.marginBps !== null) bits.push(L.pctStr(e.marginBps) + "% margin · " + e.markup);
      atmoq.appendChild(el("span", { class: "sub", text: bits.join(" · ") }));
    });
    return tr;
  }

  function renderProducts() {
    syncs = [];
    var body = id("prod-body");
    body.replaceChildren();
    sheet.rows.forEach(function (r, n) { body.appendChild(prodRow(r, n)); });
    var filled = sheet.rows.filter(function (r) { return r.sku.trim() || r.name.trim(); }).length;
    id("row-count").textContent = filled + (filled === 1 ? " product" : " products");
  }

  /* ---------- render: checks ---------- */

  function renderIssues() {
    var issues = L.check(sheet);
    var ul = id("issues");
    ul.replaceChildren();
    issues.forEach(function (i) {
      ul.appendChild(el("li", { class: i.level }, [
        el("span", { class: "lvl", text: i.level === "ok" ? "ready" : i.level }),
        txt(i.text)
      ]));
    });
    var w = L.worstLevel(issues);
    var chip = id("verdict");
    chip.className = "chip v-" + w;
    chip.textContent = w === "ok" ? "READY" : w === "warn" ? "CHECK" : "NOT READY";
  }

  /* ---------- render: the printed sheet ---------- */

  function breakLine(e) {
    // "12+ ₹1,187.03 · 48+ ₹1,093.31" — the list price is the main column, breaks sit under it.
    return e.breaks.slice(1).map(function (b) {
      return b.minQty + "+ " + money(b.unit);
    }).join(" · ");
  }

  function headerBlock() {
    var kids = [el("h1", { text: sheet.brand.trim() || "Wholesale linesheet" })];
    var sub = [sheet.collection.trim(), sheet.brand.trim() ? "Wholesale linesheet" : ""]
      .filter(Boolean).join(" · ");
    if (sub) kids.push(el("p", { class: "psub", text: sub }));
    var meta = [];
    if (sheet.contact.trim()) meta.push("Orders: " + sheet.contact.trim());
    if (sheet.shipFrom.trim()) meta.push("Ships from: " + sheet.shipFrom.trim());
    if (sheet.validUntil.trim()) meta.push("Prices valid until: " + sheet.validUntil.trim());
    meta.push("Currency: " + sym() + " " + sheet.currency);
    if (sheet.terms.trim()) meta.push(sheet.terms.trim());
    kids.push(el("div", { class: "pmeta" }, meta.map(function (m) { return el("span", { text: m }); })));
    if (sheet.intro.trim()) kids.push(el("p", { class: "pintro", text: sheet.intro.trim() }));
    return el("div", { class: "phead" }, kids);
  }

  function breaksBlock() {
    var t = L.normTiers(sheet.tiers);
    if (t.length < 2) return null;
    var text = t.slice(1).map(function (x) {
      return x.minQty + " units or more: " + L.pctStr(x.offBps) + "% off";
    }).join(" · ");
    return el("p", { class: "pbreaks" }, [
      el("b", { text: "Quantity breaks (per style): " }), txt(text)
    ]);
  }

  function lineTable(entries) {
    var head = el("tr", {}, [
      el("th", { scope: "col", text: "" }),
      el("th", { scope: "col", text: "SKU" }),
      el("th", { scope: "col", text: "Product" }),
      el("th", { scope: "col", text: "HSN / HS" }),
      el("th", { scope: "col", class: "num", text: "Wholesale" }),
      el("th", { scope: "col", class: "num", text: "RRP (margin)" }),
      el("th", { scope: "col", class: "num", text: "MOQ" }),
      el("th", { scope: "col", text: "Lead time" })
    ]);
    var body = el("tbody");
    entries.forEach(function (entry) {
      var r = entry.row, e = L.evalRow(r, sheet.tiers, exp());
      var attrs = [r.colours.trim(), r.sizes.trim(), r.note.trim()].filter(Boolean).join(" · ");
      var priceCell = el("td", { class: "num" }, [el("span", { class: "price", text: money(e.wholesale) })]);
      if (e.wholesale === null) priceCell.replaceChildren(el("span", { class: "miss", text: "on request" }));
      else {
        var bl = breakLine(e);
        if (bl) { priceCell.appendChild(el("br")); priceCell.appendChild(el("span", { class: "brk", text: bl })); }
      }
      var rrp = el("td", { class: "num" }, [txt(money(e.msrp))]);
      if (e.marginBps !== null) {
        rrp.appendChild(el("br"));
        rrp.appendChild(el("span", { class: "mar", text: L.pctStr(e.marginBps) + "% margin" }));
      }
      var atMoq = e.moqUnit !== null && e.moq && e.moq > 1
        ? el("span", { class: "brk", text: money(e.moqUnit) + "/unit" }) : null;
      var moqCell = el("td", { class: "num" }, [txt(e.moq ? String(e.moq) : "—")]);
      if (atMoq) { moqCell.appendChild(el("br")); moqCell.appendChild(atMoq); }

      body.appendChild(el("tr", {}, [
        el("td", { class: "pph" }, [r.img
          ? el("img", { src: r.img, alt: "" })
          : el("div", { class: "noimg" })]),
        el("td", {}, [el("span", { class: "sku", text: r.sku.trim() || "—" })]),
        el("td", {}, [
          el("span", { class: "pname", text: r.name.trim() || "—" }),
          attrs ? el("br") : null,
          attrs ? el("span", { class: "attr", text: attrs }) : null
        ].filter(Boolean)),
        el("td", { text: r.hs.trim() || "—" }),
        priceCell,
        rrp,
        moqCell,
        el("td", { text: r.lead.trim() || "—" })
      ]));
    });
    return el("table", { class: "pls" }, [el("thead", {}, [head]), body]);
  }

  function lookGrid(entries) {
    var grid = el("div", { class: "lb c" + sheet.cols });
    entries.forEach(function (entry) {
      var r = entry.row, e = L.evalRow(r, sheet.tiers, exp());
      var cap = [el("span", { class: "sku", text: r.sku.trim() || "—" })];
      if (r.name.trim()) cap.push(el("span", { class: "nm", text: r.name.trim() }));
      cap.push(el("span", { class: "pr", text: "Wholesale " + money(e.wholesale) +
        (e.msrp !== null ? " · RRP " + money(e.msrp) : "") }));
      var at = [];
      if (e.moq) at.push("MOQ " + e.moq);
      if (r.lead.trim()) at.push(r.lead.trim());
      if ([r.colours.trim(), r.sizes.trim()].filter(Boolean).length) {
        at.push([r.colours.trim(), r.sizes.trim()].filter(Boolean).join(" · "));
      }
      if (at.length) cap.push(el("span", { class: "at", text: at.join(" · ") }));
      grid.appendChild(el("div", { class: "lbc" }, [
        r.img ? el("img", { class: "shot", src: r.img, alt: "" }) : el("div", { class: "noshot" }),
        el("div", { class: "cap" }, cap)
      ]));
    });
    return grid;
  }

  function buildPaper() {
    var paper = el("div", { class: "paper" });
    paper.appendChild(headerBlock());
    var bb = breaksBlock();
    if (bb) paper.appendChild(bb);

    var live = sheet.rows.filter(function (r) { return r.sku.trim() || r.name.trim(); });
    if (!live.length) {
      paper.appendChild(el("div", { class: "pempty",
        text: "No products yet. Add a row, or load the example, to see the sheet." }));
      return paper;
    }

    var groups = groupBy
      ? L.groupRows(live, groupBy)
      : [{ key: "", rows: live.map(function (r, i) { return { row: r, i: i }; }) }];

    groups.forEach(function (g) {
      if (g.key) {
        var s = L.groupSummary(g, exp());
        var span = s.low === null ? "" : s.styles + (s.styles === 1 ? " style" : " styles") +
          " · " + (s.low === s.high ? money(s.low) : money(s.low) + "–" + money(s.high)) + " wholesale";
        paper.appendChild(el("div", { class: "pgrp" }, [
          el("span", { text: g.key }), span ? el("span", { class: "gs", text: span }) : null
        ].filter(Boolean)));
      }
      paper.appendChild(sheet.layout === "lookbook" ? lookGrid(g.rows) : lineTable(g.rows));
    });

    var foot = [sheet.brand.trim(), sheet.contact.trim()].filter(Boolean).join(" · ");
    paper.appendChild(el("p", { class: "pfoot",
      text: (foot ? foot + " — " : "") + "Wholesale prices" +
        (sheet.validUntil.trim() ? ", valid until " + sheet.validUntil.trim() : "") +
        ". Prices exclude taxes, freight and duty unless stated above. Recommended retail prices are a recommendation only." }));
    return paper;
  }

  function renderPaper() {
    var paper = buildPaper();
    id("preview").replaceChildren(paper);
    id("printout").replaceChildren(paper.cloneNode(true));
  }

  /* ---------- refresh ---------- */

  var pending = 0;
  function touch() {
    syncs.forEach(function (f) { f(); });
    var filled = sheet.rows.filter(function (r) { return r.sku.trim() || r.name.trim(); }).length;
    id("row-count").textContent = filled + (filled === 1 ? " product" : " products");
    if (pending) clearTimeout(pending);
    pending = setTimeout(function () { pending = 0; renderIssues(); renderPaper(); save(); }, 150);
  }

  function renderAll() {
    renderTiers(); renderProducts(); renderIssues(); renderPaper();
    syncs.forEach(function (f) { f(); });
    L.HEADER_FIELDS.forEach(function (f) {
      var n = id("h-" + f);
      if (n) n.value = sheet[f];
    });
    document.querySelectorAll("[data-cur]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-cur") === sheet.currency ? "true" : "false");
    });
    document.querySelectorAll("[data-layout]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-layout") === sheet.layout ? "true" : "false");
    });
    document.querySelectorAll("[data-cols]").forEach(function (b) {
      b.setAttribute("aria-pressed", Number(b.getAttribute("data-cols")) === sheet.cols ? "true" : "false");
    });
    id("h-group").value = groupBy;
  }

  /* ---------- wiring ---------- */

  L.HEADER_FIELDS.forEach(function (f) {
    var n = id("h-" + f);
    if (!n) return;
    on(n, "input", function () { sheet[f] = n.value; touch(); });
  });

  document.querySelectorAll("[data-cur]").forEach(function (b) {
    on(b, "click", function () {
      sheet.currency = b.getAttribute("data-cur");
      document.querySelectorAll("[data-cur]").forEach(function (x) {
        x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
      renderTiers(); touch();
    });
  });
  document.querySelectorAll("[data-layout]").forEach(function (b) {
    on(b, "click", function () {
      sheet.layout = b.getAttribute("data-layout");
      document.querySelectorAll("[data-layout]").forEach(function (x) {
        x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
      touch();
    });
  });
  document.querySelectorAll("[data-cols]").forEach(function (b) {
    on(b, "click", function () {
      sheet.cols = Number(b.getAttribute("data-cols"));
      document.querySelectorAll("[data-cols]").forEach(function (x) {
        x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
      touch();
    });
  });
  on(id("h-group"), "change", function () { groupBy = id("h-group").value; touch(); });

  on(id("b-add"), "click", function () {
    if (sheet.rows.length >= MAXROWS) { note("That is " + MAXROWS + " products — the most one sheet holds."); return; }
    sheet.rows.push(L.emptyRow());
    renderProducts(); touch();
    var last = id("prod-body").lastChild;
    var first = last && last.querySelector("input.w-sku");
    if (first) first.focus();
  });

  on(id("b-tier"), "click", function () {
    var top = sheet.tiers[sheet.tiers.length - 1];
    sheet.tiers = L.normTiers(sheet.tiers.concat([{
      minQty: top.minQty < 2 ? 12 : top.minQty * 2, offBps: Math.min(10000, top.offBps + 500)
    }]));
    renderTiers(); touch();
  });

  on(id("b-print"), "click", function () { window.print(); });

  on(id("b-csv"), "click", function () {
    download((sheet.brand.trim() || "linesheet").replace(/[^\w.-]+/g, "-").toLowerCase() + "-products.csv",
      L.toCSV(sheet.rows), "text/csv");
  });
  on(id("b-save"), "click", function () {
    download((sheet.brand.trim() || "linesheet").replace(/[^\w.-]+/g, "-").toLowerCase() + "-linesheet.json",
      JSON.stringify(Object.assign({}, sheet, { groupBy: groupBy }), null, 1), "application/json");
  });

  on(id("b-open"), "click", function () { id("f-open").click(); });
  on(id("f-open"), "change", function () {
    var f = id("f-open").files && id("f-open").files[0];
    id("f-open").value = "";
    if (!f) return;
    var rd = new FileReader();
    rd.onerror = function () { note("Could not read that file."); };
    rd.onload = function () {
      try {
        var o = JSON.parse(String(rd.result));
        sheet = L.normalizeSheet(o);
        if (typeof o.groupBy === "string") groupBy = o.groupBy;
        renderAll(); save();
        note("Opened " + f.name + " · " + sheet.rows.length + " rows");
      } catch (e) { note("That file is not a linesheet this tool wrote."); }
    };
    rd.readAsText(f);
  });

  on(id("b-import"), "click", function () { id("f-csv").click(); });
  on(id("f-csv"), "change", function () {
    var f = id("f-csv").files && id("f-csv").files[0];
    id("f-csv").value = "";
    if (!f) return;
    var rd = new FileReader();
    rd.onerror = function () { note("Could not read that file."); };
    rd.onload = function () {
      var rows = L.parseCSV(String(rd.result));
      if (!rows.length) { note("No product rows found in that CSV."); return; }
      var blank = sheet.rows.filter(function (r) {
        return !L.CSV_COLS.some(function (c) { return r[c].trim(); }) && !r.img;
      });
      sheet.rows = sheet.rows.filter(function (r) { return blank.indexOf(r) < 0; })
        .concat(rows).slice(0, MAXROWS);
      renderAll(); save();
      note("Imported " + rows.length + (rows.length === 1 ? " row from " : " rows from ") + f.name + " · photos are added here, not from the CSV");
    };
    rd.readAsText(f);
  });

  on(id("b-clear"), "click", function () {
    if (!window.confirm("Clear the whole sheet? Anything not saved to a file is lost.")) return;
    sheet = L.emptySheet(); groupBy = "category";
    renderAll(); save();
    note("Cleared.");
  });

  on(id("b-sample"), "click", function () {
    sheet = L.normalizeSheet(sample());
    groupBy = "category";
    renderAll(); save();
    note("Example loaded — replace it with your own products and add your own photos.");
  });

  // A worked example: a handloom and block-print range, priced the way these sheets are.
  function sample() {
    function p(sku, name, cat, col, size, hs, w, m, moq, lead, note) {
      return { sku: sku, name: name, category: cat, colours: col, sizes: size, hs: hs,
        wholesale: w, msrp: m, moq: moq, lead: lead, note: note, img: "" };
    }
    return {
      brand: "Nilaya Crafts", collection: "Spring 2027", currency: "INR",
      validUntil: "31 March 2027",
      contact: "orders@nilaya.example · +91 98xxx xxxxx",
      shipFrom: "Jaipur, Rajasthan, India",
      terms: "50% with order, balance before dispatch · Ex-works Jaipur · Prices exclude GST",
      intro: "Hand block-printed and kantha-quilted cotton, made by a 14-artisan cluster in Bagru.",
      layout: "linesheet", cols: 2,
      tiers: [{ minQty: 1, offBps: 0 }, { minQty: 12, offBps: 500 }, { minQty: 48, offBps: 1000 }],
      rows: [
        p("NC-TH-01", "Kantha quilted throw", "Throws", "Indigo, Madder", "180×240 cm", "63041990", "1249.50", "2999", "12", "21 days", "Hand quilted, 2-layer voile"),
        p("NC-TH-02", "Block-print cotton throw", "Throws", "Indigo, Sage", "150×220 cm", "63041990", "890.00", "2190", "12", "21 days", "Bagru hand block print"),
        p("NC-CU-01", "Cushion cover 45 cm", "Cushions", "Indigo, Madder, Sage", "45×45 cm", "63049290", "320.00", "890", "24", "14 days", "Concealed zip, cover only"),
        p("NC-CU-02", "Cushion cover 60 cm", "Cushions", "Indigo, Madder", "60×60 cm", "63049290", "465.00", "1290", "24", "14 days", "Concealed zip, cover only"),
        p("NC-TB-01", "Table runner", "Table", "Natural, Madder", "40×180 cm", "63022190", "395.00", "1090", "24", "14 days", ""),
        p("NC-TB-02", "Napkin set of 4", "Table", "Natural, Indigo", "40×40 cm", "63022190", "480.00", "1290", "12", "14 days", "Set of four, mitred hem"),
        p("NC-SC-01", "Handloom cotton scarf", "Scarves", "Indigo, Ochre", "70×200 cm", "62142090", "540.00", "1490", "20", "28 days", "Pit-loom woven, fringed")
      ]
    };
  }

  /* ---------- go ---------- */

  load();
  renderAll();
  note(stored()
    ? "Your sheet was restored from this browser. Nothing is uploaded."
    : "Nothing saved yet · start typing, or load the example. Everything stays in this browser.");
})();
