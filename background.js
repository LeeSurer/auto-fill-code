const ARK_API_URL = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';
const ARK_MODEL_CANDIDATES = [
  'doubao-seed-2-0-mini-260428',
  'doubao-seed-2-0-lite-260428',
  'doubao-seed-2-0-pro-260215',
  'doubao-seed-1-8-251228'
];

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
  const arkApiKey = await getArkApiKey();
  const errors = [];

  for (const model of ARK_MODEL_CANDIDATES) {
    try {
      const text = await recognizeCaptchaWithModel(base64Data, mimeType, model, arkApiKey);
      chrome.storage.local.set({
        lastCaptcha: text,
        lastTime: new Date().toLocaleTimeString('zh-CN'),
        lastArkModel: model
      });
      return text;
    } catch (err) {
      errors.push(`${model}: ${err.message}`);
      if (!err.shouldTryNextModel) throw err;
    }
  }

  throw new Error(
    `当前 Ark 账号没有可用于图片识别的候选模型，请确认已开通并可调用以下任一模型：${ARK_MODEL_CANDIDATES.join('、')}。`
  );
}

function getArkApiKey() {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['arkApiKey'], (data) => {
      const arkApiKey = data.arkApiKey?.trim();
      if (!arkApiKey) {
        reject(new Error('请先在插件弹窗中填写 Ark API Key'));
        return;
      }

      resolve(arkApiKey);
    });
  });
}

async function recognizeCaptchaWithModel(base64Data, mimeType, model, arkApiKey) {
  const response = await fetch(ARK_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${arkApiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: '请识别图片中的验证码字符，只返回验证码本身。不要解释，不要空格，不要标点；如果有干扰线或噪点，请尽量判断。'
            },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64Data}`
              }
            }
          ]
        }
      ],
      temperature: 0,
      max_tokens: 16
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    const err = new Error(`豆包识别 API 错误: ${response.status}${errorText ? ` ${errorText}` : ''}`);
    err.shouldTryNextModel = shouldTryNextModel(errorText);
    throw err;
  }

  const data = await response.json();

  // 去除空格和非字母数字字符，保留验证码核心内容
  const raw = getAssistantText(data);
  const text = raw.replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '');

  if (!text) throw new Error('未识别到文字，请手动填写');

  return text;
}

function shouldTryNextModel(errorText) {
  try {
    const error = JSON.parse(errorText)?.error;
    return ['ModelNotOpen', 'ModelNotFound', 'InvalidModel'].includes(error?.code) ||
      /not activated|not support|unsupported|image|multimodal/i.test(error?.message || '');
  } catch (err) {
    return /ModelNotOpen|ModelNotFound|InvalidModel|not activated|not support|unsupported|image|multimodal/i.test(errorText);
  }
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
