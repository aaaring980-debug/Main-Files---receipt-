/*
 * parser.js — turns pasted receipt text into structured data.
 * Works in the browser (window.ReceiptParser) and in Node (require) so it can be tested.
 *
 * Edit ALCOHOL_KEYWORDS / NOT_ALCOHOL_KEYWORDS below to tune what gets auto-detected.
 */
(function (root) {
  "use strict";

  // Words that mark a line as an alcohol charge (matched as whole words, case-insensitive).
  const ALCOHOL_KEYWORDS = [
    // beer
    "beer", "beers", "ipa", "lager", "ale", "stout", "porter", "pilsner", "pils", "pint", "pints",
    "pitcher", "draft", "draught", "tallboy", "sleeve", "bucket", "hefeweizen", "sour",
    "budweiser", "bud light", "coors", "coors light", "molson", "corona", "heineken",
    "stella", "guinness", "modelo", "michelob", "kokanee", "sapporo", "asahi", "blue moon",
    "pacifico", "dos equis", "big rock", "alley kat", "kilkenny", "keith's", "labatt",
    // wine
    "wine", "cabernet", "cab sauv", "merlot", "pinot", "chardonnay", "sauvignon", "riesling",
    "malbec", "shiraz", "syrah", "zinfandel", "moscato", "prosecco", "champagne", "cava",
    "sangria", "rosé", "bottle of", "glass of", "house red", "house white", "6oz", "9oz",
    // cocktails & spirits
    "cocktail", "cocktails", "martini", "margarita", "margaritas", "mojito", "caesar", "caesars",
    "bloody mary", "negroni", "old fashioned", "manhattan", "mimosa", "mimosas", "bellini",
    "spritz", "aperol", "daiquiri", "paloma", "cosmo", "cosmopolitan", "mule", "highball",
    "long island", "sour", "vodka", "gin", "rum", "tequila", "whisky", "whiskey", "bourbon",
    "scotch", "rye", "brandy", "cognac", "mezcal", "sake", "soju", "cider", "hard seltzer",
    "white claw", "truly", "shot", "shots", "liqueur", "baileys", "kahlua", "jager",
    "jagermeister", "fireball", "hennessy", "crown royal", "jameson", "jack daniels",
    "patron", "casamigos", "grey goose", "smirnoff", "bacardi", "captain morgan", "tanqueray",
    "bombay", "hendricks", "absolut", "oz liquor", "alcohol", "liquor", "bar tab",
  ];

  // If any of these appear, the line is NOT treated as alcohol (beats the list above).
  const NOT_ALCOHOL_KEYWORDS = [
    "non-alcoholic", "non alcoholic", "alcohol-free", "alcohol free", "n/a beer", "na beer",
    "mocktail", "virgin", "0.0", "zero proof", "dealcoholized",
    "root beer", "ginger beer", "ginger ale", "salad", "chicken", "wings", "fish", "burger",
    "battered", "beer battered", "rum cake", "sauce", "cheese", "bread", "soup", "fries",
    "sour cream", "sourdough", "whiskey glaze", "bbq", "pop", "juice",
  ];

  const MONEY = /(-)?\(?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)[.,](\d{2})\)?\s*(?:[A-Za-z]{1,3}|[*#©®])?\s*$/;
  const ONLY_MONEY = /^\s*(-)?\(?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)[.,](\d{2})\)?\s*(?:[A-Za-z]{1,3}|[*#©®])?\s*$/;

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function hasWord(text, word) {
    // Whole-word match; works for multi-word phrases and words with punctuation.
    const re = new RegExp("(^|[^a-z0-9])" + escapeRe(word.toLowerCase()) + "($|[^a-z0-9])", "i");
    return re.test(text);
  }

  function isAlcohol(name, extraKeywords, extraExclusions) {
    const text = " " + name.toLowerCase().replace(/\s+/g, " ") + " ";
    const no = NOT_ALCOHOL_KEYWORDS.concat(extraExclusions || []);
    if (no.some((w) => w && hasWord(text, w))) return false;
    const yes = ALCOHOL_KEYWORDS.concat(extraKeywords || []);
    return yes.some((w) => w && hasWord(text, w));
  }

  function toAmount(match) {
    const whole = match[2].replace(/,/g, "");
    const value = parseFloat(whole + "." + match[3]);
    const negative = !!match[1] || /\(.*\)\s*$/.test(match[0]);
    return negative ? -value : value;
  }

  function classify(name) {
    const n = name.toLowerCase();
    if (/\b(visa|mastercard|master card|amex|american express|debit|cash|change|card|payment|paid|tender|interac|auth|approved)\b/.test(n)) return "payment";
    if (/\bsub\s*-?\s*total\b/.test(n)) return "subtotal";
    if (/\b(tip|gratuity|grat|service charge|service fee)\b/.test(n)) return "tip";
    if (/\b(tax|gst|pst|hst|qst|vat|sales tax|liquor tax)\b/.test(n)) return "tax";
    if (/\b(total|amount due|balance due|balance|grand total)\b/.test(n)) return "total";
    if (/\b(discount|promo|coupon|comp|void)\b/.test(n)) return "discount";
    return "item";
  }

  function parsePercent(name) {
    const m = name.match(/(\d+(?:\.\d+)?)\s*%/);
    return m ? parseFloat(m[1]) : null;
  }

  function cleanName(raw) {
    let name = raw.replace(/[\s.\-_:$]+$/, "").replace(/\s+/g, " ").trim();
    let qty = 1;
    const q = name.match(/^(\d{1,3})\s*(?:x|@|×)?\s+(.+)$/i);
    if (q && !/^\d+\s*(oz|ml|l)\b/i.test(name)) {
      qty = parseInt(q[1], 10);
      name = q[2].trim();
    }
    // strip trailing unit-price bits like "@ 7.50"
    name = name.replace(/\s*@\s*\$?\d+[.,]\d{2}\s*(ea|each)?$/i, "").trim();
    return { name: name, qty: qty };
  }

  /**
   * parse(text, options) -> { items, subtotal, taxes, tips, total, detectedTaxRate, detectedTipRate, ignored }
   * options.extraKeywords / options.extraExclusions: arrays of strings from the UI.
   */
  function parse(text, options) {
    options = options || {};
    const rawLines = String(text || "").replace(/\t/g, "  ").split(/\r?\n/);
    const lines = [];

    // Merge "name" lines whose price sits alone on the next line.
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i].trim();
      if (!line) continue;
      const next = (rawLines[i + 1] || "").trim();
      if (!MONEY.test(line) && next && ONLY_MONEY.test(next) && /[a-z]/i.test(line)) {
        lines.push(line + "  " + next);
        i++;
      } else {
        lines.push(line);
      }
    }

    const result = { items: [], subtotal: null, taxes: [], tips: [], total: null, ignored: [] };
    let id = 0;
    let modifierParent = null;

    lines.forEach((line) => {
      const m = line.match(MONEY);
      if (!m) {
        result.ignored.push(line);
        return;
      }
      const amount = toAmount(m);
      const before = line.slice(0, m.index).trim();
      if (!/[a-z]/i.test(before)) {
        result.ignored.push(line);
        return;
      }
      const kind = classify(before);
      if (kind === "payment") return result.ignored.push(line);
      if (kind === "subtotal") {
        result.subtotalCount = (result.subtotalCount || 0) + 1;
        return (result.subtotal = result.subtotal == null ? amount : result.subtotal + amount);
      }
      if (kind === "total") {
        result.totalCount = (result.totalCount || 0) + 1;
        // Several receipts joined together: add their totals; otherwise keep the first total line.
        return (result.total = result.total == null ? amount : (result.subtotalCount || 0) > 1 ? result.total + amount : result.total);
      }
      if (kind === "tax") return result.taxes.push({ label: before, amount: amount, percent: parsePercent(before) });
      if (kind === "tip") return result.tips.push({ label: before, amount: amount, percent: parsePercent(before) });

      const c = cleanName(before);
      // Lines starting with "+" or "-" are usually modifiers ("+ double shot") — inherit the parent's flag.
      const isModifier = /^[+>*]/.test(before) && modifierParent;
      const alcohol = isModifier
        ? modifierParent.alcohol
        : kind === "discount"
        ? false
        : isAlcohol(c.name, options.extraKeywords, options.extraExclusions);
      const item = { id: id++, name: c.name.replace(/^[+>*]\s*/, ""), qty: c.qty, amount: amount, alcohol: alcohol, kind: kind };
      result.items.push(item);
      if (!isModifier) modifierParent = item;
    });

    const itemSum = result.items.reduce((s, it) => s + it.amount, 0);
    const base = result.subtotal != null ? result.subtotal : itemSum;
    const taxSum = result.taxes.reduce((s, t) => s + t.amount, 0);
    const tipSum = result.tips.reduce((s, t) => s + t.amount, 0);

    result.itemSum = round2(itemSum);
    result.taxSum = round2(taxSum);
    result.tipSum = round2(tipSum);
    result.lineCount = lines.length;
    // Prefer the percentage printed on the receipt ("GST 5%"); otherwise work it out from the amounts.
    const printed = result.taxes.length && result.taxes.every((t) => t.percent != null);
    result.detectedTaxRate = printed && (result.subtotalCount || 0) <= 1
      ? round2(result.taxes.reduce((s, t) => s + t.percent, 0))
      : result.taxes.length && base > 0
      ? round2((taxSum / base) * 100)
      : null;
    const tipPct = result.tips.find((t) => t.percent != null);
    result.detectedTipRate = tipPct
      ? tipPct.percent
      : result.tips.length && base > 0
      ? round2((tipSum / base) * 100)
      : null;
    return result;
  }

  /**
   * calculate(items, { taxRate, tipRate, tipOnTax }) -> breakdown for selected vs. the rest.
   * taxRate / tipRate are percentages (5 = 5%).
   */
  function calculate(items, opts) {
    const taxRate = (Number(opts.taxRate) || 0) / 100;
    const tipRate = (Number(opts.tipRate) || 0) / 100;
    function part(list) {
      const subtotal = list.reduce((s, it) => s + it.amount, 0);
      const tax = subtotal * taxRate;
      const tip = (opts.tipOnTax ? subtotal + tax : subtotal) * tipRate;
      return {
        count: list.length,
        subtotal: round2(subtotal),
        tax: round2(tax),
        tip: round2(tip),
        total: round2(subtotal + tax + tip),
      };
    }
    return {
      selected: part(items.filter((it) => it.alcohol)),
      rest: part(items.filter((it) => !it.alcohol)),
      all: part(items),
    };
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  /**
   * normalizeOcrText(text) — fixes common mistakes made when reading text from a picture.
   */
  function normalizeOcrText(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((line) =>
        line
          .replace(/[|]/g, " ")
          .replace(/(\d)[oO](?=\d)/g, "$1" + "0") // 1O.50 -> 10.50
          .replace(/(\d)[oO](?=[.,]\d{2}\b)/g, "$1" + "0") // 1O.50 -> 10.50
          .replace(/(\d)\s*[.,]\s+(\d{2})\b/g, "$1.$2") // 16. 50 -> 16.50
          .replace(/(\d)\s+[.,](\d{2})\b/g, "$1.$2") // 16 .50 -> 16.50
          .replace(/^([^\d]*[a-z][^\d]*?\s)(\d{1,4}) (\d{2})\s*$/i, "$1$2.$3") // "Ale 16 50" -> "Ale 16.50"
          .replace(/(^|\s)[S§](\d+\.\d{2})\b/g, "$1$$$2") // S16.50 -> $16.50
          .replace(/\s+$/, "")
      )
      .join("\n");
  }

  /**
   * assessQuality(parsed, { confidence, fromImage }) -> { level: "ok"|"warn"|"error", title, messages, tips }
   * Decides whether the receipt was read well enough to trust.
   */
  function assessQuality(parsed, opts) {
    opts = opts || {};
    const rank = { ok: 0, warn: 1, error: 2 };
    let level = "ok";
    const messages = [];
    const bump = (l) => { if (rank[l] > rank[level]) level = l; };
    const fmt = (n) => "$" + n.toFixed(2);
    let checked = false;

    const c = opts.confidence;
    if (opts.fromImage && c != null) {
      if (c < 45) { bump("error"); messages.push(`The picture is very hard to read (only ${Math.round(c)}% sure of the text).`); }
      else if (c < 70) { bump("warn"); messages.push(`Parts of the picture were hard to read (${Math.round(c)}% sure of the text).`); }
    }

    if ((parsed.subtotalCount || 0) > 1) {
      bump("warn");
      messages.push(`This looks like ${parsed.subtotalCount} different receipts joined together. If so, choose "separate receipt" so each one gets its own tax and tip.`);
    }

    if (!parsed.items.length) {
      bump("error");
      messages.push(parsed.lineCount
        ? "No prices could be found. It may not be a receipt, or the prices didn't come through."
        : "No text could be found.");
    } else {
      if (parsed.subtotal != null) {
        if (Math.abs(parsed.subtotal - parsed.itemSum) > 0.01) {
          bump("warn");
          messages.push(`The items add up to ${fmt(parsed.itemSum)}, but the receipt's subtotal says ${fmt(parsed.subtotal)}. A line may be missing or misread.`);
        } else checked = true;
      }
      if (parsed.total != null) {
        const base = parsed.subtotal != null ? parsed.subtotal : parsed.itemSum;
        const withoutTip = base + parsed.taxSum;
        const withTip = withoutTip + parsed.tipSum;
        if (Math.abs(parsed.total - withTip) > 0.05 && Math.abs(parsed.total - withoutTip) > 0.05) {
          bump("warn");
          messages.push(`The receipt's total (${fmt(parsed.total)}) doesn't match the items plus tax${parsed.tipSum ? " and tip" : ""} (${fmt(withTip)}).`);
        } else checked = true;
      }
      if (parsed.subtotal == null && parsed.total == null) {
        bump("warn");
        messages.push("No subtotal or total was found, so the numbers couldn't be double-checked.");
      }
      const big = parsed.items.filter((it) => Math.abs(it.amount) >= 500);
      if (big.length) {
        bump("warn");
        messages.push(`Some prices look unusually high (${big.map((i) => i.name + " " + fmt(i.amount)).join(", ")}). Check that a decimal point wasn't missed.`);
      }
    }

    const titles = {
      ok: checked ? "Receipt read, and the numbers add up" : "Receipt read",
      warn: "Receipt read, but please double-check it",
      error: "Couldn't read this receipt",
    };
    const tips = opts.fromImage && level !== "ok"
      ? [
          "Make sure the whole receipt is in the picture, flat and straight.",
          "Use bright, even light with no shadows or glare.",
          "Crop out the table or background around the receipt.",
          "Or open \"Text we read\" and fix the lines by hand.",
        ]
      : [];
    return { level, title: titles[level], messages, tips };
  }

  const api = { parse, calculate, isAlcohol, normalizeOcrText, assessQuality, ALCOHOL_KEYWORDS, NOT_ALCOHOL_KEYWORDS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReceiptParser = api;
})(typeof window !== "undefined" ? window : globalThis);
