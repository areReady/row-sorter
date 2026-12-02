# LRPC Budget Ranking

A password-protected static web page that shows a multi-column table whose rows you can drag and drop to reorder, then export as CSV or PDF.

## Features

- Password screen; the table data is encrypted and only decrypted in the browser
- Drag rows by the ⋮⋮ handle to reorder (mouse and touch, via [SortableJS](https://sortablejs.github.io/Sortable/))
- Click any cell or column header to edit it
- Add/remove rows; remove columns
- Import a CSV (first row is treated as headers)
- Export the current order to CSV or PDF (via [jsPDF](https://github.com/parallax/jsPDF) + jspdf-autotable)
- Edits are saved in the browser's localStorage, encrypted with the same key

## Collecting rankings

The list starts with a **red line** row at the top. Each person drags it down so that everything below it is a very bad option to them. Its position is saved with their ranking and included in CSV/PDF exports.

People enter their name and click **Submit ranking**. The page sends the name and the rows, in their current order, to a Google Apps Script web app ([apps-script/Code.gs](apps-script/Code.gs)). The script adds them to a Google Sheet. Every submission is kept, so someone who submits twice appears twice. Use the latest timestamp per name.

The sheet gets two tabs:

- **Submissions** – one row per submission: Submission ID, Timestamp, Name, Items above red line, Rank 1, Rank 2, …
- **Rankings** – one row per ranked item: Submission ID, Timestamp, Name, Rank, Below red line (TRUE/FALSE), Points, then every table column.
- **Scores** – rebuilt after every submission: each item's place, total points, average points, average rank, times above/below the red line, and number of voters. Only each person's latest submission counts (names compared case-insensitively).

### Scoring

With N items, rank 1 earns N points, rank 2 earns N−1, and so on down to 1 point for the last item. Items above the person's red line earn double. The spreadsheet gets a **Rankings → Recalculate points and scores** menu to recompute everything by hand (for example after deleting test rows). This long format is the easiest to analyze (pivot tables, average rank per item, etc.).

### Setting up the Google Sheet

1. Create a new Google Sheet.
2. **Extensions → Apps Script**. Replace the editor contents with `apps-script/Code.gs` and save.
3. **Deploy → New deployment**, gear icon → **Web app**. Set *Execute as*: **Me**, *Who has access*: **Anyone**. Click **Deploy** and authorize.
4. Copy the **Web app URL** (ends in `/exec`).
5. Rebuild `data.enc.json` with `tools/encrypt.html`, pasting that URL into **Submission URL**. The URL is stored inside the encrypted data, so only people with the password learn it.

If you later edit the script, use **Deploy → Manage deployments → Edit → New version** to keep the same URL.

## How the password protection works

GitHub Pages can't check passwords on the server, so the protection is done with encryption:

- `data.enc.json` holds the rows, encrypted with AES-256-GCM. The key is derived from the password with PBKDF2-SHA256 (600,000 iterations).
- The page asks for the password, derives the key, and decrypts the rows in the browser. A wrong password fails to decrypt.
- The password itself is never stored in this repository or in the browser. After unlocking, the derived key is kept in `sessionStorage` until the tab is closed or **Lock** is clicked.

The page's code (HTML/JS/CSS) is public; only the data is protected. Anyone with the password can read the data, and someone without it would have to guess it.

## Changing the rows (or the password)

1. Open `tools/encrypt.html` (locally, or at `<site>/tools/encrypt.html`).
2. Paste or choose a CSV, tick whether the first row is headers, paste the submission URL, enter the password, and click **Encrypt**.
3. Replace `data.enc.json` in the repository with the downloaded file, commit and push.

Never commit the plaintext CSV or the password.

## Running locally

No build step. Serve the folder with any static server, for example:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Files

- `index.html` – lock screen, page markup and library script tags
- `app.js` – unlock flow, table rendering, drag-and-drop, CSV import/export, PDF export
- `crypto.js` – password-based encryption helpers (Web Crypto API)
- `csv.js` – CSV parsing and writing
- `data.enc.json` – the encrypted rows
- `tools/encrypt.html` – makes a new `data.enc.json` from a CSV (and the submission URL)
- `apps-script/Code.gs` – Google Apps Script that saves submitted rankings to a Sheet
- `styles.css` – styling (light and dark mode)
