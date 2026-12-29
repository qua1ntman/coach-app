/**
 * Центральное хранилище состояния и локальные оффлайн-черновики в localStorage.
 */

import { computeAutoDayIndex, computeDefaultMcMode, resolveInitialRowState, toIsoDate } from './utils.js';

const DRAFTS_KEY = 'coach_pwa_drafts_v1';
const EXTRAS_KEY = 'coach_pwa_extras_v1';
const SENT_KEY = 'coach_pwa_sent_v1';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage quota safeguard
  }
}

export class AppState {
  constructor() {
    this.dateIso = toIsoDate(new Date());
    this.scheduled = [];         // карточки из календаря (с groupId, groupSize, startTime)
    this.extraClients = [];      // добавленные вручную клиенты на эту дату
    this.clientsMap = new Map(); // sheetName -> ClientWorkoutData
    this.allClients = [];
    this.exerciseCatalog = [];
    this.activeSlotIndex = 0;

    // UI per-client state (non-persisted selection cache)
    this.selectedDayByClient = new Map(); // sheetName -> dayIndex
    this.mcModeOverrideByKey = new Map(); // `${sheetName}::${dayIndex}` -> 'current' | 'new'
    this.templateMcByKey = new Map(); // `${sheetName}::${dayIndex}::${mcMode}` -> number | null
    this.focusedCell = null; // { sheetName, rowNum, colIdx, isNew? }
    this.expandedNotes = new Set(); // `${sheetName}::${rowNum}`
    this.expandedArchiveDays = new Set(); // `${sheetName}::${dayIndex}`

    // Persisted maps
    this.drafts = readJson(DRAFTS_KEY, {});
    this.extrasByDate = readJson(EXTRAS_KEY, {});
    this.sentByDate = readJson(SENT_KEY, {});
  }

  _draftKey(sheetName, dayIndex, mcMode, dateIso = this.dateIso) {
    return `${dateIso}::${sheetName}::${dayIndex}::${mcMode}`;
  }

  _sentKey(sheetName) {
    return `${this.dateIso}::${sheetName}`;
  }

  setDayPayload(payload) {
    this.dateIso = payload.date || this.dateIso;
    this.scheduled = Array.isArray(payload.scheduled) ? payload.scheduled : [];
    this.allClients = Array.isArray(payload.allClients) ? payload.allClients : [];
    this.exerciseCatalog = Array.isArray(payload.exerciseCatalog) ? payload.exerciseCatalog : [];
    this.clientsMap.clear();
    this.selectedDayByClient.clear();
    this.mcModeOverrideByKey.clear();
    this.templateMcByKey.clear();
    this.focusedCell = null;

    this.scheduled.forEach((sc) => {
      if (sc.client) {
        this.clientsMap.set(sc.sheetName, sc.client);
      }
    });

    this.extraClients = Array.isArray(this.extrasByDate[this.dateIso])
      ? this.extrasByDate[this.dateIso].filter((name) => !this.scheduled.some((s) => s.sheetName === name))
      : [];
  }

  setClientData(client) {
    if (!client || !client.sheetName) return;
    this.clientsMap.set(client.sheetName, client);
    this.scheduled.forEach((sc) => {
      if (sc.sheetName === client.sheetName) sc.client = client;
    });
  }

  setAllClients(list) {
    if (Array.isArray(list)) {
      this.allClients = [...list];
    }
  }

  addExtraClient(client) {
    if (!client || !client.sheetName) return -1;
    this.clientsMap.set(client.sheetName, client);
    const items = this.getWheelItems();
    const existingIdx = items.findIndex((it) => it.sheetName === client.sheetName);
    if (existingIdx >= 0) return existingIdx;

    this.extraClients.push(client.sheetName);
    this.extrasByDate[this.dateIso] = [...this.extraClients];
    writeJson(EXTRAS_KEY, this.extrasByDate);
    return this.getWheelItems().findIndex((it) => it.sheetName === client.sheetName);
  }

  getWheelItems() {
    const base = this.scheduled.map((sc) => ({
      slotId: sc.slotId,
      sheetName: sc.sheetName,
      displayName: sc.client?.displayName || sc.sheetName,
      eventTitle: sc.eventTitle,
      startTime: sc.startTime,
      endTime: sc.endTime,
      startMinutes: sc.startMinutes,
      groupId: sc.groupId,
      groupSize: sc.groupSize,
      groupColorIndex: sc.groupColorIndex,
      isExtra: false,
      isSplit: Boolean(sc.client?.isSplit)
    }));

    const extras = this.extraClients.map((name) => {
      const cl = this.clientsMap.get(name);
      return {
        slotId: `extra::${name}`,
        sheetName: name,
        displayName: cl?.displayName || name,
        eventTitle: name,
        startTime: 'Вне',
        endTime: '',
        startMinutes: 9999,
        groupId: `extra_${name}`,
        groupSize: 1,
        groupColorIndex: -1,
        isExtra: true,
        isSplit: Boolean(cl?.isSplit)
      };
    });

    return [...base, ...extras];
  }

  getActiveItem() {
    const items = this.getWheelItems();
    if (!items.length) return null;
    const clamped = Math.max(0, Math.min(this.activeSlotIndex, items.length - 1));
    this.activeSlotIndex = clamped;
    return items[clamped];
  }

  getActiveClient() {
    const item = this.getActiveItem();
    if (!item) return null;
    return this.clientsMap.get(item.sheetName) || null;
  }

  getMcMode(sheetName, dayIndex = this.getSelectedDayIndex(sheetName)) {
    const key = `${sheetName}::${dayIndex}`;
    if (this.mcModeOverrideByKey.has(key)) {
      return this.mcModeOverrideByKey.get(key);
    }
    const cl = this.clientsMap.get(sheetName);
    return computeDefaultMcMode(cl, this.dateIso, dayIndex);
  }

  setMcMode(sheetName, mode, dayIndex = this.getSelectedDayIndex(sheetName)) {
    const key = `${sheetName}::${dayIndex}`;
    this.mcModeOverrideByKey.set(key, mode === 'new' ? 'new' : 'current');
  }

  clearMcModeOverrides(sheetName) {
    const prefix = `${sheetName}::`;
    for (const key of [...this.mcModeOverrideByKey.keys()]) {
      if (key.startsWith(prefix)) this.mcModeOverrideByKey.delete(key);
    }
  }

  getSelectedDayIndex(sheetName) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl || !cl.days?.length) return 0;
    if (this.selectedDayByClient.has(sheetName)) {
      return Math.max(0, Math.min(this.selectedDayByClient.get(sheetName), cl.days.length - 1));
    }
    const autoIdx = computeAutoDayIndex(cl);
    this.selectedDayByClient.set(sheetName, autoIdx);
    return autoIdx;
  }

  setSelectedDayIndex(sheetName, idx) {
    this.selectedDayByClient.set(sheetName, idx);
    this.focusedCell = null;
  }

  getDraft(sheetName, dayIndex, mcMode) {
    const key = this._draftKey(sheetName, dayIndex, mcMode);
    if (!this.drafts[key]) {
      return { rows: {}, newExercises: [], updatedAt: 0 };
    }
    return this.drafts[key];
  }

  _ensureDraft(sheetName, dayIndex, mcMode) {
    const key = this._draftKey(sheetName, dayIndex, mcMode);
    if (!this.drafts[key]) {
      this.drafts[key] = { rows: {}, newExercises: [], updatedAt: Date.now() };
    }
    return this.drafts[key];
  }

  _persistDrafts() {
    writeJson(DRAFTS_KEY, this.drafts);
  }

  getTemplateMcIndex(sheetName, dayIndex = this.getSelectedDayIndex(sheetName), mcMode = this.getMcMode(sheetName, dayIndex)) {
    const key = `${sheetName}::${dayIndex}::${mcMode}`;
    if (!this.templateMcByKey.has(key)) return null;
    const val = this.templateMcByKey.get(key);
    return typeof val === 'number' && val >= 0 ? val : null;
  }

  setTemplateMcIndex(sheetName, dayIndex, mcMode, mcIdx) {
    const key = `${sheetName}::${dayIndex}::${mcMode}`;
    const normalized = mcIdx === null || mcIdx === undefined ? null : Number(mcIdx);
    this.templateMcByKey.set(key, normalized);

    // Сбрасываем ручные правки/пропуски значений в текущем черновике дня,
    // но сохраняем заметки и добавленные вручную упражнения
    const draftKey = this._draftKey(sheetName, dayIndex, mcMode);
    const draft = this.drafts[draftKey];
    if (draft && draft.rows) {
      const nextRows = {};
      Object.entries(draft.rows).forEach(([rowKey, r]) => {
        if (r && r.noteChanged) {
          nextRows[rowKey] = {
            values: [],
            touched: [],
            skipped: false,
            note: r.note,
            noteChanged: true
          };
        }
      });
      draft.rows = nextRows;
      draft.updatedAt = Date.now();
      this._persistDrafts();
    }
    this.focusedCell = null;
  }

  clearTemplateMc(sheetName) {
    const prefix = `${sheetName}::`;
    for (const key of [...this.templateMcByKey.keys()]) {
      if (key.startsWith(prefix)) this.templateMcByKey.delete(key);
    }
  }

  getEffectiveRow(client, dayIndex, mcMode, exercise) {
    const draft = this.getDraft(client.sheetName, dayIndex, mcMode);
    const dRow = draft.rows[String(exercise.rowNum)];
    const templateMcIndex = this.getTemplateMcIndex(client.sheetName, dayIndex, mcMode);
    const init = resolveInitialRowState(exercise, mcMode, client.cols, templateMcIndex);
    if (!dRow) {
      return {
        values: init.values,
        source: init.source,
        prevRef: init.prevRef,
        skipped: false,
        note: exercise.note || '',
        noteChanged: false,
        touched: new Array(client.cols).fill(false),
        dirty: false
      };
    }

    const values = [...init.values];
    const touched = Array.isArray(dRow.touched) ? [...dRow.touched] : new Array(client.cols).fill(false);
    if (Array.isArray(dRow.values)) {
      for (let i = 0; i < client.cols; i++) {
        if (dRow.values[i] !== undefined) values[i] = dRow.values[i];
      }
    }
    const anyTouched = touched.some(Boolean);
    const skipped = Boolean(dRow.skipped);
    const noteChanged = Boolean(dRow.noteChanged);
    const note = noteChanged ? String(dRow.note ?? '') : String(exercise.note || '');
    const dirty = anyTouched || skipped || noteChanged;

    return {
      values,
      source: skipped ? 'skipped' : anyTouched ? 'modified' : init.source,
      prevRef: init.prevRef,
      skipped,
      note,
      noteChanged,
      touched,
      dirty
    };
  }

  updateRowValue(sheetName, dayIndex, mcMode, rowNum, colIdx, value, baseValues) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return;
    const draft = this._ensureDraft(sheetName, dayIndex, mcMode);
    const k = String(rowNum);
    if (!draft.rows[k]) {
      draft.rows[k] = {
        values: [...baseValues],
        touched: new Array(cl.cols).fill(false),
        skipped: false,
        note: '',
        noteChanged: false
      };
    }
    draft.rows[k].values[colIdx] = String(value ?? '');
    draft.rows[k].touched[colIdx] = true;
    draft.rows[k].skipped = false;
    draft.updatedAt = Date.now();
    this._persistDrafts();
  }

  confirmRow(sheetName, dayIndex, mcMode, rowNum, currentValues) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return;
    const draft = this._ensureDraft(sheetName, dayIndex, mcMode);
    const k = String(rowNum);
    const existing = draft.rows[k] || {
      values: [...currentValues],
      touched: new Array(cl.cols).fill(false),
      skipped: false,
      note: '',
      noteChanged: false
    };
    existing.values = [...currentValues];
    existing.touched = new Array(cl.cols).fill(true);
    existing.skipped = false;
    draft.rows[k] = existing;
    draft.updatedAt = Date.now();
    this._persistDrafts();
  }

  toggleSkipRow(sheetName, dayIndex, mcMode, rowNum, baseValues) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return false;
    const draft = this._ensureDraft(sheetName, dayIndex, mcMode);
    const k = String(rowNum);
    if (!draft.rows[k]) {
      draft.rows[k] = {
        values: [...baseValues],
        touched: new Array(cl.cols).fill(false),
        skipped: true,
        note: '',
        noteChanged: false
      };
    } else {
      draft.rows[k].skipped = !draft.rows[k].skipped;
    }
    draft.updatedAt = Date.now();
    this._persistDrafts();
    return draft.rows[k].skipped;
  }

  updateRowNote(sheetName, dayIndex, mcMode, rowNum, note, baseValues) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return;
    const draft = this._ensureDraft(sheetName, dayIndex, mcMode);
    const k = String(rowNum);
    if (!draft.rows[k]) {
      draft.rows[k] = {
        values: [...baseValues],
        touched: new Array(cl.cols).fill(false),
        skipped: false,
        note: String(note ?? ''),
        noteChanged: true
      };
    } else {
      draft.rows[k].note = String(note ?? '');
      draft.rows[k].noteChanged = true;
    }
    draft.updatedAt = Date.now();
    this._persistDrafts();
  }

  addNewExercise(sheetName, dayIndex, mcMode, { name, values, note = '', blockColor = 'mint' }) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return null;
    const draft = this._ensureDraft(sheetName, dayIndex, mcMode);
    const padded = [...(values || [])];
    while (padded.length < cl.cols) padded.push('');
    const item = {
      tempId: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: String(name || '').trim(),
      values: padded.slice(0, cl.cols).map((v) => String(v ?? '')),
      note: String(note || '').trim(),
      blockColor
    };
    draft.newExercises.push(item);
    draft.updatedAt = Date.now();
    this._persistDrafts();
    return item;
  }

  updateNewExercise(sheetName, dayIndex, mcMode, tempId, patch) {
    const draft = this.getDraft(sheetName, dayIndex, mcMode);
    const item = draft.newExercises.find((n) => n.tempId === tempId);
    if (!item) return;
    if (patch.values) item.values = [...patch.values];
    if (patch.note !== undefined) item.note = String(patch.note);
    draft.updatedAt = Date.now();
    this._persistDrafts();
  }

  removeNewExercise(sheetName, dayIndex, mcMode, tempId) {
    const draft = this.getDraft(sheetName, dayIndex, mcMode);
    draft.newExercises = draft.newExercises.filter((n) => n.tempId !== tempId);
    draft.updatedAt = Date.now();
    this._persistDrafts();
  }

  isDraftDirty(sheetName, dayIndex = this.getSelectedDayIndex(sheetName), mcMode = this.getMcMode(sheetName)) {
    const draft = this.getDraft(sheetName, dayIndex, mcMode);
    if (draft.newExercises && draft.newExercises.length > 0) return true;
    return Object.values(draft.rows || {}).some(
      (r) => r.skipped || r.noteChanged || (Array.isArray(r.touched) && r.touched.some(Boolean))
    );
  }

  isClientDirtyAny(sheetName) {
    const prefix = `${this.dateIso}::${sheetName}::`;
    return Object.entries(this.drafts).some(([key, draft]) => {
      if (!key.startsWith(prefix)) return false;
      if (draft.newExercises?.length) return true;
      return Object.values(draft.rows || {}).some(
        (r) => r.skipped || r.noteChanged || (Array.isArray(r.touched) && r.touched.some(Boolean))
      );
    });
  }

  hasPrefilledDayValues(sheetName, dayIndex = this.getSelectedDayIndex(sheetName), mcMode = this.getMcMode(sheetName)) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return false;
    const day = cl.days[dayIndex] || cl.days[0];
    if (!day) return false;
    const hasCustomTemplate = this.getTemplateMcIndex(sheetName, dayIndex, mcMode) !== null;
    const isNewDayEntry = mcMode === 'new' || !day.hasCurrentData || hasCustomTemplate;
    if (!isNewDayEntry) return false;
    return day.rows.some((ex) => {
      if (ex.isWarmup || ex.isArchive) return false;
      const eff = this.getEffectiveRow(cl, dayIndex, mcMode, ex);
      return !eff.skipped && eff.values.some((v) => String(v || '').trim() !== '');
    });
  }

  buildSavePayload(sheetName, dayIndex = this.getSelectedDayIndex(sheetName), mcMode = this.getMcMode(sheetName)) {
    const cl = this.clientsMap.get(sheetName);
    if (!cl) return null;
    const day = cl.days[dayIndex] || cl.days[0];
    if (!day) return null;

    const draft = this.getDraft(sheetName, dayIndex, mcMode);
    const hasCustomTemplate = this.getTemplateMcIndex(sheetName, dayIndex, mcMode) !== null;
    const isNewDayEntry = mcMode === 'new' || !day.hasCurrentData || hasCustomTemplate;
    const rows = [];

    day.rows.forEach((ex) => {
      if (ex.isWarmup) return;
      const eff = this.getEffectiveRow(cl, dayIndex, mcMode, ex);
      const shouldInclude =
        eff.dirty ||
        (isNewDayEntry && !eff.skipped && eff.values.some((v) => String(v || '').trim() !== ''));
      if (!shouldInclude) return;
      rows.push({
        rowNum: ex.rowNum,
        name: ex.name,
        values: eff.values,
        skipped: eff.skipped,
        note: eff.note,
        noteChanged: eff.noteChanged
      });
    });

    const newExercises = (draft.newExercises || []).map((ne) => ({
      name: ne.name,
      values: ne.values,
      note: ne.note,
      blockColor: ne.blockColor
    }));

    return {
      sheetName,
      date: this.dateIso,
      dayIndex,
      mcMode,
      expectedMcLabel: cl.currentMcLabel,
      rows,
      newExercises
    };
  }

  getDirtyPayloads() {
    const seen = new Set();
    const out = [];
    const items = this.getWheelItems();
    items.forEach((it) => {
      if (seen.has(it.sheetName)) return;
      seen.add(it.sheetName);
      const cl = this.clientsMap.get(it.sheetName);
      if (!cl) return;
      const prefix = `${this.dateIso}::${it.sheetName}::`;
      Object.keys(this.drafts).forEach((key) => {
        if (!key.startsWith(prefix)) return;
        const parts = key.split('::');
        const dIdx = Number(parts[2]);
        const mMode = parts[3] === 'new' ? 'new' : 'current';
        if (this.isDraftDirty(it.sheetName, dIdx, mMode)) {
          const payload = this.buildSavePayload(it.sheetName, dIdx, mMode);
          if (payload && (payload.rows.length || payload.newExercises.length)) {
            out.push(payload);
          }
        }
      });
    });
    return out;
  }

  clearDraft(sheetName, dayIndex, mcMode) {
    const key = this._draftKey(sheetName, dayIndex, mcMode);
    delete this.drafts[key];
    this._persistDrafts();
  }

  markClientSent(sheetName, mcLabel) {
    this.sentByDate[this._sentKey(sheetName)] = {
      mcLabel,
      sentAt: new Date().toISOString()
    };
    writeJson(SENT_KEY, this.sentByDate);
  }

  getClientSentInfo(sheetName) {
    return this.sentByDate[this._sentKey(sheetName)] || null;
  }
}
