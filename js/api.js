/**
 * Обёртка над Google Apps Script Web App API (POST text/plain без CORS preflight)
 * с прозрачным переключением на локальный Демо-режим.
 */

import { createMockStore } from './mock-data.js';

const REQUEST_TIMEOUT_MS = 22000;

export class CoachApi {
  constructor(getConfig) {
    this.getConfig = getConfig;
    this.mockStore = null;
  }

  _ensureMock() {
    if (!this.mockStore) {
      this.mockStore = createMockStore();
    }
    return this.mockStore;
  }

  isDemo() {
    return Boolean(this.getConfig().demoMode);
  }

  async _callRemote(action, params = {}, overrideConfig = null) {
    const cfg = overrideConfig || this.getConfig();
    const url = String(cfg.scriptUrl || '').trim();
    const token = String(cfg.token || '').trim();
    if (!url) throw new Error('Не указан URL Apps Script Web App.');
    if (!token) throw new Error('Не указан секретный ключ.');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          // text/plain evita CORS OPTIONS preflight для Google Apps Script
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({ token, action, ...params }),
        signal: controller.signal
      });

      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error('Сервер вернул не JSON. Проверьте URL Web App и доступ «Все» в настройках деплоя.');
      }

      if (!json || json.ok === false) {
        const err = new Error(json?.message || 'Ошибка ответа Google Таблицы.');
        err.code = json?.error || 'API_ERROR';
        throw err;
      }

      return json;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Превышено время ожидания ответа от Google Таблицы.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(overrideConfig = null) {
    if (!overrideConfig && this.isDemo()) {
      return this._ensureMock().ping();
    }
    return this._callRemote('ping', {}, overrideConfig);
  }

  async getDayData(dateIso) {
    if (this.isDemo()) {
      return this._ensureMock().getDayData(dateIso);
    }
    return this._callRemote('getDayData', { date: dateIso });
  }

  async getClient(sheetName, dateIso, options = {}) {
    const promoteToToday = Boolean(options && options.promoteToToday);
    if (this.isDemo()) {
      return this._ensureMock().getClient(sheetName, dateIso, { promoteToToday });
    }
    return this._callRemote('getClient', { sheetName, date: dateIso, promoteToToday });
  }

  async createClient({ name, gender = 'male', date, promoteToToday = false }) {
    if (this.isDemo()) {
      await new Promise((r) => setTimeout(r, 220));
      return this._ensureMock().createClient({ name, gender, date, promoteToToday: Boolean(promoteToToday) });
    }
    return this._callRemote('createClient', {
      name,
      gender,
      date,
      promoteToToday: Boolean(promoteToToday)
    });
  }

  async saveWorkout(payload) {
    if (this.isDemo()) {
      await new Promise((r) => setTimeout(r, 220));
      return this._ensureMock().saveWorkout(payload);
    }
    return this._callRemote('saveWorkout', payload);
  }

  async saveBatch(items) {
    if (this.isDemo()) {
      await new Promise((r) => setTimeout(r, 320));
      return this._ensureMock().saveBatch(items);
    }
    return this._callRemote('saveBatch', { items });
  }
}
