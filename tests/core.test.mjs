import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

import {
  classifyBlockColor,
  clusterConcurrentSlots,
  computeAutoDayIndex,
  computeDefaultMcMode,
  formatHeaderDateRu,
  formatShortDateRu,
  getAvailableTemplateMcs,
  getMondayIso,
  isMeasurementRow,
  isWarmupRow,
  parseNextMcLabel,
  resolveInitialRowState,
  shiftIsoDate,
  stepRepsValue,
  stepWeightValue
} from '../js/utils.js';
import { createMockStore } from '../js/mock-data.js';
import { AppState } from '../js/state.js';

describe('Date helpers & Monday calculation', () => {
  it('computes Monday accurately including Sunday and year boundary', () => {
    assert.equal(getMondayIso('2026-12-27'), '2026-12-21'); // воскресенье
    assert.equal(getMondayIso('2026-12-28'), '2026-12-28'); // понедельник
    assert.equal(getMondayIso('2027-01-01'), '2026-12-28'); // стык года
  });

  it('shifts dates and formats Russian labels', () => {
    assert.equal(shiftIsoDate('2026-12-27', 1), '2026-12-28');
    assert.equal(shiftIsoDate('2026-12-27', -1), '2026-12-26');
    assert.equal(formatShortDateRu('2026-12-27'), '27.12.26');
    assert.match(formatHeaderDateRu('2026-12-27', '2026-12-27'), /^Сегодня/);
    assert.match(formatHeaderDateRu('2026-12-26', '2026-12-27'), /^Вчера/);
    assert.match(formatHeaderDateRu('2026-12-28', '2026-12-27'), /^Завтра/);
  });
});

describe('Microcycle mode & auto day selection', () => {
  it('uses current when MC belongs to target week or leftmost MC is empty', () => {
    assert.equal(
      computeDefaultMcMode({ mcDateIso: '2026-12-21', isCurrentMcEmpty: false }, '2026-12-27'),
      'current'
    );
    assert.equal(
      computeDefaultMcMode({ mcDateIso: '', isCurrentMcEmpty: true }, '2026-12-27'),
      'current'
    );
    assert.equal(
      computeDefaultMcMode({ mcDateIso: '2026-12-14', isCurrentMcEmpty: false }, '2026-12-27'),
      'new'
    );
  });

  it('selects first active unfilled day, skips unused days when active days are complete, or day 0 for new MC', () => {
    const client = {
      days: [
        { hasCurrentData: true, rows: [{ isWarmup: false, isArchive: false, currentValues: ['20', '9'], prevValues: ['20', '9'], latestValues: ['20', '9'] }] },
        { hasCurrentData: false, rows: [{ isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['9', '9'], latestValues: ['9', '9'] }] },
        { hasCurrentData: false, rows: [{ isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['', ''], latestValues: ['', ''] }] }
      ]
    };
    assert.equal(computeAutoDayIndex(client), 1);
    assert.equal(computeAutoDayIndex(client, 'new'), 0);

    const fullClient = {
      days: [
        { hasCurrentData: true, rows: [{ isWarmup: false, isArchive: false, currentValues: ['20', '9'], prevValues: ['20', '9'], latestValues: ['20', '9'] }] },
        { hasCurrentData: true, rows: [{ isWarmup: false, isArchive: false, currentValues: ['9', '9'], prevValues: ['9', '9'], latestValues: ['9', '9'] }] },
        { hasCurrentData: false, rows: [{ isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['', ''], latestValues: ['', ''] }] }
      ]
    };
    assert.equal(computeAutoDayIndex(fullClient), 0);
  });

  it('writes missed day from last week into existing MC columns without creating new columns (Артур scenario)', () => {
    const artur = {
      sheetName: 'Артур',
      displayName: 'Артур',
      cols: 2,
      isSplit: false,
      currentMcLabel: 'МЦ 26',
      nextMcLabel: 'МЦ 27',
      mcDateIso: '2026-12-27',
      isCurrentMcEmpty: false,
      days: [
        {
          index: 0,
          name: 'День 1',
          hasCurrentData: true,
          rows: [{ rowNum: 6, name: 'Жим лёжа', isWarmup: false, isArchive: false, currentValues: ['20', '9'], prevValues: ['20', '9'], latestValues: ['20', '9'] }]
        },
        {
          index: 1,
          name: 'День 2',
          hasCurrentData: false,
          rows: [{ rowNum: 16, name: 'Жим гантель лёжа на плечи', isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['9', '9'], latestValues: ['9', '9'] }]
        },
        {
          index: 2,
          name: 'День 3',
          hasCurrentData: false,
          rows: [{ rowNum: 27, name: 'Бицепс с гантелями', isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['', ''], latestValues: ['', ''] }]
        }
      ]
    };

    // Понедельник следующей недели 2026-12-28
    assert.equal(computeAutoDayIndex(artur), 1);
    assert.equal(computeDefaultMcMode(artur, '2026-12-28', 1), 'current'); // День 2 -> дозапись в МЦ 26
    assert.equal(computeDefaultMcMode(artur, '2026-12-28', 2), 'current'); // День 3 -> дозапись в МЦ 26
    assert.equal(computeDefaultMcMode(artur, '2026-12-28', 0), 'new');     // День 1 уже заполнен -> новый МЦ 27

    // Если День 2 тоже заполнили — автооткрывается День 1 и режим 'new'
    const arturDone = JSON.parse(JSON.stringify(artur));
    arturDone.days[1].hasCurrentData = true;
    arturDone.days[1].rows[0].currentValues = ['9', '9'];
    assert.equal(computeAutoDayIndex(arturDone), 0);
    assert.equal(computeDefaultMcMode(arturDone, '2026-12-28', 0), 'new');

    // Проверка AppState: переключение вкладок мгновенно меняет getMcMode
    const mem = new Map();
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    };
    try {
      const state = new AppState();
      state.dateIso = '2026-12-28';
      state.clientsMap.set('Артур', artur);
      assert.equal(state.getSelectedDayIndex('Артур'), 1);
      assert.equal(state.getMcMode('Артур'), 'current');
      state.setSelectedDayIndex('Артур', 0);
      assert.equal(state.getMcMode('Артур'), 'new');
      state.setSelectedDayIndex('Артур', 1);
      assert.equal(state.getMcMode('Артур'), 'current');
    } finally {
      globalThis.localStorage = prevLS;
    }
  });

  it('resolves initial row values for current and new MC', () => {
    const ex = {
      currentValues: ['', ''],
      prevValues: ['20', '9'],
      latestValues: ['20', '9']
    };
    assert.deepEqual(resolveInitialRowState(ex, 'current', 2), {
      values: ['20', '9'],
      source: 'prefilled',
      prevRef: ['20', '9']
    });

    const exSaved = {
      currentValues: ['22,5', '8'],
      prevValues: ['20', '9'],
      latestValues: ['22,5', '8']
    };
    assert.deepEqual(resolveInitialRowState(exSaved, 'current', 2), {
      values: ['22,5', '8'],
      source: 'saved',
      prevRef: ['20', '9']
    });
    assert.deepEqual(resolveInitialRowState(exSaved, 'new', 2), {
      values: ['22,5', '8'],
      source: 'prefilled',
      prevRef: ['22,5', '8']
    });
  });

  it('computes next MC label for regular and split sheets', () => {
    assert.equal(parseNextMcLabel('МЦ 26', false), 'МЦ 27');
    assert.equal(parseNextMcLabel('МЦ 7 (П)', true), 'МЦ 8 (П)');
  });
});

describe('Concurrent hour clustering', () => {
  it('groups overlapping and same-hour slots and assigns distinct color index', () => {
    const clustered = clusterConcurrentSlots([
      { eventId: '1', startTime: '10:00', endTime: '11:00', matchedSheets: ['Артур'] },
      { eventId: '2', startTime: '14:00', endTime: '15:00', matchedSheets: ['Кристина'] },
      { eventId: '3', startTime: '14:30', endTime: '15:30', matchedSheets: ['Каролина'] },
      { eventId: '4', startTime: '19:00', endTime: '20:00', matchedSheets: ['Максим 2'] },
      { eventId: '5', startTime: '19:00', endTime: '20:00', matchedSheets: ['Евгений'] }
    ]);

    assert.equal(clustered[0].groupSize, 1);
    assert.equal(clustered[0].groupColorIndex, -1);

    assert.equal(clustered[1].groupSize, 2);
    assert.equal(clustered[2].groupSize, 2);
    assert.equal(clustered[1].groupId, clustered[2].groupId);
    assert.equal(clustered[1].groupColorIndex, 0);

    assert.equal(clustered[3].groupSize, 2);
    assert.equal(clustered[4].groupSize, 2);
    assert.equal(clustered[3].groupColorIndex, 1);
  });
});

describe('Color classification & row filters', () => {
  it('classifies pastel sheet colors accurately', () => {
    assert.equal(classifyBlockColor('#e2efda'), 'mint');
    assert.equal(classifyBlockColor('#fce4d6'), 'peach');
    assert.equal(classifyBlockColor('#ddebf7'), 'blue');
    assert.equal(classifyBlockColor('#e9d5ff'), 'lavender');
    assert.equal(classifyBlockColor('#fce7f3'), 'pink');
    assert.equal(classifyBlockColor('#ffffff'), 'neutral');
    assert.equal(classifyBlockColor('#f8fafc'), 'neutral');
  });

  it('filters measurement rows and identifies warmups', () => {
    assert.equal(isMeasurementRow('Рост'), true);
    assert.equal(isMeasurementRow('Возраст'), true);
    assert.equal(isMeasurementRow('Обхват талии'), true);
    assert.equal(isMeasurementRow('Обхват бёдер'), true);
    assert.equal(isMeasurementRow('Правая рука'), true);
    assert.equal(isMeasurementRow('Бедро'), true);
    assert.equal(isMeasurementRow('Жим лёжа'), false);
    assert.equal(isMeasurementRow('Болгарские выпады'), false);

    assert.equal(isWarmupRow('Разогрев 3-4 мин'), true);
    assert.equal(isWarmupRow('Суставная разминка'), true);
    assert.equal(isWarmupRow('Кардио 15 мин'), true);
    assert.equal(isWarmupRow('Жим стоя'), false);
  });
});

describe('Safe numeric stepping', () => {
  it('steps comma decimals and clamps at zero', () => {
    assert.equal(stepWeightValue('17,5', 2.5), '20');
    assert.equal(stepWeightValue('15', 2.5), '17,5');
    assert.equal(stepWeightValue('1', -2.5), '0');
    assert.equal(stepRepsValue('10', 1), '11');
    assert.equal(stepRepsValue('0', -2), '0');
  });

  it('preserves complex text annotations and rubber band codes', () => {
    assert.equal(stepWeightValue('з+ж', 2.5), 'з+ж');
    assert.equal(stepRepsValue('7 5пл х 10', 1), '7 5пл х 10');
    assert.equal(stepRepsValue('12 (запас?)', -1), '12 (запас?)');
  });
});

describe('Mock API round-trip', () => {
  it('loads day data, creates new MC once (anti-duplicate), adds exercise, and saves batch', async () => {
    const store = createMockStore('2026-12-27');
    const day = await store.getDayData('2026-12-27');
    assert.ok(day.ok);
    assert.equal(day.scheduled.length, 6);

    const artur = day.scheduled.find((s) => s.sheetName === 'Артур').client;
    assert.equal(artur.currentMcLabel, 'МЦ 26');

    // Создать новый МЦ 27
    const r1 = await store.saveWorkout({
      sheetName: 'Артур',
      date: '2026-12-27',
      dayIndex: 0,
      mcMode: 'new',
      expectedMcLabel: 'МЦ 26',
      rows: [{ rowNum: 6, values: ['22,5', '8'], skipped: false, note: 'чисто', noteChanged: true }],
      newExercises: [{ name: 'Молитва', values: ['12', '15'], note: 'тест', blockColor: 'blue' }]
    });
    assert.equal(r1.createdNewMc, true);
    assert.equal(r1.targetMcLabel, 'МЦ 27');
    assert.ok(r1.client.days[0].rows.some((r) => r.name === 'Молитва'));

    // Повторная отправка с тем же expectedMcLabel НЕ создаёт МЦ 28
    const r2 = await store.saveWorkout({
      sheetName: 'Артур',
      date: '2026-12-27',
      dayIndex: 0,
      mcMode: 'new',
      expectedMcLabel: 'МЦ 26',
      rows: [{ rowNum: 6, values: ['25', '6'], skipped: false, note: '', noteChanged: false }],
      newExercises: []
    });
    assert.equal(r2.createdNewMc, false);
    assert.equal(r2.targetMcLabel, 'МЦ 27');

    // Пакетная отправка
    const batch = await store.saveBatch([
      {
        sheetName: 'Кристина',
        date: '2026-12-27',
        dayIndex: 0,
        mcMode: 'current',
        expectedMcLabel: 'МЦ 47',
        rows: [{ rowNum: 6, values: ['22,5', '10'], skipped: false, note: '', noteChanged: false }],
        newExercises: []
      },
      {
        sheetName: 'Сплит 4 (Паша + Даник)',
        date: '2026-12-27',
        dayIndex: 1,
        mcMode: 'current',
        expectedMcLabel: 'МЦ 7 (П)',
        rows: [{ rowNum: 16, values: ['47,5', '8', '47,5', '8'], skipped: false, note: '', noteChanged: false }],
        newExercises: []
      }
    ]);
    assert.equal(batch.ok, true);
    assert.equal(batch.results.length, 2);
    assert.ok(batch.results.every((r) => r.ok));
  });
});

describe('Regression: Apps Script isSplitSheet_ (Cyrillic safe)', () => {
  function loadIsSplitSheet() {
    const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
    const ctx = vm.createContext({ Set, RegExp, Math, Date, Number, String, Boolean, Array, Object });
    vm.runInContext(code, ctx);
    return ctx.isSplitSheet_;
  }

  function mockSheet(name, cells) {
    return {
      getName: () => name,
      getRange: (a1) => ({ getValue: () => cells[a1] ?? '' })
    };
  }

  it('never misclassifies normal 2-column sheets as 4-column splits', () => {
    const isSplit = loadIsSplitSheet();
    assert.equal(isSplit(mockSheet('Артур', { E2: 'МЦ 26', F2: 'Повт', G2: 'МЦ 25', H2: 'Повт' })), false);
    assert.equal(isSplit(mockSheet('Мария', { E2: 'МЦ 12', F2: 'Повт', G2: 'МЦ 11', H2: 'Повт' })), false);
    assert.equal(isSplit(mockSheet('Сплит 22', { E2: 'МЦ 21', F2: 'Повт', G2: 'МЦ 20', H2: 'Повт' })), false);
    assert.equal(isSplit(mockSheet('Оксана', { E2: 'МЦ 10', F2: 'Повт', G2: 'МЦ25', H2: 'Повт' })), false);
    assert.equal(isSplit(mockSheet('Новый', { E2: 'МЦ 1', F2: 'Повт', G2: '', H2: '' })), false);
  });

  it('still detects current and future paired 4-column splits accurately', () => {
    const isSplit = loadIsSplitSheet();
    assert.equal(isSplit(mockSheet('Сплит 4 (Паша + Даник)', { E2: 'МЦ 7 (П)', F2: 'Повт', G2: 'Даник', H2: 'Повт' })), true);
    assert.equal(isSplit(mockSheet('Сплит 5 (Иван + Петя)', { E2: 'МЦ 1 (И)', F2: 'Повт', G2: 'Петя', H2: 'Повт' })), true);
  });
});

describe('Regression: unfilled day in current MC submits all prefilled rows', () => {
  it('includes non-skipped prefilled rows and keeps skipped rows marked skipped', () => {
    const mem = new Map();
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    };
    try {
      const state = new AppState();
      state.dateIso = '2026-12-27';
      state.clientsMap.set('Артур', {
        sheetName: 'Артур',
        displayName: 'Артур',
        cols: 2,
        isSplit: false,
        currentMcLabel: 'МЦ 26',
        nextMcLabel: 'МЦ 27',
        mcDateIso: '2026-12-21',
        days: [
          {
            index: 1,
            name: 'День 2',
            hasCurrentData: false,
            rows: [
              { rowNum: 14, name: 'Разогрев 3-4 мин', isWarmup: true, isArchive: false, currentValues: ['', ''], prevValues: ['', ''], latestValues: ['', ''] },
              { rowNum: 16, name: 'Жим гантель лёжа на плечи', isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['9', '9'], latestValues: ['9', '9'] },
              { rowNum: 17, name: 'Вертикальная тяга', isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['3', '10'], latestValues: ['3', '10'] },
              { rowNum: 18, name: 'Румынская тяга', isWarmup: false, isArchive: false, currentValues: ['', ''], prevValues: ['80', '10'], latestValues: ['80', '10'] }
            ]
          }
        ]
      });

      assert.equal(state.hasPrefilledDayValues('Артур', 0, 'current'), true);

      // 0 изменений -> все 3 предзаполненных упражнения уходят в таблицу
      const p0 = state.buildSavePayload('Артур', 0, 'current');
      assert.equal(p0.rows.length, 3);
      assert.deepEqual(p0.rows.map((r) => r.rowNum), [16, 17, 18]);

      // Изменяем 1 строку и пропускаем 1 строку
      state.updateRowValue('Артур', 0, 'current', 16, 0, '10', ['9', '9']);
      state.toggleSkipRow('Артур', 0, 'current', 17, ['3', '10']);
      const p1 = state.buildSavePayload('Артур', 0, 'current');
      assert.equal(p1.rows.length, 3);
      assert.deepEqual(p1.rows.find((r) => r.rowNum === 16).values, ['10', '9']);
      assert.equal(p1.rows.find((r) => r.rowNum === 17).skipped, true);
      assert.deepEqual(p1.rows.find((r) => r.rowNum === 18).values, ['80', '10']);
    } finally {
      globalThis.localStorage = prevLS;
    }
  });
});

describe('Regression: promoteClientToToday_ sheet tab ordering', () => {
  function makeMockEnv() {
    const logGrid = Array.from({ length: 15 }, () => ['', '', '']);
    logGrid[0] = ['10:00', 'Артур', 'Артур'];
    logGrid[1] = ['14:00', 'Каролина', 'Каролина'];

    const cfgValues = {
      B2: '',
      B3: 3,
      B4: '2',
      B5: 'Обновлено: 29.12 05:30 (клиентов: 2)'
    };

    const sheetOrder = [
      '📊 Прогресс',
      '📈 Сводка',
      'Артур',
      'Каролина',
      ...Array.from({ length: 14 }, (_, i) => `Клиент ${i + 1}`),
      'Вадим',
      'Мария'
    ];

    let activeSheetName = sheetOrder[0];

    function makeSheet(name) {
      return {
        getName: () => name,
        getIndex: () => sheetOrder.indexOf(name) + 1,
        getRange: (a1OrRow, col, numRows, numCols) => {
          if (name === '📅 Календарь' && typeof a1OrRow === 'string') {
            if (a1OrRow === 'A8:C22') {
              return { getValues: () => logGrid.map((r) => [...r]) };
            }
            if (a1OrRow === 'D2:E100') {
              return { getValues: () => [] };
            }
            return {
              getValue: () => cfgValues[a1OrRow] ?? '',
              setValue: (v) => { cfgValues[a1OrRow] = v; }
            };
          }
          if (name === '📅 Календарь' && typeof a1OrRow === 'number') {
            return {
              setValues: (rows) => {
                for (let r = 0; r < numRows; r++) {
                  for (let c = 0; c < numCols; c++) {
                    logGrid[a1OrRow - 8 + r][col - 1 + c] = rows[r][c];
                  }
                }
              }
            };
          }
          return { getValue: () => '', getValues: () => [], setValue: () => {}, setValues: () => {} };
        }
      };
    }

    const calSheet = makeSheet('📅 Календарь');
    const sheetsByName = new Map();
    sheetOrder.forEach((n) => sheetsByName.set(n, makeSheet(n)));
    sheetsByName.set('📅 Календарь', calSheet);

    const ss = {
      getSpreadsheetTimeZone: () => 'Europe/Minsk',
      getNumSheets: () => sheetOrder.length,
      getSheets: () => sheetOrder.map((n) => sheetsByName.get(n)),
      getSheetByName: (n) => sheetsByName.get(n) || null,
      setActiveSheet: (sh) => { activeSheetName = sh.getName(); },
      moveActiveSheet: (pos) => {
        const curIdx = sheetOrder.indexOf(activeSheetName);
        if (curIdx === -1) return;
        sheetOrder.splice(curIdx, 1);
        sheetOrder.splice(Math.max(0, Math.min(pos - 1, sheetOrder.length)), 0, activeSheetName);
      }
    };

    const events = [
      { getId: () => 'e1', getTitle: () => 'Артур', getColor: () => '2', getStartTime: () => new Date('2026-12-29T07:00:00Z'), getEndTime: () => new Date('2026-12-29T08:00:00Z') },
      { getId: () => 'e2', getTitle: () => 'Каролина', getColor: () => '2', getStartTime: () => new Date('2026-12-29T11:00:00Z'), getEndTime: () => new Date('2026-12-29T12:00:00Z') }
    ];

    const CalendarApp = {
      getDefaultCalendar: () => ({ getEvents: () => events }),
      getCalendarsByName: () => []
    };

    const Utilities = {
      formatDate: (d, _tz, fmt) => {
        if (fmt === 'yyyy-MM-dd') return '2026-12-29';
        if (fmt === 'dd.MM') return '29.12';
        if (fmt === 'u') return '2'; // вторник
        if (fmt === 'HH:mm') return '10:00';
        if (fmt === 'H') return '10';
        if (fmt === 'm') return '0';
        return '';
      },
      parseDate: (s) => new Date(s.replace(' ', 'T') + 'Z')
    };

    const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
    const ctx = vm.createContext({ Set, RegExp, Math, Date, Number, String, Boolean, Array, Object, CalendarApp, Utilities });
    vm.runInContext(code, ctx);
    return { promote: ctx.promoteClientToToday_, ss, sheetOrder, logGrid, cfgValues };
  }

  it('moves extra clients sequentially right after today calendar clients and logs them', () => {
    const { promote, ss, sheetOrder, logGrid, cfgValues } = makeMockEnv();

    // 1. Мария (была на позиции 20) -> позиция 5 (3 + 2)
    const r1 = promote(ss, 'Мария', 'Europe/Minsk');
    assert.deepEqual({ moved: r1.moved, position: r1.position }, { moved: true, position: 5 });
    assert.equal(sheetOrder[4], 'Мария');
    assert.deepEqual(logGrid[2], ['Вне', 'Мария', 'Мария']);
    assert.equal(cfgValues.B5, 'Обновлено: 29.12 05:30 (клиентов: 3)');

    // 2. Вадим -> позиция 6 (3 + 2 + 1), не ломая Артур, Каролина, Мария
    const r2 = promote(ss, 'Вадим', 'Europe/Minsk');
    assert.deepEqual({ moved: r2.moved, position: r2.position }, { moved: true, position: 6 });
    assert.deepEqual(sheetOrder.slice(2, 6), ['Артур', 'Каролина', 'Мария', 'Вадим']);
    assert.deepEqual(logGrid[3], ['Вне', 'Вадим', 'Вадим']);
    assert.equal(cfgValues.B5, 'Обновлено: 29.12 05:30 (клиентов: 4)');

    // 3. Служебный лист игнорируется
    const rSys = promote(ss, '📊 Прогресс', 'Europe/Minsk');
    assert.deepEqual({ moved: rSys.moved, position: rSys.position }, { moved: false, position: null });
  });

  it('simulates tab promotion in MockStore only for today when promoteToToday is true', async () => {
    const store = createMockStore('2026-12-29');
    const promoted = await store.getClient('Мария', '2026-12-29', { promoteToToday: true });
    assert.equal(promoted.moved, true);
    assert.equal(typeof promoted.movedToPos, 'number');

    const notPromoted = await store.getClient('Мария', '2026-12-29', { promoteToToday: false });
    assert.equal(notPromoted.moved, false);
    assert.equal(notPromoted.movedToPos, null);

    const otherDay = await store.getClient('Мария', '2026-12-30', { promoteToToday: true });
    assert.equal(otherDay.moved, false);
    assert.equal(otherDay.movedToPos, null);
  });
});

describe('Template MC selection', () => {
  const makeClientWithHistory = (withMcHistory = true) => {
    const client = {
      sheetName: 'Артур',
      displayName: 'Артур',
      cols: 2,
      isSplit: false,
      currentMcLabel: 'МЦ 26',
      nextMcLabel: 'МЦ 27',
      mcDateIso: '2026-12-28',
      days: [
        {
          index: 0,
          name: 'День 1',
          hasCurrentData: true,
          rows: [
            {
              rowNum: 4,
              name: 'Разогрев 3-4 мин',
              isWarmup: true,
              isArchive: false,
              currentValues: ['', ''],
              prevValues: ['', ''],
              latestValues: ['', ''],
              history: [
                { label: 'МЦ 26', values: ['', ''] },
                { label: 'МЦ 25', values: ['', ''] },
                { label: 'МЦ 24', values: ['', ''] },
                { label: 'МЦ 23', values: ['', ''] }
              ]
            },
            {
              rowNum: 6,
              name: 'Жим лёжа',
              isWarmup: false,
              isArchive: false,
              currentValues: ['22,5', '8'],
              prevValues: ['20', '9'],
              latestValues: ['22,5', '8'],
              note: '',
              history: [
                { label: 'МЦ 26', values: ['22,5', '8'] },
                { label: 'МЦ 25', values: ['20', '9'] },
                { label: 'МЦ 24', values: ['17,5', '10'] },
                { label: 'МЦ 23', values: ['', ''] }
              ]
            },
            {
              rowNum: 7,
              name: 'Тяга гантели',
              isWarmup: false,
              isArchive: false,
              currentValues: ['15', '8'],
              prevValues: ['15', '7'],
              latestValues: ['15', '8'],
              note: '',
              history: [
                { label: 'МЦ 26', values: ['15', '8'] },
                { label: 'МЦ 25', values: ['15', '7'] },
                { label: 'МЦ 24', values: ['', ''] },
                { label: 'МЦ 23', values: ['', ''] }
              ]
            }
          ]
        }
      ]
    };
    if (withMcHistory) {
      client.mcHistory = [
        { index: 0, label: 'МЦ 26', dateLabel: '28.12.26' },
        { index: 1, label: 'МЦ 25', dateLabel: '21.12.26' },
        { index: 2, label: 'МЦ 24', dateLabel: '14.12.26' },
        { index: 3, label: 'МЦ 23', dateLabel: '07.12.26' }
      ];
    }
    return client;
  };

  it('resolveInitialRowState pulls exact historical values when templateMcIndex is set', () => {
    const client = makeClientWithHistory(true);
    const bench = client.days[0].rows[1];
    const row = client.days[0].rows[2];

    assert.deepEqual(resolveInitialRowState(bench, 'current', 2, 2), {
      values: ['17,5', '10'],
      source: 'prefilled',
      prevRef: ['17,5', '10']
    });
    assert.deepEqual(resolveInitialRowState(row, 'current', 2, 2), {
      values: ['', ''],
      source: 'empty',
      prevRef: ['15', '7']
    });
  });

  it('getAvailableTemplateMcs filters offsets by mode, skips empty MCs, and supports legacy responses without mcHistory', () => {
    const client = makeClientWithHistory(true);
    const curList = getAvailableTemplateMcs(client, 0, 'current');
    assert.deepEqual(curList.map((t) => t.label), ['МЦ 25', 'МЦ 24']);
    assert.equal(curList[0].dateLabel, '21.12.26');
    assert.equal(curList[0].filledCount, 2);
    assert.match(curList[0].preview, /Жим лёжа 20×9/);
    assert.equal(curList[1].filledCount, 1);

    const newList = getAvailableTemplateMcs(client, 0, 'new');
    assert.deepEqual(newList.map((t) => t.label), ['МЦ 26', 'МЦ 25', 'МЦ 24']);

    const legacyClient = makeClientWithHistory(false);
    const legacyList = getAvailableTemplateMcs(legacyClient, 0, 'current');
    assert.deepEqual(legacyList.map((t) => t.label), ['МЦ 25', 'МЦ 24']);
    assert.equal(legacyList[0].dateLabel, '');
  });

  it('AppState switches to template MC, preserves notes/newExercises, enables submit, and clears cleanly', () => {
    const mem = new Map();
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k)
    };
    try {
      const state = new AppState();
      state.dateIso = '2026-12-29';
      const client = makeClientWithHistory(true);
      state.clientsMap.set('Артур', client);

      // Заметка и новое упражнение должны пережить переключение шаблона
      state.updateRowNote('Артур', 0, 'current', 6, 'пауза 2 сек', ['22,5', '8']);
      state.addNewExercise('Артур', 0, 'current', { name: 'Молитва', values: ['12', '15'], note: '', blockColor: 'blue' });
      state.updateRowValue('Артур', 0, 'current', 6, 0, '99', ['22,5', '8']);

      state.setTemplateMcIndex('Артур', 0, 'current', 2); // МЦ 24
      assert.equal(state.getTemplateMcIndex('Артур', 0, 'current'), 2);
      assert.equal(state.hasPrefilledDayValues('Артур', 0, 'current'), true);

      const benchEff = state.getEffectiveRow(client, 0, 'current', client.days[0].rows[1]);
      assert.deepEqual(benchEff.values, ['17,5', '10']);
      assert.equal(benchEff.note, 'пауза 2 сек');
      assert.equal(benchEff.noteChanged, true);

      const payload = state.buildSavePayload('Артур', 0, 'current');
      assert.equal(payload.rows.length, 1); // в МЦ 24 заполнено только Жим лёжа
      assert.deepEqual(payload.rows[0].values, ['17,5', '10']);
      assert.equal(payload.rows[0].note, 'пауза 2 сек');
      assert.equal(payload.newExercises.length, 1);
      assert.equal(payload.newExercises[0].name, 'Молитва');

      state.clearTemplateMc('Артур');
      assert.equal(state.getTemplateMcIndex('Артур', 0, 'current'), null);
    } finally {
      globalThis.localStorage = prevLS;
    }
  });
});

describe('New client creation from template', () => {
  function makeCreateEnv() {
    const logGrid = Array.from({ length: 15 }, () => ['', '', '']);
    logGrid[0] = ['10:00', 'Артур', 'Артур'];
    const cfgValues = {
      B2: '',
      B3: 3,
      B4: '2',
      B5: 'Обновлено: 29.12 05:30 (клиентов: 1)'
    };

    const sheetOrder = ['📊 Прогресс', '📈 Сводка', 'Артур', '_Шаблон (Парни)', '_Шаблон (Девушки)'];
    const sheetsByName = new Map();
    const cellStore = new Map();
    let activeSheetName = sheetOrder[0];

    function keyOf(shName, r, c) {
      return `${shName}!${r}:${c}`;
    }

    function makeRangeObj(shName, r, c) {
      const obj = {
        getValue: () => cellStore.get(keyOf(shName, r, c)) ?? '',
        setValue: (v) => { cellStore.set(keyOf(shName, r, c), v); return obj; },
        getValues: () => [[cellStore.get(keyOf(shName, r, c)) ?? '']],
        getDisplayValues: () => [['']],
        getBackgrounds: () => [['#e2efda']],
        setValues: (rows) => {
          if (shName === '📅 Календарь' && r >= 8) {
            for (let i = 0; i < rows.length; i++) {
              for (let j = 0; j < rows[i].length; j++) {
                logGrid[r - 8 + i][c - 1 + j] = rows[i][j];
              }
            }
          }
          return obj;
        },
        setNumberFormat: () => obj,
        setFontSize: () => obj,
        setFontColor: () => obj
      };
      return obj;
    }

    function makeSheet(initName, templateFrom = null) {
      let curName = initName;
      const sh = {
        getName: () => curName,
        setName: (nextName) => {
          const idx = sheetOrder.indexOf(curName);
          if (idx !== -1) sheetOrder[idx] = nextName;
          sheetsByName.delete(curName);
          sheetsByName.set(nextName, sh);
          curName = nextName;
          return sh;
        },
        getIndex: () => sheetOrder.indexOf(curName) + 1,
        getMaxColumns: () => 6,
        getLastRow: () => 4,
        copyTo: () => {
          const tempName = `__copy_${sheetOrder.length}`;
          const copy = makeSheet(tempName, curName);
          sheetOrder.push(tempName);
          sheetsByName.set(tempName, copy);
          return copy;
        },
        getRange: (a1OrRow, col, numRows, numCols) => {
          if (curName === '📅 Календарь') {
            if (typeof a1OrRow === 'string') {
              if (a1OrRow === 'A8:C22') return { getValues: () => logGrid.map((r) => [...r]) };
              if (a1OrRow === 'D2:E100') return { getValues: () => [] };
              return { getValue: () => cfgValues[a1OrRow] ?? '', setValue: (v) => { cfgValues[a1OrRow] = v; } };
            }
            return makeRangeObj(curName, a1OrRow, col);
          }
          if (typeof a1OrRow === 'string') {
            if (a1OrRow === 'A1') return makeRangeObj(curName, 1, 1);
            if (a1OrRow === 'D1') return makeRangeObj(curName, 1, 4);
            if (a1OrRow === 'E2') return makeRangeObj(curName, 2, 5);
            if (a1OrRow === 'F2') return makeRangeObj(curName, 2, 6);
            if (a1OrRow === 'G2') return makeRangeObj(curName, 2, 7);
            if (a1OrRow === 'H2') return makeRangeObj(curName, 2, 8);
            if (a1OrRow === 'A1:F2' || a1OrRow === 'A1:H2') {
              return {
                getValues: () => [
                  [cellStore.get(keyOf(curName, 1, 1)) ?? '', 'Вес тела:', '', false, '', cellStore.get(keyOf(curName, 1, 6)) ?? ''],
                  ['Упражнение', 'Тренд', '%', '↑ +МЦ / Зам.', 'МЦ 1', 'Повт']
                ]
              };
            }
            return makeRangeObj(curName, 1, 1);
          }
          if (a1OrRow === 3 && col === 1) {
            return {
              getValues: () => [['День 1'], [templateFrom === '_Шаблон (Девушки)' ? 'Румынская тяга' : 'Жим лёжа']],
              getBackgrounds: () => [['#334155'], ['#e2efda']]
            };
          }
          if (a1OrRow === 3 && col === 3) return { getDisplayValues: () => [['Зап. →'], ['']] };
          if (a1OrRow === 3 && col === 4) return { getValues: () => [[false], ['']] };
          if (a1OrRow === 3 && col === 5) return { getValues: () => [['', ''], ['', '']] };
          if (a1OrRow === 1 && col === 5) return { getValues: () => [['', '']] };
          if (a1OrRow === 2 && col === 5) return { getValues: () => [['МЦ 1', 'Повт']] };
          return makeRangeObj(curName, a1OrRow, col);
        }
      };
      if (templateFrom) {
        cellStore.set(keyOf(initName, 1, 4), true);
        cellStore.set(keyOf(initName, 2, 5), 'МЦ 1');
        cellStore.set(keyOf(initName, 2, 6), 'Повт');
      }
      return sh;
    }

    sheetOrder.forEach((n) => sheetsByName.set(n, makeSheet(n)));
    sheetsByName.set('📅 Календарь', makeSheet('📅 Календарь'));
    cellStore.set(keyOf('_Шаблон (Парни)', 1, 1), 'Шаблон Парни');
    cellStore.set(keyOf('_Шаблон (Девушки)', 1, 1), 'Шаблон Девушки');

    const ss = {
      getSpreadsheetTimeZone: () => 'Europe/Minsk',
      getNumSheets: () => sheetOrder.length,
      getSheets: () => sheetOrder.map((n) => sheetsByName.get(n)),
      getSheetByName: (n) => sheetsByName.get(n) || null,
      setActiveSheet: (sh) => { activeSheetName = sh.getName(); },
      moveActiveSheet: (pos) => {
        const curIdx = sheetOrder.indexOf(activeSheetName);
        if (curIdx === -1) return;
        sheetOrder.splice(curIdx, 1);
        sheetOrder.splice(Math.max(0, Math.min(pos - 1, sheetOrder.length)), 0, activeSheetName);
      }
    };

    const events = [
      { getId: () => 'e1', getTitle: () => 'Артур', getColor: () => '2', getStartTime: () => new Date('2026-12-29T07:00:00Z'), getEndTime: () => new Date('2026-12-29T08:00:00Z') }
    ];
    const CalendarApp = { getDefaultCalendar: () => ({ getEvents: () => events }), getCalendarsByName: () => [] };
    const Utilities = {
      formatDate: (d, _tz, fmt) => {
        if (fmt === 'yyyy-MM-dd') return '2026-12-29';
        if (fmt === 'dd.MM') return '29.12';
        if (fmt === 'dd.MM.yy') return '28.12.26';
        if (fmt === 'yyyy') return '2026';
        if (fmt === 'MM') return '12';
        if (fmt === 'dd') return '29';
        if (fmt === 'u') return '2';
        if (fmt === 'HH:mm') return '10:00';
        if (fmt === 'H') return '10';
        if (fmt === 'm') return '0';
        return '';
      },
      parseDate: (s) => new Date(String(s).replace(' ', 'T') + (String(s).includes(' ') ? 'Z' : 'T12:00:00Z'))
    };

    const code = fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
    const ctx = vm.createContext({ Set, RegExp, Math, Date, Number, String, Boolean, Array, Object, CalendarApp, Utilities });
    vm.runInContext(code, ctx);
    return { create: ctx.createClientFromTemplate_, ss, sheetOrder, cellStore, logGrid };
  }

  it('copies male/female template sheets, sets A1/D1/F1, promotes tab, and rejects invalid/duplicate names', () => {
    const { create, ss, sheetOrder, cellStore, logGrid } = makeCreateEnv();

    const male = create(ss, { name: 'Дмитрий К', gender: 'male', date: '2026-12-29', promoteToToday: true }, 'Europe/Minsk');
    assert.equal(male.ok, true);
    assert.equal(male.templateName, '_Шаблон (Парни)');
    assert.equal(male.client.displayName, 'Дмитрий К');
    assert.equal(cellStore.get('Дмитрий К!1:1'), 'Дмитрий К');
    assert.equal(cellStore.get('Дмитрий К!1:4'), false);
    assert.equal(male.moved, true);
    assert.equal(male.movedToPos, 4); // 3 + 1 (Артур)
    assert.equal(sheetOrder[3], 'Дмитрий К');
    assert.deepEqual(logGrid[1], ['Вне', 'Дмитрий К', 'Дмитрий К']);

    const female = create(ss, { name: 'Олеся Н', gender: 'female', date: '2026-12-29', promoteToToday: false }, 'Europe/Minsk');
    assert.equal(female.ok, true);
    assert.equal(female.templateName, '_Шаблон (Девушки)');
    assert.equal(female.moved, false);

    assert.throws(() => create(ss, { name: 'дмитрий к', gender: 'male', date: '2026-12-29' }, 'Europe/Minsk'), /уже существует/);
    assert.throws(() => create(ss, { name: '', gender: 'male', date: '2026-12-29' }, 'Europe/Minsk'), /Введите имя/);
    assert.throws(() => create(ss, { name: 'Дима/2', gender: 'male', date: '2026-12-29' }, 'Europe/Minsk'), /недопустимые символы/);
  });

  it('creates male and female template clients in MockStore and rejects duplicates', async () => {
    const store = createMockStore('2026-12-29');
    const male = await store.createClient({ name: 'Игорь Т', gender: 'male', date: '2026-12-29', promoteToToday: true });
    assert.equal(male.ok, true);
    assert.equal(male.templateName, '_Шаблон (Парни)');
    assert.equal(male.client.days.length, 3);
    assert.equal(male.moved, true);
    assert.ok(male.allClients.includes('Игорь Т'));

    const female = await store.createClient({ name: 'Ника С', gender: 'female', date: '2026-12-29', promoteToToday: false });
    assert.equal(female.ok, true);
    assert.equal(female.templateName, '_Шаблон (Девушки)');
    assert.equal(female.client.days.length, 3);
    assert.equal(female.moved, false);
    assert.ok(female.client.days[0].rows.some((r) => r.name === 'Румынская тяга'));

    await assert.rejects(() => store.createClient({ name: 'игорь т', gender: 'male' }), /уже существует/);
  });
});
