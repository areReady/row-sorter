/**
 * LRPC Budget Ranking – ranking collector.
 *
 * Paste this into Extensions → Apps Script of a Google Sheet, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *
 * Each submission is written to two tabs:
 *   Submissions – one row per person: Name, Timestamp, Items above red line, Rank 1, Rank 2, …
 *   Rankings    – one row per ranked item (long format, easiest to analyze),
 *                 with "Below red line" = TRUE for items the person marked as very bad options
 */

const SUBMISSIONS_SHEET = "Submissions";
const RANKINGS_SHEET = "Rankings";
const MAX_ITEMS = 500;
const MAX_COLUMNS = 50;
const MAX_TEXT = 1000;

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const body = JSON.parse(e.postData.contents);
    const name = clean(body.name).slice(0, 100);
    if (!name) return json({ ok: false, error: "Name is required." });
    if (!Array.isArray(body.columns) || !Array.isArray(body.rows) || body.rows.length === 0) {
      return json({ ok: false, error: "The ranking is empty." });
    }

    const columns = body.columns.slice(0, MAX_COLUMNS).map(clean);
    const rows = body.rows.slice(0, MAX_ITEMS).map((r) => columns.map((_, i) => clean(Array.isArray(r) ? r[i] : "")));
    // Number of items above the red line; blank if the page didn't send one.
    const redLine = Number.isInteger(body.redLine) ? Math.min(Math.max(body.redLine, 0), rows.length) : "";
    const id = Utilities.getUuid();
    const ts = new Date();
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // Wide: one row per submission.
    const rankHeaders = rows.map((_, i) => "Rank " + (i + 1));
    const wide = getSheet(ss, SUBMISSIONS_SHEET, ["Submission ID", "Timestamp", "Name", "Items above red line"].concat(rankHeaders));
    wide.appendRow([id, ts, name, redLine].concat(rows.map(label)));

    // Long: one row per item.
    const long = getSheet(ss, RANKINGS_SHEET, ["Submission ID", "Timestamp", "Name", "Rank", "Below red line"].concat(columns));
    const values = rows.map((r, i) => [id, ts, name, i + 1, redLine === "" ? "" : i >= redLine].concat(r));
    long.getRange(long.getLastRow() + 1, 1, values.length, values[0].length).setValues(values);

    return json({ ok: true, id: id });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Lets you open the web app URL in a browser to check it is deployed.
function doGet() {
  return json({ ok: true, service: "row-sorter-rankings" });
}

function getSheet(ss, name, headers) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const width = Math.max(headers.length, sheet.getLastColumn());
  const current = sheet.getLastRow() > 0 ? sheet.getRange(1, 1, 1, width).getValues()[0] : [];
  // Write or extend the header row (e.g. when more items are ranked than before).
  if (current.filter(String).length < headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Short label for the wide tab: the first two columns, e.g. "3 – Item name".
function label(row) {
  return row.slice(0, 2).filter(String).join(" – ");
}

// Text only, length-limited, and never interpreted as a spreadsheet formula.
function clean(value) {
  const s = String(value == null ? "" : value).trim().slice(0, MAX_TEXT);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
