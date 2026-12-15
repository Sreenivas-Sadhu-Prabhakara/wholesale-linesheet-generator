# Wholesale linesheet generator

A free, single-page tool that turns a product list into a **print-ready wholesale linesheet and
lookbook** — SKU, photo, wholesale price with quantity breaks, recommended retail price and the
retailer's margin, MOQ, lead time and an optional HSN/HS code — and prints it or saves it as a PDF.
Everything happens in your browser: **photos are never uploaded anywhere**. Part of **Open MSME**,
free open-source tools for micro and small businesses in **India and the Philippines**.

**Live tool:** https://sreenivas-sadhu-prabhakara.github.io/wholesale-linesheet-generator/

## What it does

- **Build the list.** Type products in, or **import a CSV** straight out of your stock
  spreadsheet — the importer recognises common column names (`Style Code`, `Product Name`,
  `Collection`, `Wholesale Price`, `MRP`/`RRP`, `Min Order`, `Lead Time`, `HSN Code`, …) in any
  order, and falls back to a fixed column order when there is no header row.
- **Quantity breaks.** One table of breaks — *from 12 units, 5% off; from 48 units, 10% off* —
  applied to every product. Each break price is printed under the list price, and an **At MOQ**
  column shows what one style actually costs at its own minimum order quantity, which is the
  number a buyer works from.
- **Exact money.** Prices are held as whole paise or centavos (BigInt), so a 7.5% break on
  ₹1,249.50 is `124950 × 9250 ÷ 10000` rounded half-up to ₹1,155.79 — the same figure every time,
  on every machine. No binary floats touch a price. A price typed with more than two decimals is
  refused rather than rounded.
- **Retail margin.** The retailer's margin on the recommended retail price,
  `(RRP − wholesale) ÷ RRP`, and the markup as a multiple — **2.00× is "keystone"**.
- **Grouping.** Sections by collection, size or colour, keeping the order you entered. Products
  with that field blank collect into one "Uncategorised" section at the end rather than vanishing.
- **Photos stay here.** A chosen photo is drawn onto a canvas, scaled so its long edge is 1000 px,
  re-encoded as JPEG and kept with the sheet in this browser's local storage. The page makes no
  network requests at all after it loads.
- **Two printed layouts**, both A4 with 12 mm margins: a **linesheet** table with 20 mm thumbnails
  and rows that never split across a page, and a **lookbook** photo grid two or three to a row.
- **Before you send it**: a check that catches what gets a linesheet bounced — duplicate SKUs, a
  product with no SKU or no price, an RRP that leaves the retailer no margin, an MOQ that is not a
  whole number of units, a malformed HS code, missing lead times and missing photos.
- **Outputs:** Print / Save PDF · products as CSV (spreadsheet-formula safe) · the whole sheet as a
  JSON file you can reopen later.

## Who it's for

Craft wholesalers, handloom and handicraft clusters, and D2C makers in India and the Philippines
pitching retail buyers, boutiques and export agents — who are currently sending WhatsApp photos and
losing the order to a supplier who looks more professional.

## The named rules it implements

This is B2B sales collateral, not a regulated filing. Two things on the sheet do touch rules:

| Rule / document | What the tool does with it | Notes |
|---|---|---|
| **HSN / HS code** (Harmonized System, WCO; HSN under India's GST; AHTN in the Philippines) | Optional column, printed on the sheet so the buyer's broker and your own invoice start from the same code. Checked only for shape: 6 to 10 digits. | The tool carries **no tariff schedule** and will not tell you which code your product falls under. Classification is your decision and your liability — **check the current schedule** or ask your customs broker. |
| **Resale price maintenance** — India's Competition Act, 2002; the Philippine Competition Act (Republic Act No. 10667) | The retail column is labelled **RRP — recommended** retail price, never a required one. | Telling a retailer what they *must* charge is restricted in many markets. **Check current rules** with a competition lawyer before making retail pricing a condition of supply. |
| Taxes (GST, VAT), duty, freight, insurance | Not computed. The printed footer says prices exclude taxes, freight and duty unless your terms line says otherwise. | Whether you quote inclusive or exclusive of tax, and under which Incoterm, is yours to state in the terms line. |

No rate, threshold or section number is hard-coded anywhere in this tool. Every figure on the
sheet is one you typed.

## Install and run

It is a static page — no build step, no runtime dependencies, no server. Open `index.html`, or
serve the folder:

```sh
python3 -m http.server 20247
# then visit http://localhost:20247/
```

Run the tests (Node 18 or newer; the built-in test runner only, no packages to install):

```sh
node --test
```

The core pricing, grouping and CSV logic is in `assets/linesheet.js` — pure functions with no DOM,
so they run the same in the browser and in Node. Page wiring is in `assets/app.js`; tests are in
`test/linesheet.test.cjs`.

## Scope and accuracy (what it does NOT do)

- **It prints the sheet; it does not take the order.** There is no order form, no cart, no stock
  level and no invoice. Hand the PDF to the buyer and take the order the way you do today.
- **Quantity breaks are per style, not per order.** The quantity on a break is read as units of one
  SKU, which is how a craft linesheet is normally written. If your breaks apply to the whole order
  value instead, say so in the terms line.
- **A break that gets worse as the quantity rises is dropped** when the sheet loads — a 10% break at
  48 units followed by an 8% break at 96 is treated as a data-entry slip, not as a price.
- **No currency conversion.** Picking ₹ INR or ₱ PHP changes the symbol and the number grouping
  (lakhs for INR, thousands for PHP). No exchange rate is used and nothing is converted.
- **No tax, duty, freight or landed-cost calculation**, and no Incoterm logic.
- **Photos must be images** your browser can decode (PNG, JPEG, WebP, GIF). They are re-encoded as
  JPEG at a long edge of 1000 px — enough for a 20 mm print cell at 300 dpi, but not a substitute
  for sending a buyer full-resolution files once they commit.
- **Data lives in this browser's local storage**, which is a few megabytes. A large photo set may
  not fit — the tool says so, and **Save sheet file** writes everything to a file you keep. Clearing
  browser data deletes anything unsaved. There is no account and no sync between devices.
- **PDF comes from your browser's print dialogue**, so the exact page breaks depend on your
  browser. Turn **background graphics on** in the dialogue so section headings and the price-break
  banner survive, and leave browser headers and footers off.
- Calls made in this build: prices round **half away from zero** to the whole minor unit, because a
  quoted break price has to be a payable amount; "Uncategorised" products are printed last rather
  than first; and the retail margin is shown on RRP (the retailer's view) rather than as a markup on
  cost.

MIT licensed · part of [Open MSME](https://sreenivas-sadhu-prabhakara.github.io/openmsme/).
