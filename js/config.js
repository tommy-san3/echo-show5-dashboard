/**
 * Echo Muse 風常時表示 AI ダッシュボード設定
 */
export const DASHBOARD_CONFIG = Object.freeze({
  /** 表示用タイムゾーン（実機設定が未設定・UTC でも日本時間で統一表示） */
  timeZone: 'Asia/Tokyo',

  /** 各種更新間隔（ミリ秒） */
  intervals: Object.freeze({
    clockMs: 1000,
    weatherMs: 15 * 60 * 1000, // 15分ごと
  }),

  /** 天気取得設定（Open-Meteo / 神奈川県川崎市） */
  weather: Object.freeze({
    latitude: 35.5308,
    longitude: 139.7030,
    locationName: '川崎',
    timeoutMs: 8000,
  }),

  /** AI アシスタント設定 */
  ai: Object.freeze({
    assistantName: 'Muse',
    userName: 'AMEさん',
    endpoint: '',
    timeoutMs: 15000,
    speechLang: 'ja-JP',
    thinkingDelayMs: 400,
  }),

  /** localStorage キー */
  storageKeys: Object.freeze({
    aiEndpoint: 'echoMuse.aiEndpoint',
    nightMode: 'echoMuse.nightMode',
  }),
});

/**
 * localStorage から安全に値を読み込む
 * @param {string} key
 * @returns {string}
 */
function safeStorageGet(key) {
  try {
    return window.localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

/**
 * localStorage へ安全に値を保存する
 * @param {string} key
 * @param {string} value
 */
function safeStorageSet(key, value) {
  try {
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ストレージ制限環境ではメモリ動作のみ継続
  }
}

/**
 * 有効な AI エンドポイント URL を取得（localStorage を優先）
 * @returns {string}
 */
export function getAiEndpoint() {
  const saved = safeStorageGet(DASHBOARD_CONFIG.storageKeys.aiEndpoint).trim();
  return saved || DASHBOARD_CONFIG.ai.endpoint;
}

/**
 * AI エンドポイント URL を保存する（http/https または空文字のみ許可）
 * @param {string} url
 * @returns {{ ok: boolean, value: string }}
 */
export function saveAiEndpoint(url) {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (trimmed && !/^https?:\/\/.+/i.test(trimmed)) {
    return { ok: false, value: trimmed };
  }
  safeStorageSet(DASHBOARD_CONFIG.storageKeys.aiEndpoint, trimmed);
  return { ok: true, value: trimmed };
}

/**
 * おやすみモード設定を読み込む
 * @returns {boolean}
 */
export function getNightModeSetting() {
  return safeStorageGet(DASHBOARD_CONFIG.storageKeys.nightMode) === '1';
}

/**
 * おやすみモード設定を保存する
 * @param {boolean} enabled
 */
export function saveNightModeSetting(enabled) {
  safeStorageSet(DASHBOARD_CONFIG.storageKeys.nightMode, enabled ? '1' : '');
}
