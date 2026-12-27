/**
 * Вертикальный барабан-крутилка клиентов (iOS Wheel Picker / Casino Drum)
 * с плавным snap, перспективой, подсветкой параллельных клиентов (один час)
 * и быстрыми «пилюлями» переключения.
 */

import { escapeHtml } from './utils.js';

const ITEM_HEIGHT = 44;
const GROUP_COLORS = ['#f59e0b', '#a78bfa', '#fb7185', '#38bdf8', '#34d399'];

export class ClientWheelPicker {
  constructor({ wheelEl, pillsEl, onSelect, state }) {
    this.wheelEl = wheelEl;
    this.pillsEl = pillsEl;
    this.onSelect = onSelect;
    this.state = state;
    this.items = [];
    this.activeIndex = 0;
    this._scrollTimer = null;
    this._rafId = null;
    this._programmatic = false;

    this._bindEvents();
  }

  _bindEvents() {
    this.wheelEl.addEventListener('scroll', () => {
      this._schedulePerspective();
      if (this._programmatic) return;
      clearTimeout(this._scrollTimer);
      this._scrollTimer = setTimeout(() => {
        const idx = this._nearestIndex();
        if (idx !== this.activeIndex && idx >= 0 && idx < this.items.length) {
          this.activeIndex = idx;
          this._updateActiveClasses();
          this._renderConcurrentPills();
          if (navigator.vibrate) {
            try { navigator.vibrate(6); } catch {}
          }
          this.onSelect(idx, this.items[idx]);
        }
      }, 85);
    }, { passive: true });
  }

  _nearestIndex() {
    if (!this.items.length) return 0;
    const raw = Math.round(this.wheelEl.scrollTop / ITEM_HEIGHT);
    return Math.max(0, Math.min(raw, this.items.length - 1));
  }

  _schedulePerspective() {
    if (this._rafId) return;
    this._rafId = requestAnimationFrame(() => {
      this._rafId = null;
      this._applyPerspective();
    });
  }

  _applyPerspective() {
    const center = this.wheelEl.scrollTop;
    const nodes = this.wheelEl.querySelectorAll('.wheel-item');
    nodes.forEach((node, idx) => {
      const dist = Math.abs(idx * ITEM_HEIGHT - center) / ITEM_HEIGHT;
      const clamped = Math.min(dist, 2.2);
      const scale = Math.max(0.84, 1 - clamped * 0.08);
      const opacity = Math.max(0.28, 1 - clamped * 0.42);
      node.style.transform = `scale(${scale.toFixed(3)})`;
      node.style.opacity = opacity.toFixed(3);
    });
  }

  _updateActiveClasses() {
    const nodes = this.wheelEl.querySelectorAll('.wheel-item');
    nodes.forEach((node, idx) => {
      node.classList.toggle('is-active', idx === this.activeIndex);
      node.setAttribute('aria-selected', idx === this.activeIndex ? 'true' : 'false');
    });
  }

  render(items, activeIndex = 0, { animate = false } = {}) {
    this.items = Array.isArray(items) ? items : [];
    this.activeIndex = this.items.length ? Math.max(0, Math.min(activeIndex, this.items.length - 1)) : 0;

    if (!this.items.length) {
      this.wheelEl.innerHTML = `<div class="wheel-empty">На эту дату тренировок нет</div>`;
      this.pillsEl.hidden = true;
      return;
    }

    const html = this.items
      .map((item, idx) => {
        const isMulti = item.groupSize > 1 && item.groupColorIndex >= 0;
        const grpColor = isMulti ? GROUP_COLORS[item.groupColorIndex % GROUP_COLORS.length] : '';
        let grpPos = '';
        if (isMulti) {
          const prevSame = idx > 0 && this.items[idx - 1].groupId === item.groupId;
          const nextSame = idx < this.items.length - 1 && this.items[idx + 1].groupId === item.groupId;
          if (!prevSame && nextSame) grpPos = 'grp-pos-start';
          else if (prevSame && nextSame) grpPos = 'grp-pos-mid';
          else if (prevSame && !nextSame) grpPos = 'grp-pos-end';
        }

        const dirty = this.state.isClientDirtyAny(item.sheetName);
        const sent = Boolean(this.state.getClientSentInfo(item.sheetName));

        const badges = [];
        if (isMulti) {
          badges.push(`<span class="pill-badge badge-group" style="color:${grpColor}">×${item.groupSize}</span>`);
        }
        if (item.isSplit) {
          badges.push(`<span class="pill-badge badge-split">Сплит</span>`);
        }
        if (item.isExtra) {
          badges.push(`<span class="pill-badge badge-extra">Вне</span>`);
        }
        if (dirty) {
          badges.push(`<span class="badge-dirty" title="Есть несохранённые правки"></span>`);
        } else if (sent) {
          badges.push(`<span class="badge-sent" title="Отправлено в таблицу">✓</span>`);
        }

        return `
          <div class="wheel-item ${idx === this.activeIndex ? 'is-active' : ''}"
               role="option"
               aria-selected="${idx === this.activeIndex ? 'true' : 'false'}"
               data-idx="${idx}">
            ${isMulti ? `<span class="wheel-group-bar ${grpPos}" style="background:${grpColor}"></span>` : ''}
            <div class="wheel-item-left">
              <span class="wheel-time">${escapeHtml(item.startTime)}</span>
              <span class="wheel-name">${escapeHtml(item.displayName)}</span>
            </div>
            <div class="wheel-item-right">${badges.join('')}</div>
          </div>
        `;
      })
      .join('');

    this.wheelEl.innerHTML = html;

    this.wheelEl.querySelectorAll('.wheel-item').forEach((node) => {
      node.addEventListener('click', () => {
        const idx = Number(node.dataset.idx);
        this.scrollToIndex(idx, { animate: true, emit: true });
      });
    });

    this.scrollToIndex(this.activeIndex, { animate, emit: false });
    this._renderConcurrentPills();
  }

  refreshBadges() {
    if (!this.items.length) return;
    const nodes = this.wheelEl.querySelectorAll('.wheel-item');
    if (nodes.length !== this.items.length) {
      this.render(this.items, this.activeIndex, { animate: false });
      return;
    }
    nodes.forEach((node, idx) => {
      const item = this.items[idx];
      const rightEl = node.querySelector('.wheel-item-right');
      if (!rightEl) return;
      const isMulti = item.groupSize > 1 && item.groupColorIndex >= 0;
      const grpColor = isMulti ? GROUP_COLORS[item.groupColorIndex % GROUP_COLORS.length] : '';
      const dirty = this.state.isClientDirtyAny(item.sheetName);
      const sent = Boolean(this.state.getClientSentInfo(item.sheetName));
      const badges = [];
      if (isMulti) badges.push(`<span class="pill-badge badge-group" style="color:${grpColor}">×${item.groupSize}</span>`);
      if (item.isSplit) badges.push(`<span class="pill-badge badge-split">Сплит</span>`);
      if (item.isExtra) badges.push(`<span class="pill-badge badge-extra">Вне</span>`);
      if (dirty) badges.push(`<span class="badge-dirty" title="Есть несохранённые правки"></span>`);
      else if (sent) badges.push(`<span class="badge-sent" title="Отправлено в таблицу">✓</span>`);
      rightEl.innerHTML = badges.join('');
    });
    this._renderConcurrentPills();
  }

  scrollToIndex(idx, { animate = true, emit = false } = {}) {
    if (!this.items.length) return;
    const clamped = Math.max(0, Math.min(idx, this.items.length - 1));
    this.activeIndex = clamped;
    this._updateActiveClasses();
    this._renderConcurrentPills();

    this._programmatic = true;
    const targetTop = clamped * ITEM_HEIGHT;
    this.wheelEl.scrollTo({
      top: targetTop,
      behavior: animate ? 'smooth' : 'auto'
    });
    this._schedulePerspective();

    setTimeout(() => {
      this._programmatic = false;
      this._applyPerspective();
    }, animate ? 320 : 40);

    if (emit) {
      this.onSelect(clamped, this.items[clamped]);
    }
  }

  _renderConcurrentPills() {
    const active = this.items[this.activeIndex];
    if (!active || active.groupSize <= 1) {
      this.pillsEl.hidden = true;
      this.pillsEl.innerHTML = '';
      return;
    }
    const members = this.items
      .map((it, idx) => ({ ...it, idx }))
      .filter((it) => it.groupId === active.groupId);

    if (members.length <= 1) {
      this.pillsEl.hidden = true;
      return;
    }

    const color = GROUP_COLORS[(active.groupColorIndex >= 0 ? active.groupColorIndex : 0) % GROUP_COLORS.length];
    this.pillsEl.hidden = false;
    this.pillsEl.innerHTML = `
      <span class="concurrent-label">${escapeHtml(active.startTime)} · в зале:</span>
      ${members
        .map(
          (m) => `
          <button type="button" class="concurrent-pill ${m.idx === this.activeIndex ? 'active' : ''}" data-idx="${m.idx}">
            <span class="dot" style="background:${color}"></span>
            <span>${escapeHtml(m.displayName)}</span>
            ${this.state.isClientDirtyAny(m.sheetName) ? '<span class="badge-dirty"></span>' : ''}
          </button>`
        )
        .join('')}
    `;

    this.pillsEl.querySelectorAll('.concurrent-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        this.scrollToIndex(idx, { animate: true, emit: true });
      });
    });
  }
}
