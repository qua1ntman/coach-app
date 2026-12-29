/**
 * Точка входа CoachApp PWA: авторизация/Face ID, загрузка дня из Календаря,
 * синхронизация крутилки и таблицы, модальные листы, одиночная и пакетная отправка.
 */

import { CoachApi } from './api.js';
import {
  disableFaceId,
  isConfigured,
  isFaceIdAvailable,
  loadConfig,
  markActive,
  registerFaceId,
  saveConfig,
  shouldAutoLock,
  verifyFaceId
} from './auth.js';
import { ClientWheelPicker } from './picker.js';
import { AppState } from './state.js';
import { escapeHtml, findNearestSlotIndex, formatHeaderDateRu, getAvailableTemplateMcs, shiftIsoDate, toIsoDate } from './utils.js';
import { WorkoutView } from './workout.js';

const state = new AppState();
const api = new CoachApi(() => loadConfig());

const $ = (id) => document.getElementById(id);

let picker;
let workoutView;
let addExContext = null;
let selectedNewColor = 'mint';
let selectedNewClientGender = 'male';
let isCreatingClient = false;
let isSaving = false;

// ============================================================
// Уведомления (Toast) и верхний баннер
// ============================================================

function showToast(message, kind = 'info', duration = 2600) {
  const stack = $('toast-stack');
  const el = document.createElement('div');
  el.className = `toast ${kind === 'ok' ? 'is-ok' : kind === 'err' ? 'is-err' : ''}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

function updateBanner() {
  const banner = $('status-banner');
  const text = $('status-banner-text');
  const action = $('btn-banner-action');
  const cfg = loadConfig();

  if (!navigator.onLine) {
    banner.hidden = false;
    banner.className = 'status-banner';
    text.textContent = 'Нет интернета — правки сохраняются в черновиках';
    action.hidden = true;
    return;
  }

  if (cfg.demoMode) {
    banner.hidden = false;
    banner.className = 'status-banner is-demo';
    text.textContent = 'Демо-режим (примеры ваших листов)';
    action.hidden = false;
    action.textContent = 'Подключить';
    action.onclick = openSettings;
    return;
  }

  banner.hidden = true;
}

// ============================================================
// Авторизация / Face ID / Первичная настройка
// ============================================================

function showGate(mode) {
  $('gate-overlay').hidden = false;
  $('app').hidden = true;
  $('gate-setup').hidden = mode !== 'setup';
  $('gate-unlock').hidden = mode !== 'unlock';
  $('unlock-error').hidden = true;
  $('setup-error').hidden = true;

  if (mode === 'unlock') {
    const cfg = loadConfig();
    $('gate-subtitle').textContent = cfg.faceIdEnabled ? 'Подтвердите вход по Face ID' : 'Введите секретный ключ';
    $('btn-faceid-unlock').hidden = !cfg.faceIdEnabled;
    if (cfg.faceIdEnabled) {
      // Ненавязчивая попытка авто-запуска Face ID
      setTimeout(() => attemptFaceIdUnlock(), 250);
    }
  } else {
    $('gate-subtitle').textContent = 'Подключите Google Таблицу или откройте Демо';
    const cfg = loadConfig();
    $('setup-url').value = cfg.scriptUrl || '';
  }
}

function hideGate() {
  $('gate-overlay').hidden = true;
  $('app').hidden = false;
  markActive();
}

async function attemptFaceIdUnlock() {
  const errEl = $('unlock-error');
  errEl.hidden = true;
  try {
    await verifyFaceId();
    hideGate();
    if (!state.scheduled.length && !state.extraClients.length) {
      await loadDay(state.dateIso);
    }
  } catch (err) {
    errEl.textContent = err?.message || 'Face ID отменён. Используйте секретный ключ.';
    errEl.hidden = false;
  }
}

function setupGateListeners() {
  $('btn-faceid-unlock').addEventListener('click', attemptFaceIdUnlock);

  $('btn-token-unlock').addEventListener('click', async () => {
    const val = $('unlock-token-input').value.trim();
    const errEl = $('unlock-error');
    const cfg = loadConfig();
    if (!val) {
      errEl.textContent = 'Введите секретный ключ.';
      errEl.hidden = false;
      return;
    }
    if (cfg.demoMode) {
      hideGate();
      return;
    }
    if (val === cfg.token) {
      markActive();
      $('unlock-token-input').value = '';
      hideGate();
      if (!state.scheduled.length) await loadDay(state.dateIso);
      return;
    }
    // Проверяем ключ на сервере (если пользователь сменил ключ в таблице)
    try {
      await api.ping({ ...cfg, token: val });
      saveConfig({ token: val });
      markActive();
      $('unlock-token-input').value = '';
      hideGate();
      await loadDay(state.dateIso);
    } catch (err) {
      errEl.textContent = err?.message || 'Неверный секретный ключ.';
      errEl.hidden = false;
    }
  });

  $('btn-setup-connect').addEventListener('click', async () => {
    const url = $('setup-url').value.trim();
    const token = $('setup-token').value.trim();
    const errEl = $('setup-error');
    errEl.hidden = true;
    if (!url || !token) {
      errEl.textContent = 'Заполните URL Web App и секретный ключ.';
      errEl.hidden = false;
      return;
    }
    $('btn-setup-connect').disabled = true;
    $('btn-setup-connect').textContent = 'Проверяю…';
    try {
      const info = await api.ping({ scriptUrl: url, token, demoMode: false });
      saveConfig({ scriptUrl: url, token, demoMode: false });
      hideGate();
      showToast(`Подключено: ${info.spreadsheetName} (${info.clientCount} листов)`, 'ok');
      await loadDay(state.dateIso);
    } catch (err) {
      errEl.textContent = err?.message || 'Не удалось подключиться к таблице.';
      errEl.hidden = false;
    } finally {
      $('btn-setup-connect').disabled = false;
      $('btn-setup-connect').textContent = 'Подключить таблицу';
    }
  });

  $('btn-setup-demo').addEventListener('click', async () => {
    saveConfig({ demoMode: true });
    hideGate();
    showToast('Демо-режим активен', 'ok');
    await loadDay(state.dateIso);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const cfg = loadConfig();
      if (isConfigured(cfg) && shouldAutoLock(cfg) && $('gate-overlay').hidden) {
        showGate('unlock');
      } else {
        markActive();
      }
    } else {
      markActive();
    }
  });
}

// ============================================================
// Загрузка расписания и синхронизация UI
// ============================================================

async function loadDay(dateIso) {
  state.dateIso = dateIso;
  $('date-input').value = dateIso;
  $('date-label').textContent = formatHeaderDateRu(dateIso);
  updateBanner();

  $('workout-root').innerHTML = `
    <div class="empty-state">
      <div class="empty-ico">⏳</div>
      <p class="empty-title">Загружаю тренировки…</p>
    </div>
  `;

  try {
    const payload = await api.getDayData(dateIso);
    state.setDayPayload(payload);
    $('date-input').value = state.dateIso;
    $('date-label').textContent = formatHeaderDateRu(state.dateIso);

    // Загрузить данные для ранее добавленных вручную клиентов (extraClients)
    for (const extraName of state.extraClients) {
      if (!state.clientsMap.has(extraName)) {
        try {
          const res = await api.getClient(extraName, dateIso);
          if (res?.client) state.setClientData(res.client);
        } catch {
          // ignore single missing sheet
        }
      }
    }

    const items = state.getWheelItems();
    const todayIso = toIsoDate(new Date());
    const startIdx = dateIso === todayIso && items.length
      ? findNearestSlotIndex(items, new Date())
      : 0;
    state.activeSlotIndex = startIdx;

    picker.render(items, startIdx, { animate: false });
    renderActiveWorkout();
    syncDock();
    syncCatalogDatalist();
  } catch (err) {
    const banner = $('status-banner');
    banner.hidden = false;
    banner.className = 'status-banner is-error';
    $('status-banner-text').textContent = err?.message || 'Ошибка загрузки данных.';
    $('btn-banner-action').hidden = false;
    $('btn-banner-action').textContent = 'Повторить';
    $('btn-banner-action').onclick = () => loadDay(dateIso);

    $('workout-root').innerHTML = `
      <div class="empty-state">
        <div class="empty-ico">⚠️</div>
        <p class="empty-title">Не удалось загрузить данные</p>
        <p class="empty-desc">${escapeHtml(err?.message || 'Проверьте соединение и настройки Web App.')}</p>
        <button id="btn-err-retry" class="btn btn-primary" type="button">Повторить</button>
      </div>
    `;
    $('btn-err-retry')?.addEventListener('click', () => loadDay(dateIso));
  }
}

function renderActiveWorkout() {
  workoutView.render();
  syncDock();
}

function syncDock() {
  const client = state.getActiveClient();
  const btnCurrent = $('btn-mc-current');
  const btnNew = $('btn-mc-new');
  const btnSend = $('btn-send-current');
  const btnBatch = $('btn-send-batch');

  const dirtyList = state.getDirtyPayloads();
  if (dirtyList.length > 0) {
    btnBatch.hidden = false;
    $('batch-count').textContent = String(dirtyList.length);
  } else {
    btnBatch.hidden = true;
  }

  if (!client) {
    btnCurrent.textContent = 'В текущий МЦ';
    btnNew.textContent = '+ Новый МЦ';
    btnSend.disabled = true;
    btnSend.querySelector('.send-label').textContent = 'Отправить в таблицу';
    return;
  }

  const mcMode = state.getMcMode(client.sheetName);
  const dayIndex = state.getSelectedDayIndex(client.sheetName);
  const isDirty = state.isDraftDirty(client.sheetName, dayIndex, mcMode);
  const sentInfo = state.getClientSentInfo(client.sheetName);

  btnCurrent.textContent = `В ${client.currentMcLabel}`;
  btnNew.textContent = `+ ${client.nextMcLabel}`;
  btnCurrent.classList.toggle('active', mcMode === 'current');
  btnNew.classList.toggle('active', mcMode === 'new');
  btnCurrent.setAttribute('aria-checked', mcMode === 'current' ? 'true' : 'false');
  btnNew.setAttribute('aria-checked', mcMode === 'new' ? 'true' : 'false');

  const hasPrefilled = state.hasPrefilledDayValues(client.sheetName, dayIndex, mcMode);
  btnSend.disabled = isSaving || (!isDirty && mcMode !== 'new' && !hasPrefilled);
  const labelEl = btnSend.querySelector('.send-label');
  if (isSaving) {
    labelEl.textContent = 'Отправляю…';
  } else if (mcMode === 'new') {
    labelEl.textContent = `Отправить (${client.nextMcLabel})`;
  } else if (isDirty || hasPrefilled) {
    labelEl.textContent = `Отправить (${client.currentMcLabel})`;
  } else if (sentInfo) {
    labelEl.textContent = `Обновить (${sentInfo.mcLabel})`;
    btnSend.disabled = false;
  } else {
    labelEl.textContent = 'Нет изменений';
  }
}

function syncCatalogDatalist() {
  const dl = $('exercise-catalog-list');
  dl.innerHTML = state.exerciseCatalog
    .map((name) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');
}

// ============================================================
// Отправка (одиночная и пакетная)
// ============================================================

async function sendCurrentClient() {
  const client = state.getActiveClient();
  if (!client || isSaving) return;
  const dayIndex = state.getSelectedDayIndex(client.sheetName);
  const mcMode = state.getMcMode(client.sheetName);
  const payload = state.buildSavePayload(client.sheetName, dayIndex, mcMode);
  if (!payload || (!payload.rows.length && !payload.newExercises.length)) {
    showToast('Нет данных для отправки', 'info');
    return;
  }

  isSaving = true;
  syncDock();
  try {
    const res = await api.saveWorkout(payload);
    state.clearDraft(client.sheetName, dayIndex, mcMode);
    if (res.client) {
      state.setClientData(res.client);
      state.clearMcModeOverrides(client.sheetName);
      state.clearTemplateMc(client.sheetName);
      state.setMcMode(client.sheetName, 'current', dayIndex);
    }
    state.markClientSent(client.sheetName, res.targetMcLabel || client.currentMcLabel);
    picker.refreshBadges();
    renderActiveWorkout();
    showToast(
      res.createdNewMc
        ? `Создан ${res.targetMcLabel} и сохранено: ${client.displayName}`
        : `Сохранено в ${res.targetMcLabel}: ${client.displayName}`,
      'ok'
    );
  } catch (err) {
    showToast(err?.message || 'Ошибка отправки в таблицу', 'err', 3600);
  } finally {
    isSaving = false;
    syncDock();
  }
}

async function sendAllDirty() {
  if (isSaving) return;
  const payloads = state.getDirtyPayloads();
  if (!payloads.length) return;

  isSaving = true;
  syncDock();
  try {
    const res = await api.saveBatch(payloads);
    const results = Array.isArray(res.results) ? res.results : [];
    let okCount = 0;
    let failCount = 0;
    results.forEach((r, idx) => {
      const orig = payloads[idx];
      if (r && r.ok) {
        okCount++;
        state.clearDraft(orig.sheetName, orig.dayIndex, orig.mcMode);
        if (r.client) {
          state.setClientData(r.client);
          state.clearMcModeOverrides(orig.sheetName);
          state.clearTemplateMc(orig.sheetName);
          state.setMcMode(orig.sheetName, 'current', orig.dayIndex);
        }
        state.markClientSent(orig.sheetName, r.targetMcLabel || orig.expectedMcLabel);
      } else {
        failCount++;
      }
    });
    picker.refreshBadges();
    renderActiveWorkout();
    if (failCount === 0) {
      showToast(`Отправлено клиентов: ${okCount}`, 'ok');
    } else {
      showToast(`Сохранено: ${okCount}, ошибок: ${failCount}`, 'err', 3600);
    }
  } catch (err) {
    showToast(err?.message || 'Ошибка пакетной отправки', 'err', 3600);
  } finally {
    isSaving = false;
    syncDock();
  }
}

// ============================================================
// Модальные листы: + Клиент, + Упражнение, Настройки
// ============================================================

function openModal(id) {
  $(id).hidden = false;
}

function closeModal(id) {
  $(id).hidden = true;
}

function openAddClientModal() {
  $('client-search-input').value = '';
  renderAllClientsList('');
  openModal('modal-clients');
  setTimeout(() => $('client-search-input').focus(), 100);
}

function openNewClientModal(prefillName = '') {
  closeModal('modal-clients');
  $('new-client-name').value = String(prefillName || '').trim();
  $('new-client-error').hidden = true;
  selectedNewClientGender = 'male';
  document.querySelectorAll('#new-client-gender-grid .gender-card').forEach((card) => {
    const active = card.dataset.gender === 'male';
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  openModal('modal-new-client');
  setTimeout(() => $('new-client-name').focus(), 100);
}

function renderAllClientsList(query) {
  const rawQuery = String(query || '').trim();
  const q = rawQuery.toLowerCase();
  const list = state.allClients.filter((name) => !q || name.toLowerCase().includes(q));
  const container = $('all-clients-list');
  if (!list.length) {
    container.innerHTML = rawQuery
      ? `
        <div class="empty-desc" style="text-align:center;padding:12px 8px">
          <div>Клиент «${escapeHtml(rawQuery)}» не найден</div>
          <button id="btn-create-from-search" class="btn btn-primary btn-sm" type="button" style="margin-top:10px">
            Создать «${escapeHtml(rawQuery)}» по шаблону
          </button>
        </div>
      `
      : `<div class="empty-desc" style="text-align:center;padding:16px">Ничего не найдено</div>`;
    container.querySelector('#btn-create-from-search')?.addEventListener('click', () => {
      openNewClientModal(rawQuery);
    });
    return;
  }
  container.innerHTML = list
    .map(
      (name) => `
      <button type="button" class="client-list-item" data-sheet="${escapeHtml(name)}">
        <span>${escapeHtml(name)}</span>
        <span style="color:var(--text-muted);font-size:13px">Открыть ›</span>
      </button>`
    )
    .join('');

  container.querySelectorAll('.client-list-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sheetName = btn.dataset.sheet;
      closeModal('modal-clients');
      const existingIdx = state.getWheelItems().findIndex((it) => it.sheetName === sheetName);
      if (existingIdx >= 0) {
        state.activeSlotIndex = existingIdx;
        picker.scrollToIndex(existingIdx, { animate: true, emit: true });
        return;
      }
      try {
        showToast(`Загружаю ${sheetName}…`, 'info', 1400);
        const isToday = state.dateIso === toIsoDate(new Date());
        const res = await api.getClient(sheetName, state.dateIso, { promoteToToday: isToday });
        const idx = state.addExtraClient(res.client);
        state.activeSlotIndex = idx;
        picker.render(state.getWheelItems(), idx, { animate: true });
        renderActiveWorkout();
        if (res?.moved && res?.movedToPos) {
          showToast(`Добавлен: ${sheetName} (лист на #${res.movedToPos})`, 'ok');
        } else {
          showToast(`Добавлен: ${sheetName}`, 'ok');
        }
      } catch (err) {
        showToast(err?.message || 'Не удалось открыть клиента', 'err');
      }
    });
  });
}

function openTemplateMcModal(client, dayIndex, mcMode) {
  const day = client.days[dayIndex] || client.days[0];
  if (!day) return;
  const activeIdx = state.getTemplateMcIndex(client.sheetName, dayIndex, mcMode);
  const templates = getAvailableTemplateMcs(client, dayIndex, mcMode);
  $('template-mc-subtitle').textContent = `${client.displayName} · ${day.name}`;

  const autoHtml = `
    <button type="button" class="template-mc-item ${activeIdx === null ? 'active' : ''}" data-mc-idx="auto">
      <div class="template-mc-main">
        <div class="template-mc-top">
          <span class="template-mc-label">Авто (последние значения)</span>
        </div>
        <div class="template-mc-preview">Стандартное предзаполнение из ближайших заполненных МЦ</div>
      </div>
      ${activeIdx === null ? '<span class="template-mc-check">✓</span>' : ''}
    </button>
  `;

  const itemsHtml = templates
    .map((t) => `
      <button type="button" class="template-mc-item ${activeIdx === t.index ? 'active' : ''}" data-mc-idx="${t.index}">
        <div class="template-mc-main">
          <div class="template-mc-top">
            <span class="template-mc-label">${escapeHtml(t.label)}</span>
            ${t.dateLabel ? `<span class="template-mc-chip">${escapeHtml(t.dateLabel)}</span>` : ''}
            <span class="template-mc-chip">${t.filledCount} упр.</span>
          </div>
          <div class="template-mc-preview">${escapeHtml(t.preview || 'Нет данных для предпросмотра')}</div>
        </div>
        ${activeIdx === t.index ? '<span class="template-mc-check">✓</span>' : ''}
      </button>
    `)
    .join('');

  const listEl = $('template-mc-list');
  listEl.innerHTML = autoHtml + itemsHtml;
  listEl.querySelectorAll('.template-mc-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.mcIdx;
      const chosenIdx = raw === 'auto' ? null : Number(raw);
      state.setTemplateMcIndex(client.sheetName, dayIndex, mcMode, chosenIdx);
      closeModal('modal-template-mc');
      picker.refreshBadges();
      renderActiveWorkout();
      if (chosenIdx === null) {
        showToast('Шаблон: Авто', 'info', 1600);
      } else {
        const picked = templates.find((t) => t.index === chosenIdx);
        showToast(`Шаблон: ${picked ? picked.label : 'выбран'}`, 'ok', 1800);
      }
    });
  });

  openModal('modal-template-mc');
}

function openAddExerciseModal(client, dayIndex, mcMode) {
  addExContext = { client, dayIndex, mcMode };
  $('new-ex-name').value = '';
  $('new-ex-note').value = '';
  selectedNewColor = 'mint';
  document.querySelectorAll('#new-ex-color-row .color-dot').forEach((d) => {
    d.classList.toggle('active', d.dataset.color === 'mint');
  });

  const grid = $('new-ex-values-grid');
  grid.classList.toggle('is-split', client.isSplit);
  if (client.isSplit) {
    grid.innerHTML = `
      <input type="text" class="text-input new-ex-val" data-c="0" placeholder="П вес">
      <input type="text" class="text-input new-ex-val" data-c="1" placeholder="П повт">
      <input type="text" class="text-input new-ex-val" data-c="2" placeholder="Д вес">
      <input type="text" class="text-input new-ex-val" data-c="3" placeholder="Д повт">
    `;
  } else {
    grid.innerHTML = `
      <input type="text" class="text-input new-ex-val" data-c="0" placeholder="Вес / МЦ">
      <input type="text" class="text-input new-ex-val" data-c="1" placeholder="Повторы">
    `;
  }

  renderExSuggestions('');
  openModal('modal-exercise');
  setTimeout(() => $('new-ex-name').focus(), 100);
}

function renderExSuggestions(query) {
  const q = String(query || '').trim().toLowerCase();
  const hits = state.exerciseCatalog
    .filter((n) => !q || n.toLowerCase().includes(q))
    .slice(0, 6);
  const row = $('new-ex-suggestions');
  row.innerHTML = hits
    .map((n) => `<button type="button" class="sug-chip" data-name="${escapeHtml(n)}">${escapeHtml(n)}</button>`)
    .join('');
  row.querySelectorAll('.sug-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('new-ex-name').value = chip.dataset.name;
    });
  });
}

async function openSettings() {
  const cfg = loadConfig();
  $('settings-url').value = cfg.scriptUrl || '';
  $('settings-token').value = '';
  $('settings-error').hidden = true;
  $('mode-status-text').textContent = cfg.demoMode ? 'Демо-режим (локальные данные)' : 'Подключено к Google Таблице';
  $('btn-toggle-demo').textContent = cfg.demoMode ? 'Выключить демо' : 'Включить демо';

  const bioAvailable = await isFaceIdAvailable();
  if (!bioAvailable) {
    $('faceid-status-text').textContent = 'Недоступно на этом устройстве';
    $('btn-toggle-faceid').disabled = true;
    $('btn-toggle-faceid').textContent = 'Недоступно';
  } else if (cfg.faceIdEnabled) {
    $('faceid-status-text').textContent = 'Включено (при возврате в приложение)';
    $('btn-toggle-faceid').disabled = false;
    $('btn-toggle-faceid').textContent = 'Выключить';
  } else {
    $('faceid-status-text').textContent = 'Выключено (можно привязать Face ID)';
    $('btn-toggle-faceid').disabled = false;
    $('btn-toggle-faceid').textContent = 'Включить';
  }

  openModal('modal-settings');
}

// ============================================================
// Инициализация
// ============================================================

function wireUiEvents() {
  // Переключатели даты
  $('btn-date-prev').addEventListener('click', () => loadDay(shiftIsoDate(state.dateIso, -1)));
  $('btn-date-next').addEventListener('click', () => loadDay(shiftIsoDate(state.dateIso, 1)));
  $('date-input').addEventListener('change', (e) => {
    if (e.target.value) loadDay(e.target.value);
  });

  // Верхние кнопки
  $('btn-add-client').addEventListener('click', openAddClientModal);
  $('btn-refresh').addEventListener('click', () => loadDay(state.dateIso));
  $('btn-settings').addEventListener('click', openSettings);

  // Переключатель «В текущий МЦ / + Новый МЦ»
  $('btn-mc-current').addEventListener('click', () => {
    const cl = state.getActiveClient();
    if (!cl) return;
    state.setMcMode(cl.sheetName, 'current');
    renderActiveWorkout();
  });
  $('btn-mc-new').addEventListener('click', () => {
    const cl = state.getActiveClient();
    if (!cl) return;
    state.setMcMode(cl.sheetName, 'new');
    renderActiveWorkout();
  });

  // Кнопки отправки
  $('btn-send-current').addEventListener('click', sendCurrentClient);
  $('btn-send-batch').addEventListener('click', sendAllDirty);

  // Закрытие модалок по кнопке или фону
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.sheet-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) closeModal(bg.id);
    });
  });

  // Поиск клиента и создание нового по шаблону
  $('client-search-input').addEventListener('input', (e) => renderAllClientsList(e.target.value));
  $('btn-open-new-client').addEventListener('click', () => {
    const q = $('client-search-input').value.trim();
    openNewClientModal(q);
  });

  document.querySelectorAll('#new-client-gender-grid .gender-card').forEach((card) => {
    card.addEventListener('click', () => {
      selectedNewClientGender = card.dataset.gender === 'female' ? 'female' : 'male';
      document.querySelectorAll('#new-client-gender-grid .gender-card').forEach((c) => {
        const active = c === card;
        c.classList.toggle('active', active);
        c.setAttribute('aria-checked', active ? 'true' : 'false');
      });
    });
  });

  $('btn-confirm-create-client').addEventListener('click', async () => {
    if (isCreatingClient) return;
    const name = $('new-client-name').value.trim();
    const errEl = $('new-client-error');
    errEl.hidden = true;
    if (!name) {
      errEl.textContent = 'Введите имя нового клиента.';
      errEl.hidden = false;
      $('new-client-name').focus();
      return;
    }

    const btn = $('btn-confirm-create-client');
    isCreatingClient = true;
    btn.disabled = true;
    btn.textContent = 'Создаю…';

    try {
      const isToday = state.dateIso === toIsoDate(new Date());
      const res = await api.createClient({
        name,
        gender: selectedNewClientGender,
        date: state.dateIso,
        promoteToToday: isToday
      });
      if (res.allClients) state.setAllClients(res.allClients);
      const idx = state.addExtraClient(res.client);
      state.activeSlotIndex = idx;
      closeModal('modal-new-client');
      picker.render(state.getWheelItems(), idx, { animate: true });
      renderActiveWorkout();
      if (res.moved && res.movedToPos) {
        showToast(`Создан клиент: ${res.client.displayName} (лист на #${res.movedToPos})`, 'ok');
      } else {
        showToast(`Создан клиент: ${res.client.displayName}`, 'ok');
      }
    } catch (err) {
      errEl.textContent = err?.message || 'Не удалось создать клиента.';
      errEl.hidden = false;
    } finally {
      isCreatingClient = false;
      btn.disabled = false;
      btn.textContent = 'Создать карточку';
    }
  });

  // Новое упражнение
  $('new-ex-name').addEventListener('input', (e) => renderExSuggestions(e.target.value));
  document.querySelectorAll('#new-ex-color-row .color-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      selectedNewColor = dot.dataset.color;
      document.querySelectorAll('#new-ex-color-row .color-dot').forEach((d) => {
        d.classList.toggle('active', d === dot);
      });
    });
  });
  $('btn-confirm-add-ex').addEventListener('click', () => {
    if (!addExContext) return;
    const name = $('new-ex-name').value.trim();
    if (!name) {
      showToast('Введите название упражнения', 'err');
      return;
    }
    const vals = [];
    document.querySelectorAll('#new-ex-values-grid .new-ex-val').forEach((inp) => {
      vals[Number(inp.dataset.c)] = inp.value.trim();
    });
    const note = $('new-ex-note').value.trim();
    state.addNewExercise(addExContext.client.sheetName, addExContext.dayIndex, addExContext.mcMode, {
      name,
      values: vals,
      note,
      blockColor: selectedNewColor
    });
    closeModal('modal-exercise');
    picker.refreshBadges();
    renderActiveWorkout();
    showToast(`Добавлено: ${name}`, 'ok');
  });

  // Настройки
  $('btn-toggle-faceid').addEventListener('click', async () => {
    const cfg = loadConfig();
    if (cfg.faceIdEnabled) {
      disableFaceId();
      showToast('Face ID выключен');
    } else {
      try {
        await registerFaceId();
        showToast('Face ID успешно привязан', 'ok');
      } catch (err) {
        showToast(err?.message || 'Не удалось привязать Face ID', 'err');
      }
    }
    openSettings();
  });

  $('btn-toggle-demo').addEventListener('click', async () => {
    const cfg = loadConfig();
    if (cfg.demoMode) {
      saveConfig({ demoMode: false });
      closeModal('modal-settings');
      if (!isConfigured(loadConfig())) showGate('setup');
      else await loadDay(state.dateIso);
    } else {
      saveConfig({ demoMode: true });
      closeModal('modal-settings');
      updateBanner();
      await loadDay(state.dateIso);
    }
  });

  $('btn-settings-save').addEventListener('click', async () => {
    const url = $('settings-url').value.trim();
    const tokenInput = $('settings-token').value.trim();
    const cfg = loadConfig();
    const token = tokenInput || cfg.token;
    const errEl = $('settings-error');
    errEl.hidden = true;
    if (!url || !token) {
      errEl.textContent = 'Укажите URL Web App и секретный ключ.';
      errEl.hidden = false;
      return;
    }
    try {
      const info = await api.ping({ scriptUrl: url, token, demoMode: false });
      saveConfig({ scriptUrl: url, token, demoMode: false });
      closeModal('modal-settings');
      updateBanner();
      showToast(`Подключено: ${info.spreadsheetName}`, 'ok');
      await loadDay(state.dateIso);
    } catch (err) {
      errEl.textContent = err?.message || 'Не удалось подключиться.';
      errEl.hidden = false;
    }
  });

  $('btn-lock-now').addEventListener('click', () => {
    closeModal('modal-settings');
    showGate('unlock');
  });

  window.addEventListener('online', updateBanner);
  window.addEventListener('offline', updateBanner);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

async function boot() {
  if (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches) {
    document.documentElement.classList.add('is-standalone');
  }

  picker = new ClientWheelPicker({
    wheelEl: $('client-wheel'),
    pillsEl: $('concurrent-pills'),
    state,
    onSelect: (idx) => {
      state.activeSlotIndex = idx;
      state.focusedCell = null;
      renderActiveWorkout();
    }
  });

  workoutView = new WorkoutView({
    rootEl: $('workout-root'),
    state,
    onDirtyChange: () => {
      syncDock();
      picker.refreshBadges();
    },
    onOpenAddExercise: openAddExerciseModal,
    onOpenTemplateMc: openTemplateMcModal
  });

  setupGateListeners();
  wireUiEvents();
  registerServiceWorker();
  updateBanner();

  const cfg = loadConfig();
  if (!isConfigured(cfg)) {
    showGate('setup');
    return;
  }
  if (cfg.faceIdEnabled && shouldAutoLock(cfg)) {
    showGate('unlock');
    return;
  }

  hideGate();
  await loadDay(state.dateIso);
}

boot();
