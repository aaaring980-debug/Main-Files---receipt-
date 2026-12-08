/*
 * app.js — the website's behaviour.
 *
 *   Receipt    one receipt's text, items, tax/tip settings and quality check
 *   Editor     the "alcohol items / tax & tip / results" panel for one receipt
 *   Workspace  a tab: drop zone + list of pages + receipt editors (+ grand total on the Multiple tab)
 */
(function () {
  "use strict";
  const P = window.ReceiptParser;
  const OCR = window.ReceiptOCR;

  const DEFAULT_TAX = 5;  // % used when the receipt has no tax line (Alberta GST)
  const DEFAULT_TIP = 18; // % used when the receipt has no tip line

  const $ = (id) => document.getElementById(id);
  const money = (n) => (n < 0 ? "-$" : "$") + Math.abs(n).toFixed(2);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const linesOf = (id) => $(id).value.split("\n").map((s) => s.trim()).filter(Boolean);
  let nextId = 1;

  const SAMPLE = `THE COPPER TAP
Table 12   Server: Jen

2 Big Rock Traditional Ale   16.50
Caesar Salad                 14.00
1 Classic Caesar             11.00
Glass of House Red           12.00
Chicken Wings                17.50
+ Extra Dip                   1.50
Margarita                    13.00
Coke                          3.50
Beer Battered Fish & Chips   21.00

Subtotal                    110.00
GST 5%                        5.50
Gratuity 18%                 19.80
TOTAL                       135.30
VISA ****1234               135.30`;

  // ================= Receipt =================
  function keywordOptions() {
    return { extraKeywords: linesOf("extra-keywords"), extraExclusions: linesOf("extra-exclusions") };
  }

  function createReceipt(name, text, meta) {
    const r = {
      id: nextId++,
      name,
      thumb: meta.thumb || null,
      text: meta.fromImage ? P.normalizeOcrText(text) : text,
      confidence: meta.confidence == null ? null : meta.confidence,
      fromImage: !!meta.fromImage,
      error: meta.error || null,
      tipOnTax: false,
    };
    analyze(r);
    return r;
  }

  function analyze(r) {
    const parsed = P.parse(r.text, keywordOptions());
    r.parsed = parsed;
    r.items = parsed.items;
    r.taxRate = parsed.detectedTaxRate != null ? parsed.detectedTaxRate : DEFAULT_TAX;
    r.taxNote = parsed.detectedTaxRate != null ? "Found on the receipt" : `No tax line found, so using ${DEFAULT_TAX}%`;
    r.tipRate = parsed.detectedTipRate != null ? parsed.detectedTipRate : DEFAULT_TIP;
    r.tipNote = parsed.detectedTipRate != null ? "Found on the receipt" : `No tip line found, so using ${DEFAULT_TIP}%`;
    r.quality = r.error
      ? { level: "error", title: "Couldn't read this receipt", messages: [r.error], tips: [] }
      : P.assessQuality(parsed, { confidence: r.confidence, fromImage: r.fromImage });
  }

  const calc = (r) => P.calculate(r.items, { taxRate: r.taxRate, tipRate: r.tipRate, tipOnTax: r.tipOnTax });

  function summaryText(r) {
    const c = calc(r).selected;
    const lines = r.items.filter((i) => i.alcohol).map((i) => `  ${i.qty > 1 ? i.qty + "x " : ""}${i.name}  ${money(i.amount)}`);
    return [
      `${r.name} — alcohol charges:`,
      ...lines,
      `Subtotal: ${money(c.subtotal)}`,
      `Tax (${r.taxRate}%): ${money(c.tax)}`,
      `Gratuity (${r.tipRate}%): ${money(c.tip)}`,
      `Total alcohol: ${money(c.total)}`,
    ].join("\n");
  }

  function copyText(text, statusEl) {
    const done = () => { if (statusEl) { statusEl.textContent = "Copied!"; setTimeout(() => (statusEl.textContent = ""), 2000); } };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => window.prompt("Copy this:", text));
    else window.prompt("Copy this:", text);
  }

  // ================= Editor =================
  const EDITOR_HTML = `
    <div class="quality"></div>
    <details class="text-box">
      <summary>Text we read <span class="hint">(fix any mistakes here)</span></summary>
      <textarea class="receipt-text mono" spellcheck="false"></textarea>
      <div class="row"><button type="button" class="reread">Re-check text</button></div>
    </details>
    <div class="editor-body">
      <h3>Alcohol items <span class="hint">Tick or untick anything the auto-detect got wrong.</span></h3>
      <table class="items">
        <thead><tr><th class="c">Alcohol?</th><th>Item</th><th class="r">Qty</th><th class="r">Price</th></tr></thead>
        <tbody></tbody>
      </table>
      <h3>Tax &amp; gratuity</h3>
      <div class="grid">
        <label>Tax rate (%)<input type="number" class="tax-rate" step="0.01" min="0" /><small class="tax-note"></small></label>
        <label>Gratuity / tip (%)<input type="number" class="tip-rate" step="0.01" min="0" /><small class="tip-note"></small></label>
        <label class="check"><input type="checkbox" class="tip-on-tax" /> Calculate tip on the after-tax amount</label>
      </div>
      <h3>Results</h3>
      <div class="results">
        <div class="result highlight"><h4>Alcohol</h4><dl class="res-selected"></dl></div>
        <div class="result"><h4>Everything else</h4><dl class="res-rest"></dl></div>
      </div>
      <div class="row"><button type="button" class="copy">Copy summary</button><span class="hint copy-status"></span></div>
    </div>`;

  function renderQuality(el, q) {
    const icon = { ok: "✓", warn: "!", error: "✕" }[q.level];
    el.className = "quality level-" + q.level;
    el.innerHTML =
      `<strong><span class="q-icon">${icon}</span>${esc(q.title)}</strong>` +
      (q.messages.length ? `<ul>${q.messages.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "") +
      (q.tips.length ? `<p class="tips"><b>Tips for a better picture:</b> ${q.tips.map(esc).join(" ")}</p>` : "");
  }

  function fillDl(dl, part) {
    dl.innerHTML = [
      ["Items", part.count, ""],
      ["Subtotal", money(part.subtotal), ""],
      ["Tax", money(part.tax), ""],
      ["Gratuity", money(part.tip), ""],
      ["Total", money(part.total), "total"],
    ].map(([k, v, cls]) => `<dt class="${cls}">${k}</dt><dd class="${cls}">${v}</dd>`).join("");
  }

  function renderEditor(container, r, onChange) {
    container.innerHTML = EDITOR_HTML;
    const q = (sel) => container.querySelector(sel);
    renderQuality(q(".quality"), r.quality);

    const ta = q(".receipt-text");
    ta.value = r.text;
    if (r.quality.level === "error" && !r.error) q(".text-box").open = true;
    q(".reread").addEventListener("click", () => {
      r.text = ta.value;
      r.fromImage = false; // the text has been checked by a person now
      r.confidence = null;
      r.error = null;
      analyze(r);
      renderEditor(container, r, onChange);
      onChange();
    });

    if (!r.items.length) { q(".editor-body").classList.add("hidden"); return; }

    const updateResults = () => {
      const c = calc(r);
      fillDl(q(".res-selected"), c.selected);
      fillDl(q(".res-rest"), c.rest);
    };

    const tbody = q(".items tbody");
    r.items.forEach((it) => {
      const tr = document.createElement("tr");
      tr.className = it.alcohol ? "is-alcohol" : "";
      tr.innerHTML = `<td class="c"><input type="checkbox" aria-label="Alcohol: ${esc(it.name)}" ${it.alcohol ? "checked" : ""}></td>
        <td>${esc(it.name)}</td><td class="r">${it.qty}</td><td class="r">${money(it.amount)}</td>`;
      tr.querySelector("input").addEventListener("change", (e) => {
        it.alcohol = e.target.checked;
        tr.className = it.alcohol ? "is-alcohol" : "";
        updateResults();
        onChange();
      });
      tbody.appendChild(tr);
    });

    q(".tax-rate").value = r.taxRate;
    q(".tip-rate").value = r.tipRate;
    q(".tip-on-tax").checked = r.tipOnTax;
    q(".tax-note").textContent = r.taxNote;
    q(".tip-note").textContent = r.tipNote;
    const onSettings = () => {
      r.taxRate = parseFloat(q(".tax-rate").value) || 0;
      r.tipRate = parseFloat(q(".tip-rate").value) || 0;
      r.tipOnTax = q(".tip-on-tax").checked;
      updateResults();
      onChange();
    };
    ["tax-rate", "tip-rate"].forEach((c) => q("." + c).addEventListener("input", onSettings));
    q(".tip-on-tax").addEventListener("change", onSettings);
    q(".copy").addEventListener("click", () => copyText(summaryText(r), q(".copy-status")));
    updateResults();
  }

  // ================= Workspace (one per tab) =================
  class Workspace {
    constructor(root, multi) {
      this.root = root;
      this.multi = multi;
      this.mode = multi ? "separate" : "combined"; // "separate" = one receipt per page
      this.pages = [];
      this.receipts = []; // in display order
      this.cards = new Map(); // receipt id -> card element
      this.build();
    }

    build() {
      const multi = this.multi;
      this.root.innerHTML = `
        <div class="card">
          <h2>${multi ? "Add receipts" : "Add a receipt"}</h2>
          <div class="drop" tabindex="0">
            <div class="drop-icon">🧾</div>
            <p><b>Paste a picture</b> (Ctrl+V, or ⌘+V on a Mac), or drag ${multi ? "pictures or PDFs" : "a picture or PDF"} here</p>
            <div class="row center">
              <button type="button" class="paste-btn">Paste picture</button>
              <button type="button" class="ghost choose">Choose ${multi ? "files" : "a file"}</button>
              ${multi ? "" : '<button type="button" class="ghost sample">Try a sample</button>'}
            </div>
            <p class="notice hidden" role="status"></p>
            <input type="file" class="file-input" accept="image/*,application/pdf" ${multi ? "multiple" : ""} hidden />
          </div>
          <details class="paste-text">
            <summary>Paste text instead</summary>
            <textarea class="mono text-input" spellcheck="false" placeholder="Paste receipt text here"></textarea>
            <div class="row"><button type="button" class="read-text">Read text</button></div>
          </details>
          ${multi ? `
          <fieldset class="mode">
            <legend>How should pages be treated?</legend>
            <label><input type="radio" name="mode" value="separate" checked> Each picture or PDF page is a <b>separate receipt</b></label>
            <label><input type="radio" name="mode" value="combined"> All pages are <b>one long receipt</b></label>
          </fieldset>` : ""}
          <ul class="pages"></ul>
          <div class="row pages-actions hidden"><button type="button" class="ghost clear">${multi ? "Remove all" : "Start over"}</button></div>
        </div>
        ${multi ? `
        <div class="card summary hidden">
          <h2>Grand total: alcohol on all receipts</h2>
          <div class="table-wrap"><table class="summary-table">
            <thead><tr><th>Receipt</th><th class="r">Alcohol</th><th class="r">Tax</th><th class="r">Tip</th><th class="r">Total</th></tr></thead>
            <tbody></tbody><tfoot></tfoot>
          </table></div>
          <div class="row"><button type="button" class="copy-all">Copy all</button><span class="hint copy-all-status"></span></div>
        </div>` : ""}
        <div class="receipts"></div>`;

      const q = (sel) => this.root.querySelector(sel);
      this.el = { notice: q(".notice"), drop: q(".drop"), file: q(".file-input"), pages: q(".pages"), receipts: q(".receipts"), summary: q(".summary"), actions: q(".pages-actions") };

      q(".choose").addEventListener("click", () => this.el.file.click());
      q(".paste-btn").addEventListener("click", () => this.pasteFromButton());
      this.el.file.addEventListener("change", () => { this.addFiles([...this.el.file.files]); this.el.file.value = ""; });
      if (q(".sample")) q(".sample").addEventListener("click", () => this.addText(SAMPLE, "Sample receipt"));
      q(".read-text").addEventListener("click", () => {
        const t = q(".text-input").value.trim();
        if (t) { this.addText(t, "Pasted text"); q(".text-input").value = ""; q(".paste-text").open = false; }
      });
      q(".clear").addEventListener("click", () => this.reset());
      this.root.querySelectorAll('input[name="mode"]').forEach((radio) =>
        radio.addEventListener("change", () => { this.mode = radio.value; this.sync(true); }));
      if (q(".copy-all")) q(".copy-all").addEventListener("click", () => copyText(this.allSummaryText(), q(".copy-all-status")));

      const d = this.el.drop;
      ["dragenter", "dragover"].forEach((ev) => d.addEventListener(ev, (e) => { e.preventDefault(); d.classList.add("over"); }));
      ["dragleave", "drop"].forEach((ev) => d.addEventListener(ev, () => d.classList.remove("over")));
      d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.el.file.click(); } });
    }

    // Shows a short message in the drop zone (e.g. "no picture found in what you pasted").
    notify(message) {
      const n = this.el.notice;
      n.textContent = message;
      n.classList.toggle("hidden", !message);
      clearTimeout(this.noticeTimer);
      if (message) this.noticeTimer = setTimeout(() => n.classList.add("hidden"), 10000);
    }

    // The "Paste picture" button: reads the clipboard directly (the browser may ask for permission).
    async pasteFromButton() {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        this.notify("This browser can't paste from a button. Click anywhere on the page and press Ctrl+V (⌘+V on a Mac) instead.");
        return;
      }
      try {
        const files = [];
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => t.startsWith("image/") || t === "application/pdf");
          if (type) {
            const blob = await item.getType(type);
            files.push(new File([blob], "Pasted picture." + (type.split("/")[1] || "png"), { type }));
          }
        }
        if (files.length) this.addFiles(files);
        else this.notify(NO_PICTURE);
      } catch (e) {
        this.notify("The browser didn't allow access to the clipboard. Press Ctrl+V (⌘+V on a Mac) instead, or allow clipboard access when it asks.");
      }
    }

    reset() {
      this.pages = [];
      this.receipts = [];
      this.cards.forEach((c) => c.remove());
      this.cards.clear();
      this.sync();
    }

    // ---- adding pages ----
    async addFiles(files) {
      if (!files.length) return;
      this.notify("");
      if (!this.multi) this.reset(); // the One receipt tab holds one receipt at a time
      for (const file of files) {
        const placeholder = this.addPage({ name: file.name || "Pasted picture", status: "opening" });
        try {
          const expanded = await OCR.expand(file);
          this.pages.splice(this.pages.indexOf(placeholder), 1,
            ...expanded.map((x) => this.makePage({ name: x.name, thumb: x.thumb, status: "waiting", run: x.run })));
        } catch (err) {
          Object.assign(placeholder, { status: "failed", error: err.message });
        }
        this.sync();
      }
      this.pages.filter((p) => p.status === "waiting" && !p.started).forEach((p) => this.runPage(p));
    }

    addText(text, name) {
      if (!this.multi) this.reset();
      this.addPage({ name, status: "done", text, confidence: null, fromImage: false });
      this.sync();
    }

    makePage(props) { return Object.assign({ id: nextId++, progress: 0 }, props); }
    addPage(props) { const p = this.makePage(props); this.pages.push(p); this.renderPages(); return p; }

    async runPage(page) {
      page.started = true;
      try {
        const res = await page.run((progress) => {
          page.status = "reading";
          page.progress = progress;
          this.renderPages();
        });
        Object.assign(page, res, { status: "done" });
      } catch (err) {
        Object.assign(page, { status: "failed", error: err.message || String(err) });
      }
      if (this.pages.includes(page)) this.sync();
    }

    removePage(id) {
      this.pages = this.pages.filter((p) => p.id !== id);
      this.sync();
    }

    // ---- turn pages into receipts ----
    sync(rebuildAll) {
      const finished = this.pages.filter((p) => p.status === "done" || p.status === "failed");
      if (this.mode === "combined") {
        const done = finished.filter((p) => p.status === "done");
        const key = done.map((p) => p.id).join(",");
        const current = this.receipts[0];
        if (!done.length) this.receipts = [];
        else if (rebuildAll || !current || current.key !== key) {
          const confidences = done.map((p) => p.confidence).filter((c) => c != null);
          const r = createReceipt(
            done.length > 1 ? `Combined receipt (${done.length} pages)` : done[0].name,
            done.map((p) => p.text).join("\n"),
            { fromImage: done.some((p) => p.fromImage), confidence: confidences.length ? Math.min(...confidences) : null, thumb: done[0].thumb }
          );
          r.key = key;
          this.receipts = [r];
        }
      } else {
        const old = new Map(rebuildAll ? [] : this.receipts.map((r) => [r.key, r]));
        this.receipts = finished.map((p) => {
          if (old.has(String(p.id))) return old.get(String(p.id));
          const r = createReceipt(p.name, p.text || "", { fromImage: p.fromImage, confidence: p.confidence, thumb: p.thumb, error: p.error });
          r.key = String(p.id);
          return r;
        });
      }
      this.renderPages();
      this.renderReceipts();
      this.renderSummary();
    }

    reanalyzeAll() {
      this.receipts.forEach((r) => { analyze(r); r.rendered = false; });
      this.renderReceipts();
      this.renderSummary();
    }

    // ---- rendering ----
    renderPages() {
      const label = (p) => ({
        opening: "Opening…",
        waiting: "Waiting to be read…",
        reading: p.progress > 0 ? `Reading… ${Math.round(p.progress * 100)}%` : "Getting the reader ready…",
        done: p.fromImage ? "Read" : "Ready",
        problem: "Couldn't read this one properly. See the details below.",
        unsure: "Read, but please double-check it below",
        failed: "Couldn't read: " + (p.error || "unknown problem"),
      }[p.status]);
      // In "separate" mode, show each page's quality check result in the list.
      const level = (p) => {
        const r = this.mode === "separate" && this.receipts.find((x) => x.key === String(p.id));
        return r ? r.quality.level : "ok";
      };
      const shown = (p) => (p.status !== "done" ? p.status : { ok: "done", warn: "unsure", error: "problem" }[level(p)]);
      this.el.pages.innerHTML = this.pages.map((p) => ({ ...p, status: shown(p) })).map((p) => `
        <li class="page status-${p.status}">
          ${p.thumb ? `<img src="${p.thumb}" alt="">` : `<div class="no-thumb">${p.status === "failed" ? "✕" : "Aa"}</div>`}
          <div class="page-info">
            <div class="page-name">${esc(p.name)}</div>
            <div class="page-status">${esc(label(p))}</div>
            ${p.status === "reading" || p.status === "waiting" ? `<div class="bar"><span style="width:${Math.round((p.progress || 0) * 100)}%"></span></div>` : ""}
          </div>
          <button type="button" class="icon remove" data-id="${p.id}" aria-label="Remove ${esc(p.name)}">×</button>
        </li>`).join("");
      this.el.pages.querySelectorAll(".remove").forEach((b) => b.addEventListener("click", () => this.removePage(Number(b.dataset.id))));
      this.el.actions.classList.toggle("hidden", !this.pages.length);
    }

    renderReceipts() {
      const keep = new Set(this.receipts.map((r) => r.id));
      this.cards.forEach((card, id) => { if (!keep.has(id)) { card.remove(); this.cards.delete(id); } });

      this.receipts.forEach((r) => {
        let card = this.cards.get(r.id);
        if (!card) {
          card = document.createElement(this.multi ? "details" : "section");
          card.className = "card receipt";
          if (this.multi) card.open = this.receipts.length <= 3 || r.quality.level !== "ok";
          card.innerHTML = this.multi
            ? `<summary class="receipt-head"></summary><div class="editor"></div>`
            : `<h2 class="receipt-title"></h2><div class="editor"></div>`;
          this.cards.set(r.id, card);
          r.rendered = false;
        }
        if (!r.rendered) {
          renderEditor(card.querySelector(".editor"), r, () => { this.updateHead(r); this.renderSummary(); });
          r.rendered = true;
        }
        this.updateHead(r);
        this.el.receipts.appendChild(card); // keeps the cards in page order
      });
    }

    updateHead(r) {
      const card = this.cards.get(r.id);
      if (!card) return;
      if (!this.multi) { card.querySelector(".receipt-title").textContent = r.name; return; }
      const badge = { ok: "✓", warn: "!", error: "✕" }[r.quality.level];
      const total = r.items.length ? money(calc(r).selected.total) : "–";
      card.querySelector(".receipt-head").innerHTML = `
        ${r.thumb ? `<img src="${r.thumb}" alt="">` : ""}
        <span class="badge level-${r.quality.level}" title="${esc(r.quality.title)}">${badge}</span>
        <span class="receipt-name">${esc(r.name)}</span>
        <span class="receipt-total">Alcohol ${total}</span>`;
    }

    renderSummary() {
      if (!this.multi) return;
      const box = this.el.summary;
      box.classList.toggle("hidden", !this.receipts.length);
      if (!this.receipts.length) return;
      const g = { subtotal: 0, tax: 0, tip: 0, total: 0 };
      const rows = this.receipts.map((r) => {
        const badge = `<span class="badge level-${r.quality.level}" title="${esc(r.quality.title)}">${{ ok: "✓", warn: "!", error: "✕" }[r.quality.level]}</span>`;
        if (!r.items.length) return `<tr><td>${badge} ${esc(r.name)}</td><td class="r" colspan="4">Couldn't read</td></tr>`;
        const c = calc(r).selected;
        Object.keys(g).forEach((k) => (g[k] += c[k]));
        return `<tr><td>${badge} ${esc(r.name)}</td><td class="r">${money(c.subtotal)}</td><td class="r">${money(c.tax)}</td><td class="r">${money(c.tip)}</td><td class="r">${money(c.total)}</td></tr>`;
      });
      box.querySelector("tbody").innerHTML = rows.join("");
      const problems = this.receipts.filter((r) => r.quality.level !== "ok").length;
      box.querySelector("tfoot").innerHTML =
        `<tr><th>All receipts</th><th class="r">${money(g.subtotal)}</th><th class="r">${money(g.tax)}</th><th class="r">${money(g.tip)}</th><th class="r">${money(g.total)}</th></tr>` +
        (problems ? `<tr><td colspan="5" class="hint warn-note">${problems} receipt${problems > 1 ? "s need" : " needs"} checking. Look for the ! or ✕ below.</td></tr>` : "");
    }

    allSummaryText() {
      let grand = 0;
      const parts = this.receipts.filter((r) => r.items.length).map((r) => { grand += calc(r).selected.total; return summaryText(r); });
      return parts.join("\n\n") + `\n\nGRAND TOTAL ALCOHOL: ${money(grand)}`;
    }
  }

  const NO_PICTURE =
    "There's no picture in what you copied. Copy the picture itself (right-click it and choose Copy image, " +
    "or take a screenshot with Win+Shift+S or ⌘+Shift+4), or use Choose file.";

  // Pictures can arrive as clipboard "files" or as clipboard "items", depending on the browser and app.
  function filesFrom(data) {
    if (!data) return [];
    let files = [...(data.files || [])];
    if (!files.length && data.items) {
      files = [...data.items].filter((it) => it.kind === "file").map((it) => it.getAsFile()).filter(Boolean);
    }
    return files.filter((f) => !f.type || f.type.startsWith("image/") || f.type === "application/pdf");
  }

  // ================= Page setup =================
  const workspaces = { single: new Workspace($("tab-single"), false), multi: new Workspace($("tab-multi"), true) };
  let active = "single";

  document.querySelectorAll(".tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      active = tab.dataset.tab;
      document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", t === tab ? "true" : "false"));
      $("tab-single").classList.toggle("hidden", active !== "single");
      $("tab-multi").classList.toggle("hidden", active !== "multi");
    }));

  // Paste a picture anywhere on the page (text pastes into boxes work as normal).
  document.addEventListener("paste", (e) => {
    const files = filesFrom(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      workspaces[active].addFiles(files);
      return;
    }
    // Text pasted into a text box is normal. Anywhere else, explain why nothing happened.
    const t = e.target;
    const inTextBox = t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT");
    if (!inTextBox) {
      e.preventDefault();
      const text = e.clipboardData ? e.clipboardData.getData("text") : "";
      if (/\d[.,]\d{2}/.test(text) && text.split("\n").length > 2) workspaces[active].addText(text, "Pasted text");
      else workspaces[active].notify(NO_PICTURE);
    }
  });

  // Drop files anywhere on the page.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    const files = filesFrom(e.dataTransfer);
    if (files.length) workspaces[active].addFiles(files);
    else workspaces[active].notify("That wasn't a picture or PDF. Drag in a picture file, or use Choose file.");
  });

  // Saved keyword lists (browser storage can be unavailable, so guard it).
  try {
    $("extra-keywords").value = localStorage.getItem("rs-extra-keywords") || "";
    $("extra-exclusions").value = localStorage.getItem("rs-extra-exclusions") || "";
  } catch (e) { /* ignore */ }
  ["extra-keywords", "extra-exclusions"].forEach((id) =>
    $(id).addEventListener("change", () => {
      try {
        localStorage.setItem("rs-extra-keywords", $("extra-keywords").value);
        localStorage.setItem("rs-extra-exclusions", $("extra-exclusions").value);
      } catch (e) { /* ignore */ }
      Object.values(workspaces).forEach((w) => w.reanalyzeAll());
    }));
})();
