import { DASHBOARD_CONFIG, getAiEndpoint } from './config.js';
import { fetchJsonWithTimeout } from './data-provider.js';

/**
 * 取得済みの現在時刻・川崎の天気データを活かした Muse（はる）風のローカル返答を生成する
 * @param {string} prompt
 * @param {{ timeText: string, dateText: string, weather: any }} context
 * @returns {string}
 */
function buildLocalMuseReply(prompt, context) {
  const userName = DASHBOARD_CONFIG.ai.userName;
  const normalized = prompt.trim();
  const weather = context?.weather;
  const timeText = context?.timeText || '';
  const dateText = context?.dateText || '';

  if (/天気|気温|雨|晴れ|寒い|暑い/.test(normalized)) {
    if (weather && weather.ok) {
      const rangeText = weather.maxTempC !== null && weather.minTempC !== null
        ? `（最高 ${weather.maxTempC}°C / 最低 ${weather.minTempC}°C）`
        : '';
      return `${userName}、今の${weather.locationName}は${weather.desc}で、気温は ${weather.tempText}${rangeText}だよ。お出かけ前に服装チェックしてね！`;
    }
    return `${userName}、今${DASHBOARD_CONFIG.weather.locationName}の天気を取得中だよ。少し待ってからまた聞いてね！`;
  }

  if (/日付|何日|何曜日|今日|今何時|時間/.test(normalized)) {
    if (dateText && timeText) {
      return `${userName}、今日は ${dateText}、今は ${timeText} だよ。今日もいい1日にしようね！`;
    }
    return `${userName}、時計を確認してね！何か予定があればいつでも話しかけて。`;
  }

  if (/おはよ|こんにちは|こんばんは|やっほ|元気/.test(normalized)) {
    const weatherHint = weather && weather.ok
      ? `今日の${weather.locationName}は${weather.desc}・${weather.tempText}だよ。`
      : '';
    return `${userName}、おはよー！${weatherHint}何かお手伝いできることがあったら、いつでも声かけてね。`;
  }

  return `${userName}、「${normalized}」だね！今はデモ応答モードだけど、歯車ボタンから Muse API のエンドポイントを設定すると、もっといろんなお話ができるようになるよ。`;
}

/**
 * AI 返答を取得する（エンドポイント設定時は POST 通信、未設定や失敗時はローカル応答へフォールバック）
 * @param {string} prompt
 * @param {() => { timeText: string, dateText: string, weather: any }} getContext
 * @param {AbortSignal} signal
 * @returns {Promise<string>}
 */
async function requestMuseReply(prompt, getContext, signal) {
  const endpoint = getAiEndpoint();
  const context = getContext();

  if (endpoint) {
    try {
      const payload = await fetchJsonWithTimeout(endpoint, {
        method: 'POST',
        timeoutMs: DASHBOARD_CONFIG.ai.timeoutMs,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          context: {
            time: context.timeText,
            date: context.dateText,
            weather: context.weather
              ? {
                location: context.weather.locationName,
                desc: context.weather.desc,
                tempText: context.weather.tempText,
              }
              : null,
          },
        }),
        signal,
      });

      const reply = payload?.reply ?? payload?.text ?? payload?.message;
      if (typeof reply === 'string' && reply.trim()) {
        return reply.trim();
      }
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw error;
      }
      // API 通信失敗時はローカル応答へ安全にフォールバック
    }
  }

  await new Promise((resolve, reject) => {
    const timerId = setTimeout(resolve, DASHBOARD_CONFIG.ai.thinkingDelayMs);
    signal.addEventListener('abort', () => {
      clearTimeout(timerId);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });

  return buildLocalMuseReply(prompt, context);
}

/**
 * AI オーバーレイのイベントと音声認識を初期化する
 * @param {{ getContext?: () => { timeText: string, dateText: string, weather: any } }} [options]
 * @returns {{ destroy: () => void, open: () => void, close: () => void }}
 */
export function initAiOverlay(options = {}) {
  const getContext = typeof options.getContext === 'function'
    ? options.getContext
    : () => ({ timeText: '', dateText: '', weather: null });

  const triggerBtn = document.getElementById('ai-trigger-btn');
  const overlayEl = document.getElementById('ai-overlay');
  const statusEl = document.getElementById('ai-status-text');
  const userQueryEl = document.getElementById('ai-user-query');
  const responseEl = document.getElementById('ai-response-text');
  const quickPromptsEl = document.getElementById('ai-quick-prompts');
  const closeBtn = document.getElementById('ai-close-btn');

  if (!triggerBtn || !overlayEl) {
    return {
      destroy() {},
      open() {},
      close() {},
    };
  }

  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  let recognition = null;
  let activeRequestController = null;
  let isOpen = false;

  const setText = (el, text) => {
    if (el) {
      el.textContent = text;
    }
  };

  const cancelActiveRequest = () => {
    if (activeRequestController) {
      activeRequestController.abort();
      activeRequestController = null;
    }
  };

  const stopSpeechRecognition = () => {
    if (!recognition) {
      return;
    }
    try {
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.abort();
    } catch {
      // 既に停止済みの場合の例外は無視
    } finally {
      recognition = null;
    }
  };

  const submitPrompt = async (promptText) => {
    const cleaned = typeof promptText === 'string' ? promptText.trim() : '';
    if (!cleaned) {
      return;
    }

    stopSpeechRecognition();
    cancelActiveRequest();

    const controller = new AbortController();
    activeRequestController = controller;

    setText(userQueryEl, cleaned);
    setText(statusEl, '考え中…');
    setText(responseEl, '考え中…');

    try {
      const reply = await requestMuseReply(cleaned, getContext, controller.signal);
      if (controller.signal.aborted || !isOpen) {
        return;
      }
      setText(statusEl, `${DASHBOARD_CONFIG.ai.assistantName}の返答`);
      setText(responseEl, reply);
    } catch (error) {
      if (error?.name === 'AbortError') {
        return;
      }
      setText(statusEl, '応答できませんでした');
      setText(responseEl, `${DASHBOARD_CONFIG.ai.userName}、ごめんね。うまくお返事できなかったよ。下のボタンからもう一度試してみてね。`);
    } finally {
      if (activeRequestController === controller) {
        activeRequestController = null;
      }
    }
  };

  const startSpeechRecognition = () => {
    stopSpeechRecognition();

    if (!SpeechRecognitionCtor) {
      setText(statusEl, '音声入力非対応・下のボタンから選んでね');
      return;
    }

    try {
      const instance = new SpeechRecognitionCtor();
      instance.lang = DASHBOARD_CONFIG.ai.speechLang;
      instance.interimResults = true;
      instance.continuous = false;
      instance.maxAlternatives = 1;

      instance.onstart = () => {
        if (isOpen) {
          setText(statusEl, '聴いてるよ…（話しかけるか下のボタンをタップ）');
        }
      };

      instance.onresult = (event) => {
        if (!isOpen) {
          return;
        }
        let transcript = '';
        let isFinal = false;

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result && result[0]) {
            transcript += result[0].transcript;
            if (result.isFinal) {
              isFinal = true;
            }
          }
        }

        const cleaned = transcript.trim();
        if (cleaned) {
          setText(userQueryEl, cleaned);
        }
        if (isFinal && cleaned) {
          submitPrompt(cleaned);
        }
      };

      instance.onerror = (event) => {
        if (!isOpen) {
          return;
        }
        const reason = event?.error;
        if (reason === 'not-allowed' || reason === 'service-not-allowed') {
          setText(statusEl, 'マイク権限なし・下のボタンから選んでね');
        } else if (reason === 'no-speech') {
          setText(statusEl, '声が聞こえなかったよ・下のボタンから選んでね');
        } else {
          setText(statusEl, '音声入力オフ・下のボタンから選んでね');
        }
        stopSpeechRecognition();
      };

      instance.onend = () => {
        if (recognition === instance) {
          recognition = null;
        }
      };

      recognition = instance;
      instance.start();
    } catch {
      stopSpeechRecognition();
      setText(statusEl, '音声入力オフ・下のボタンから選んでね');
    }
  };

  const openOverlay = () => {
    isOpen = true;
    overlayEl.classList.add('is-open');
    overlayEl.setAttribute('aria-hidden', 'false');

    setText(userQueryEl, '下のクイック質問をタップするか、話しかけてね');
    setText(responseEl, `${DASHBOARD_CONFIG.ai.userName}、どうしたの？何でも聞いてね！`);
    setText(statusEl, '準備中…');

    startSpeechRecognition();
  };

  const closeOverlay = () => {
    if (!isOpen && !overlayEl.classList.contains('is-open')) {
      return;
    }
    isOpen = false;
    stopSpeechRecognition();
    cancelActiveRequest();
    overlayEl.classList.remove('is-open');
    overlayEl.setAttribute('aria-hidden', 'true');
  };

  const onTriggerClick = () => openOverlay();
  const onCloseClick = () => closeOverlay();

  const onOverlayBackdropClick = (event) => {
    if (event.target === overlayEl) {
      closeOverlay();
    }
  };

  const onQuickPromptClick = (event) => {
    const target = event.target instanceof Element
      ? event.target.closest('[data-prompt]')
      : null;
    if (!target) {
      return;
    }
    const prompt = target.getAttribute('data-prompt');
    if (prompt) {
      submitPrompt(prompt);
    }
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && isOpen) {
      closeOverlay();
    }
  };

  overlayEl.setAttribute('aria-hidden', overlayEl.classList.contains('is-open') ? 'false' : 'true');

  triggerBtn.addEventListener('click', onTriggerClick);
  overlayEl.addEventListener('click', onOverlayBackdropClick);
  if (closeBtn) {
    closeBtn.addEventListener('click', onCloseClick);
  }
  if (quickPromptsEl) {
    quickPromptsEl.addEventListener('click', onQuickPromptClick);
  }
  document.addEventListener('keydown', onKeyDown);

  return {
    open: openOverlay,
    close: closeOverlay,
    destroy() {
      closeOverlay();
      triggerBtn.removeEventListener('click', onTriggerClick);
      overlayEl.removeEventListener('click', onOverlayBackdropClick);
      if (closeBtn) {
        closeBtn.removeEventListener('click', onCloseClick);
      }
      if (quickPromptsEl) {
        quickPromptsEl.removeEventListener('click', onQuickPromptClick);
      }
      document.removeEventListener('keydown', onKeyDown);
    },
  };
}
