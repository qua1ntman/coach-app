/**
 * CoachApp — Единый Google Apps Script (автосортировка Календаря + чекбоксы + Web App API)
 *
 * Включает:
 * 1. Меню «🏋️ CoachApp» (настройка секретного ключа API_TOKEN и ручная сортировка).
 * 2. Всю существующую автоматизацию из листа «📅 Календарь»:
 *    - sortTodayClientsFromCalendar() (триггер по времени 05:00–06:00)
 *    - onEdit(e) для чекбокса D1 («+МЦ») и чекбоксов «Зап. → ☐» на строках «День ...»
 *    - addNewMicrocycle_(sh, targetDateOpt)
 *    - fillDayFromPrevWeek_(sh, dayRow)
 * 3. JSON Web App API (doGet / doPost) для мобильного PWA на iPhone.
 */

const SKIP_SHEETS = new Set([
  "📊 Прогресс",
  "📈 Сводка",
  "_Шаблон (Девушки)",
  "_Шаблон (Парни)",
  "_Справочник",
  "📅 Календарь"
]);

const MEASUREMENT_RE = /^(рост|возраст|вес(\s+тела)?|обхват(\s|$)|талия|б[её]дра|бедро|грудь|шея|плечи(\s+обхват)?|правая\s+рука|левая\s+рука|голень|икры|живот|замеры|имт|%\s*жира)/i;
const WARMUP_RE = /^(разогрев|суставная|кардио|заминка|растяжка)/i;
const DAY_RE = /^день(?:\s|$)/i;
const PURE_NUM_RE = /^-?\d+(?:[.,]\d+)?$/;

// ============================================================
// 0. Меню таблицы и настройка секретного ключа API_TOKEN
// ============================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("🏋️ CoachApp")
    .addItem("Задать секретный ключ (API_TOKEN)", "promptSetApiToken")
    .addItem("Сортировать сегодняшних клиентов", "sortTodayClientsFromCalendar")
    .addToUi();
}

function promptSetApiToken() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const hasExisting = Boolean(props.getProperty("API_TOKEN"));
  const res = ui.prompt(
    "Секретный ключ CoachApp",
    (hasExisting ? "Ключ уже задан. Введите новый ключ для замены:\n" : "Придумайте надёжный секретный ключ (его нужно будет 1 раз ввести на iPhone):\n"),
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const token = String(res.getResponseText() || "").trim();
  if (token.length < 4) {
    ui.alert("Ключ слишком короткий (минимум 4 символа).");
    return;
  }
  props.setProperty("API_TOKEN", token);
  ui.alert("Готово! Секретный ключ API_TOKEN сохранён.");
}

// ============================================================
// 1. Автосортировка вкладок сегодняшних клиентов из Google Календаря
// ============================================================

function sortTodayClientsFromCalendar() {
  const ss = SpreadsheetApp.getActive();
  const tz = ss.getSpreadsheetTimeZone();
  const cfg = ss.getSheetByName("📅 Календарь");
  if (!cfg) return;
  const calName = String(cfg.getRange("B2").getValue() || "").trim();
  const targetPos = Math.max(1, Number(cfg.getRange("B3").getValue()) || 3);
  const filterColor = String(cfg.getRange("B4").getValue() || "2").trim();
  const cal = calName ? CalendarApp.getCalendarsByName(calName)[0] : CalendarApp.getDefaultCalendar();
  if (!cal) {
    cfg.getRange("B5").setValue("Календарь не найден");
    return;
  }
  const now = new Date();
  const dateIso = Utilities.formatDate(now, tz, "yyyy-MM-dd");
  const scheduled = fetchScheduledEvents_(ss, dateIso, cal, filterColor);

  const todayOrder = [];
  const logRows = [];
  scheduled.forEach(item => {
    logRows.push([item.startTime, item.eventTitle, item.matchedSheets.join(", ") || "—"]);
    item.matchedSheets.forEach(m => {
      if (!todayOrder.includes(m)) todayOrder.push(m);
    });
  });

  cfg.getRange("A8:C22").clearContent();
  if (logRows.length) cfg.getRange(8, 1, Math.min(logRows.length, 15), 3).setValues(logRows.slice(0, 15));
  cfg.getRange("B5").setValue(
    "Обновлено: " + Utilities.formatDate(now, tz, "dd.MM HH:mm") + " (клиентов: " + todayOrder.length + ")"
  );
  todayOrder.forEach((name, idx) => {
    const sh = ss.getSheetByName(name);
    if (sh) {
      ss.setActiveSheet(sh);
      ss.moveActiveSheet(targetPos + idx);
    }
  });
}

function promoteClientToToday_(ss, sheetName, tz) {
  if (!sheetName || SKIP_SHEETS.has(sheetName)) {
    return { moved: false, position: null };
  }
  const sh = ss.getSheetByName(sheetName);
  if (!sh) {
    return { moved: false, position: null };
  }

  const cfg = ss.getSheetByName("📅 Календарь");
  const targetPos = cfg ? Math.max(1, Number(cfg.getRange("B3").getValue()) || 3) : 3;
  const calName = cfg ? String(cfg.getRange("B2").getValue() || "").trim() : "";
  const filterColor = cfg ? String(cfg.getRange("B4").getValue() || "2").trim() : "2";

  const now = new Date();
  const dateIso = Utilities.formatDate(now, tz, "yyyy-MM-dd");
  const todayDdMm = Utilities.formatDate(now, tz, "dd.MM");
  const todayOrder = [];

  try {
    const cal = calName ? CalendarApp.getCalendarsByName(calName)[0] : CalendarApp.getDefaultCalendar();
    if (cal) {
      const scheduled = fetchScheduledEvents_(ss, dateIso, cal, filterColor);
      scheduled.forEach(item => {
        item.matchedSheets.forEach(m => {
          if (!todayOrder.includes(m)) todayOrder.push(m);
        });
      });
    }
  } catch (err) {
    // Если календарь временно недоступен, продолжаем опираясь на журнал в «📅 Календарь»
  }

  const totalSheets = ss.getNumSheets();
  const idxInCalendar = todayOrder.indexOf(sheetName);
  if (idxInCalendar !== -1) {
    const expectedPos = Math.min(totalSheets, targetPos + idxInCalendar);
    if (sh.getIndex() > targetPos + todayOrder.length) {
      ss.setActiveSheet(sh);
      ss.moveActiveSheet(expectedPos);
      return { moved: true, position: expectedPos };
    }
    return { moved: false, position: sh.getIndex() };
  }

  let logVals = [];
  let statusText = "";
  let statusIsToday = false;
  if (cfg) {
    statusText = String(cfg.getRange("B5").getValue() || "");
    statusIsToday = statusText.indexOf(todayDdMm) !== -1;
    logVals = cfg.getRange("A8:C22").getValues();
  }

  const extraTodayNames = [];
  if (statusIsToday) {
    for (let i = 0; i < logVals.length; i++) {
      const colA = String(logVals[i][0] || "").trim();
      const colC = String(logVals[i][2] || "").trim();
      if (colA === "Вне" && colC) {
        colC.split(",").map(s => s.trim()).filter(Boolean).forEach(n => {
          if (!extraTodayNames.includes(n) && !todayOrder.includes(n)) {
            extraTodayNames.push(n);
          }
        });
      }
    }
  }

  const existingExtraIdx = extraTodayNames.indexOf(sheetName);
  const slotOffset = existingExtraIdx !== -1 ? existingExtraIdx : extraTodayNames.length;
  const desiredPos = Math.min(totalSheets, targetPos + todayOrder.length + slotOffset);

  let moved = false;
  if (sh.getIndex() !== desiredPos) {
    ss.setActiveSheet(sh);
    ss.moveActiveSheet(desiredPos);
    moved = true;
  }

  if (cfg && existingExtraIdx === -1) {
    // Ищем первую пустую строку в A8:C22, не дублируя существующую запись для этого клиента
    const alreadyInLog = logVals.some(r => String(r[0] || "").trim() === "Вне" && String(r[2] || "").trim() === sheetName);
    if (!alreadyInLog) {
      let writeRow = -1;
      for (let i = 0; i < logVals.length; i++) {
        const empty = String(logVals[i][0] || "").trim() === "" &&
          String(logVals[i][1] || "").trim() === "" &&
          String(logVals[i][2] || "").trim() === "";
        if (empty) {
          writeRow = 8 + i;
          break;
        }
      }
      if (writeRow !== -1) {
        cfg.getRange(writeRow, 1, 1, 3).setValues([["Вне", sheetName, sheetName]]);
      }
    }
    if (statusIsToday) {
      const newCount = todayOrder.length + extraTodayNames.length + 1;
      if (/\(клиентов:\s*\d+\)/i.test(statusText)) {
        cfg.getRange("B5").setValue(statusText.replace(/\(клиентов:\s*\d+\)/i, "(клиентов: " + newCount + ")"));
      }
    }
  }

  return { moved: moved, position: desiredPos };
}

function createClientFromTemplate_(ss, payload, tz) {
  const cleanName = String(payload && payload.name || "").trim();
  if (!cleanName) {
    throw new Error("Введите имя нового клиента.");
  }
  if (cleanName.length > 80 || /[\[\]\*\?\/\\:]/.test(cleanName)) {
    throw new Error("Имя содержит недопустимые символы ([ ] * ? / \\ :) или слишком длинное.");
  }
  if (SKIP_SHEETS.has(cleanName)) {
    throw new Error("Это имя зарезервировано системой.");
  }

  const lowerName = cleanName.toLowerCase();
  const exists = ss.getSheets().some(s => String(s.getName() || "").trim().toLowerCase() === lowerName);
  if (exists) {
    throw new Error("Клиент «" + cleanName + "» уже существует в таблице.");
  }

  const gender = payload && payload.gender === "female" ? "female" : "male";
  const templateName = gender === "female" ? "_Шаблон (Девушки)" : "_Шаблон (Парни)";
  const tpl = ss.getSheetByName(templateName);
  if (!tpl) {
    throw new Error("Лист шаблона «" + templateName + "» не найден.");
  }

  const newSh = tpl.copyTo(ss);
  newSh.setName(cleanName);
  newSh.getRange("A1").setValue(cleanName);
  newSh.getRange("D1").setValue(false);

  const dateIso = resolveDateIso_(payload && payload.date, tz);
  const targetDate = Utilities.parseDate(dateIso + " 12:00:00", tz, "yyyy-MM-dd HH:mm:ss");
  const monday = getMondayDate_(targetDate, tz);
  newSh.getRange(1, 6).setValue(monday).setNumberFormat("dd.MM.yy").setFontSize(8).setFontColor("#475569");

  const todayIso = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
  let promoteResult = { moved: false, position: null };
  if (payload && payload.promoteToToday === true && dateIso === todayIso) {
    promoteResult = promoteClientToToday_(ss, cleanName, tz);
  }

  const client = readClientSheet_(ss, cleanName, dateIso);
  const allClients = getClientSheetNames_(ss);

  return {
    ok: true,
    client: client,
    allClients: allClients,
    templateName: templateName,
    moved: Boolean(promoteResult.moved),
    movedToPos: promoteResult.position
  };
}

// ============================================================
// 2. Чекбоксы D1 («+МЦ») и D на строках «День ...»
// ============================================================

function onEdit(e) {
  if (!e || !e.range) return;
  const row = e.range.getRow();
  const col = e.range.getColumn();
  if (col !== 4 || e.range.getNumRows() !== 1 || e.range.getNumColumns() !== 1) return;
  if (e.value !== "TRUE" && e.range.getValue() !== true) return;
  const sh = e.range.getSheet();
  const isAddMc = row === 1;
  let isFillDay = false;
  if (!isAddMc && row >= 3) {
    const label = String(sh.getRange(row, 1).getValue() || "").trim();
    if (DAY_RE.test(label)) isFillDay = true;
  }
  if (!isAddMc && !isFillDay) return;
  if (SKIP_SHEETS.has(sh.getName())) {
    e.range.setValue(false);
    return;
  }
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) {
    e.range.setValue(false);
    return;
  }
  try {
    if (isAddMc) addNewMicrocycle_(sh);
    else fillDayFromPrevWeek_(sh, row);
  } finally {
    e.range.setValue(false);
    lock.releaseLock();
  }
}

function isSplitSheet_(sh) {
  const g2 = String(sh.getRange("G2").getValue() || "").trim();
  if (!g2) return false;
  if (/^(?:мц|mc)(?:\s|\d|$)/i.test(g2)) return false;
  if (g2.toLowerCase() === "даник") return true;
  const e2 = String(sh.getRange("E2").getValue() || "").trim();
  const f2 = String(sh.getRange("F2").getValue() || "").trim().toLowerCase();
  const h2 = String(sh.getRange("H2").getValue() || "").trim().toLowerCase();
  const looksPaired = /\([^)]+\)/.test(e2) || sh.getName().indexOf("+") !== -1;
  return looksPaired && f2 === "повт" && h2 === "повт";
}

function addNewMicrocycle_(sh, targetDateOpt) {
  const isSplit = isSplitSheet_(sh);
  const cols = isSplit ? 4 : 2;
  const prevHeader = String(sh.getRange("E2").getValue() || "МЦ 0");
  const m = prevHeader.match(/\d+/);
  const nextNum = m ? Number(m[0]) + 1 : 1;
  const partnerName = isSplit ? (String(sh.getRange("G2").getValue() || "").trim() || "Даник") : "";
  sh.insertColumnsBefore(5, cols);
  sh.getRange(1, 5, 1, cols).clearContent().setBackground("#f1f5f9").setHorizontalAlignment("center");
  const tz = sh.getParent().getSpreadsheetTimeZone();
  const monday = getMondayDate_(targetDateOpt || new Date(), tz);
  sh.getRange(1, 6).setValue(monday).setNumberFormat("dd.MM.yy").setFontSize(8).setFontColor("#475569");
  sh.getRange(2, 5 + cols, 1, cols).setBackground("#1e293b");
  const hRange = sh
    .getRange(2, 5, 1, cols)
    .setBackground("#0f766e")
    .setFontColor("#ffffff")
    .setFontWeight("bold")
    .setFontSize(9)
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");
  const newLabel = isSplit ? "МЦ " + nextNum + " (П)" : "МЦ " + nextNum;
  if (isSplit) {
    hRange.setValues([[newLabel, "Повт", partnerName, "Повт"]]);
  } else {
    hRange.setValues([[newLabel, "Повт"]]);
  }
  const lastRow = Math.max(3, sh.getLastRow());
  if (lastRow >= 3) {
    const body = sh.getRange(3, 5, lastRow - 2, cols).setBackground("#ffffff").setFontSize(9).setHorizontalAlignment("center");
    body.setBorder(true, true, true, true, true, true, "#e2e8f0", SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(3, 6, lastRow - 2, 1).setNumberFormat("@").setFontColor("#475569");
    if (isSplit) sh.getRange(3, 8, lastRow - 2, 1).setNumberFormat("@").setFontColor("#475569");
    const names = sh.getRange(3, 1, lastRow - 2, 1).getValues();
    for (let i = 0; i < names.length; i++) {
      const nm = String(names[i][0] || "").trim();
      if (DAY_RE.test(nm)) sh.getRange(3 + i, 5, 1, cols).setBackground("#334155");
      else if (WARMUP_RE.test(nm)) sh.getRange(3 + i, 5, 1, cols).setBackground("#f8fafc");
    }
  }
  for (let c = 5; c < 5 + cols; c++) sh.setColumnWidth(c, 54);
  return newLabel;
}

function fillDayFromPrevWeek_(sh, dayRow) {
  const isSplit = isSplitSheet_(sh);
  const cols = isSplit ? 4 : 2;
  const maxCols = sh.getMaxColumns();
  if (maxCols < 5 + cols) return;
  const lastRow = sh.getLastRow();
  if (dayRow >= lastRow) return;
  const namesAll = sh.getRange(dayRow + 1, 1, lastRow - dayRow, 1).getValues();
  let count = 0;
  for (let i = 0; i < namesAll.length; i++) {
    const nm = String(namesAll[i][0] || "").trim();
    if (DAY_RE.test(nm)) break;
    count++;
  }
  if (count === 0) return;
  const maxOffsets = Math.min(3, Math.floor((maxCols - 4) / cols) - 1);
  if (maxOffsets < 1) return;
  const width = cols * (maxOffsets + 1);
  const grid = sh.getRange(dayRow + 1, 5, count, width).getValues();
  const out = grid.map(r => r.slice(0, cols));
  let changed = false;
  for (let i = 0; i < count; i++) {
    const nm = String(namesAll[i][0] || "").trim();
    if (!nm || WARMUP_RE.test(nm)) continue;
    const hasCur = out[i].some(v => v !== "" && v !== null && String(v).trim() !== "");
    if (hasCur) continue;
    for (let off = 1; off <= maxOffsets; off++) {
      const slice = grid[i].slice(off * cols, (off + 1) * cols);
      const hasPrev = slice.some(v => v !== "" && v !== null && String(v).trim() !== "");
      if (hasPrev) {
        out[i] = slice;
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;
  sh.getRange(dayRow + 1, 6, count, 1).setNumberFormat("@");
  if (isSplit) sh.getRange(dayRow + 1, 8, count, 1).setNumberFormat("@");
  sh.getRange(dayRow + 1, 5, count, cols).setValues(out);
}

// ============================================================
// 3. Web App JSON API (для PWA на iPhone)
// ============================================================

function doGet(e) {
  return jsonOut_({
    ok: true,
    service: "CoachApp API",
    version: "1.0.0"
  });
}

function doPost(e) {
  let body = {};
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    body = JSON.parse(raw);
  } catch (err) {
    return jsonOut_({ ok: false, error: "BAD_JSON", message: "Некорректный JSON-запрос." });
  }

  const storedToken = String(PropertiesService.getScriptProperties().getProperty("API_TOKEN") || "");
  if (!storedToken) {
    return jsonOut_({
      ok: false,
      error: "API_TOKEN_NOT_SET",
      message: "В таблице не задан API_TOKEN. Откройте меню «🏋️ CoachApp → Задать секретный ключ»."
    });
  }

  const incomingToken = String(body.token || "");
  if (!constantTimeEquals_(incomingToken, storedToken)) {
    return jsonOut_({
      ok: false,
      error: "UNAUTHORIZED",
      message: "Неверный секретный ключ."
    });
  }

  const ss = SpreadsheetApp.getActive();
  const tz = ss.getSpreadsheetTimeZone();
  const action = String(body.action || "");

  try {
    if (action === "ping") {
      const clientNames = getClientSheetNames_(ss);
      return jsonOut_({
        ok: true,
        tz: tz,
        spreadsheetName: ss.getName(),
        clientCount: clientNames.length,
        serverTime: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss")
      });
    }

    if (action === "getDayData") {
      const dateIso = resolveDateIso_(body.date, tz);
      return jsonOut_(handleGetDayData_(ss, dateIso, tz));
    }

    if (action === "getClient") {
      const sheetName = String(body.sheetName || "").trim();
      if (!sheetName) {
        return jsonOut_({ ok: false, error: "MISSING_SHEET", message: "Не указан лист клиента." });
      }
      const dateIso = resolveDateIso_(body.date, tz);
      const todayIso = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
      let promoteResult = { moved: false, position: null };
      if (body.promoteToToday === true && dateIso === todayIso) {
        const lock = LockService.getDocumentLock();
        if (lock.tryLock(5000)) {
          try {
            promoteResult = promoteClientToToday_(ss, sheetName, tz);
          } finally {
            lock.releaseLock();
          }
        }
      }
      const client = readClientSheet_(ss, sheetName, dateIso);
      return jsonOut_({
        ok: true,
        client: client,
        moved: Boolean(promoteResult.moved),
        movedToPos: promoteResult.position
      });
    }

    if (action === "createClient") {
      const lock = LockService.getDocumentLock();
      if (!lock.tryLock(10000)) {
        return jsonOut_({ ok: false, error: "LOCK_TIMEOUT", message: "Таблица занята другим обновлением. Повторите через пару секунд." });
      }
      try {
        const res = createClientFromTemplate_(ss, body, tz);
        return jsonOut_(res);
      } finally {
        lock.releaseLock();
      }
    }

    if (action === "saveWorkout") {
      const lock = LockService.getDocumentLock();
      if (!lock.tryLock(10000)) {
        return jsonOut_({ ok: false, error: "LOCK_TIMEOUT", message: "Таблица занята другим обновлением. Повторите через пару секунд." });
      }
      try {
        const res = saveSingleWorkout_(ss, body);
        return jsonOut_(res);
      } finally {
        lock.releaseLock();
      }
    }

    if (action === "saveBatch") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) {
        return jsonOut_({ ok: true, results: [] });
      }
      const lock = LockService.getDocumentLock();
      if (!lock.tryLock(10000)) {
        return jsonOut_({ ok: false, error: "LOCK_TIMEOUT", message: "Таблица занята другим обновлением. Повторите через пару секунд." });
      }
      try {
        const results = items.map(item => {
          try {
            return Object.assign({ sheetName: item.sheetName, dayIndex: item.dayIndex }, saveSingleWorkout_(ss, item));
          } catch (itemErr) {
            return {
              ok: false,
              sheetName: item.sheetName,
              dayIndex: item.dayIndex,
              error: "SAVE_FAILED",
              message: String(itemErr && itemErr.message ? itemErr.message : itemErr)
            };
          }
        });
        return jsonOut_({ ok: true, results: results });
      } finally {
        lock.releaseLock();
      }
    }

    return jsonOut_({ ok: false, error: "UNKNOWN_ACTION", message: "Неизвестное действие: " + action });
  } catch (err) {
    return jsonOut_({
      ok: false,
      error: "SERVER_ERROR",
      message: String(err && err.message ? err.message : err)
    });
  }
}

function handleGetDayData_(ss, dateIso, tz) {
  const cfg = ss.getSheetByName("📅 Календарь");
  const calName = cfg ? String(cfg.getRange("B2").getValue() || "").trim() : "";
  const filterColor = cfg ? String(cfg.getRange("B4").getValue() || "2").trim() : "2";
  const cal = calName ? CalendarApp.getCalendarsByName(calName)[0] : CalendarApp.getDefaultCalendar();
  if (!cal) {
    return { ok: false, error: "CALENDAR_NOT_FOUND", message: "Google Календарь не найден." };
  }

  const scheduledEvents = fetchScheduledEvents_(ss, dateIso, cal, filterColor);
  const clustered = clusterConcurrentSlots_(scheduledEvents);

  const scheduledClients = [];
  const clientCache = {};
  clustered.forEach(ev => {
    ev.matchedSheets.forEach(sheetName => {
      if (!clientCache[sheetName]) {
        try {
          clientCache[sheetName] = readClientSheet_(ss, sheetName, dateIso);
        } catch (err) {
          clientCache[sheetName] = null;
        }
      }
      if (!clientCache[sheetName]) return;
      scheduledClients.push({
        slotId: ev.eventId + "::" + sheetName,
        eventTitle: ev.eventTitle,
        startTime: ev.startTime,
        endTime: ev.endTime,
        startHour: ev.startHour,
        startMinutes: ev.startMinutes,
        groupId: ev.groupId,
        groupSize: ev.groupSize,
        groupColorIndex: ev.groupColorIndex,
        sheetName: sheetName,
        client: clientCache[sheetName]
      });
    });
  });

  // Пересчитать groupSize по числу реальных карточек клиентов в группе
  const groupCounts = {};
  scheduledClients.forEach(sc => {
    groupCounts[sc.groupId] = (groupCounts[sc.groupId] || 0) + 1;
  });
  scheduledClients.forEach(sc => {
    sc.groupSize = groupCounts[sc.groupId] || 1;
  });

  const allClients = getClientSheetNames_(ss);
  const exerciseCatalog = readExerciseCatalog_(ss);

  return {
    ok: true,
    date: dateIso,
    tz: tz,
    mondayIso: mondayIsoOf_(dateIso),
    scheduled: scheduledClients,
    allClients: allClients,
    exerciseCatalog: exerciseCatalog,
    serverTime: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss")
  };
}

function fetchScheduledEvents_(ss, dateIso, cal, filterColor) {
  const tz = ss.getSpreadsheetTimeZone();
  const cfg = ss.getSheetByName("📅 Календарь");
  const start = Utilities.parseDate(dateIso + " 00:00:00", tz, "yyyy-MM-dd HH:mm:ss");
  const end = Utilities.parseDate(dateIso + " 23:59:59", tz, "yyyy-MM-dd HH:mm:ss");
  const isMonday = Number(Utilities.formatDate(start, tz, "u")) === 1;

  const events = cal.getEvents(start, end).filter(ev => {
    if (filterColor && String(ev.getColor()) !== filterColor) return false;
    if (isMonday && Number(Utilities.formatDate(ev.getStartTime(), tz, "H")) < 9) return false;
    return true;
  });

  const aliasMap = {};
  if (cfg) {
    const aliasRows = cfg.getRange("D2:E100").getValues();
    aliasRows.forEach(r => {
      if (r[0] && r[1]) {
        aliasMap[String(r[0]).trim().toLowerCase()] = String(r[1])
          .split(",")
          .map(s => s.trim())
          .filter(Boolean);
      }
    });
  }

  const clientNames = getClientSheetNames_(ss);
  const out = [];
  events
    .sort((a, b) => a.getStartTime() - b.getStartTime())
    .forEach((ev, idx) => {
      const title = String(ev.getTitle() || "").trim();
      const low = title.toLowerCase();
      let matches = aliasMap[low] || [];
      if (!matches.length) {
        const found = clientNames.find(n => low === n.toLowerCase() || low.includes(n.toLowerCase()));
        if (found) matches = [found];
      }
      const st = ev.getStartTime();
      const et = ev.getEndTime();
      const startTimeStr = Utilities.formatDate(st, tz, "HH:mm");
      const endTimeStr = Utilities.formatDate(et, tz, "HH:mm");
      const startHour = Number(Utilities.formatDate(st, tz, "H"));
      const startMin = Number(Utilities.formatDate(st, tz, "m"));
      const endHour = Number(Utilities.formatDate(et, tz, "H"));
      const endMin = Number(Utilities.formatDate(et, tz, "m"));

      out.push({
        eventId: ev.getId ? ev.getId() : ("ev_" + idx),
        eventTitle: title,
        startTime: startTimeStr,
        endTime: endTimeStr,
        startHour: startHour,
        startMinutes: startHour * 60 + startMin,
        endMinutes: Math.max(startHour * 60 + startMin + 30, endHour * 60 + endMin),
        matchedSheets: matches.filter(m => clientNames.indexOf(m) !== -1)
      });
    });

  return out;
}

function clusterConcurrentSlots_(events) {
  const list = events.slice().sort((a, b) => a.startMinutes - b.startMinutes);
  let groupSeq = 0;
  let curGroupEnd = -1;
  let curGroupHour = -1;
  let curGroupId = "";
  let multiColorIdx = 0;
  const groups = {};

  list.forEach(ev => {
    const sameHour = ev.startHour === curGroupHour;
    const overlaps = ev.startMinutes < curGroupEnd;
    if (!curGroupId || (!sameHour && !overlaps)) {
      groupSeq++;
      curGroupId = "grp_" + groupSeq;
      curGroupHour = ev.startHour;
      curGroupEnd = ev.endMinutes;
      groups[curGroupId] = [];
    } else {
      curGroupEnd = Math.max(curGroupEnd, ev.endMinutes);
    }
    ev.groupId = curGroupId;
    groups[curGroupId].push(ev);
  });

  Object.keys(groups).forEach(gid => {
    const members = groups[gid];
    const totalSheets = members.reduce((acc, ev) => acc + Math.max(1, ev.matchedSheets.length), 0);
    const colorIdx = totalSheets > 1 ? (multiColorIdx++ % 5) : -1;
    members.forEach(ev => {
      ev.groupSize = totalSheets;
      ev.groupColorIndex = colorIdx;
    });
  });

  return list;
}

function getClientSheetNames_(ss) {
  return ss
    .getSheets()
    .map(s => s.getName())
    .filter(n => !SKIP_SHEETS.has(n));
}

function readExerciseCatalog_(ss) {
  const ref = ss.getSheetByName("_Справочник");
  if (!ref) return [];
  const lastRow = ref.getLastRow();
  if (lastRow < 2) return [];
  const values = ref.getRange(2, 1, lastRow - 1, 1).getValues();
  const seen = new Set();
  const out = [];
  values.forEach(r => {
    const name = String(r[0] || "").trim();
    if (!name || MEASUREMENT_RE.test(name) || WARMUP_RE.test(name)) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  });
  return out;
}

function readClientSheet_(ss, sheetName, targetDateIso) {
  const sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error("Лист «" + sheetName + "» не найден.");

  const tz = ss.getSpreadsheetTimeZone();
  const isSplit = isSplitSheet_(sh);
  const cols = isSplit ? 4 : 2;
  const maxCols = sh.getMaxColumns();
  const lastRow = Math.max(2, sh.getLastRow());
  const numOffsets = Math.max(1, Math.min(12, Math.floor((maxCols - 4) / cols)));
  const dataWidth = cols * numOffsets;

  const headerVals = sh.getRange(1, 1, 2, Math.min(maxCols, 8)).getValues();
  const row1 = headerVals[0] || [];
  const row2 = headerVals[1] || [];

  const bodyWeightRaw = row1[2];
  const bodyWeight = bodyWeightRaw !== "" && bodyWeightRaw !== null && bodyWeightRaw !== undefined
    ? formatDisplayCell_(bodyWeightRaw)
    : "";

  const f1Raw = row1[5];
  const mcDateInfo = parseSheetDate_(f1Raw, tz);
  const targetMondayIso = mondayIsoOf_(targetDateIso);
  const isCurrentMcThisWeek = Boolean(mcDateInfo.iso && mondayIsoOf_(mcDateInfo.iso) === targetMondayIso);

  const currentMcLabel = String(row2[4] || "МЦ 1").trim();
  const partnerName = isSplit ? (String(row2[6] || "Даник").trim() || "Даник") : "";
  const mNum = currentMcLabel.match(/\d+/);
  const nextNum = mNum ? Number(mNum[0]) + 1 : 1;
  const nextMcLabel = isSplit ? ("МЦ " + nextNum + " (П)") : ("МЦ " + nextNum);

  const mcLabels = [];
  const mcHistory = [];
  if (lastRow >= 2 && dataWidth > 0) {
    const mcDateRow = sh.getRange(1, 5, 1, dataWidth).getValues()[0];
    const mcHeaderRow = sh.getRange(2, 5, 1, dataWidth).getValues()[0];
    for (let off = 0; off < numOffsets; off++) {
      const lbl = String(mcHeaderRow[off * cols] || "").trim();
      mcLabels.push(lbl);
      const rawDt = mcDateRow[off * cols + 1];
      const dtInfo = parseSheetDate_(rawDt, tz);
      mcHistory.push({
        index: off,
        label: lbl || ("МЦ-" + off),
        dateLabel: dtInfo.label || ""
      });
    }
  }

  const days = [];
  if (lastRow >= 3) {
    const numRows = lastRow - 2;
    const namesRange = sh.getRange(3, 1, numRows, 1);
    const names = namesRange.getValues();
    const bgs = namesRange.getBackgrounds();
    const pctVals = sh.getRange(3, 3, numRows, 1).getDisplayValues();
    const notesVals = sh.getRange(3, 4, numRows, 1).getValues();
    const gridVals = dataWidth > 0 ? sh.getRange(3, 5, numRows, dataWidth).getValues() : [];

    let curDay = null;
    let seenCardioInDay = false;

    for (let i = 0; i < numRows; i++) {
      const rowNum = 3 + i;
      const name = String(names[i][0] || "").trim();
      if (!name) continue;

      if (DAY_RE.test(name)) {
        curDay = {
          index: days.length,
          name: name,
          shortName: normalizeDayShortName_(name),
          rowNum: rowNum,
          rows: [],
          hasCurrentData: false
        };
        days.push(curDay);
        seenCardioInDay = false;
        continue;
      }

      if (MEASUREMENT_RE.test(name)) continue;

      if (!curDay) {
        curDay = {
          index: days.length,
          name: "День 1",
          shortName: "Д1",
          rowNum: 0,
          rows: [],
          hasCurrentData: false
        };
        days.push(curDay);
      }

      const isWarmup = WARMUP_RE.test(name);
      if (/^кардио/i.test(name)) seenCardioInDay = true;

      const bgHex = String(bgs[i][0] || "#ffffff");
      const blockColor = isWarmup ? "warmup" : classifyBlockColor_(bgHex);

      const gridRow = gridVals[i] || [];
      const historySlices = [];
      for (let off = 0; off < numOffsets; off++) {
        const slice = [];
        for (let c = 0; c < cols; c++) {
          slice.push(formatDisplayCell_(gridRow[off * cols + c]));
        }
        historySlices.push(slice);
      }

      const currentValues = historySlices[0] || new Array(cols).fill("");
      const hasCurrent = currentValues.some(v => v !== "");
      let prevValues = new Array(cols).fill("");
      const prevLimit = Math.min(3, historySlices.length - 1);
      for (let off = 1; off <= prevLimit; off++) {
        if (historySlices[off].some(v => v !== "")) {
          prevValues = historySlices[off];
          break;
        }
      }
      const latestValues = hasCurrent ? currentValues : prevValues;
      const hasAnyHistory = historySlices.some(sl => sl.some(v => v !== ""));
      const isArchive = !isWarmup && seenCardioInDay && blockColor === "neutral" && !hasAnyHistory;

      if (!isWarmup && !isArchive && hasCurrent) {
        curDay.hasCurrentData = true;
      }

      const noteVal = notesVals[i][0];
      const note = (typeof noteVal === "boolean" || noteVal === null || noteVal === undefined)
        ? ""
        : String(noteVal).trim();

      curDay.rows.push({
        rowNum: rowNum,
        name: name,
        isWarmup: isWarmup,
        isArchive: isArchive,
        blockColor: blockColor,
        pct: String((pctVals[i] && pctVals[i][0]) || "").trim(),
        note: note,
        currentValues: currentValues,
        prevValues: prevValues,
        latestValues: latestValues,
        history: historySlices.map((vals, off) => ({
          label: mcLabels[off] || ("МЦ-" + off),
          values: vals
        }))
      });
    }
  }

  const isCurrentMcEmpty = days.every(d => !d.hasCurrentData);
  const defaultMcMode = (isCurrentMcThisWeek || isCurrentMcEmpty) ? "current" : "new";

  return {
    sheetName: sheetName,
    displayName: String(row1[0] || sheetName).trim() || sheetName,
    bodyWeight: bodyWeight,
    isSplit: isSplit,
    partnerName: partnerName,
    cols: cols,
    currentMcLabel: currentMcLabel,
    nextMcLabel: nextMcLabel,
    mcDateIso: mcDateInfo.iso,
    mcDateLabel: mcDateInfo.label,
    isCurrentMcThisWeek: isCurrentMcThisWeek,
    isCurrentMcEmpty: isCurrentMcEmpty,
    defaultMcMode: defaultMcMode,
    mcHistory: mcHistory,
    days: days
  };
}

function saveSingleWorkout_(ss, payload) {
  const sheetName = String(payload.sheetName || "").trim();
  const sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error("Лист «" + sheetName + "» не найден.");

  const tz = ss.getSpreadsheetTimeZone();
  const targetDateIso = resolveDateIso_(payload.date, tz);
  const targetDate = Utilities.parseDate(targetDateIso + " 12:00:00", tz, "yyyy-MM-dd HH:mm:ss");
  const isSplit = isSplitSheet_(sh);
  const cols = isSplit ? 4 : 2;
  const mcMode = payload.mcMode === "new" ? "new" : "current";
  const expectedMcLabel = String(payload.expectedMcLabel || "").trim();

  let createdNewMc = false;
  const actualHeaderBefore = String(sh.getRange("E2").getValue() || "").trim();

  // Защита от дублей при повторной отправке: добавляем МЦ только если E2 ещё не сдвинулся вперёд
  if (mcMode === "new") {
    if (!expectedMcLabel || actualHeaderBefore === expectedMcLabel) {
      addNewMicrocycle_(sh, targetDate);
      createdNewMc = true;
    }
  } else {
    // Если текущий МЦ пустой/без даты в F1 — ставим дату понедельника целевой недели
    const f1Val = sh.getRange(1, 6).getValue();
    if (!f1Val) {
      const monday = getMondayDate_(targetDate, tz);
      sh.getRange(1, 6).setValue(monday).setNumberFormat("dd.MM.yy").setFontSize(8).setFontColor("#475569");
    }
  }

  const targetMcLabel = String(sh.getRange("E2").getValue() || "").trim();

  // Добавляем новые упражнения (если есть) до записи значений и учитываем смещение строк ниже
  const newExercises = Array.isArray(payload.newExercises) ? payload.newExercises : [];
  const insertedRowNums = [];
  const shiftPoints = [];
  if (newExercises.length) {
    const dayIndex = Math.max(0, Number(payload.dayIndex) || 0);
    const refFormulaRow = findFormulaTemplateRow_(sh);
    newExercises.forEach(ne => {
      const name = String(ne.name || "").trim();
      if (!name) return;
      const insertAfter = findInsertAfterRowForDay_(sh, dayIndex);
      sh.insertRowAfter(insertAfter);
      const r = insertAfter + 1;
      shiftPoints.push(r);

      // Копируем формулы B:C из существующей строки упражнения (с автосмещением ссылок)
      if (refFormulaRow > 0) {
        const srcRow = refFormulaRow >= r ? refFormulaRow + 1 : refFormulaRow;
        sh.getRange(srcRow, 2, 1, 2).copyTo(
          sh.getRange(r, 2, 1, 2),
          SpreadsheetApp.CopyPasteType.PASTE_FORMULA,
          false
        );
      }

      const prevBg = insertAfter >= 3 ? String(sh.getRange(insertAfter, 1).getBackground() || "#f1f5f9") : "#f1f5f9";
      const safeBg = WARMUP_RE.test(String(sh.getRange(insertAfter, 1).getValue() || "")) ? "#f1f5f9" : prevBg;

      sh.getRange(r, 1).setValue(name).setBackground(safeBg).setHorizontalAlignment("left").setVerticalAlignment("middle").setFontSize(9);
      sh.getRange(r, 4).setNumberFormat("@");

      const dataRange = sh.getRange(r, 5, 1, cols);
      dataRange.setBackground("#ffffff").setFontSize(9).setHorizontalAlignment("center").setVerticalAlignment("middle");
      dataRange.setBorder(true, true, true, true, true, true, "#e2e8f0", SpreadsheetApp.BorderStyle.SOLID);
      sh.getRange(r, 6).setNumberFormat("@").setFontColor("#475569");
      if (isSplit) sh.getRange(r, 8).setNumberFormat("@").setFontColor("#475569");

      insertedRowNums.push({ rowNum: r, item: ne });
    });
  }

  // Запись изменённых существующих строк (с учётом смещения от вставок выше)
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  rows.forEach(item => {
    let r = Number(item.rowNum);
    if (!r || r < 3) return;
    shiftPoints.forEach(pt => {
      if (r >= pt) r += 1;
    });
    writeRowValuesAndNote_(sh, r, item, isSplit, cols);
  });

  // Запись значений только что добавленных упражнений
  insertedRowNums.forEach(entry => {
    writeRowValuesAndNote_(sh, entry.rowNum, {
      values: entry.item.values || [],
      skipped: false,
      note: entry.item.note || "",
      noteChanged: Boolean(String(entry.item.note || "").trim())
    }, isSplit, cols);
  });

  return {
    ok: true,
    createdNewMc: createdNewMc,
    targetMcLabel: targetMcLabel,
    client: readClientSheet_(ss, sheetName, targetDateIso)
  };
}

function writeRowValuesAndNote_(sh, rowNum, item, isSplit, cols) {
  const skipped = Boolean(item.skipped);
  const rawVals = Array.isArray(item.values) ? item.values : [];

  // Вес (E, и G для сплита)
  const w1 = skipped ? "" : parseWriteWeight_(rawVals[0]);
  sh.getRange(rowNum, 5).setValue(w1);

  // Повторы (F) — ВСЕГДА текстовый формат @ перед записью
  const r1 = skipped ? "" : String(rawVals[1] === null || rawVals[1] === undefined ? "" : rawVals[1]).trim();
  sh.getRange(rowNum, 6).setNumberFormat("@").setValue(r1);

  if (isSplit) {
    const w2 = skipped ? "" : parseWriteWeight_(rawVals[2]);
    sh.getRange(rowNum, 7).setValue(w2);
    const r2 = skipped ? "" : String(rawVals[3] === null || rawVals[3] === undefined ? "" : rawVals[3]).trim();
    sh.getRange(rowNum, 8).setNumberFormat("@").setValue(r2);
  }

  // Заметка в D — только если изменена пользователем и строка не «День ...»
  if (item.noteChanged === true && rowNum >= 3) {
    const label = String(sh.getRange(rowNum, 1).getValue() || "").trim();
    if (!DAY_RE.test(label)) {
      sh.getRange(rowNum, 4).setNumberFormat("@").setValue(String(item.note || "").trim());
    }
  }
}

function findFormulaTemplateRow_(sh) {
  const lastRow = sh.getLastRow();
  if (lastRow < 3) return 0;
  const formulas = sh.getRange(3, 2, lastRow - 2, 1).getFormulas();
  for (let i = 0; i < formulas.length; i++) {
    if (String(formulas[i][0] || "").trim().startsWith("=")) {
      return 3 + i;
    }
  }
  return 0;
}

function findInsertAfterRowForDay_(sh, targetDayIndex) {
  const lastRow = sh.getLastRow();
  if (lastRow < 3) return 2;
  const names = sh.getRange(3, 1, lastRow - 2, 1).getValues();
  let curDayIdx = -1;
  let dayStart = 0;
  let dayEnd = lastRow;
  let cardioRow = 0;

  for (let i = 0; i < names.length; i++) {
    const r = 3 + i;
    const nm = String(names[i][0] || "").trim();
    if (!nm) continue;
    if (DAY_RE.test(nm)) {
      if (curDayIdx === targetDayIndex) {
        dayEnd = r - 1;
        break;
      }
      curDayIdx++;
      dayStart = r;
      cardioRow = 0;
      continue;
    }
    if (curDayIdx === targetDayIndex) {
      if (MEASUREMENT_RE.test(nm)) {
        dayEnd = r - 1;
        break;
      }
      if (/^кардио/i.test(nm) && !cardioRow) {
        cardioRow = r;
      }
      dayEnd = r;
    }
  }

  if (cardioRow > dayStart) return cardioRow - 1;
  if (dayEnd >= dayStart && dayStart >= 3) return dayEnd;
  return lastRow;
}

// ============================================================
// 4. Вспомогательные функции
// ============================================================

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function constantTimeEquals_(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  let diff = sa.length ^ sb.length;
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function resolveDateIso_(dateInput, tz) {
  const s = String(dateInput || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
}

function getMondayDate_(dateObj, tz) {
  const dow = Number(Utilities.formatDate(dateObj, tz, "u")); // 1=Пн .. 7=Вс
  const y = Number(Utilities.formatDate(dateObj, tz, "yyyy"));
  const mo = Number(Utilities.formatDate(dateObj, tz, "MM")) - 1;
  const da = Number(Utilities.formatDate(dateObj, tz, "dd"));
  const mondayIso = Utilities.formatDate(new Date(Date.UTC(y, mo, da - (dow - 1))), "UTC", "yyyy-MM-dd");
  return Utilities.parseDate(mondayIso, tz, "yyyy-MM-dd");
}

function mondayIsoOf_(dateIso) {
  const parts = String(dateIso).split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
  dt.setUTCDate(dt.getUTCDate() - (dow - 1));
  return dt.toISOString().slice(0, 10);
}

function parseSheetDate_(raw, tz) {
  if (!raw) return { iso: "", label: "" };
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return {
      iso: Utilities.formatDate(raw, tz, "yyyy-MM-dd"),
      label: Utilities.formatDate(raw, tz, "dd.MM.yy")
    };
  }
  const s = String(raw).trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yyyy = m[3].length === 2 ? ("20" + m[3]) : m[3];
    return {
      iso: yyyy + "-" + mm + "-" + dd,
      label: dd + "." + mm + "." + yyyy.slice(-2)
    };
  }
  return { iso: "", label: s };
}

function formatDisplayCell_(v) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    return String(Math.round(v * 100) / 100).replace(".", ",");
  }
  if (v instanceof Date && !isNaN(v.getTime())) {
    return String(v.getDate()).padStart(2, "0") + "." + String(v.getMonth() + 1).padStart(2, "0");
  }
  return String(v).trim();
}

function parseWriteWeight_(raw) {
  const s = String(raw === null || raw === undefined ? "" : raw).trim();
  if (!s) return "";
  if (PURE_NUM_RE.test(s)) {
    return Number(s.replace(",", "."));
  }
  return s;
}

function normalizeDayShortName_(name) {
  const low = String(name || "").toLowerCase();
  if (low.includes("доп")) return "Доп";
  const m = low.match(/\d+/);
  if (m) return "День " + m[0];
  return name;
}

function classifyBlockColor_(hex) {
  const clean = String(hex || "").replace("#", "").trim();
  if (clean.length !== 6) return "neutral";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 0.035 || l > 0.975 || l < 0.25) return "neutral";
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  if (s < 0.1) return "neutral";
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  const deg = h * 360;
  if (deg >= 75 && deg < 165) return "mint";
  if (deg >= 15 && deg < 65) return "peach";
  if (deg >= 180 && deg < 245) return "blue";
  if (deg >= 245 && deg < 295) return "lavender";
  if (deg >= 295 || deg < 15) return "pink";
  return "neutral";
}
