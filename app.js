(() => {
  "use strict";

  // Edits are saved encrypted (with the same key) so they stay private on shared computers.
  const STORAGE_KEY = "row-sorter-state-v3";
  // The derived key (never the password) is kept for this browser tab only.
  const SESSION_KEY = "row-sorter-key";

  let payload;      // contents of data.enc.json
  let key;          // AES key derived from the password
  let defaults;     // decrypted { columns, rows }
  let state;
  let saveTimer;

  const $ = (id) => document.getElementById(id);
  const headerRow = $("header-row");
  const tbody = $("rows");

  // ---------- unlock ----------
  async function boot() {
    try {
      payload = await (await fetch("data.enc.json", { cache: "no-store" })).json();
    } catch (_) {
      $("lock-error").textContent = "Could not load the data file.";
      return;
    }
    const cached = sessionGet();
    if (cached) {
      try {
        key = await RowCrypto.importKey(cached);
        defaults = await RowCrypto.decryptWithKey(payload, key);
        return start();
      } catch (_) { sessionSet(null); }
    }
    $("password").focus();
  }

  $("unlock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("unlock-btn");
    btn.disabled = true;
    btn.textContent = "Unlocking…";
    $("lock-error").textContent = "";
    try {
      ({ data: defaults, key } = await RowCrypto.unlock(payload, $("password").value));
      sessionSet(await RowCrypto.exportKey(key));
      $("password").value = "";
      start();
    } catch (_) {
      $("lock-error").textContent = "Incorrect password.";
      $("password").select();
    } finally {
      btn.disabled = false;
      btn.textContent = "Unlock";
    }
  });

  $("lock-btn").addEventListener("click", () => {
    sessionSet(null);
    location.reload();
  });

  async function start() {
    // Remove unencrypted saves left by earlier versions of the site.
    try { ["row-sorter-state-v1", "row-sorter-state-v2"].forEach((k) => localStorage.removeItem(k)); } catch (_) { /* ignore */ }
    state = (await loadSaved()) || structuredClone(defaults);
    $("lock").hidden = true;
    $("app").hidden = false;
    setupSubmit();
    render();
  }

  function sessionGet() {
    try { return sessionStorage.getItem(SESSION_KEY); } catch (_) { return null; }
  }

  function sessionSet(v) {
    try { v ? sessionStorage.setItem(SESSION_KEY, v) : sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* ignore */ }
  }

  // ---------- persistence ----------
  async function loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!saved) return null;
      const data = await RowCrypto.decryptWithKey(saved, key);
      if (Array.isArray(data.columns) && Array.isArray(data.rows)) return data;
    } catch (_) { /* missing, or saved with an older key */ }
    return null;
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(await RowCrypto.encryptWithKey(state, key))); } catch (_) { /* ignore */ }
    }, 300);
  }

  // ---------- rendering ----------
  function render() {
    headerRow.replaceChildren();
    headerRow.append(th("", "handle"), th("#", "idx"));
    const widths = columnWidths();
    state.columns.forEach((name, c) => {
      const cell = document.createElement("th");
      if (widths[c]) cell.style.width = widths[c];
      const wrap = document.createElement("span");
      wrap.className = "col-head";
      const label = editable(name, (v) => { state.columns[c] = v; save(); });
      const del = iconButton("×", `Delete column ${name}`, () => removeColumn(c));
      wrap.append(label, del);
      cell.append(wrap);
      headerRow.append(cell);
    });
    headerRow.append(th("", "ctl"));

    tbody.replaceChildren();
    const line = redLine();
    state.rows.forEach((row, r) => {
      if (r === line) tbody.append(redLineRow());
      const tr = document.createElement("tr");
      tr.dataset.index = r;
      if (r >= line) tr.classList.add("below-line");
      const handle = td("⋮⋮", "handle");
      handle.title = "Drag to reorder";
      tr.append(handle, td(String(r + 1), "idx"));
      state.columns.forEach((_, c) => {
        const cell = document.createElement("td");
        cell.append(editable(row[c] ?? "", (v) => { state.rows[r][c] = v; save(); }, "cell"));
        tr.append(cell);
      });
      const ctl = td("", "ctl");
      ctl.append(iconButton("×", `Delete row ${r + 1}`, () => removeRow(r)));
      tr.append(ctl);
      tbody.append(tr);
    });
    if (line >= state.rows.length) tbody.append(redLineRow());
  }

  // ---------- red line ----------
  // state.redLine = how many items sit above the line (0 = line at the very top).
  function redLine() {
    const n = Number(state.redLine);
    return Number.isInteger(n) ? Math.min(Math.max(n, 0), state.rows.length) : 0;
  }

  function redLineRow() {
    const tr = document.createElement("tr");
    tr.className = "red-line";
    tr.dataset.redline = "1";
    const cell = td("", "handle red-line-cell");
    cell.colSpan = state.columns.length + 3;
    cell.title = "Drag to move the red line";
    cell.innerHTML = '<span class="red-line-grip">⋮⋮</span> <strong>RED LINE</strong> <span class="red-line-note">Drag me. Everything below this line is a very bad option to you.</span>';
    tr.append(cell);
    return tr;
  }

  function th(text, cls) {
    const el = document.createElement("th");
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function td(text, cls) {
    const el = document.createElement("td");
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  // Short columns get a fixed width that fits their longest value (plus room for the header's × button).
  // The first long text column (the item name) gets 35%; any other long columns share the rest.
  function columnWidths() {
    let firstLong = true;
    return state.columns.map((name, c) => {
      const longest = Math.max(name.length + 2, ...state.rows.map((r) => String(r[c] ?? "").length));
      if (longest <= 24) return `calc(${Math.max(longest, 6)}ch + 32px)`;
      if (firstLong) { firstLong = false; return "35%"; }
      return "";
    });
  }

  function editable(text, onChange, cls) {
    const el = document.createElement("div");
    el.contentEditable = "plaintext-only";
    el.spellcheck = false;
    el.textContent = text;
    if (cls) {
      el.className = cls;
      el.title = text; // full text on hover while rows are compact
    }
    el.addEventListener("input", () => {
      if (cls) el.title = el.textContent;
      onChange(el.textContent);
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); el.blur(); }
    });
    return el;
  }

  function iconButton(label, title, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-btn";
    b.textContent = label;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("click", onClick);
    return b;
  }

  // ---------- mutations ----------
  function removeRow(r) {
    if (r < redLine()) state.redLine = redLine() - 1;
    state.rows.splice(r, 1);
    save(); render();
  }

  function removeColumn(c) {
    if (state.columns.length <= 1) return;
    if (!confirm(`Delete column "${state.columns[c]}"?`)) return;
    state.columns.splice(c, 1);
    state.rows.forEach((row) => row.splice(c, 1));
    save(); render();
  }

  $("add-row").addEventListener("click", () => {
    state.rows.push(state.columns.map(() => ""));
    save(); render();
    tbody.lastElementChild?.querySelector("[contenteditable]")?.focus();
  });

  $("reset").addEventListener("click", () => {
    if (!confirm("Discard your changes and restore the original rows?")) return;
    state = structuredClone(defaults);
    save(); render();
  });

  // ---------- compact / full text ----------
  const FULL_KEY = "row-sorter-full-text";

  function setFullText(on) {
    $("grid").classList.toggle("full-text", on);
    $("full-text").textContent = on ? "Compact rows" : "Show full text";
    $("full-text").setAttribute("aria-pressed", String(on));
    try { localStorage.setItem(FULL_KEY, on ? "1" : ""); } catch (_) { /* ignore */ }
  }

  $("full-text").addEventListener("click", () => setFullText(!$("grid").classList.contains("full-text")));
  try { setFullText(localStorage.getItem(FULL_KEY) === "1"); } catch (_) { setFullText(false); }

  // ---------- drag & drop ----------
  Sortable.create(tbody, {
    handle: ".handle",
    animation: 150,
    ghostClass: "sortable-ghost",
    onEnd(evt) {
      if (evt.oldIndex === evt.newIndex) return;
      // Rebuild the order (items and red line) from the rows as they now sit on the page.
      const rows = [];
      let line = 0;
      for (const tr of tbody.children) {
        if (tr.dataset.redline) line = rows.length;
        else rows.push(state.rows[Number(tr.dataset.index)]);
      }
      state.rows = rows;
      state.redLine = line;
      save(); render();
    },
  });

  // ---------- CSV ----------
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function stamp() {
    return new Date().toISOString().slice(0, 10);
  }

  $("export-csv").addEventListener("click", () => {
    // BOM so Excel opens UTF-8 correctly
    const line = redLine();
    const table = [[...state.columns, "Below red line"], ...state.rows.map((r, i) => [...r, i >= line ? "Yes" : "No"])];
    const blob = new Blob(["\uFEFF" + CSV.stringify(table)], { type: "text/csv;charset=utf-8" });
    download(blob, `lrpc-budget-ranking-${stamp()}.csv`);
  });

  $("import-csv").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const rows = CSV.parse(await file.text());
    if (!rows.length) { alert("That CSV file is empty."); return; }
    state = CSV.toTable(rows, true);
    save(); render();
  });

  // ---------- submit ranking ----------
  const NAME_KEY = "row-sorter-name";

  function setStatus(text, cls) {
    const el = $("submit-status");
    el.textContent = text;
    el.className = "submit-status" + (cls ? " " + cls : "");
  }

  function setupSubmit() {
    try { $("voter-name").value = localStorage.getItem(NAME_KEY) || ""; } catch (_) { /* ignore */ }
    if (!defaults.submitUrl) {
      $("submit-btn").disabled = true;
      setStatus("Submissions aren't set up yet.");
    }
  }

  $("submit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("voter-name").value.trim();
    if (!name || !defaults.submitUrl) return;
    const line = redLine();
    const below = state.rows.length - line;
    if (!confirm(`Submit this ranking as "${name}"?\n\n${line} item${line === 1 ? "" : "s"} above the red line, ${below} below it (very bad options).`)) return;
    try { localStorage.setItem(NAME_KEY, name); } catch (_) { /* ignore */ }

    const btn = $("submit-btn");
    btn.disabled = true;
    setStatus("Submitting…");
    try {
      // text/plain keeps this a "simple" request, which Google Apps Script accepts cross-origin.
      const res = await fetch(defaults.submitUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ name, columns: state.columns, rows: state.rows, redLine: line }),
      });
      const out = await res.json();
      if (!out.ok) throw new Error(out.error || "Submission failed.");
      setStatus(`Submitted at ${new Date().toLocaleTimeString()}. Thank you!`, "ok");
    } catch (err) {
      setStatus(`Couldn't submit: ${err.message}. Please try again.`, "err");
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- PDF ----------
  function pdfBody() {
    const body = state.rows.map((r, i) => [i + 1, ...r]);
    body.splice(redLine(), 0, [{
      content: "RED LINE: items below are very bad options",
      colSpan: state.columns.length + 1,
      styles: { fillColor: [212, 63, 58], textColor: 255, fontStyle: "bold", halign: "center" },
    }]);
    return body;
  }

  $("export-pdf").addEventListener("click", () => {
    const { jsPDF } = window.jspdf;
    const landscape = state.columns.length > 5;
    const doc = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "letter" });
    doc.setFontSize(14);
    doc.text("LRPC Budget Ranking", 40, 40);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(new Date().toLocaleString(), 40, 56);
    doc.autoTable({
      startY: 70,
      head: [["#", ...state.columns]],
      body: pdfBody(),
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [47, 111, 222] },
      columnStyles: { 0: { cellWidth: 28, halign: "right" } },
      margin: { left: 40, right: 40 },
    });
    doc.save(`lrpc-budget-ranking-${stamp()}.pdf`);
  });

  boot();
})();
