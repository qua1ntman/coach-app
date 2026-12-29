/**
 * Чистая бизнес-логика, форматирование дат, классификация цветов и расчёты шага.
 */

export const MEASUREMENT_RE = /^(рост|возраст|вес(\s+тела)?|обхват(\s|$)|талия|б[её]дра|бедро|грудь|шея|плечи(\s+обхват)?|правая\s+рука|левая\s+рука|голень|икры|живот|замеры|имт|%\s*жира)/i;
export const WARMUP_RE = /^(разогрев|суставная|кардио|заминка|растяжка)/i;
export const DAY_RE = /^день(?:\s|$)/i;
export const PURE_NUM_RE = /^-?\d+(?:[.,]\d+)?$/;

const MONTHS_SHORT_RU = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS_SHORT_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

export function toIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(iso, deltaDays) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(deltaDays || 0)));
  return dt.toISOString().slice(0, 10);
}

export function getMondayIso(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay(); // 1=Пн .. 7=Вс
  dt.setUTCDate(dt.getUTCDate() - (dow - 1));
  return dt.toISOString().slice(0, 10);
}

export function formatShortDateRu(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(-2)}`;
}

export function formatHeaderDateRu(iso, todayIso = toIsoDate(new Date())) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayLabel = `${d} ${MONTHS_SHORT_RU[m - 1]}`;
  if (iso === todayIso) return `Сегодня · ${dayLabel}`;
  if (iso === shiftIsoDate(todayIso, -1)) return `Вчера · ${dayLabel}`;
  if (iso === shiftIsoDate(todayIso, 1)) return `Завтра · ${dayLabel}`;
  return `${WEEKDAYS_SHORT_RU[dt.getUTCDay()]} · ${dayLabel}`;
}

export function classifyBlockColor(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length !== 6) return 'neutral';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 0.035 || l > 0.975 || l < 0.25) return 'neutral';
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  if (s < 0.1) return 'neutral';
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  const deg = h * 360;
  if (deg >= 75 && deg < 165) return 'mint';
  if (deg >= 15 && deg < 65) return 'peach';
  if (deg >= 180 && deg < 245) return 'blue';
  if (deg >= 245 && deg < 295) return 'lavender';
  if (deg >= 295 || deg < 15) return 'pink';
  return 'neutral';
}

export function isMeasurementRow(name) {
  return MEASUREMENT_RE.test(String(name || '').trim());
}

export function isWarmupRow(name) {
  return WARMUP_RE.test(String(name || '').trim());
}

export function parseNumericValue(str) {
  const s = String(str ?? '').trim();
  if (!PURE_NUM_RE.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

export function formatRuNumber(num) {
  if (!Number.isFinite(num)) return '';
  const rounded = Math.round(num * 100) / 100;
  return String(rounded).replace('.', ',');
}

export function stepWeightValue(str, delta) {
  const s = String(str ?? '').trim();
  if (!s) {
    const start = Math.max(0, delta);
    return formatRuNumber(start);
  }
  const n = parseNumericValue(s);
  if (n === null) return s; // не ломаем резинки ("з+ж") или сложные пометки
  return formatRuNumber(Math.max(0, n + delta));
}

export function stepRepsValue(str, delta) {
  const s = String(str ?? '').trim();
  if (!s) {
    const start = Math.max(0, delta);
    return String(Math.round(start));
  }
  const n = parseNumericValue(s);
  if (n === null) return s; // не ломаем "7 5пл х 10" или "12 (запас?)"
  return String(Math.max(0, Math.round(n + delta)));
}

export function clusterConcurrentSlots(events) {
  const list = events
    .map((ev) => {
      const startMinutes = typeof ev.startMinutes === 'number' ? ev.startMinutes : timeStrToMinutes(ev.startTime);
      const endMinutes = typeof ev.endMinutes === 'number'
        ? ev.endMinutes
        : Math.max(startMinutes + 30, timeStrToMinutes(ev.endTime || ''));
      const startHour = typeof ev.startHour === 'number' ? ev.startHour : Math.floor(startMinutes / 60);
      return { ...ev, startMinutes, endMinutes, startHour };
    })
    .sort((a, b) => a.startMinutes - b.startMinutes);

  let groupSeq = 0;
  let curGroupEnd = -1;
  let curGroupHour = -1;
  let curGroupId = '';
  let multiColorIdx = 0;
  const groups = new Map();

  for (const ev of list) {
    const sameHour = ev.startHour === curGroupHour;
    const overlaps = ev.startMinutes < curGroupEnd;
    if (!curGroupId || (!sameHour && !overlaps)) {
      groupSeq++;
      curGroupId = `grp_${groupSeq}`;
      curGroupHour = ev.startHour;
      curGroupEnd = ev.endMinutes;
      groups.set(curGroupId, []);
    } else {
      curGroupEnd = Math.max(curGroupEnd, ev.endMinutes);
    }
    ev.groupId = curGroupId;
    groups.get(curGroupId).push(ev);
  }

  for (const members of groups.values()) {
    const total = members.reduce((acc, ev) => acc + Math.max(1, Array.isArray(ev.matchedSheets) ? ev.matchedSheets.length : 1), 0);
    const colorIdx = total > 1 ? multiColorIdx++ % 5 : -1;
    for (const ev of members) {
      ev.groupSize = total;
      ev.groupColorIndex = colorIdx;
    }
  }

  return list;
}

export function timeStrToMinutes(str) {
  const m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function dayHasCurrentData(day) {
  if (!day) return false;
  if (typeof day.hasCurrentData === 'boolean') return day.hasCurrentData;
  return (day.rows || []).some(
    (r) => !r.isWarmup && !r.isArchive && (r.currentValues || []).some((v) => String(v || '').trim() !== '')
  );
}

export function dayHasRecentHistory(day) {
  if (!day) return false;
  return (day.rows || []).some((r) => {
    if (r.isWarmup || r.isArchive) return false;
    return ['currentValues', 'prevValues', 'latestValues'].some((field) =>
      (r[field] || []).some((v) => String(v || '').trim() !== '')
    );
  });
}

export function computeDefaultMcMode(client, targetDateIso, dayIndex = null) {
  if (!client) return 'current';
  const targetMonday = getMondayIso(targetDateIso);
  const mcMonday = client.mcDateIso ? getMondayIso(client.mcDateIso) : '';
  const isThisWeek = Boolean(mcMonday && mcMonday === targetMonday);
  const isEmpty = Boolean(client.isCurrentMcEmpty ?? isClientCurrentMcEmpty(client));
  if (isThisWeek || isEmpty) return 'current';

  if (dayIndex !== null && client.days && client.days[dayIndex]) {
    // Если выбранный день ещё не заполнен в прошлом МЦ — дозаписываем в него, не создавая новые колонки
    return dayHasCurrentData(client.days[dayIndex]) ? 'new' : 'current';
  }

  // Fallback без указания дня: если остался незаполненный активный день — 'current', иначе 'new'
  const hasUnfilledActiveDay = (client.days || []).some(
    (d) => dayHasRecentHistory(d) && !dayHasCurrentData(d)
  );
  return hasUnfilledActiveDay ? 'current' : 'new';
}

export function isClientCurrentMcEmpty(client) {
  if (!client || !Array.isArray(client.days)) return true;
  return client.days.every((day) => !dayHasCurrentData(day));
}

export function computeAutoDayIndex(client, mcModeOrNull = null) {
  if (!client || !Array.isArray(client.days) || !client.days.length) return 0;
  if (mcModeOrNull === 'new') return 0;

  // Приоритет: первый незаполненный активный день (где есть недавняя история весов)
  const activeUnfilledIdx = client.days.findIndex(
    (day) => !dayHasCurrentData(day) && dayHasRecentHistory(day)
  );
  if (activeUnfilledIdx >= 0) return activeUnfilledIdx;

  if (isClientCurrentMcEmpty(client)) return 0;
  return 0;
}

export function resolveInitialRowState(exercise, mcMode, cols = 2, templateMcIndex = null) {
  const blank = () => new Array(cols).fill('');
  const cur = Array.isArray(exercise.currentValues) ? exercise.currentValues : blank();
  const prev = Array.isArray(exercise.prevValues) ? exercise.prevValues : blank();
  const latest = Array.isArray(exercise.latestValues) ? exercise.latestValues : blank();

  const hasCur = cur.some((v) => String(v || '').trim() !== '');
  const hasPrev = prev.some((v) => String(v || '').trim() !== '');
  const hasLatest = latest.some((v) => String(v || '').trim() !== '');

  // Если пользователь явно выбрал конкретный прошлый МЦ в качестве шаблона
  if (templateMcIndex !== null && templateMcIndex !== undefined && templateMcIndex >= 0) {
    const histEntry = Array.isArray(exercise.history) ? exercise.history[templateMcIndex] : null;
    const rawVals = Array.isArray(histEntry?.values) ? histEntry.values : [];
    const vals = blank();
    for (let i = 0; i < cols; i++) {
      vals[i] = rawVals[i] !== undefined && rawVals[i] !== null ? String(rawVals[i]) : '';
    }
    const hasTpl = vals.some((v) => String(v || '').trim() !== '');
    return {
      values: vals,
      source: hasTpl ? 'prefilled' : 'empty',
      prevRef: hasTpl ? [...vals] : (hasPrev ? [...prev] : blank())
    };
  }

  if (mcMode === 'new') {
    if (hasLatest) {
      return { values: [...latest], source: 'prefilled', prevRef: [...latest] };
    }
    return { values: blank(), source: 'empty', prevRef: blank() };
  }

  // mcMode === 'current'
  if (hasCur) {
    return { values: [...cur], source: 'saved', prevRef: hasPrev ? [...prev] : [...cur] };
  }
  if (hasPrev) {
    return { values: [...prev], source: 'prefilled', prevRef: [...prev] };
  }
  return { values: blank(), source: 'empty', prevRef: blank() };
}

export function getAvailableTemplateMcs(client, dayIndex = 0, mcMode = 'current') {
  if (!client || !Array.isArray(client.days)) return [];
  const day = client.days[dayIndex] || client.days[0];
  if (!day || !Array.isArray(day.rows)) return [];

  const minOffset = mcMode === 'new' ? 0 : 1;
  const regularRows = day.rows.filter((r) => !r.isWarmup && !r.isArchive);
  if (!regularRows.length) return [];

  let candidates = [];
  if (Array.isArray(client.mcHistory) && client.mcHistory.length) {
    candidates = client.mcHistory.map((m, idx) => ({
      index: typeof m.index === 'number' ? m.index : idx,
      label: String(m.label || `МЦ-${idx}`),
      dateLabel: String(m.dateLabel || '')
    }));
  } else {
    // Обратная совместимость со старой версией Code.gs (без поля mcHistory)
    let longestRow = null;
    regularRows.forEach((r) => {
      if (Array.isArray(r.history) && (!longestRow || r.history.length > longestRow.history.length)) {
        longestRow = r;
      }
    });
    if (longestRow) {
      candidates = longestRow.history.map((h, idx) => ({
        index: idx,
        label: String(h.label || `МЦ-${idx}`),
        dateLabel: ''
      }));
    }
  }

  const out = [];
  candidates.forEach((cand) => {
    if (cand.index < minOffset) return;
    let filledCount = 0;
    const previews = [];

    regularRows.forEach((r) => {
      const h = Array.isArray(r.history) ? r.history[cand.index] : null;
      const vals = Array.isArray(h?.values) ? h.values : [];
      const nonEmpty = vals.some((v) => String(v || '').trim() !== '');
      if (!nonEmpty) return;
      filledCount++;
      if (previews.length < 2) {
        const w1 = String(vals[0] || '').trim();
        const r1 = String(vals[1] || '').trim();
        if (client.isSplit) {
          const w2 = String(vals[2] || '').trim();
          const pair = [w1, w2].filter(Boolean).join('/');
          previews.push(pair ? `${r.name} ${pair}` : r.name);
        } else if (w1 && r1) {
          previews.push(`${r.name} ${w1}×${r1}`);
        } else {
          previews.push(`${r.name} ${w1 || r1}`);
        }
      }
    });

    if (filledCount > 0) {
      out.push({
        index: cand.index,
        label: cand.label,
        dateLabel: cand.dateLabel,
        filledCount,
        preview: previews.join(' · ')
      });
    }
  });

  return out;
}

export function findNearestSlotIndex(scheduled, nowDate = new Date()) {
  if (!Array.isArray(scheduled) || !scheduled.length) return 0;
  const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
  // Сначала ищем тренировку, которая идёт прямо сейчас или скоро начнётся (не старше 45 мин)
  const upcomingIdx = scheduled.findIndex((s) => s.startMinutes >= nowMin - 45);
  if (upcomingIdx >= 0) return upcomingIdx;
  return scheduled.length - 1;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeDayLabel(name) {
  const low = String(name || '').toLowerCase();
  if (low.includes('доп')) return 'Доп';
  const m = low.match(/\d+/);
  return m ? `День ${m[0]}` : String(name || 'День');
}

export function parseNextMcLabel(currentLabel, isSplit) {
  const m = String(currentLabel || 'МЦ 0').match(/\d+/);
  const nextNum = m ? Number(m[0]) + 1 : 1;
  return isSplit ? `МЦ ${nextNum} (П)` : `МЦ ${nextNum}`;
}

export function formatTimeAgo(isoOrTs) {
  if (!isoOrTs) return '';
  const dt = new Date(isoOrTs);
  if (Number.isNaN(dt.getTime())) return '';
  return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}
