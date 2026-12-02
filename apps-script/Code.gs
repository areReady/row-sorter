/**
 * LRPC Budget Ranking – ranking collector.
 *
 * Paste this into Extensions → Apps Script of a Google Sheet, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * After changing the code, use Deploy → Manage deployments → Edit → New version
 * so the web app URL stays the same.
 *
 * Each submission is written to two tabs, and a third is recalculated:
 *   Submissions – one row per person: Name, Timestamp, Items above red line, Rank 1, Rank 2, …
 *   Rankings    – one row per ranked item (long format, easiest to analyze), with
 *                 "Below red line" = TRUE for items the person marked as very bad options, and Points
 *   Scores      – total and average points per item, using each person's latest submission
 *
 * Scoring: with N items, rank 1 earns N points, rank 2 earns N-1, … the last item earns 1.
 * Items above the person's red line earn double.
 */

const SUBMISSIONS_SHEET = "Submissions";
const RANKINGS_SHEET = "Rankings";
const SCORES_SHEET = "Scores";
const MAX_ITEMS = 500;
const MAX_COLUMNS = 50;
const MAX_TEXT = 1000;

// Rankings tab: fixed columns, followed by every table column (ID, Item, …).
const R_ID = 0, R_TS = 1, R_NAME = 2, R_RANK = 3, R_BELOW = 4, R_POINTS = 5;
const RANKINGS_FIXED = ["Submission ID", "Timestamp", "Name", "Rank", "Below red line", "Points"];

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

    // Long: one row per item, with points.
    addPointsColumnIfMissing(ss.getSheetByName(RANKINGS_SHEET));
    const long = getSheet(ss, RANKINGS_SHEET, RANKINGS_FIXED.concat(columns));
    const values = rows.map((r, i) => {
      const below = redLine === "" ? "" : i >= redLine;
      return [id, ts, name, i + 1, below, points(i + 1, rows.length, below)].concat(r);
    });
    long.getRange(long.getLastRow() + 1, 1, values.length, values[0].length).setValues(values);

    rebuildScores();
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

// Adds a "Rankings" menu to the spreadsheet for recalculating by hand.
function onOpen() {
  SpreadsheetApp.getUi().createMenu("Rankings").addItem("Recalculate points and scores", "rebuildScores").addToUi();
}

// ---------- scoring ----------

// Rank 1 of n earns n points, the last earns 1; double above the red line.
// (Rows with no red line information are not doubled.)
function points(rank, n, below) {
  const base = n - rank + 1;
  return below === false ? base * 2 : base;
}

// Recalculates the Points column on the Rankings tab and rebuilds the Scores tab.
// Runs after every submission; can also be run from the "Rankings" menu or the script editor.
function rebuildScores() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const long = ss.getSheetByName(RANKINGS_SHEET);
  if (!long || long.getLastRow() < 2) return;
  addPointsColumnIfMissing(long);

  const lastCol = long.getLastColumn();
  const header = long.getRange(1, 1, 1, lastCol).getValues()[0];
  const data = long.getRange(2, 1, long.getLastRow() - 1, lastCol).getValues();

  // Items per submission (N), then points for every row.
  const counts = {};
  data.forEach((r) => { counts[r[R_ID]] = (counts[r[R_ID]] || 0) + 1; });
  const pts = data.map((r) => [points(Number(r[R_RANK]), counts[r[R_ID]], r[R_BELOW])]);
  long.getRange(2, R_POINTS + 1, pts.length, 1).setValues(pts);
  data.forEach((r, i) => { r[R_POINTS] = pts[i][0]; });

  // Keep only each person's latest submission (names compared case-insensitively).
  const latest = {};
  data.forEach((r) => {
    const who = String(r[R_NAME]).trim().toLowerCase();
    const t = new Date(r[R_TS]).getTime();
    if (!latest[who] || t > latest[who].t) latest[who] = { id: r[R_ID], t: t };
  });
  const counted = {};
  Object.keys(latest).forEach((k) => { counted[latest[k].id] = true; });

  // Aggregate per item, keyed by the first two table columns (ID and Item).
  const c1 = RANKINGS_FIXED.length, c2 = RANKINGS_FIXED.length + 1;
  const items = {};
  data.filter((r) => counted[r[R_ID]]).forEach((r) => {
    const key = r[c1] + "\u0000" + r[c2];
    const it = items[key] || (items[key] = { id: r[c1], item: r[c2], total: 0, rankSum: 0, above: 0, below: 0, voters: 0 });
    it.total += Number(r[R_POINTS]) || 0;
    it.rankSum += Number(r[R_RANK]) || 0;
    it.voters += 1;
    if (r[R_BELOW] === true) it.below += 1;
    if (r[R_BELOW] === false) it.above += 1;
  });

  const list = Object.keys(items).map((k) => items[k]).sort((a, b) => b.total - a.total || a.rankSum - b.rankSum);
  const out = [[
    "Place", header[c1] || "ID", header[c2] || "Item", "Total points", "Average points",
    "Average rank", "Times above red line", "Times below red line", "Voters",
  ]].concat(list.map((it, i) => [
    i + 1, it.id, it.item, it.total, round(it.total / it.voters), round(it.rankSum / it.voters), it.above, it.below, it.voters,
  ]));

  const scores = ss.getSheetByName(SCORES_SHEET) || ss.insertSheet(SCORES_SHEET);
  scores.clear();
  scores.getRange(1, 1, out.length, out[0].length).setValues(out);
  scores.getRange(1, 1, 1, out[0].length).setFontWeight("bold");
  scores.setFrozenRows(1);
  scores.getRange(1, out[0].length + 2, 3, 1).setValues([
    ["Counts the latest submission from each name (" + Object.keys(latest).length + " people)."],
    ["Points: with N items, rank 1 = N points … last = 1 point."],
    ["Items above a person's red line earn double points."],
  ]);
}

// Older Rankings tabs had no Points column: insert it after "Below red line".
function addPointsColumnIfMissing(sheet) {
  if (!sheet || sheet.getLastRow() < 1) return;
  const header = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), R_POINTS + 1)).getValues()[0];
  if (header[R_BELOW] === "Below red line" && header[R_POINTS] !== "Points") {
    sheet.insertColumnAfter(R_BELOW + 1);
    sheet.getRange(1, R_POINTS + 1).setValue("Points").setFontWeight("bold");
  }
}

function round(x) {
  return Math.round(x * 100) / 100;
}

// ---------- helpers ----------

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
