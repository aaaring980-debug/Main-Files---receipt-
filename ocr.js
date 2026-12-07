/*
 * ocr.js — reads text out of pictures (Tesseract.js) and PDFs (pdf.js).
 * Both libraries load from a CDN the first time they're needed, so the page stays fast.
 * Everything happens in the browser: pictures are never uploaded.
 */
(function () {
  "use strict";

  const CDN = "https://cdn.jsdelivr.net/npm/";
  const URLS = {
    tesseract: CDN + "tesseract.js@5.1.1/dist/tesseract.min.js",
    tessWorker: CDN + "tesseract.js@5.1.1/dist/worker.min.js",
    tessCore: CDN + "tesseract.js-core@5.1.1",
    tessLang: CDN + "@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
    pdf: CDN + "pdfjs-dist@3.11.174/build/pdf.min.js",
    pdfWorker: CDN + "pdfjs-dist@3.11.174/build/pdf.worker.min.js",
  };

  const LOAD_ERROR = "Couldn't load the text-reading tool. Check your internet connection and try again.";

  // ---------- script loading ----------
  const loaded = {};
  function loadScript(url) {
    if (!loaded[url]) {
      loaded[url] = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = url;
        s.onload = resolve;
        s.onerror = () => { delete loaded[url]; reject(new Error(LOAD_ERROR)); };
        document.head.appendChild(s);
      });
    }
    return loaded[url];
  }

  // ---------- Tesseract (one shared worker, one job at a time) ----------
  let workerPromise = null;
  let progressCallback = null;

  function getWorker() {
    if (!workerPromise) {
      workerPromise = (async () => {
        await loadScript(URLS.tesseract);
        const worker = await window.Tesseract.createWorker("eng", 1, {
          workerPath: URLS.tessWorker,
          corePath: URLS.tessCore,
          langPath: URLS.tessLang,
          logger: (m) => {
            if (progressCallback && m.status === "recognizing text") progressCallback(m.progress);
          },
        });
        await worker.setParameters({ preserve_interword_spaces: "1" });
        return worker;
      })();
      workerPromise.catch(() => { workerPromise = null; });
    }
    return workerPromise;
  }

  // Page-segmentation modes: 6 = one uniform block (keeps "item ..... price" rows together),
  // 4 = a single column of variable-size text (better for some narrow/messy receipts).
  let queue = Promise.resolve();
  function recognizeOnce(canvas, onProgress, psm) {
    const job = queue.then(async () => {
      let worker;
      try { worker = await getWorker(); } catch (e) { throw new Error(LOAD_ERROR); }
      progressCallback = onProgress || null;
      if (onProgress) onProgress(0);
      try {
        await worker.setParameters({ tessedit_pageseg_mode: String(psm) });
        const { data } = await worker.recognize(canvas);
        return { text: data.text || "", confidence: data.confidence, fromImage: true };
      } finally {
        progressCallback = null;
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  // How many "item  price" lines a reading produced: more is better.
  function score(result) {
    const P = window.ReceiptParser;
    return P ? P.parse(P.normalizeOcrText(result.text)).items.length : 0;
  }

  // Reads with mode 6; if that finds few priced lines, also tries mode 4 and keeps the better result.
  async function recognize(canvas, onProgress) {
    const first = await recognizeOnce(canvas, onProgress, 6);
    const firstScore = score(first);
    const lines = first.text.split("\n").filter((l) => l.trim()).length;
    if (firstScore >= 3 && firstScore >= lines * 0.3) return first;
    const second = await recognizeOnce(canvas, onProgress, 4);
    const secondScore = score(second);
    if (secondScore > firstScore || (secondScore === firstScore && second.confidence > first.confidence)) return second;
    return first;
  }

  // ---------- images ----------
  async function fileToCanvas(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch (e) {
      throw new Error("This picture couldn't be opened. Try a screenshot, JPG or PNG (iPhone HEIC photos may not work in every browser).");
    }
    if (bitmap.width < 50 || bitmap.height < 50) throw new Error("This picture is too small to read.");

    // Scale small pictures up and huge ones down: Tesseract reads best around 1,200–2,000 px wide.
    let scale = 1;
    if (bitmap.width < 1200) scale = 1200 / bitmap.width;
    if (bitmap.width * scale > 2000) scale = 2000 / bitmap.width;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.filter = "grayscale(1) contrast(1.4)";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const thumb = makeThumb(bitmap);
    if (bitmap.close) bitmap.close();
    return { canvas, thumb };
  }

  function makeThumb(source) {
    const w = 120;
    const h = Math.max(1, Math.round((source.height / source.width) * w));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = Math.min(h, 240);
    c.getContext("2d").drawImage(source, 0, 0, w, h);
    return c.toDataURL("image/jpeg", 0.7);
  }

  // ---------- PDFs ----------
  // Rebuilds lines from a PDF's text layer (e-receipts usually have one, so no OCR needed).
  function linesFromTextContent(items) {
    const rows = [];
    items.forEach((it) => {
      if (!it.str || !it.str.trim()) return;
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x: it.transform[4], w: it.width || 0, s: it.str, size: Math.hypot(it.transform[0], it.transform[1]) || 10 });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows.map((r) => {
      r.parts.sort((a, b) => a.x - b.x);
      let out = "", end = null;
      r.parts.forEach((p) => {
        // A wide gap (like between an item and its price) becomes several spaces; a normal gap one space.
        if (end != null) out += p.x - end > p.size * 1.5 ? "   " : p.x - end > p.size * 0.1 ? " " : "";
        out += p.s;
        end = p.x + p.w;
      });
      return out;
    }).join("\n");
  }

  async function pdfToPages(file) {
    try { await loadScript(URLS.pdf); } catch (e) { throw new Error("Couldn't load the PDF reader. Check your internet connection and try again."); }
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = URLS.pdfWorker;
    let pdf;
    try {
      pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    } catch (e) {
      throw new Error("This PDF couldn't be opened. It may be damaged or password-protected.");
    }
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const text = linesFromTextContent((await page.getTextContent()).items);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      const thumb = makeThumb(canvas);
      const hasTextLayer = /\d[.,]\d{2}/.test(text);
      pages.push({
        name: `${file.name || "PDF"} – page ${n}`,
        thumb,
        run: hasTextLayer
          ? async () => ({ text, confidence: null, fromImage: false })
          : (onProgress) => recognize(canvas, onProgress),
      });
    }
    return pages;
  }

  /**
   * expand(file) -> Promise<[{ name, thumb, run(onProgress) -> Promise<{text, confidence, fromImage}> }]>
   * One entry per picture, or one per PDF page.
   */
  async function expand(file) {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    if (isPdf) return pdfToPages(file);
    if (file.type && !file.type.startsWith("image/")) {
      throw new Error(`"${file.name}" isn't a picture or PDF.`);
    }
    const { canvas, thumb } = await fileToCanvas(file);
    return [{
      name: file.name && file.name !== "image.png" ? file.name : "Pasted picture",
      thumb,
      run: (onProgress) => recognize(canvas, onProgress),
    }];
  }

  window.ReceiptOCR = { expand, recognize, URLS };
})();
