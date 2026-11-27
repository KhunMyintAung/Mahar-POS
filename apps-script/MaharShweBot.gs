// ========================== CONFIGURATION ==========================
// Secrets live in Project Settings → Script properties, never in the code:
//   MAIN_BOT_TOKEN, ADMIN_CHAT_ID, SHEETS_API_SECRET
function getConfig_(key) {
  const val = PropertiesService.getScriptProperties().getProperty(key);
  if (val === null) throw new Error(`Missing required script property: ${key}`);
  return val;
}

const MAIN_BOT_TOKEN    = getConfig_("MAIN_BOT_TOKEN");
const ADMIN_CHAT_ID     = getConfig_("ADMIN_CHAT_ID");
const SHEETS_API_SECRET = getConfig_("SHEETS_API_SECRET");

const MASTER_SPREADSHEET_ID = "14EfYo_dMWQG0n4h6GKDerDz1bdFLKWafQKr67g8WWEE";

const MASTER_SHEET_CONFIG = {
  "1133509292": { sheetName: "Mahar Shwe Mobile", repairIdCol: 1, modelCols: [3], ownerNameCol: 2, issueCol: 4, prefix: "MS" },
  "773931975":  { sheetName: "AC Mobile",         repairIdCol: 1, modelCols: [3], ownerNameCol: 2, issueCol: 4, prefix: "AC" },
  "627260859":  { sheetName: "The Light Mobile",  repairIdCol: 1, modelCols: [3], ownerNameCol: 2, issueCol: 4, prefix: "TL" },
  "367718950":  { sheetName: "BOBO Mobile",       repairIdCol: 1, modelCols: [3], ownerNameCol: 2, issueCol: 4, prefix: "BO" },
  "1678965056": { sheetName: "Power 9 Mobile",    repairIdCol: 1, modelCols: [3], ownerNameCol: 2, issueCol: 4, prefix: "P"  }
};

// Sheets the onEdit trigger leaves alone.
const IGNORED_GIDS = ["62660849"];

// ==================== REMOTE SHEETS API (called from VPS) ====================
// Plain "read this range" / "write this range" primitives for the VPS, which does the
// matching and decisions itself. Generic on purpose, so it never needs to change when a
// feature's logic on the VPS changes.

function sheetsApiOpenSheet_(spreadsheetId, sheetName, gid) {
  const ss = SpreadsheetApp.openById(spreadsheetId);
  if (gid !== undefined && gid !== null && gid !== "") {
    const sheet = ss.getSheets().find(s => s.getSheetId().toString() === String(gid));
    if (!sheet) throw new Error(`Sheet with gid ${gid} not found`);
    return sheet;
  }
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet named "${sheetName}" not found`);
  return sheet;
}

// JSON has no Date type: a date the VPS wants written comes as {__date: "<ISO>"}.
function reviveDates_(value) {
  if (Array.isArray(value)) return value.map(reviveDates_);
  if (value && typeof value === "object" && typeof value.__date === "string") return new Date(value.__date);
  return value;
}

function sheetsApiDispatch_(req) {
  const action = req.action;

  if (action === "readSheetsMeta") {
    const ss = SpreadsheetApp.openById(req.spreadsheetId);
    return ss.getSheets().map(s => ({ name: s.getName(), gid: s.getSheetId().toString() }));
  }

  if (action === "readSheet") {
    let sheet;
    try {
      sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
    } catch (e) {
      if (req.optional) return { notFound: true, values: [], displayValues: [] };
      throw e;
    }
    const range = sheet.getDataRange();
    return { values: range.getValues(), displayValues: range.getDisplayValues(), name: sheet.getName(), gid: sheet.getSheetId().toString() };
  }

  if (action === "readRange") {
    const sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
    const numRows = Math.max(1, Math.min(req.numRows || 1, Math.max(sheet.getMaxRows() - req.row + 1, 1)));
    const range   = sheet.getRange(req.row, req.col, numRows, req.numCols || 1);
    return { values: range.getValues(), displayValues: range.getDisplayValues() };
  }

  if (action === "writeRange") {
    const sheet  = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
    const values = reviveDates_(req.values);
    const range  = sheet.getRange(req.row, req.col, values.length, values[0].length);
    range.setValues(values);
    if (req.numberFormat) range.setNumberFormat(req.numberFormat);
    if (req.background)   range.setBackground(req.background);
    return { ok: true };
  }

  if (action === "writeCell") {
    const sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
    const cell  = sheet.getRange(req.row, req.col);
    if (req.formula) cell.setFormula(req.formula);
    else             cell.setValue(reviveDates_(req.value));
    if (req.numberFormat) cell.setNumberFormat(req.numberFormat);
    if (req.background)   cell.setBackground(req.background);
    return { ok: true };
  }

  if (action === "appendRow") {
    let sheet;
    try {
      sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName);
    } catch (e) {
      const ss = SpreadsheetApp.openById(req.spreadsheetId);
      sheet = ss.insertSheet(req.sheetName);
      if (req.headers && req.headers.length) {
        sheet.appendRow(req.headers);
        sheet.getRange(1, 1, 1, req.headers.length).setFontWeight("bold");
      }
    }
    sheet.appendRow(reviveDates_(req.values));
    return { ok: true, row: sheet.getLastRow() };
  }

  if (action === "ensureColumns") {
    const sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
    if (sheet.getMaxColumns() < req.minColumns) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), req.minColumns - sheet.getMaxColumns());
    }
    return { ok: true };
  }

  if (action === "generateRepairId") {
    // The highest number under this prefix, plus one; locked so two staff saving at the
    // same moment cannot get the same number.
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return { ok: false, message: "Could not acquire lock" };
    try {
      const sheet = sheetsApiOpenSheet_(req.spreadsheetId, req.sheetName, req.gid);
      const data  = sheet.getDataRange().getValues();
      let maxNum  = 0;
      for (let i = 1; i < data.length; i++) {
        const idStr = String(data[i][req.idCol] || "");
        if (idStr.startsWith(req.prefix)) {
          const m = idStr.match(/\d+$/);
          if (m) maxNum = Math.max(maxNum, parseInt(m[0], 10));
        }
      }
      return { ok: true, repairId: req.prefix + (maxNum + 1).toString().padStart(4, "0") };
    } finally {
      lock.releaseLock();
    }
  }

  throw new Error(`Unknown Sheets API action: ${action}`);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// The only POSTs this script answers are the VPS's Sheets API calls.
function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.secret !== SHEETS_API_SECRET) return jsonOut_({ ok: false, message: "unauthorized" });
    return jsonOut_({ ok: true, result: sheetsApiDispatch_(req) });
  } catch (err) {
    return jsonOut_({ ok: false, message: err.toString() });
  }
}

// ==================== TELEGRAM ====================

let shopAdminIDs = {};

function loadShopAdminIDs() {
  const props = PropertiesService.getScriptProperties();
  for (let gid in MASTER_SHEET_CONFIG) {
    shopAdminIDs[gid] = props.getProperty(`shopAdminID_${gid}`) || "";
  }
}

function isValidChatId(chatId) {
  return /^-?\d+$/.test(String(chatId).trim());
}

function sendTelegram(chatId, text, kb = null, parseMode = "Markdown") {
  try {
    if (!isValidChatId(chatId)) {
      console.error("Invalid chat ID: " + chatId);
      return false;
    }
    const payload = { chat_id: String(chatId).trim(), text: text };
    if (kb)        payload.reply_markup = kb;
    if (parseMode) payload.parse_mode   = parseMode;

    const response = UrlFetchApp.fetch(
      `https://api.telegram.org/bot${MAIN_BOT_TOKEN}/sendMessage`,
      { method: "post", contentType: "application/json", payload: JSON.stringify(payload), muteHttpExceptions: true }
    );
    const code     = response.getResponseCode();
    const respText = response.getContentText();
    if (code !== 200) {
      if (parseMode === "Markdown" && respText.includes("can't parse entities")) {
        return sendTelegram(chatId, text, kb, null);
      }
      throw new Error(`Telegram API error ${code}: ${respText}`);
    }
    return true;
  } catch (err) {
    logErrorToSheet(err, "sendTelegram", { chatId, textPreview: String(text).substring(0, 100) });
    console.error(`Failed to send to ${chatId}: ${err}`);
    return false;
  }
}

function notifyAdmin(message) {
  if (!ADMIN_CHAT_ID) return;
  if (!sendTelegram(ADMIN_CHAT_ID, message, null, null)) console.error(`Failed to notify admin ${ADMIN_CHAT_ID}`);
}

// ==================== REPAIR LOOKUP ====================

function getMasterSheets() {
  const ss = SpreadsheetApp.openById(MASTER_SPREADSHEET_ID);
  return ss.getSheets()
    .map(sheet => {
      const gid    = sheet.getSheetId().toString();
      const config = MASTER_SHEET_CONFIG[gid];
      return config ? { sheet, config, gid } : null;
    })
    .filter(Boolean);
}

function normalizeRepairId_(id) {
  return String(id || "").trim().toUpperCase();
}

// "MS12" matches "MS0012"; plain numbers match by value.
function repairIdsMatch_(sheetId, userId) {
  const a = normalizeRepairId_(sheetId);
  const b = normalizeRepairId_(userId);
  if (!a || !b) return false;
  if (a === b) return true;
  const prefixA = (a.match(/^[A-Z]*/) || [""])[0];
  const prefixB = (b.match(/^[A-Z]*/) || [""])[0];
  if (prefixA === prefixB) {
    const numA = parseInt(a.slice(prefixA.length), 10);
    const numB = parseInt(b.slice(prefixB.length), 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA === numB;
  }
  if (!/[A-Z]/.test(a) && !/[A-Z]/.test(b)) return Number(a) === Number(b);
  return false;
}

/** One pass over the shop sheets: the repair's details, status (col F) and staff (col J). */
function findRepair_(repairId) {
  const searchId = normalizeRepairId_(repairId);
  for (const ms of getMasterSheets()) {
    const data = ms.sheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const idCell = normalizeRepairId_(data[i][ms.config.repairIdCol]);
      if (!repairIdsMatch_(idCell, searchId)) continue;
      const model = ms.config.modelCols.map(c => data[i][c] || "").join(" ").trim();
      return {
        repairId:  idCell,
        model:     model,
        ownerName: data[i][ms.config.ownerNameCol] || "",
        shopName:  ms.config.sheetName,
        issue:     data[i][ms.config.issueCol] || "",
        status:    data[i][5] || "",
        staffId:   data[i][9] || "",
      };
    }
  }
  return null;
}

// ==================== NOTIFICATIONS ====================

const LINE = "----------------------------";

function notifyShopAdminForRepairComplete(sheet, row, gid) {
  const r = sheet.getRange(row, 1, 1, 14).getValues()[0];
  const shopName = MASTER_SHEET_CONFIG[gid] ? MASTER_SHEET_CONFIG[gid].sheetName : "Unknown";
  const time = Utilities.formatDate(new Date(), "GMT+6:30", "dd/MM/yyyy HH:mm:ss");
  const msg = `${LINE}\n      အလုံးပြင်ပြီးကြောင်း\n${LINE}\nအိုင်ဒီ    : ${r[1] || ""}\nမော်ဒယ်  : ${r[3] || ""}\nပိုင်ရှင်   : ${r[2] || ""}\nချို့ယွင်းချက် : ${r[4] || ""}\nတာဝန်ခံ   : ${r[9] || ""} (${shopName})\nပြင်ဆင်ချိန် : ${time}\n${LINE}\nMaster Sheet: ပြင်ပြီး ✅\n${LINE}`;
  if (shopAdminIDs[gid]) sendTelegram(shopAdminIDs[gid], msg, null, null);
  notifyAdmin(msg);
}

function notifyShopAdminForPickupComplete(sheet, row, gid, staffName) {
  const r = sheet.getRange(row, 1, 1, 14).getValues()[0];
  const shopName = MASTER_SHEET_CONFIG[gid] ? MASTER_SHEET_CONFIG[gid].sheetName : "Unknown";
  const time = Utilities.formatDate(new Date(), "GMT+6:30", "dd/MM/yyyy HH:mm");
  const msg = `${LINE}\n      ဖုန်းယူသွားပြီးကြောင်း\n${LINE}\nအိုင်ဒီ        : ${r[1] || ""}\nမော်ဒယ်      : ${r[3] || ""}\nပိုင်ရှင်       : ${r[2] || ""}\nပြင်ဆင်ပြီးခြင်း : ${r[7] || "ပြင်ပြီး ✅"}\nယူသွားချိန်   : ${time}\nငွေပမာဏ       : ${parseInt(r[6] || 0).toLocaleString()} ကျပ်\nတာဝန်ခံ       : ${staffName || r[9] || ""} (${shopName})\n${LINE}\nအခြေအနေ       : ယူပြီး ✅\n${LINE}`;
  if (shopAdminIDs[gid]) sendTelegram(shopAdminIDs[gid], msg, null, null);
  notifyAdmin(msg);
}

// ==================== ON EDIT TRIGGER ====================

function onEdit(e) {
  try {
    loadShopAdminIDs();
    if (!e || !e.range) return;

    const range = e.range;
    const sheet = range.getSheet();
    const gid   = sheet.getSheetId().toString();
    const col   = range.getColumn();
    const row   = range.getRow();
    const value = range.getValue();

    if (row < 2 || IGNORED_GIDS.includes(gid)) return;

    const timestamp = new Date();
    const MAHAR_GID = "1133509292";
    const config    = MASTER_SHEET_CONFIG[gid];

    if (col === 2 || col === 3) {
      const cellA = sheet.getRange(row, 1);
      if (cellA.getValue() === "") cellA.setValue(timestamp);
    }

    if (col === 6 && value === "ပြင်ပြီး ✅") {
      const pickupStatusCell = sheet.getRange(row, 8);
      if (!pickupStatusCell.getValue()) pickupStatusCell.setValue("မယူရသေး ⏳");
      if (gid === MAHAR_GID) notifyShopAdminForRepairComplete(sheet, row, gid);
    }

    if (col === 8 && value === "ယူပြီး ✅") {
      sheet.getRange(row, 11).setValue(timestamp);
      if (config) notifyShopAdminForPickupComplete(sheet, row, gid, sheet.getRange(row, 10).getValue() || "");
    }

    if (config && (col === 3 || col === 4)) {
      const repairIdCell = sheet.getRange(row, config.repairIdCol + 1);
      if (!repairIdCell.getValue()) {
        const lock = LockService.getScriptLock();
        if (lock.tryLock(5000)) {
          try {
            const colData = sheet.getRange(2, config.repairIdCol + 1, Math.max(row - 1, 1), 1).getValues();
            let maxNum = 0;
            for (const r of colData) {
              const match = String(r[0] || "").match(/\d+$/);
              if (match) maxNum = Math.max(maxNum, parseInt(match[0], 10));
            }
            repairIdCell.setValue(config.prefix + (maxNum + 1).toString().padStart(4, "0"));
          } finally {
            lock.releaseLock();
          }
        } else {
          console.warn("onEdit: Could not acquire lock for Repair ID generation.");
        }
      }
    }
  } catch (err) {
    console.error("onEdit error: " + err);
    logErrorToSheet(err, "onEdit");
  }
}

// ==================== ERROR LOGGING ====================

function logErrorToSheet(error, functionName, contextData = "") {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SPREADSHEET_ID);
    let logSheet = ss.getSheetByName("Error_Logs");
    if (!logSheet) {
      logSheet = ss.insertSheet("Error_Logs");
      logSheet.appendRow(["Timestamp", "Function", "Error Message", "Context"]);
      logSheet.getRange(1, 1, 1, 4).setBackground("#ff9999").setFontWeight("bold");
    }
    const timestamp = Utilities.formatDate(new Date(), "GMT+6:30", "dd/MM/yyyy HH:mm:ss");
    logSheet.appendRow([timestamp, functionName, error.toString(), JSON.stringify(contextData)]);
    notifyAdmin(`⚠️ *Error in ${functionName}*\n${error.toString()}`);
  } catch (e) { console.error("Logging failed: " + e); }
}

// ==================== TRIGGER SETUP ====================

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("onEdit").forSpreadsheet(SpreadsheetApp.openById(MASTER_SPREADSHEET_ID)).onEdit().create();
  SpreadsheetApp.getUi().alert("✅ Trigger installed!");
}

// ==================== SHOP ADMIN IDS (MENU) ====================

function onOpen() {
  const ui       = SpreadsheetApp.getUi();
  const menu     = ui.createMenu("🤖 Mahar Shwe Bot");
  menu.addItem("🛠️ Install Trigger", "installTrigger");
  const adminSub = ui.createMenu("👑 Admin IDs");
  adminSub.addItem("Mahar Shwe Admin", "setMaharShweAdminId");
  adminSub.addItem("AC Admin",         "setACAdminId");
  adminSub.addItem("The Light Admin",  "setTheLightAdminId");
  adminSub.addItem("BOBO Admin",       "setBOBOAdminId");
  adminSub.addItem("Power 9 Admin",    "setPower9AdminId");
  adminSub.addItem("Show All Admins",  "showShopAdminIds");
  menu.addSubMenu(adminSub);
  menu.addToUi();
}

function setMaharShweAdminId() { setShopAdminId("1133509292", "Mahar Shwe Mobile"); }
function setACAdminId()        { setShopAdminId("773931975",  "AC Mobile"); }
function setTheLightAdminId()  { setShopAdminId("627260859",  "The Light Mobile"); }
function setBOBOAdminId()      { setShopAdminId("367718950",  "BOBO Mobile"); }
function setPower9AdminId()    { setShopAdminId("1678965056", "Power 9 Mobile"); }

function setShopAdminId(gid, shopName) {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(`${shopName} Admin Chat ID`, "Enter Telegram numeric ID (e.g., 6961343629):", ui.ButtonSet.OK_CANCEL);
  if (response.getSelectedButton() === ui.Button.OK) {
    const chatId = response.getResponseText().trim();
    shopAdminIDs[gid] = chatId;
    PropertiesService.getScriptProperties().setProperty(`shopAdminID_${gid}`, chatId);
    ui.alert(`✅ ${shopName} Admin ID set to ${chatId || "(deleted)"}`);
  }
}

function showShopAdminIds() {
  loadShopAdminIDs();
  let msg = "📋 Current Shop Admin IDs:\n\n";
  for (let gid in MASTER_SHEET_CONFIG) {
    msg += `${MASTER_SHEET_CONFIG[gid].sheetName}: ${shopAdminIDs[gid] || "❌ not set"}\n`;
  }
  SpreadsheetApp.getUi().alert(msg);
}

// ==================== REPAIR TRACKING JSON API ====================

function doGet(e) {
  const params  = (e && e.parameter) ? e.parameter : {};
  const voucher = params.voucher || params.id || "";
  if (!voucher) return ContentService.createTextOutput("Mahar Shwe Repair Tracking API is active");
  try {
    const r = findRepair_(voucher);
    if (!r) return jsonOut_({ ok: false, found: false, message: "Voucher not found" });
    return jsonOut_({
      ok: true, found: true,
      voucher: r.repairId || voucher,
      customer: r.ownerName, customerName: r.ownerName, phone: "",
      model: r.model, issue: r.issue, shop: r.shopName,
      status: r.status, staffId: r.staffId,
    });
  } catch (err) {
    return jsonOut_({ ok: false, found: false, message: err.toString() });
  }
}
