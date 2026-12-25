import {
  DASHBOARD_CONFIG,
  getAiEndpoint,
  saveAiEndpoint,
  getNightModeSetting,
  saveNightModeSetting,
} from './config.js';
import { fetchWeather } from './data-provider.js';
import { initAiOverlay } from './ai-overlay.js';

const TIME_ZONE = DASHBOARD_CONFIG.timeZone || 'Asia/Tokyo';

/**
 * JST（Asia/Tokyo）固定のフォーマッタをモジュール初期化時に1度だけ生成
 */
const CLOCK_FORMATTER = new Intl.DateTimeFormat('ja-JP', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

const DATE_FORMATTER = new Intl.DateTimeFormat('ja-JP', {
  timeZone: TIME_ZONE,
  month: 'numeric',
  day: 'numeric',
  weekday: 'long',
});

/**
 * formatToParts から指定 type の値を取得
 * @param {Intl.DateTimeFormatPart[]} parts
 * @param {string} type
 * @returns {string}
 */
function getPartValue(parts, type) {
  const found = parts.find((part) => part.type === type);
  return found ? found.value : '';
}

/**
 * 指定 Date を Asia/Tokyo の時計（HH:MM）と日付（M月D日 曜日）へ整形
 * @param {Date} date
 * @returns {{ time: string, date: string }}
 */
function formatTokyoClockAndDate(date) {
  const timeParts = CLOCK_FORMATTER.formatToParts(date);
  const dateParts = DATE_FORMATTER.formatToParts(date);

  const hour = getPartValue(timeParts, 'hour').padStart(2, '0');
  const minute = getPartValue(timeParts, 'minute').padStart(2, '0');
  const month = getPartValue(dateParts, 'month');
  const day = getPartValue(dateParts, 'day');
  const weekday = getPartValue(dateParts, 'weekday');

  return {
    time: `${hour}:${minute}`,
    date: `${month}月${day}日 ${weekday}`,
  };
}

/**
 * アバター画像の存在を安全に反映する（画像があれば表示、なければフォールバック SVG のまま）
 * @param {HTMLImageElement | null} avatarImg
 * @returns {() => void}
 */
function initAvatarImage(avatarImg) {
  if (!avatarImg) {
    return () => {};
  }

  const showImage = () => {
    avatarImg.hidden = false;
    avatarImg.parentElement?.classList.add('has-avatar-img');
  };

  const hideImage = () => {
    avatarImg.hidden = true;
    avatarImg.parentElement?.classList.remove('has-avatar-img');
  };

  const onLoad = () => {
    if (avatarImg.naturalWidth > 0) {
      showImage();
    } else {
      hideImage();
    }
  };

  const onError = () => {
    hideImage();
  };

  avatarImg.addEventListener('load', onLoad);
  avatarImg.addEventListener('error', onError);

  if (avatarImg.complete) {
    if (avatarImg.naturalWidth > 0) {
      showImage();
    } else {
      hideImage();
    }
  }

  return () => {
    avatarImg.removeEventListener('load', onLoad);
    avatarImg.removeEventListener('error', onError);
  };
}

/**
 * Echo Muse 風ダッシュボードのメインコントローラー
 */
function startDashboard() {
  const dom = {
    clockTime: document.getElementById('clock-time'),
    clockDate: document.getElementById('clock-date'),
    weatherIcon: document.getElementById('weather-icon'),
    weatherDesc: document.getElementById('weather-desc'),
    weatherTemp: document.getElementById('weather-temp'),
    weatherRange: document.getElementById('weather-range'),
    nightModeBtn: document.getElementById('night-mode-btn'),
    settingsBtn: document.getElementById('settings-btn'),
    settingsOverlay: document.getElementById('settings-overlay'),
    settingAiEndpoint: document.getElementById('setting-ai-endpoint'),
    settingsSaveBtn: document.getElementById('settings-save-btn'),
    settingsCloseBtn: document.getElementById('settings-close-btn'),
    avatarImg: document.getElementById('avatar-img'),
  };

  /** AI オーバーレイと共有する最新スナップショット */
  const state = {
    timeText: '',
    dateText: '',
    weather: null,
  };

  let weatherController = null;
  let clockTimerId = null;
  let weatherTimerId = null;

  /** 時計・日付を Asia/Tokyo で更新 */
  const updateClock = () => {
    const formatted = formatTokyoClockAndDate(new Date());

    if (dom.clockTime && state.timeText !== formatted.time) {
      dom.clockTime.textContent = formatted.time;
      state.timeText = formatted.time;
    }
    if (dom.clockDate && state.dateText !== formatted.date) {
      dom.clockDate.textContent = formatted.date;
      state.dateText = formatted.date;
    }
  };

  /** 天気情報を DOM へ反映 */
  const renderWeather = (weather) => {
    if (!weather) {
      return;
    }
    if (dom.weatherIcon) {
      dom.weatherIcon.textContent = weather.icon;
    }
    if (dom.weatherDesc) {
      dom.weatherDesc.textContent = weather.desc;
    }
    if (dom.weatherTemp) {
      dom.weatherTemp.textContent = weather.tempText;
    }
    if (dom.weatherRange) {
      if (weather.maxTempC !== null && weather.minTempC !== null) {
        dom.weatherRange.textContent = `最高 ${weather.maxTempC}° / 最低 ${weather.minTempC}°`;
      } else {
        dom.weatherRange.textContent = '--';
      }
    }
  };

  /** Open-Meteo から川崎の天気を取得して反映 */
  const refreshWeather = async () => {
    if (weatherController) {
      weatherController.abort();
    }
    const controller = new AbortController();
    weatherController = controller;

    try {
      const weather = await fetchWeather({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      state.weather = weather;
      renderWeather(weather);
    } catch (error) {
      if (error?.name !== 'AbortError') {
        // 想定外エラーでも画面を落とさない
      }
    } finally {
      if (weatherController === controller) {
        weatherController = null;
      }
    }
  };

  /** おやすみモード（body.is-night）の適用・切替 */
  const applyNightMode = (enabled) => {
    document.body.classList.toggle('is-night', enabled);
    if (dom.nightModeBtn) {
      dom.nightModeBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    }
  };

  applyNightMode(getNightModeSetting());

  const onNightModeClick = () => {
    const nextEnabled = !document.body.classList.contains('is-night');
    applyNightMode(nextEnabled);
    saveNightModeSetting(nextEnabled);
  };

  /** 設定モーダルの開閉と保存 */
  const openSettings = () => {
    if (!dom.settingsOverlay) {
      return;
    }
    if (dom.settingAiEndpoint && 'value' in dom.settingAiEndpoint) {
      dom.settingAiEndpoint.value = getAiEndpoint();
    }
    dom.settingsOverlay.classList.add('is-open');
    dom.settingsOverlay.setAttribute('aria-hidden', 'false');
  };

  const closeSettings = () => {
    if (!dom.settingsOverlay) {
      return;
    }
    dom.settingsOverlay.classList.remove('is-open');
    dom.settingsOverlay.setAttribute('aria-hidden', 'true');
  };

  const onSettingsSave = () => {
    const rawValue = dom.settingAiEndpoint && 'value' in dom.settingAiEndpoint
      ? dom.settingAiEndpoint.value
      : '';
    const result = saveAiEndpoint(rawValue);
    if (!result.ok && dom.settingAiEndpoint && 'setCustomValidity' in dom.settingAiEndpoint) {
      dom.settingAiEndpoint.setCustomValidity('http:// または https:// で始まる URL を入力してください');
      dom.settingAiEndpoint.reportValidity();
      return;
    }
    if (dom.settingAiEndpoint && 'setCustomValidity' in dom.settingAiEndpoint) {
      dom.settingAiEndpoint.setCustomValidity('');
    }
    closeSettings();
  };

  const onSettingsBackdropClick = (event) => {
    if (event.target === dom.settingsOverlay) {
      closeSettings();
    }
  };

  const onDocumentKeyDown = (event) => {
    if (event.key === 'Escape' && dom.settingsOverlay?.classList.contains('is-open')) {
      closeSettings();
    }
  };

  if (dom.settingsOverlay) {
    dom.settingsOverlay.setAttribute(
      'aria-hidden',
      dom.settingsOverlay.classList.contains('is-open') ? 'false' : 'true',
    );
  }

  dom.nightModeBtn?.addEventListener('click', onNightModeClick);
  dom.settingsBtn?.addEventListener('click', openSettings);
  dom.settingsSaveBtn?.addEventListener('click', onSettingsSave);
  dom.settingsCloseBtn?.addEventListener('click', closeSettings);
  dom.settingsOverlay?.addEventListener('click', onSettingsBackdropClick);
  document.addEventListener('keydown', onDocumentKeyDown);

  const cleanupAvatar = initAvatarImage(dom.avatarImg);

  // AI オーバーレイ初期化
  const aiOverlay = initAiOverlay({
    getContext: () => ({
      timeText: state.timeText,
      dateText: state.dateText,
      weather: state.weather,
    }),
  });

  // 初回描画と定期更新
  updateClock();
  refreshWeather();

  clockTimerId = window.setInterval(updateClock, DASHBOARD_CONFIG.intervals.clockMs);
  weatherTimerId = window.setInterval(refreshWeather, DASHBOARD_CONFIG.intervals.weatherMs);

  // ページ離脱時にすべてのタイマー・通信・リスナーを確実に解放
  const cleanup = () => {
    if (clockTimerId !== null) {
      clearInterval(clockTimerId);
      clockTimerId = null;
    }
    if (weatherTimerId !== null) {
      clearInterval(weatherTimerId);
      weatherTimerId = null;
    }
    if (weatherController) {
      weatherController.abort();
      weatherController = null;
    }
    dom.nightModeBtn?.removeEventListener('click', onNightModeClick);
    dom.settingsBtn?.removeEventListener('click', openSettings);
    dom.settingsSaveBtn?.removeEventListener('click', onSettingsSave);
    dom.settingsCloseBtn?.removeEventListener('click', closeSettings);
    dom.settingsOverlay?.removeEventListener('click', onSettingsBackdropClick);
    document.removeEventListener('keydown', onDocumentKeyDown);
    cleanupAvatar();
    aiOverlay.destroy();
  };

  window.addEventListener('pagehide', cleanup, { once: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startDashboard, { once: true });
} else {
  startDashboard();
}
