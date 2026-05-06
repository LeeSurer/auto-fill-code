const OCR_API_URL = 'https://api.ocr.space/parse/image';
const OCR_API_KEY = 'helloworld'; // OCR.space 免费公共 key，每天 500 次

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
  const body = new URLSearchParams({
    apikey: OCR_API_KEY,
    base64Image: `data:${mimeType};base64,${base64Data}`,
    language: 'eng',
    isOverlayRequired: 'false',
    scale: 'true',
    OCREngine: '2',         // Engine 2 更擅长识别短文本/验证码
    detectOrientation: 'false',
    isTable: 'false'
  });

  const response = await fetch(OCR_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!response.ok) throw new Error(`OCR API 错误: ${response.status}`);

  const data = await response.json();

  if (data.IsErroredOnProcessing) {
    throw new Error(data.ErrorMessage?.[0] ?? 'OCR 识别失败');
  }

  // 去除空格和非字母数字字符，保留验证码核心内容
  const raw = data.ParsedResults?.[0]?.ParsedText ?? '';
  const text = raw.replace(/\s+/g, '').replace(/[^a-zA-Z0-9]/g, '');

  if (!text) throw new Error('未识别到文字，请手动填写');

  chrome.storage.local.set({
    lastCaptcha: text,
    lastTime: new Date().toLocaleTimeString('zh-CN')
  });

  return text;
}
