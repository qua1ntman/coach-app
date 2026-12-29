/**
 * Рендеринг и интерактивное редактирование таблицы тренировки клиента
 * (обычные 2 колонки и 4 узкие колонки для Сплит 4 (Паша + Даник)).
 */

import {
  escapeHtml,
  formatShortDateRu,
  formatTimeAgo,
  getAvailableTemplateMcs,
  normalizeDayLabel,
  stepRepsValue,
  stepWeightValue
} from './utils.js';

export class WorkoutView {
  constructor({ rootEl, state, onDirtyChange, onOpenAddExercise, onOpenTemplateMc }) {
    this.rootEl = rootEl;
    this.state = state;
    this.onDirtyChange = onDirtyChange;
    this.onOpenAddExercise = onOpenAddExercise;
    this.onOpenTemplateMc = onOpenTemplateMc;
  }

  render() {
    const client = this.state.getActiveClient();
    const item = this.state.getActiveItem();
    if (!client || !item) {
      this.rootEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-ico">🗓</div>
          <p class="empty-title">На этот день клиентов нет</p>
          <p class="empty-desc">Переключите дату, откройте клиента из базы или создайте нового по шаблону.</p>
          <div class="empty-actions">
            <button id="empty-add-client" class="btn btn-primary" type="button">＋ Открыть клиента</button>
            <button id="empty-new-client" class="btn btn-secondary" type="button">＋ Новый клиент</button>
          </div>
        </div>
      `;
      const btn = this.rootEl.querySelector('#empty-add-client');
      if (btn) btn.addEventListener('click', () => document.getElementById('btn-add-client')?.click());
      const newBtn = this.rootEl.querySelector('#empty-new-client');
      if (newBtn) newBtn.addEventListener('click', () => document.getElementById('btn-open-new-client')?.click());
      return;
    }

    const mcMode = this.state.getMcMode(client.sheetName);
    const dayIndex = this.state.getSelectedDayIndex(client.sheetName);
    const day = client.days[dayIndex] || client.days[0];
    if (!day) {
      this.rootEl.innerHTML = `<div class="empty-state"><p class="empty-title">У клиента нет дней тренировок</p></div>`;
      return;
    }

    const draft = this.state.getDraft(client.sheetName, dayIndex, mcMode);
    const sentInfo = this.state.getClientSentInfo(client.sheetName);
    const mcHeaderLabel = mcMode === 'new' ? client.nextMcLabel : client.currentMcLabel;
    const targetDateLabel = mcMode === 'new'
      ? formatShortDateRu(this.state.dateIso)
      : (client.mcDateLabel || formatShortDateRu(this.state.dateIso));

    const templateMcIndex = this.state.getTemplateMcIndex(client.sheetName, dayIndex, mcMode);
    const availableTemplates = getAvailableTemplateMcs(client, dayIndex, mcMode);
    const activeTemplate = templateMcIndex !== null
      ? availableTemplates.find((t) => t.index === templateMcIndex) || null
      : null;
    const templateBtnHtml = availableTemplates.length
      ? `<button id="btn-open-template-mc" class="template-mc-btn ${activeTemplate ? 'is-custom' : ''}" type="button">Шаблон: ${escapeHtml(activeTemplate ? activeTemplate.label : 'Авто')} ▾</button>`
      : '';
    const hintText = activeTemplate
      ? `Предзаполнено из ${activeTemplate.label}${activeTemplate.dateLabel ? ` (${activeTemplate.dateLabel})` : ''} · нажмите «Отправить» для записи`
      : mcMode === 'new'
        ? 'Новый МЦ — старт с прошлых весов'
        : !client.isCurrentMcThisWeek && !day.hasCurrentData
          ? `Дозапись в ${client.currentMcLabel} (без новых колонок)`
          : '';

    const archiveKey = `${client.sheetName}::${dayIndex}`;
    const showArchive = this.state.expandedArchiveDays.has(archiveKey);
    const regularRows = day.rows.filter((r) => !r.isArchive);
    const archiveRows = day.rows.filter((r) => r.isArchive);

    const tabsHtml = client.days
      .map((d, idx) => {
        const isDirtyTab = this.state.isDraftDirty(client.sheetName, idx, mcMode);
        const dotHtml = isDirtyTab
          ? '<span class="day-tab-dot is-dirty"></span>'
          : d.hasCurrentData && mcMode === 'current'
            ? '<span class="day-tab-dot"></span>'
            : '';
        return `
          <button type="button" class="day-tab ${idx === dayIndex ? 'active' : ''}" data-day-idx="${idx}">
            ${dotHtml}
            <span>${escapeHtml(normalizeDayLabel(d.name))}</span>
          </button>
        `;
      })
      .join('');

    const headHtml = client.isSplit
      ? `
        <div class="tbl-head is-split">
          <div class="th-ex">Упражнение</div>
          <div class="th-val">${escapeHtml(mcHeaderLabel)}</div>
          <div class="th-val th-reps">Повт</div>
          <div class="th-val th-partner">${escapeHtml(client.partnerName || 'Даник')}</div>
          <div class="th-val th-partner-reps">Повт</div>
        </div>
      `
      : `
        <div class="tbl-head">
          <div class="th-ex">Упражнение</div>
          <div class="th-val">${escapeHtml(mcHeaderLabel)}</div>
          <div class="th-val th-reps">Повт</div>
        </div>
      `;

    const bodyRowsHtml = regularRows
      .map((row) => this._renderRowHtml(client, dayIndex, mcMode, row))
      .join('');

    const newExercisesHtml = (draft.newExercises || [])
      .map((ne) => this._renderNewExerciseHtml(client, ne))
      .join('');

    const archiveHtml = showArchive && archiveRows.length
      ? archiveRows.map((row) => this._renderRowHtml(client, dayIndex, mcMode, row)).join('')
      : '';

    this.rootEl.innerHTML = `
      <div class="client-card">
        <div class="client-header">
          <div class="client-title-block">
            <h2 class="client-name">${escapeHtml(client.displayName)}</h2>
            <div class="client-meta">
              ${client.bodyWeight ? `<span class="meta-chip">Вес ${escapeHtml(client.bodyWeight)} кг</span>` : ''}
              ${mcMode === 'new' ? `<span class="meta-chip meta-chip-new">+ ${escapeHtml(client.nextMcLabel)}</span>` : `<span class="meta-chip">${escapeHtml(client.currentMcLabel)}</span>`}
              ${sentInfo ? `<span class="meta-chip meta-chip-sent">✓ ${escapeHtml(sentInfo.mcLabel)} · ${escapeHtml(formatTimeAgo(sentInfo.sentAt))}</span>` : ''}
            </div>
          </div>
          <div class="client-date-tag">${escapeHtml(targetDateLabel)}</div>
        </div>

        <div class="day-tabs" role="tablist">${tabsHtml}</div>
        ${headHtml}
        <div class="day-banner">
          <span>${escapeHtml(day.name)}</span>
          <div class="day-banner-right">
            ${templateBtnHtml || `<span class="day-banner-sub">${mcMode === 'new' ? 'Новый МЦ' : 'Текущий МЦ'}</span>`}
          </div>
        </div>
        ${hintText ? `<div class="day-hint-bar">${escapeHtml(hintText)}</div>` : ''}

        <div class="tbl-body">
          ${bodyRowsHtml}
          ${newExercisesHtml}
          ${archiveHtml}
        </div>

        <div class="table-footer-actions">
          <button id="btn-open-add-ex" class="add-ex-btn" type="button">＋ Упражнение</button>
          ${archiveRows.length
            ? `<button id="btn-toggle-archive" class="archive-toggle-btn" type="button">${showArchive ? 'Скрыть пустые' : `Архив (${archiveRows.length})`}</button>`
            : ''}
        </div>
      </div>

      <div class="legend-row">
        <span class="legend-item"><span class="legend-swatch sw-prefilled"></span>с прошлой нед.</span>
        <span class="legend-item"><span class="legend-swatch sw-modified"></span>изменено</span>
        <span class="legend-item"><span class="legend-swatch sw-saved"></span>в таблице</span>
      </div>
    `;

    this._bindCardEvents(client, dayIndex, mcMode, day);
  }

  _renderRowHtml(client, dayIndex, mcMode, row) {
    if (row.isWarmup) {
      return `<div class="warmup-row">${escapeHtml(row.name)}</div>`;
    }

    const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, row);
    const focused =
      this.state.focusedCell &&
      !this.state.focusedCell.isNew &&
      this.state.focusedCell.sheetName === client.sheetName &&
      this.state.focusedCell.rowNum === row.rowNum;
    const noteKey = `${client.sheetName}::${row.rowNum}`;
    const noteOpen = this.state.expandedNotes.has(noteKey);

    const pctClean = String(row.pct || '').trim();
    const pctHtml = pctClean
      ? `<span class="ex-pct ${pctClean.startsWith('-') ? 'neg' : ''}">${escapeHtml(pctClean)}</span>`
      : '';

    const inputsHtml = [];
    for (let c = 0; c < client.cols; c++) {
      const isReps = c % 2 === 1;
      const val = eff.skipped ? '' : (eff.values[c] ?? '');
      let stateCls = '';
      if (!eff.skipped) {
        if (eff.touched[c]) stateCls = 'cell-modified';
        else if (eff.source === 'prefilled' && val !== '') stateCls = 'cell-prefilled';
        else if (eff.source === 'saved' && val !== '') stateCls = 'cell-saved';
      }
      const placeholder = eff.skipped ? '—' : (eff.prevRef[c] || (isReps ? 'повт' : 'вес'));
      const modeAttr = isReps ? 'text' : 'text';
      inputsHtml.push(`
        <input
          type="text"
          inputmode="${modeAttr}"
          class="val-input ${stateCls}"
          data-row="${row.rowNum}"
          data-col="${c}"
          value="${escapeHtml(val)}"
          placeholder="${escapeHtml(placeholder)}"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
        >
      `);
    }

    let stepperHtml = '';
    if (focused) {
      const activeCol = this.state.focusedCell.colIdx;
      const isReps = activeCol % 2 === 1;
      const colLabel = client.isSplit
        ? (activeCol < 2 ? (activeCol === 0 ? 'Паша вес' : 'Паша повт') : (activeCol === 2 ? `${client.partnerName || 'Даник'} вес` : `${client.partnerName || 'Даник'} повт`))
        : (isReps ? 'Повт' : 'Вес');

      const steps = isReps
        ? [
            { label: '−2', delta: -2, cls: 'step-btn-neg' },
            { label: '−1', delta: -1, cls: 'step-btn-neg' },
            { label: '+1', delta: 1, cls: 'step-btn-pos' },
            { label: '+2', delta: 2, cls: 'step-btn-pos' }
          ]
        : [
            { label: '−5', delta: -5, cls: 'step-btn-neg' },
            { label: '−2.5', delta: -2.5, cls: 'step-btn-neg' },
            { label: '−1', delta: -1, cls: 'step-btn-neg' },
            { label: '+1', delta: 1, cls: 'step-btn-pos' },
            { label: '+2.5', delta: 2.5, cls: 'step-btn-pos' },
            { label: '+5', delta: 5, cls: 'step-btn-pos' }
          ];

      stepperHtml = `
        <div class="stepper-bar" data-stepper-row="${row.rowNum}">
          <div class="stepper-row">
            <span class="stepper-target">${escapeHtml(colLabel)}:</span>
            ${steps.map((s) => `<button type="button" class="step-btn ${s.cls}" data-step="${s.delta}" data-is-reps="${isReps ? '1' : '0'}">${s.label}</button>`).join('')}
          </div>
          <div class="stepper-row">
            <button type="button" class="step-btn step-btn-confirm" data-act="confirm">✓ Подтв.</button>
            <button type="button" class="step-btn step-btn-skip" data-act="skip">${eff.skipped ? 'Вернуть' : 'Пропуск'}</button>
            <button type="button" class="step-btn step-btn-note" data-act="note">📝 Заметка</button>
          </div>
        </div>
      `;
    }

    const noteEditorHtml = noteOpen
      ? `
        <div class="note-editor">
          <input type="text" class="note-input" data-note-row="${row.rowNum}" value="${escapeHtml(eff.note)}" placeholder="Заметка / техника / резинка…">
          <button type="button" class="btn btn-sm btn-secondary" data-note-close="${row.rowNum}">OK</button>
        </div>
      `
      : '';

    return `
      <div class="ex-wrapper ${focused ? 'is-focused' : ''} ${eff.skipped ? 'row-skipped' : ''}" data-ex-wrap="${row.rowNum}">
        <div class="ex-row blk-${escapeHtml(row.blockColor || 'neutral')} ${client.isSplit ? 'is-split' : ''}">
          <div class="ex-name-cell">
            <div class="ex-name-top">
              <span class="ex-name">${escapeHtml(row.name)}</span>
              <button type="button" class="ex-mini-btn ${eff.note ? 'has-note' : ''}" data-toggle-note="${row.rowNum}" title="Заметка">📝</button>
            </div>
            <div class="ex-sub">
              ${pctHtml}
              ${eff.skipped ? '<span class="ex-tag-skip">Пропуск</span>' : ''}
              ${eff.note ? `<span class="ex-note-preview">${escapeHtml(eff.note)}</span>` : ''}
            </div>
          </div>
          ${inputsHtml.join('')}
        </div>
        ${stepperHtml}
        ${noteEditorHtml}
      </div>
    `;
  }

  _renderNewExerciseHtml(client, ne) {
    const inputsHtml = [];
    for (let c = 0; c < client.cols; c++) {
      const val = ne.values[c] ?? '';
      inputsHtml.push(`
        <input
          type="text"
          class="val-input cell-modified"
          data-new-id="${escapeHtml(ne.tempId)}"
          data-col="${c}"
          value="${escapeHtml(val)}"
          placeholder="${c % 2 === 0 ? 'вес' : 'повт'}"
          autocomplete="off"
        >
      `);
    }

    return `
      <div class="ex-wrapper" data-new-wrap="${escapeHtml(ne.tempId)}">
        <div class="ex-row blk-${escapeHtml(ne.blockColor || 'mint')} ${client.isSplit ? 'is-split' : ''}">
          <div class="ex-name-cell">
            <div class="ex-name-top">
              <span class="ex-name">${escapeHtml(ne.name)}</span>
              <button type="button" class="ex-mini-btn" data-remove-new="${escapeHtml(ne.tempId)}" title="Удалить">✕</button>
            </div>
            <div class="ex-sub">
              <span class="ex-tag-new">Новое</span>
              ${ne.note ? `<span class="ex-note-preview">${escapeHtml(ne.note)}</span>` : ''}
            </div>
          </div>
          ${inputsHtml.join('')}
        </div>
      </div>
    `;
  }

  _bindCardEvents(client, dayIndex, mcMode, day) {
    const rowByNum = new Map(day.rows.map((r) => [r.rowNum, r]));

    // Переключение дней (сразу обновляем нижнюю панель В текущий МЦ / + Новый МЦ)
    this.rootEl.querySelectorAll('.day-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.dayIdx);
        this.state.setSelectedDayIndex(client.sheetName, idx);
        this.render();
        this.onDirtyChange();
      });
    });

    // Открытие модалки выбора шаблона МЦ
    this.rootEl.querySelector('#btn-open-template-mc')?.addEventListener('click', () => {
      if (this.onOpenTemplateMc) this.onOpenTemplateMc(client, dayIndex, mcMode);
    });

    // Открытие модалки добавления упражнения
    this.rootEl.querySelector('#btn-open-add-ex')?.addEventListener('click', () => {
      this.onOpenAddExercise(client, dayIndex, mcMode);
    });

    // Архив
    this.rootEl.querySelector('#btn-toggle-archive')?.addEventListener('click', () => {
      const k = `${client.sheetName}::${dayIndex}`;
      if (this.state.expandedArchiveDays.has(k)) this.state.expandedArchiveDays.delete(k);
      else this.state.expandedArchiveDays.add(k);
      this.render();
    });

    // Клик по иконке заметки
    this.rootEl.querySelectorAll('[data-toggle-note]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rNum = Number(btn.dataset.toggleNote);
        const k = `${client.sheetName}::${rNum}`;
        if (this.state.expandedNotes.has(k)) this.state.expandedNotes.delete(k);
        else this.state.expandedNotes.add(k);
        this.render();
        const inp = this.rootEl.querySelector(`.note-input[data-note-row="${rNum}"]`);
        if (inp) inp.focus();
      });
    });

    // Закрыть заметку
    this.rootEl.querySelectorAll('[data-note-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rNum = Number(btn.dataset.noteClose);
        this.state.expandedNotes.delete(`${client.sheetName}::${rNum}`);
        this.render();
      });
    });

    // Ввод заметки
    this.rootEl.querySelectorAll('.note-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const rNum = Number(inp.dataset.noteRow);
        const ex = rowByNum.get(rNum);
        if (!ex) return;
        const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, ex);
        this.state.updateRowNote(client.sheetName, dayIndex, mcMode, rNum, inp.value, eff.values);
        this.onDirtyChange();
      });
    });

    // Фокус и ввод в ячейках существующих упражнений
    this.rootEl.querySelectorAll('.val-input[data-row]').forEach((inp) => {
      inp.addEventListener('focus', () => {
        const rNum = Number(inp.dataset.row);
        const colIdx = Number(inp.dataset.col);
        const prev = this.state.focusedCell;
        this.state.focusedCell = { sheetName: client.sheetName, rowNum: rNum, colIdx, isNew: false };
        if (!prev || prev.rowNum !== rNum || prev.colIdx !== colIdx || prev.isNew) {
          this.render();
          const fresh = this.rootEl.querySelector(`.val-input[data-row="${rNum}"][data-col="${colIdx}"]`);
          if (fresh) {
            fresh.focus();
            const len = fresh.value.length;
            try { fresh.setSelectionRange(len, len); } catch {}
          }
        }
      });

      inp.addEventListener('input', () => {
        const rNum = Number(inp.dataset.row);
        const colIdx = Number(inp.dataset.col);
        const ex = rowByNum.get(rNum);
        if (!ex) return;
        const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, ex);
        this.state.updateRowValue(client.sheetName, dayIndex, mcMode, rNum, colIdx, inp.value, eff.values);
        inp.classList.remove('cell-prefilled', 'cell-saved');
        inp.classList.add('cell-modified');
        inp.closest('.ex-wrapper')?.classList.remove('row-skipped');
        this.onDirtyChange();
      });
    });

    // Кнопки быстрого шага и действий под активной строкой
    this.rootEl.querySelectorAll('.stepper-bar').forEach((bar) => {
      const rNum = Number(bar.dataset.stepperRow);
      const ex = rowByNum.get(rNum);
      if (!ex) return;

      // preventDefault на mousedown/pointerdown, чтобы не терять фокус лишний раз
      bar.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => e.preventDefault());
      });

      bar.querySelectorAll('[data-step]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = Number(btn.dataset.step);
          const isReps = btn.dataset.isReps === '1';
          const colIdx = this.state.focusedCell?.colIdx ?? 0;
          const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, ex);
          const curVal = eff.values[colIdx] ?? '';
          const nextVal = isReps ? stepRepsValue(curVal, delta) : stepWeightValue(curVal, delta);
          this.state.updateRowValue(client.sheetName, dayIndex, mcMode, rNum, colIdx, nextVal, eff.values);
          this.onDirtyChange();
          this.render();
          const fresh = this.rootEl.querySelector(`.val-input[data-row="${rNum}"][data-col="${colIdx}"]`);
          if (fresh) fresh.focus();
        });
      });

      bar.querySelector('[data-act="confirm"]')?.addEventListener('click', () => {
        const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, ex);
        this.state.confirmRow(client.sheetName, dayIndex, mcMode, rNum, eff.values);
        this.state.focusedCell = null;
        this.onDirtyChange();
        this.render();
      });

      bar.querySelector('[data-act="skip"]')?.addEventListener('click', () => {
        const eff = this.state.getEffectiveRow(client, dayIndex, mcMode, ex);
        this.state.toggleSkipRow(client.sheetName, dayIndex, mcMode, rNum, eff.values);
        this.onDirtyChange();
        this.render();
      });

      bar.querySelector('[data-act="note"]')?.addEventListener('click', () => {
        const k = `${client.sheetName}::${rNum}`;
        this.state.expandedNotes.add(k);
        this.render();
        const inp = this.rootEl.querySelector(`.note-input[data-note-row="${rNum}"]`);
        if (inp) inp.focus();
      });
    });

    // Редактирование и удаление новых упражнений
    this.rootEl.querySelectorAll('.val-input[data-new-id]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const tempId = inp.dataset.newId;
        const colIdx = Number(inp.dataset.col);
        const draft = this.state.getDraft(client.sheetName, dayIndex, mcMode);
        const item = draft.newExercises.find((n) => n.tempId === tempId);
        if (!item) return;
        const nextVals = [...item.values];
        nextVals[colIdx] = inp.value;
        this.state.updateNewExercise(client.sheetName, dayIndex, mcMode, tempId, { values: nextVals });
        this.onDirtyChange();
      });
    });

    this.rootEl.querySelectorAll('[data-remove-new]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tempId = btn.dataset.removeNew;
        this.state.removeNewExercise(client.sheetName, dayIndex, mcMode, tempId);
        this.onDirtyChange();
        this.render();
      });
    });
  }
}
