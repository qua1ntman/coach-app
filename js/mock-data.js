/**
 * Полноценный интерактивный Демо-режим (точные прототипы реальных листов).
 * Позволяет протестировать все сценарии без подключения Google Apps Script.
 */

import {
  clusterConcurrentSlots,
  computeDefaultMcMode,
  formatShortDateRu,
  getMondayIso,
  parseNextMcLabel,
  shiftIsoDate,
  toIsoDate
} from './utils.js';

export const DEMO_EXERCISE_CATALOG = [
  'Махи на среднюю дельту',
  'Жим стоя',
  'Тяга каната к лицу',
  'Жим лёжа',
  'Подтягивания',
  'Румынская тяга',
  'Лицевая тяга',
  'Скручивания',
  'Жим ногами',
  'Пресс в тренажёре',
  'Гиперэкстензия',
  'Вертикальная тяга',
  'Молитва',
  'Бицепс с гантелями',
  'Скручивания в тренажёре',
  'Горизонтальная тяга',
  'Приседания',
  'Жим гантель',
  'Штанга на бицепс',
  'Горизонтальная тяга блока',
  'Присед',
  'Сгибания в блоке палка',
  'Зашагивания на платформу',
  'Гакк присед',
  'Болгарские выпады',
  'Молотки на бицепс',
  'Ягодичный мостик',
  'Тяга гантели в наклоне',
  'Становая',
  'Трицепс с гантелью над головой',
  'Разгибания в блоке над головой',
  'Разведения в бабочке',
  'Французский с гантелями',
  'Брусья',
  'Бабочка на плечи'
];

function mkRow(rowNum, name, blockColor, pct, currentValues, prevValues, note = '', isWarmup = false, isArchive = false) {
  const hasCur = currentValues.some((v) => String(v || '').trim() !== '');
  const latest = hasCur ? [...currentValues] : [...prevValues];
  return {
    rowNum,
    name,
    isWarmup,
    isArchive,
    blockColor: isWarmup ? 'warmup' : blockColor,
    pct,
    note,
    currentValues: [...currentValues],
    prevValues: [...prevValues],
    latestValues: latest,
    history: [
      { label: 'Текущий', values: [...currentValues] },
      { label: 'Пред.', values: [...prevValues] }
    ]
  };
}

function stepBackWeight(raw, steps) {
  const s = String(raw || '').trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(s)) return s;
  const n = Number(s.replace(',', '.'));
  const dec = Math.max(0, n - (n >= 40 ? 2.5 : n >= 15 ? 1 : 0.5) * steps);
  const rounded = Math.round(dec * 2) / 2;
  return String(rounded).replace('.', ',');
}

function attachMockHistory(clients) {
  Object.values(clients).forEach((cl) => {
    const m = String(cl.currentMcLabel || 'МЦ 1').match(/\d+/);
    const curNum = m ? Number(m[0]) : 1;
    const mkLbl = (offset) => {
      const num = Math.max(1, curNum - offset);
      return cl.isSplit ? `МЦ ${num} (П)` : `МЦ ${num}`;
    };
    const baseIso = cl.mcDateIso || '';
    cl.mcHistory = [0, 1, 2, 3].map((off) => ({
      index: off,
      label: mkLbl(off),
      dateLabel: baseIso ? formatShortDateRu(shiftIsoDate(baseIso, -7 * off)) : ''
    }));

    cl.days.forEach((d) => {
      d.rows.forEach((r) => {
        const cur = r.currentValues;
        const prev = r.prevValues;
        const base = prev.some((v) => String(v || '').trim() !== '') ? prev : cur;
        const older1 = base.map((v, idx) => (idx % 2 === 0 ? stepBackWeight(v, 1) : v));
        const older2 = base.map((v, idx) => (idx % 2 === 0 ? stepBackWeight(v, 2) : v));
        r.history = [
          { label: cl.mcHistory[0].label, values: [...cur] },
          { label: cl.mcHistory[1].label, values: [...prev] },
          { label: cl.mcHistory[2].label, values: older1 },
          { label: cl.mcHistory[3].label, values: older2 }
        ];
      });
    });
  });
  return clients;
}

function buildInitialClients(todayIso) {
  const thisMonday = getMondayIso(todayIso);
  const lastMonday = shiftIsoDate(thisMonday, -7);

  const rawClients = {
    'Артур': {
      sheetName: 'Артур',
      displayName: 'Артур',
      bodyWeight: '81,15',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 26',
      nextMcLabel: 'МЦ 27',
      mcDateIso: thisMonday,
      mcDateLabel: formatShortDateRu(thisMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Суставная разминка', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(6, 'Жим лёжа', 'mint', '+186%', ['20', '9'], ['20', '9']),
            mkRow(7, 'Тяга гантели', 'mint', '+100%', ['15', '7'], ['12,5', '8']),
            mkRow(8, 'Болгарские', 'peach', '', ['17,5', '8'], ['17,5', '8']),
            mkRow(9, 'Лицевая тяга', 'peach', '+100%', ['8', '12'], ['8', '12']),
            mkRow(10, 'Бицепс в тренажёре по одной', 'blue', '+300%', ['4', '7 5пл х 10'], ['4', '7 5пл х 10']),
            mkRow(11, 'Французский с гантелями', 'blue', '+60%', ['8', '12'], ['7,5', '12']),
            mkRow(12, 'Пресс в тренажёре', 'blue', '+50%', ['12', '12'], ['12', '12'])
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(15, 'Суставная разминка', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(16, 'Жим гантель лёжа на плечи', 'mint', '+13%', ['', ''], ['9', '9']),
            mkRow(17, 'Вертикальная тяга', 'mint', '-40%', ['', ''], ['3', '3пл 4пл х 10 12']),
            mkRow(18, 'Румынская тяга', 'peach', '+74%', ['', ''], ['80', '10']),
            mkRow(19, 'Гакк', 'peach', '', ['', ''], ['40', '8']),
            mkRow(20, 'Махи на среднюю дельту', 'peach', '+60%', ['', ''], ['8', '12']),
            mkRow(21, 'Бицепс в тренажёре по одной', 'blue', '+400%', ['', ''], ['5', '10 15']),
            mkRow(22, 'Сгибания в блоке по одной', 'blue', '+33%', ['', ''], ['4', '10']),
            mkRow(23, 'Пресс в тренажёре', 'blue', '+20%', ['', ''], ['12', '12'])
          ]
        },
        {
          index: 2,
          name: 'День 3',
          shortName: 'День 3',
          rowNum: 24,
          rows: [
            mkRow(25, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(26, 'Суставная разминка', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(27, 'Бицепс с гантелями', 'blue', '+25%', ['', ''], ['10', '10']),
            mkRow(28, 'Жим ногами', 'peach', '', ['', ''], ['90', '12']),
            mkRow(29, 'Тяга гантели в наклоне', 'mint', '', ['', ''], ['15', '10']),
            mkRow(30, 'Жим гантель', 'mint', '', ['', ''], ['12,5', '10']),
            mkRow(31, 'Разведения в бабочке', 'peach', '', ['', ''], ['6', '12']),
            mkRow(32, 'Пресс в тренажёре', 'blue', '', ['', ''], ['12', '12'])
          ]
        }
      ]
    },
    'Кристина': {
      sheetName: 'Кристина',
      displayName: 'Кристина',
      bodyWeight: '',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 47',
      nextMcLabel: 'МЦ 48',
      mcDateIso: '',
      mcDateLabel: '',
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Суставная разминка 2-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(6, 'Присед', 'mint', '+33%', ['', ''], ['20', '10 (Смит)']),
            mkRow(7, 'Тяга каната к лицу', 'mint', '+80%', ['', ''], ['9', '10']),
            mkRow(8, 'Жим стоя', 'peach', '+56%', ['', ''], ['14', '10']),
            mkRow(9, 'Вертикальная тяга', 'peach', '+59%', ['', ''], ['5,4', '10 (15) техника']),
            mkRow(10, 'Болгарские выпады', 'blue', '-25%', ['', ''], ['6', '10']),
            mkRow(11, 'Махи на среднюю дельту', 'blue', '+67%', ['', ''], ['5', '12']),
            mkRow(12, 'Пресс в тренажёре', 'blue', '+80%', ['', ''], ['9', '12']),
            mkRow(13, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 14,
          rows: [
            mkRow(15, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(16, 'Суставная разминка 2-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(17, 'Зашагивания на платформу', 'mint', '', ['', ''], ['10', '10']),
            mkRow(18, 'Бабочка на плечи', 'mint', '+33%', ['', ''], ['4', '12']),
            mkRow(19, 'Жим лёжа', 'peach', '+167%', ['', ''], ['8', '10']),
            mkRow(20, 'Горизонтальная тяга блока', 'peach', '+47%', ['', ''], ['5', '12']),
            mkRow(21, 'Ягодичный мостик', 'blue', '+33%', ['', ''], ['80', '10']),
            mkRow(22, 'Экстензия', 'blue', '', ['', ''], ['5', '12']),
            mkRow(23, 'Пресс в тренажёре', 'blue', '+80%', ['', ''], ['9', '12']),
            mkRow(24, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        }
      ]
    },
    'Каролина': {
      sheetName: 'Каролина',
      displayName: 'Каролина',
      bodyWeight: '',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 20',
      nextMcLabel: 'МЦ 21',
      mcDateIso: lastMonday,
      mcDateLabel: formatShortDateRu(lastMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Суставная разминка 2-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(6, 'Румынская тяга', 'mint', '+106%', ['35', '10'], ['32,5', '10']),
            mkRow(7, 'Тяга каната к лицу', 'mint', '+33%', ['6', '12'], ['5', '12']),
            mkRow(8, 'Жим стоя', 'peach', '+83%', ['11', '10'], ['10', '10']),
            mkRow(9, 'Вертикальная тяга', 'peach', '+50%', ['4,5', '12'], ['4', '12']),
            mkRow(10, 'Зашагивания на платформу', 'blue', '+300%', ['10', '10'], ['9', '10']),
            mkRow(11, 'Скручивания', 'blue', '+67%', ['5', '15'], ['4', '15']),
            mkRow(12, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(15, 'Присед', 'mint', '+125%', ['25', '10'], ['22,5', '10']),
            mkRow(16, 'Махи на среднюю дельту', 'mint', '+100%', ['6', '10?'], ['5', '12']),
            mkRow(17, 'Жим лёжа', 'peach', '+525%', ['12', '10'], ['10', '10']),
            mkRow(18, 'Горизонтальная тяга блока', 'peach', '+100%', ['5', '12'], ['5', '10']),
            mkRow(19, 'Ягодичный мостик', 'blue', '+120%', ['65', '12'], ['60', '12']),
            mkRow(20, 'Пресс паллофа', 'blue', '', ['3', '12'], ['3', '12']),
            mkRow(21, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        },
        {
          index: 2,
          name: 'День 3',
          shortName: 'День 3',
          rowNum: 22,
          rows: [
            mkRow(23, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(24, 'Болгарские выпады', 'mint', '', ['8', '10'], ['7', '10']),
            mkRow(25, 'Бабочка на плечи', 'mint', '0%', ['4', '12'], ['4', '12']),
            mkRow(26, 'Жим гантелей', 'peach', '+125%', ['8', '10'], ['7', '10']),
            mkRow(27, 'Тяга гантели', 'peach', '+150%', ['10', '10'], ['9', '10']),
            mkRow(28, 'Жим ногами', 'blue', '+67%', ['70', '12'], ['65', '12']),
            mkRow(29, 'Подъём гантель на бицепс', 'blue', '+75%', ['5', '12'], ['5', '10']),
            mkRow(30, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        }
      ]
    },
    'Сплит 4 (Паша + Даник)': {
      sheetName: 'Сплит 4 (Паша + Даник)',
      displayName: 'Сплит 4 (Паша + Даник)',
      bodyWeight: '',
      isSplit: true,
      partnerName: 'Даник',
      cols: 4,
      currentMcLabel: 'МЦ 7 (П)',
      nextMcLabel: 'МЦ 8 (П)',
      mcDateIso: thisMonday,
      mcDateLabel: formatShortDateRu(thisMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', ['', '', '', ''], ['', '', '', ''], '', true),
            mkRow(5, 'Суставная разминка', 'warmup', '', ['', '', '', ''], ['', '', '', ''], '', true),
            mkRow(6, 'Жим стоя', 'mint', '+11%', ['10', '13', '10', '13'], ['10', '13', '10', '13']),
            mkRow(7, 'Вертикальная тяга', 'mint', '+13%', ['9', '11 12', '9', '11 12'], ['9', '11 12', '9', '11 12']),
            mkRow(8, 'Румынская тяга', 'peach', '+100%', ['60', '10 лямки', '60', '10 лямки'], ['60', '10 лямки', '60', '10 лямки']),
            mkRow(9, 'Махи на среднюю дельту', 'peach', '+40%', ['7', '10', '7,5', '10'], ['7', '10', '7', '10']),
            mkRow(10, 'Штанга на бицепс', 'blue', '0%', ['25', '10 12', '25', '10 12'], ['25', '10 12', '25', '10 12']),
            mkRow(11, 'Сгибания в блоке палка', 'blue', '+29%', ['9', '12', '9', '12'], ['9', '12', '9', '12']),
            mkRow(12, 'Молитва', 'blue', '+29%', ['18', '15', '18', '15'], ['18', '15', '18', '15'])
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 3-4 мин', 'warmup', '', ['', '', '', ''], ['', '', '', ''], '', true),
            mkRow(15, 'Суставная разминка', 'warmup', '', ['', '', '', ''], ['', '', '', ''], '', true),
            mkRow(16, 'Жим лёжа', 'mint', '+29%', ['', '', '', ''], ['45', '10 8', '45', '10 8']),
            mkRow(17, 'Горизонтальная тяга', 'mint', '+29%', ['', '', '', ''], ['9', '10 12', '9', '10 12']),
            mkRow(18, 'Жим ногами', 'peach', '+69%', ['', '', '', ''], ['110', '10', '110', '10']),
            mkRow(19, 'Экстензия', 'peach', '0%', ['', '', '', ''], ['10', '15', '10', '15']),
            mkRow(20, 'Лицевая тяга', 'peach', '+43%', ['', '', '', ''], ['10', '10', '11', '10']),
            mkRow(21, 'Бицепс с гантелями', 'blue', '0%', ['', '', '', ''], ['9', '10', '9', '10']),
            mkRow(22, 'Пресс в тренажёре', 'blue', '-29%', ['', '', '', ''], ['10', '15 12', '11', '15 12'])
          ]
        }
      ]
    },
    'Максим 2': {
      sheetName: 'Максим 2',
      displayName: 'Максим 2',
      bodyWeight: '86,4',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 18',
      nextMcLabel: 'МЦ 19',
      mcDateIso: thisMonday,
      mcDateLabel: formatShortDateRu(thisMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Жим лёжа', 'mint', '+42%', ['', ''], ['65', '8']),
            mkRow(6, 'Подтягивания', 'mint', '+30%', ['', ''], ['з+ж', '8']),
            mkRow(7, 'Приседания', 'peach', '+55%', ['', ''], ['80', '8']),
            mkRow(8, 'Махи на среднюю дельту', 'peach', '+25%', ['', ''], ['10', '12']),
            mkRow(9, 'Французский с гантелями', 'blue', '+20%', ['', ''], ['12,5', '10']),
            mkRow(10, 'Пресс в тренажёре', 'blue', '+33%', ['', ''], ['14', '12'])
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 11,
          rows: [
            mkRow(12, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(13, 'Жим стоя', 'mint', '+18%', ['', ''], ['40', '8']),
            mkRow(14, 'Горизонтальная тяга', 'mint', '+35%', ['', ''], ['12', '10']),
            mkRow(15, 'Румынская тяга', 'peach', '+48%', ['', ''], ['90', '10']),
            mkRow(16, 'Лицевая тяга', 'peach', '+22%', ['', ''], ['11', '12'])
          ]
        }
      ]
    },
    'Евгений': {
      sheetName: 'Евгений',
      displayName: 'Евгений',
      bodyWeight: '79,0',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 14',
      nextMcLabel: 'МЦ 15',
      mcDateIso: thisMonday,
      mcDateLabel: formatShortDateRu(thisMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Жим гантель', 'mint', '+25%', ['', ''], ['20', '10']),
            mkRow(6, 'Тяга гантели в наклоне', 'mint', '+30%', ['', ''], ['22,5', '10']),
            mkRow(7, 'Жим ногами', 'peach', '+60%', ['', ''], ['120', '10']),
            mkRow(8, 'Бицепс с гантелями', 'blue', '+14%', ['', ''], ['12,5', '10']),
            mkRow(9, 'Скручивания в тренажёре', 'blue', '+20%', ['', ''], ['12', '15'])
          ]
        }
      ]
    },
    'Мария': {
      sheetName: 'Мария',
      displayName: 'Мария',
      bodyWeight: '61,5',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 12',
      nextMcLabel: 'МЦ 13',
      mcDateIso: '',
      mcDateLabel: '',
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Суставная разминка 2-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(6, 'Румынская тяга', 'mint', '+62%', ['', ''], ['30', '12']),
            mkRow(7, 'Тяга каната к лицу', 'mint', '+25%', ['', ''], ['5', '10']),
            mkRow(8, 'Жим гантель', 'peach', '+67%', ['', ''], ['5', '12 15 по 6кг х (12)']),
            mkRow(9, 'Горизонтальная тяга блока', 'peach', '+13%', ['', ''], ['3,4', '10 15 4пл х 10']),
            mkRow(10, 'Зашагивания на платформу', 'blue', '', ['', ''], ['9', '12']),
            mkRow(11, 'Скручивания', 'blue', '0%', ['', ''], ['4', '15 5пл х 10']),
            mkRow(12, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(15, 'Присед', 'mint', '+40%', ['', ''], ['17,5', '12']),
            mkRow(16, 'Жим стоя', 'peach', '0%', ['', ''], ['9', '10']),
            mkRow(17, 'Вертикальная тяга широким', 'peach', '0%', ['', ''], ['3,4', '15']),
            mkRow(18, 'Ягодичный мостик', 'blue', '+67%', ['', ''], ['50', '12 60кг х 10']),
            mkRow(19, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true)
          ]
        },
        {
          index: 2,
          name: 'День 3',
          shortName: 'День 3',
          rowNum: 20,
          rows: [
            mkRow(21, 'Разогрев 4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(22, 'Болгарские выпады', 'mint', '', ['', ''], ['7', '10']),
            mkRow(23, 'Бабочка на заднюю дельту', 'mint', '', ['', ''], ['3', '12']),
            mkRow(24, 'Жим штанги', 'peach', '', ['', ''], ['20', '10']),
            mkRow(25, 'Кардио 15 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(26, 'Гакк присед', 'neutral', '', ['', ''], ['', ''], '', false, true)
          ]
        }
      ]
    },
    'Вадим': {
      sheetName: 'Вадим',
      displayName: 'Вадим',
      bodyWeight: '84,0',
      isSplit: false,
      partnerName: '',
      cols: 2,
      currentMcLabel: 'МЦ 90',
      nextMcLabel: 'МЦ 91',
      mcDateIso: thisMonday,
      mcDateLabel: formatShortDateRu(thisMonday),
      days: [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', ['', ''], ['', ''], '', true),
            mkRow(5, 'Жим лёжа', 'mint', '+88%', ['75', '4'], ['75', '4']),
            mkRow(6, 'Горизонтальная тяга', 'mint', '+88%', ['15', '10'], ['15', '10']),
            mkRow(7, 'Болгарские', 'peach', '+175%', ['55', '10'], ['55', '10']),
            mkRow(8, 'Бицепс с гантелями', 'blue', '+50%', ['15', '9'], ['15', '9'])
          ]
        }
      ]
    }
  };
  return attachMockHistory(rawClients);
}

function enrichClient(client, targetDateIso) {
  const clone = JSON.parse(JSON.stringify(client));
  clone.days.forEach((d) => {
    d.hasCurrentData = d.rows.some(
      (r) => !r.isWarmup && !r.isArchive && r.currentValues.some((v) => String(v || '').trim() !== '')
    );
  });
  clone.isCurrentMcEmpty = clone.days.every((d) => !d.hasCurrentData);
  const mondayTarget = getMondayIso(targetDateIso);
  clone.isCurrentMcThisWeek = Boolean(clone.mcDateIso && getMondayIso(clone.mcDateIso) === mondayTarget);
  clone.defaultMcMode = computeDefaultMcMode(clone, targetDateIso);
  clone.nextMcLabel = parseNextMcLabel(clone.currentMcLabel, clone.isSplit);
  return clone;
}

const ALL_CLIENT_LIST = [
  'Артур',
  'Кристина',
  'Каролина',
  'Сплит 4 (Паша + Даник)',
  'Максим 2',
  'Евгений',
  'Мария',
  'Вадим'
];

function buildTemplateClient(name, gender, dateIso) {
  const isFemale = gender === 'female';
  const mondayIso = getMondayIso(dateIso);
  const mondayLabel = formatShortDateRu(mondayIso);
  const empty = ['', ''];

  const days = isFemale
    ? [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(5, 'Суставная разминка 2-4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(6, 'Румынская тяга', 'mint', '', empty, empty),
            mkRow(7, 'Тяга каната к лицу', 'mint', '', empty, empty),
            mkRow(8, 'Жим стоя', 'peach', '', empty, empty),
            mkRow(9, 'Вертикальная тяга', 'peach', '', empty, empty),
            mkRow(10, 'Зашагивания на платформу', 'blue', '', empty, empty),
            mkRow(11, 'Скручивания', 'blue', '', empty, empty),
            mkRow(12, 'Кардио 15 мин', 'warmup', '', empty, empty, '', true)
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(15, 'Присед', 'mint', '', empty, empty),
            mkRow(16, 'Махи на среднюю дельту', 'mint', '', empty, empty),
            mkRow(17, 'Жим лёжа', 'peach', '', empty, empty),
            mkRow(18, 'Горизонтальная тяга блока', 'peach', '', empty, empty),
            mkRow(19, 'Ягодичный мостик', 'blue', '', empty, empty),
            mkRow(20, 'Кардио 15 мин', 'warmup', '', empty, empty, '', true)
          ]
        },
        {
          index: 2,
          name: 'День 3',
          shortName: 'День 3',
          rowNum: 21,
          rows: [
            mkRow(22, 'Разогрев 4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(23, 'Болгарские выпады', 'mint', '', empty, empty),
            mkRow(24, 'Бабочка на плечи', 'mint', '', empty, empty),
            mkRow(25, 'Жим гантелей', 'peach', '', empty, empty),
            mkRow(26, 'Тяга гантели', 'peach', '', empty, empty),
            mkRow(27, 'Жим ногами', 'blue', '', empty, empty),
            mkRow(28, 'Кардио 15 мин', 'warmup', '', empty, empty, '', true)
          ]
        }
      ]
    : [
        {
          index: 0,
          name: 'День 1',
          shortName: 'День 1',
          rowNum: 3,
          rows: [
            mkRow(4, 'Разогрев 3-4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(5, 'Суставная разминка', 'warmup', '', empty, empty, '', true),
            mkRow(6, 'Жим лёжа', 'mint', '', empty, empty),
            mkRow(7, 'Горизонтальная тяга', 'mint', '', empty, empty),
            mkRow(8, 'Приседания', 'peach', '', empty, empty),
            mkRow(9, 'Лицевая тяга', 'peach', '', empty, empty),
            mkRow(10, 'Бицепс с гантелями', 'blue', '', empty, empty),
            mkRow(11, 'Французский с гантелями', 'blue', '', empty, empty),
            mkRow(12, 'Пресс в тренажёре', 'blue', '', empty, empty)
          ]
        },
        {
          index: 1,
          name: 'День 2',
          shortName: 'День 2',
          rowNum: 13,
          rows: [
            mkRow(14, 'Разогрев 3-4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(15, 'Суставная разминка', 'warmup', '', empty, empty, '', true),
            mkRow(16, 'Жим стоя', 'mint', '', empty, empty),
            mkRow(17, 'Вертикальная тяга', 'mint', '', empty, empty),
            mkRow(18, 'Румынская тяга', 'peach', '', empty, empty),
            mkRow(19, 'Махи на среднюю дельту', 'peach', '', empty, empty),
            mkRow(20, 'Штанга на бицепс', 'blue', '', empty, empty),
            mkRow(21, 'Сгибания в блоке палка', 'blue', '', empty, empty),
            mkRow(22, 'Пресс в тренажёре', 'blue', '', empty, empty)
          ]
        },
        {
          index: 2,
          name: 'День 3',
          shortName: 'День 3',
          rowNum: 23,
          rows: [
            mkRow(24, 'Разогрев 3-4 мин', 'warmup', '', empty, empty, '', true),
            mkRow(25, 'Жим гантель', 'mint', '', empty, empty),
            mkRow(26, 'Тяга гантели в наклоне', 'mint', '', empty, empty),
            mkRow(27, 'Жим ногами', 'peach', '', empty, empty),
            mkRow(28, 'Разведения в бабочке', 'peach', '', empty, empty),
            mkRow(29, 'Трицепс в блоке над головой', 'blue', '', empty, empty),
            mkRow(30, 'Скручивания', 'blue', '', empty, empty)
          ]
        }
      ];

  return {
    sheetName: name,
    displayName: name,
    bodyWeight: '',
    isSplit: false,
    partnerName: '',
    cols: 2,
    currentMcLabel: 'МЦ 1',
    nextMcLabel: 'МЦ 2',
    mcDateIso: mondayIso,
    mcDateLabel: mondayLabel,
    mcHistory: [{ index: 0, label: 'МЦ 1', dateLabel: mondayLabel }],
    days
  };
}

export function createMockStore(initialDateIso = toIsoDate(new Date())) {
  const clients = buildInitialClients(initialDateIso);
  const allClientsList = [...ALL_CLIENT_LIST];
  const todayIso = initialDateIso;
  const yesterdayIso = shiftIsoDate(todayIso, -1);
  const tomorrowIso = shiftIsoDate(todayIso, 1);

  function getScheduleEventsForDate(dateIso) {
    if (dateIso === yesterdayIso) {
      return [
        { eventId: 'd_y1', eventTitle: 'Вадик', startTime: '11:00', endTime: '12:00', matchedSheets: ['Вадим'] },
        { eventId: 'd_y2', eventTitle: 'Мария', startTime: '17:00', endTime: '18:00', matchedSheets: ['Мария'] }
      ];
    }
    if (dateIso === tomorrowIso) {
      return [
        { eventId: 'd_t1', eventTitle: 'Артур', startTime: '10:00', endTime: '11:00', matchedSheets: ['Артур'] },
        { eventId: 'd_t2', eventTitle: 'Мария', startTime: '13:00', endTime: '14:00', matchedSheets: ['Мария'] },
        { eventId: 'd_t3', eventTitle: 'Вадик', startTime: '13:00', endTime: '14:00', matchedSheets: ['Вадим'] },
        { eventId: 'd_t4', eventTitle: 'Сплит 4 (Паша + Даник)', startTime: '18:00', endTime: '19:00', matchedSheets: ['Сплит 4 (Паша + Даник)'] }
      ];
    }
    // Сегодня (по умолчанию) — демонстрация одиночных, сплита и 2 параллельных пар!
    return [
      { eventId: 'd_1', eventTitle: 'Артур', startTime: '10:00', endTime: '11:00', matchedSheets: ['Артур'] },
      { eventId: 'd_2', eventTitle: 'Крис', startTime: '14:00', endTime: '15:00', matchedSheets: ['Кристина'] },
      { eventId: 'd_3', eventTitle: 'Каролина', startTime: '14:00', endTime: '15:00', matchedSheets: ['Каролина'] },
      { eventId: 'd_4', eventTitle: 'Сплит 4 (Паша + Даник)', startTime: '16:30', endTime: '17:30', matchedSheets: ['Сплит 4 (Паша + Даник)'] },
      { eventId: 'd_5', eventTitle: 'Максим', startTime: '19:00', endTime: '20:00', matchedSheets: ['Максим 2'] },
      { eventId: 'd_6', eventTitle: 'Евгений крипт', startTime: '19:00', endTime: '20:00', matchedSheets: ['Евгений'] }
    ];
  }

  function applySaveWorkout(payload) {
    const { sheetName, date, mcMode, expectedMcLabel, dayIndex = 0, rows = [], newExercises = [] } = payload;
    const cl = clients[sheetName];
    if (!cl) throw new Error(`Лист «${sheetName}» не найден.`);
    const dateIso = date || todayIso;
    let createdNewMc = false;

    if (mcMode === 'new' && (!expectedMcLabel || cl.currentMcLabel === expectedMcLabel)) {
      const nextLabel = parseNextMcLabel(cl.currentMcLabel, cl.isSplit);
      const mon = getMondayIso(dateIso);
      const monLabel = formatShortDateRu(mon);
      cl.days.forEach((d) => {
        d.rows.forEach((r) => {
          if (r.currentValues.some((v) => String(v || '').trim() !== '')) {
            r.prevValues = [...r.currentValues];
            r.latestValues = [...r.currentValues];
          }
          r.currentValues = new Array(cl.cols).fill('');
          if (Array.isArray(r.history)) {
            r.history.unshift({ label: nextLabel, values: [...r.currentValues] });
          }
        });
      });
      if (Array.isArray(cl.mcHistory)) {
        cl.mcHistory.unshift({ index: 0, label: nextLabel, dateLabel: monLabel });
        cl.mcHistory = cl.mcHistory.map((m, idx) => ({ ...m, index: idx }));
      }
      cl.currentMcLabel = nextLabel;
      cl.nextMcLabel = parseNextMcLabel(nextLabel, cl.isSplit);
      cl.mcDateIso = mon;
      cl.mcDateLabel = monLabel;
      createdNewMc = true;
    } else if (!cl.mcDateIso) {
      const mon = getMondayIso(dateIso);
      cl.mcDateIso = mon;
      cl.mcDateLabel = formatShortDateRu(mon);
      if (Array.isArray(cl.mcHistory) && cl.mcHistory[0]) {
        cl.mcHistory[0].dateLabel = cl.mcDateLabel;
      }
    }

    const rowByNum = new Map();
    cl.days.forEach((d) => d.rows.forEach((r) => rowByNum.set(r.rowNum, r)));

    rows.forEach((item) => {
      const r = rowByNum.get(Number(item.rowNum));
      if (!r) return;
      if (item.skipped) {
        r.currentValues = new Array(cl.cols).fill('');
      } else if (Array.isArray(item.values)) {
        r.currentValues = item.values.slice(0, cl.cols).map((v) => String(v ?? '').trim());
        while (r.currentValues.length < cl.cols) r.currentValues.push('');
        if (r.currentValues.some((v) => v !== '')) {
          r.latestValues = [...r.currentValues];
        }
      }
      if (Array.isArray(r.history) && r.history[0]) {
        r.history[0].values = [...r.currentValues];
      }
      if (item.noteChanged === true) {
        r.note = String(item.note || '').trim();
      }
    });

    if (Array.isArray(newExercises) && newExercises.length) {
      const targetDay = cl.days[dayIndex] || cl.days[0];
      let maxRowNum = 2;
      cl.days.forEach((d) => d.rows.forEach((r) => { if (r.rowNum > maxRowNum) maxRowNum = r.rowNum; }));
      newExercises.forEach((ne) => {
        const name = String(ne.name || '').trim();
        if (!name) return;
        maxRowNum += 1;
        const vals = (Array.isArray(ne.values) ? ne.values : []).slice(0, cl.cols).map((v) => String(v ?? '').trim());
        while (vals.length < cl.cols) vals.push('');
        const cardioIdx = targetDay.rows.findIndex((r) => /^кардио/i.test(r.name));
        const newRow = mkRow(maxRowNum, name, ne.blockColor || 'mint', '', vals, new Array(cl.cols).fill(''), String(ne.note || '').trim());
        if (cardioIdx >= 0) targetDay.rows.splice(cardioIdx, 0, newRow);
        else targetDay.rows.push(newRow);
      });
    }

    return {
      ok: true,
      createdNewMc,
      targetMcLabel: cl.currentMcLabel,
      client: enrichClient(cl, dateIso)
    };
  }

  return {
    async ping() {
      return {
        ok: true,
        tz: 'Europe/Minsk',
        spreadsheetName: 'Тренировки — Демо',
        clientCount: ALL_CLIENT_LIST.length,
        serverTime: new Date().toISOString()
      };
    },

    async getDayData(dateIso = todayIso) {
      const events = clusterConcurrentSlots(getScheduleEventsForDate(dateIso));
      const scheduled = [];
      events.forEach((ev) => {
        ev.matchedSheets.forEach((sheetName) => {
          const cl = clients[sheetName];
          if (!cl) return;
          scheduled.push({
            slotId: `${ev.eventId}::${sheetName}`,
            eventTitle: ev.eventTitle,
            startTime: ev.startTime,
            endTime: ev.endTime,
            startHour: ev.startHour,
            startMinutes: ev.startMinutes,
            groupId: ev.groupId,
            groupSize: ev.groupSize,
            groupColorIndex: ev.groupColorIndex,
            sheetName,
            client: enrichClient(cl, dateIso)
          });
        });
      });

      const groupCounts = {};
      scheduled.forEach((sc) => { groupCounts[sc.groupId] = (groupCounts[sc.groupId] || 0) + 1; });
      scheduled.forEach((sc) => { sc.groupSize = groupCounts[sc.groupId] || 1; });

      return {
        ok: true,
        date: dateIso,
        tz: 'Europe/Minsk',
        mondayIso: getMondayIso(dateIso),
        scheduled,
        allClients: [...allClientsList],
        exerciseCatalog: [...DEMO_EXERCISE_CATALOG],
        serverTime: new Date().toISOString(),
        isDemo: true
      };
    },

    async getClient(sheetName, dateIso = todayIso, options = {}) {
      const cl = clients[sheetName];
      if (!cl) throw new Error(`Лист «${sheetName}» не найден.`);
      const shouldPromote = Boolean(options && options.promoteToToday) && dateIso === todayIso;
      const scheduledNames = [];
      getScheduleEventsForDate(dateIso).forEach((ev) => {
        ev.matchedSheets.forEach((m) => {
          if (!scheduledNames.includes(m)) scheduledNames.push(m);
        });
      });
      const moved = shouldPromote && !scheduledNames.includes(sheetName);
      const movedToPos = moved ? 3 + scheduledNames.length : null;
      return { ok: true, client: enrichClient(cl, dateIso), moved, movedToPos };
    },

    async createClient({ name, gender = 'male', date = todayIso, promoteToToday = false } = {}) {
      const cleanName = String(name || '').trim();
      if (!cleanName) throw new Error('Введите имя нового клиента.');
      if (cleanName.length > 80 || /[\[\]\*\?\/\\:]/.test(cleanName)) {
        throw new Error('Имя содержит недопустимые символы ([ ] * ? / \\ :) или слишком длинное.');
      }
      const lower = cleanName.toLowerCase();
      if (allClientsList.some((n) => n.toLowerCase() === lower) || Object.keys(clients).some((n) => n.toLowerCase() === lower)) {
        throw new Error(`Клиент «${cleanName}» уже существует в таблице.`);
      }

      const normGender = gender === 'female' ? 'female' : 'male';
      const templateName = normGender === 'female' ? '_Шаблон (Девушки)' : '_Шаблон (Парни)';
      const newClient = buildTemplateClient(cleanName, normGender, date || todayIso);
      clients[cleanName] = newClient;
      allClientsList.push(cleanName);

      const scheduledNames = [];
      getScheduleEventsForDate(date || todayIso).forEach((ev) => {
        ev.matchedSheets.forEach((m) => {
          if (!scheduledNames.includes(m)) scheduledNames.push(m);
        });
      });
      const moved = Boolean(promoteToToday) && (date || todayIso) === todayIso;
      const movedToPos = moved ? 3 + scheduledNames.length : null;

      return {
        ok: true,
        client: enrichClient(newClient, date || todayIso),
        allClients: [...allClientsList],
        templateName,
        moved,
        movedToPos
      };
    },

    async saveWorkout(payload) {
      return applySaveWorkout(payload);
    },

    async saveBatch(items = []) {
      const results = items.map((item) => {
        try {
          return { sheetName: item.sheetName, dayIndex: item.dayIndex, ...applySaveWorkout(item) };
        } catch (err) {
          return { ok: false, sheetName: item.sheetName, dayIndex: item.dayIndex, error: 'SAVE_FAILED', message: String(err.message || err) };
        }
      });
      return { ok: true, results };
    }
  };
}
