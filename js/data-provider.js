import { DASHBOARD_CONFIG } from './config.js';

/**
 * タイムアウト付き JSON フェッチ
 * Echo Show 5（RAM 1GB）での長時間稼働に備え、タイマーと AbortController を必ず解放する。
 *
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number }} [options]
 * @returns {Promise<unknown>}
 */
export async function fetchJsonWithTimeout(url, options = {}) {
  const {
    timeoutMs = DASHBOARD_CONFIG.weather.timeoutMs,
    signal: externalSignal,
    ...fetchOptions
  } = options;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(fetchOptions.headers || {}),
      },
    });

    if (!response.ok) {
      throw new Error(`HTTPエラー: ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * WMO weather_code を日本語天気とアイコン文字へ変換する
 * @param {number} code
 * @returns {{ icon: string, desc: string }}
 */
export function mapWeatherCode(code) {
  const numericCode = Number(code);
  if (!Number.isFinite(numericCode)) {
    return { icon: '🌤️', desc: '取得待ち' };
  }

  if (numericCode === 0) {
    return { icon: '☀️', desc: '快晴' };
  }
  if (numericCode === 1) {
    return { icon: '🌤️', desc: '晴れ' };
  }
  if (numericCode === 2) {
    return { icon: '⛅', desc: '一部くもり' };
  }
  if (numericCode === 3) {
    return { icon: '☁️', desc: 'くもり' };
  }
  if (numericCode === 45 || numericCode === 48) {
    return { icon: '🌫️', desc: '霧' };
  }
  if (numericCode >= 51 && numericCode <= 57) {
    return { icon: '🌦️', desc: '霧雨' };
  }
  if ((numericCode >= 61 && numericCode <= 67) || (numericCode >= 80 && numericCode <= 82)) {
    return { icon: '🌧️', desc: '雨' };
  }
  if ((numericCode >= 71 && numericCode <= 77) || numericCode === 85 || numericCode === 86) {
    return { icon: '❄️', desc: '雪' };
  }
  if (numericCode >= 95 && numericCode <= 99) {
    return { icon: '⛈️', desc: '雷雨' };
  }
  return { icon: '🌤️', desc: 'くもり' };
}

/**
 * 通信失敗時の安全なフォールバック天気オブジェクトを生成
 */
function createFallbackWeather() {
  return {
    locationName: DASHBOARD_CONFIG.weather.locationName,
    icon: '🌙',
    desc: '取得待ち',
    tempC: null,
    tempText: '--°C',
    maxTempC: null,
    minTempC: null,
    ok: false,
    updatedAt: new Date(),
  };
}

/**
 * Open-Meteo API から川崎市の現在天気・気温を取得する
 * 通信失敗・タイムアウト時は安全にフォールバック値を返し、アプリを停止させない。
 *
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{
 *   locationName: string,
 *   icon: string,
 *   desc: string,
 *   tempC: number | null,
 *   tempText: string,
 *   maxTempC: number | null,
 *   minTempC: number | null,
 *   ok: boolean,
 *   updatedAt: Date
 * }>}
 */
export async function fetchWeather(options = {}) {
  const { latitude, longitude, locationName, timeoutMs } = DASHBOARD_CONFIG.weather;
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min',
    timezone: DASHBOARD_CONFIG.timeZone,
  });
  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;

  try {
    const payload = await fetchJsonWithTimeout(url, {
      timeoutMs,
      signal: options.signal,
    });

    const current = payload && typeof payload === 'object' ? payload.current : null;
    const daily = payload && typeof payload === 'object' ? payload.daily : null;

    const rawTemp = Number(current?.temperature_2m);
    const hasTemp = Number.isFinite(rawTemp);
    const tempC = hasTemp ? Math.round(rawTemp) : null;
    const mapped = mapWeatherCode(current?.weather_code);

    const rawMax = Array.isArray(daily?.temperature_2m_max) ? Number(daily.temperature_2m_max[0]) : NaN;
    const rawMin = Array.isArray(daily?.temperature_2m_min) ? Number(daily.temperature_2m_min[0]) : NaN;

    return {
      locationName,
      icon: mapped.icon,
      desc: mapped.desc,
      tempC,
      tempText: hasTemp ? `${tempC}°C` : '--°C',
      maxTempC: Number.isFinite(rawMax) ? Math.round(rawMax) : null,
      minTempC: Number.isFinite(rawMin) ? Math.round(rawMin) : null,
      ok: hasTemp,
      updatedAt: new Date(),
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw error;
    }
    // オフライン・タイムアウト時もコンソールエラーにせず安全にフォールバック
    return createFallbackWeather();
  }
}
