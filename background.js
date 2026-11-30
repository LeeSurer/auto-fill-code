const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';
const REQUEST_TIMEOUT_MS = 20000;

const CAPTCHA_PROMPT =
  '请识别这张验证码图片中的字符，只返回验证码本身。' +
  '不要空格，不要标点，不要解释；如果有干扰线或噪点，请尽量判断。';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'RECOGNIZE_CAPTCHA') {
    recognizeCaptcha(message.imageData, message.mimeType)
      .then(text => sendResponse({ success: true, text }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'FETCH_IMAGE') {
    fetchImageAsBase64(message.url)
      .then(result => sendResponse({ success: true, ...result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.type === 'GET_STATUS') {
    chrome.storage.local.get(['enabled', 'lastCaptcha', 'lastTime'], (data) => {
      sendResponse(data);
    });
    return true;
  }

  if (message.type === 'SET_ENABLED') {
    chrome.storage.local.set({ enabled: message.enabled }, () => {
      sendResponse({ success: true });
    });
    return true;
  }
});

async function fetchImageAsBase64(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  const mimeType = blob.type || 'image/png';
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return { base64Data: btoa(binary), mimeType };
}

async function recognizeCaptcha(base64Data, mimeType) {
  const apiKey = await getDeepseekApiKey();
  const text = await requestRecognition(base64Data, mimeType, apiKey);

  chrome.storage.local.set({
    lastCaptcha: text,
    lastTime: new Date().toLocaleTimeString('zh-CN')
  });

  return text;
}

function getDeepseekApiKey() {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['deepseekApiKey'], (data) => {
      const apiKey = data.deepseekApiKey?.trim();
      if (!apiKey) {
        reject(new Error('请先在插件弹窗中填写 DeepSeek API Key'));
        return;
      }
      resolve(apiKey);
    });
  });
}

async function requestRecognition(base64Data, mimeType, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;

  let response;
  try {
    response = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: CAPTCHA_PROMPT },
              {
                type: 'image_url',
                image_url: { url: `data:${normalizedMime};base64,${base64Data}` }
              }
            ]
          }
        ],
        // 验证码 OCR 不需要思维链；开启会耗尽 max_tokens 并拖慢响应
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: 128,
        stream: false
      }),
      signal: controller.signal
    });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('识别超时，请重试');
    throw new Error(`无法连接 DeepSeek API：${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(describeApiError(response.status, errorText));
  }

  const data = await response.json();
  const raw = getAssistantText(data);
  const text = raw.replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '');

  if (!text) {
    const snippet = raw.trim().slice(0, 80);
    throw new Error(snippet ? `未识别到文字，模型返回：${snippet}` : '模型返回空内容，请稍后重试');
  }

  return text;
}

function describeApiError(status, errorText) {
  const detail = errorText ? `：${errorText.slice(0, 200)}` : '';

  if (status === 401) return 'DeepSeek API Key 无效，请检查后重新保存';
  if (status === 402) return 'DeepSeek 账户余额不足';
  if (status === 429) return '请求过于频繁，请稍后重试';
  if (status === 400 && /image/i.test(errorText)) {
    return `当前模型不支持图片输入，请确认可用 deepseek-flash${detail}`;
  }
  return `DeepSeek API 错误: ${status}${detail}`;
}

function getAssistantText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(item => (typeof item === 'string' ? item : item?.text || ''))
      .join('');
  }
  return '';
}
