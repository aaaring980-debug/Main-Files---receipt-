# Receipt Splitter 🧾🍺

A small website that pulls the **alcohol charges** out of a pasted receipt and works out the **tax** and **gratuity** on just those items.

- **Paste a picture** of a receipt (Ctrl+V / ⌘+V), drag it in, or choose a file. PDFs and plain text work too
- The text is read from the picture right in your browser (using [Tesseract.js](https://github.com/naptha/tesseract.js))
- **Tells you when it can't read a receipt**: blurry pictures, pictures with no prices, or numbers that don't add up to the receipt's subtotal or total, plus tips for taking a better picture
- **Multiple receipts tab**: add many pictures or multi-page PDFs at once, each with its own check, plus a grand total. You can also treat all pages as one long receipt
- Alcohol lines are ticked automatically: beer, wine, cocktails, spirits, common brands
- Tick or untick anything it got wrong
- Tax and tip rates are read from the receipt when it lists them (e.g. `GST 5%`, `Gratuity 18%`), or you can type your own
- Shows **Alcohol** and **Everything else** side by side, with a button to copy the summary
- Runs entirely in the browser: nothing is uploaded, and there's no server or build step

## Files

| File | What it does |
|------|--------------|
| `index.html` | The page layout |
| `style.css` | Colours, fonts, layout (supports light and dark mode) |
| `app.js` | The website's behaviour: tabs, drop zones, page list, receipt editors, grand total |
| `ocr.js` | Reads text from pictures (Tesseract.js) and PDFs (pdf.js); both load from a CDN when first needed |
| `parser.js` | Reads receipt text, detects alcohol, and does the math. **Keyword lists are at the top.** |
| `tests/parser.test.js` | Automatic checks for the parser |

## Run it locally

Double-click `index.html` to open it in your browser. Reading pictures needs an internet connection the first time, to download the text-reading tool (about 10 MB, cached afterwards).

Some browsers block parts of the picture reader on pages opened straight from a file. If that happens, run a tiny local server from the project folder instead:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Put it online with GitHub Pages (free)

1. Create a new repository on GitHub (for example `receipt-splitter`).
2. Upload all of these files (**Add file → Upload files**), keeping the `tests` and `.github` folders.
3. Go to **Settings → Pages**, set **Source** to *Deploy from a branch*, pick `main` and `/ (root)`, then save.
4. After a minute your site will be live at `https://<your-username>.github.io/receipt-splitter/`.

## Making changes

- **Add or remove alcohol words:** edit `ALCOHOL_KEYWORDS` or `NOT_ALCOHOL_KEYWORDS` near the top of `parser.js`. You can also do this without touching code: open **Customize alcohol keywords** on the site (those changes are saved only in your browser).
- **Change the default tax or tip:** in `index.html`, edit `value="5"` on `tax-rate` or `value="18"` on `tip-rate`.
- **Change when a receipt counts as "hard to read":** edit `assessQuality` in `parser.js` (e.g. the `c < 70` confidence threshold).
- **Fix more picture-reading mistakes:** add rules to `normalizeOcrText` in `parser.js`.
- **Change colours:** edit the variables at the top of `style.css`.

After changing `parser.js`, run the tests (requires [Node.js](https://nodejs.org)):

```bash
node tests/parser.test.js
```

GitHub also runs these tests automatically on every push (see the **Actions** tab).

## How the math works

```
alcohol subtotal = sum of ticked items
tax              = subtotal × tax rate
gratuity         = subtotal × tip rate          (or (subtotal + tax) × tip rate if "tip on after-tax" is ticked)
alcohol total    = subtotal + tax + gratuity
```

When the receipt lists a tax or tip as a dollar amount but no percentage, the rate is calculated as `amount ÷ receipt subtotal`, which spreads it proportionally.

## How "can't read it" is decided

Each receipt gets a green ✓, yellow ! or red ✕:

- **✕ Couldn't read:** no prices were found, or the picture-reading confidence is below 45%
- **! Double-check:** confidence is below 70%, the items don't add up to the printed subtotal, the total doesn't match, there's no subtotal or total to check against, a price looks unusually high, or several receipts seem to be joined together
- **✓ Read:** none of the above. "The numbers add up" means it matched the printed subtotal or total

You can always open **Text we read**, fix any lines, and click **Re-check text**.

## Receipt format tips

The parser expects each item on its own line with the price at the end:

```
2 Big Rock Traditional Ale   16.50
Margarita                    $13.00
```

It also handles a price on the line below the item name, negative amounts or discounts, and modifier lines starting with `+` (these follow the item above them). Payment lines such as VISA, cash and change are ignored.

## Ideas for later

- Splitting the alcohol total between several people
- Separate tax rates for alcohol and food (for provinces or states that tax liquor differently)
