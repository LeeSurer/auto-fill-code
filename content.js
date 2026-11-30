(function () {
  'use strict';

  let isEnabled = true;
  let processing = false;

  // Load enabled state
  chrome.storage.local.get(['enabled'], (data) => {
    if (data.enabled !== undefined) isEnabled = data.enabled;
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) isEnabled = changes.enabled.newValue;
  });

  // Listen for manual trigger from popup
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'TRIGGER_RECOGNIZE') {
      runRecognition(true).then(count => sendResponse({ count }));
      return true;
    }
  });

  function hasCaptchaInput(img) {
    let el = img.parentElement;
    while (el && el.tagName !== 'FORM' && el !== document.body) {
      const input = el.querySelector(
        'input[id*="captcha" i], input[name*="captcha" i],' +
        'input[id*="vcode" i], input[name*="vcode" i],' +
        'input[id*="verify" i], input[name*="verify" i],' +
        'input[placeholder*="验证码"], input[placeholder*="captcha" i]'
      );
      if (input) return true;
      el = el.parentElement;
    }
    return false;
  }

  function hasNearbyLabel(img) {
    let el = img.parentElement;
    for (let i = 0; i < 3 && el; i++) {
      if (/验证码|captcha|vcode/i.test(el.textContent)) return true;
      el = el.parentElement;
    }
    return false;
  }

  function getCaptchaScore(img) {
    const src = img.getAttribute('src') || '';
    const w = img.offsetWidth || img.naturalWidth;
    const h = img.offsetHeight || img.naturalHeight;
    const attrText = `${img.id} ${img.className} ${img.name || ''}`;
    let score = 0;

    // alt / title 关键词
    if (/验证码|captcha|vcode|verify|kaptcha/i.test(img.alt))   score += 3;
    if (/验证码|captcha|vcode|verify/i.test(img.title))         score += 2;

    // src URL 关键词
    if (/captcha|kaptcha|vcode|verify|checkcode|authcode|rand(?:om)?code|imagecode|getcode|验证码/i.test(src)) score += 3;

    // id / class / name 关键词
    if (/captcha|vcode|verify|kaptcha|验证码/i.test(attrText))  score += 2;

    // base64 动态图片
    if (src.startsWith('data:image') && src.length > 200)       score += 2;

    // 尺寸：宽60~300px、高20~80px
    if (w >= 60 && w <= 300 && h >= 20 && h <= 80)              score += 2;

    // 宽高比 > 1.5（验证码通常横向）
    if (h > 0 && w / h > 1.5)                                   score += 1;

    // cursor: pointer（可点击刷新）
    if (window.getComputedStyle(img).cursor === 'pointer')       score += 1;

    // 附近有验证码输入框
    if (hasCaptchaInput(img))                                    score += 2;

    // 附近有"验证码"文字标签
    if (hasNearbyLabel(img))                                     score += 1;

    return score;
  }

  function isCaptchaImg(img) {
    if (!img || img.tagName !== 'IMG') return false;
    const src = img.getAttribute('src') || '';
    if (!src) return false;

    // 硬过滤：宽高相等，是图标级别
    const w = img.offsetWidth || img.naturalWidth;
    const h = img.offsetHeight || img.naturalHeight;
    if (w === h) return false;

    return getCaptchaScore(img) >= 3;
  }

  function findRelatedInput(img) {
    // Walk up to find ant-input-affix-wrapper or any input container
    let el = img.parentElement;
    while (el && el !== document.body) {
      const input = el.querySelector('input');
      if (input) return input;
      el = el.parentElement;
    }

    // Fallback: look for common captcha input selectors in the whole document
    return (
      document.querySelector('input[id="captcha"]') ||
      document.querySelector('input[name="captcha"]') ||
      document.querySelector('input[placeholder*="验证码"]') ||
      document.querySelector('input[placeholder*="captcha"]')
    );
  }

  async function getImageBase64(img) {
    const src = img.getAttribute('src') || '';

    if (src.startsWith('data:image')) {
      const match = src.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        return { base64Data: match[2], mimeType: match[1] };
      }
    }

    // Ask background to fetch cross-origin image
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: 'FETCH_IMAGE', url: src },
        (resp) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }

          if (resp?.success) {
            resolve({ base64Data: resp.base64Data, mimeType: resp.mimeType });
          } else {
            reject(new Error(resp?.error || 'Failed to fetch image'));
          }
        }
      );
    });
  }

  function fillInput(input, text) {
    // Handle React-controlled inputs by using the native setter
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;

    if (nativeSetter) {
      nativeSetter.call(input, text);
    } else {
      input.value = text;
    }

    // Fire synthetic events so React/Vue/Angular pick up the change
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.focus();
  }

  async function runRecognition(force = false) {
    if (processing) return 0;
    if (!isEnabled && !force) return 0;

    const imgs = Array.from(document.querySelectorAll('img'));
    const captchaImgs = imgs.filter(isCaptchaImg);
    if (!captchaImgs.length) return 0;

    processing = true;
    let filled = 0;

    try {
      for (const img of captchaImgs) {
        const input = findRelatedInput(img);
        if (!input) continue;

        // Skip already-filled inputs (unless forced)
        if (!force && input.value?.trim()) continue;

        try {
          if (!isCaptchaImg(img)) continue;

          const { base64Data, mimeType } = await getImageBase64(img);

          const result = await new Promise((resolve) => {
            chrome.runtime.sendMessage(
              { type: 'RECOGNIZE_CAPTCHA', imageData: base64Data, mimeType },
              (resp) => {
                if (chrome.runtime.lastError) {
                  resolve({ success: false, error: chrome.runtime.lastError.message });
                  return;
                }

                resolve(resp);
              }
            );
          });

          if (result?.success && result.text) {
            fillInput(input, result.text);
            console.log(`🎉识别并填充成功，验证码：${result.text}`);
            filled++;
          } else {
            console.warn('[验证码插件] 识别失败:', result?.error);
          }
        } catch (err) {
          console.error('[验证码插件] 处理图片出错:', err);
        }
      }
    } finally {
      processing = false;
    }

    return filled;
  }

  // Run once on load (with small delay for dynamic pages)
  setTimeout(() => runRecognition(), 800);

  // Watch for dynamically injected captcha images and image refreshes (src change)
  const observer = new MutationObserver((mutations) => {
    let hasNewCaptcha = false;
    let captchaRefreshed = false;

    for (const m of mutations) {
      if (m.type === 'attributes' && m.target?.tagName === 'IMG') {
        if (isCaptchaImg(m.target)) captchaRefreshed = true;
        continue;
      }

      if (m.type === 'childList') {
        const addedCaptcha = Array.from(m.addedNodes).some(
          (node) =>
            node.nodeType === 1 &&
            (isCaptchaImg(node) ||
              (node.querySelectorAll && Array.from(node.querySelectorAll('img')).some(isCaptchaImg)))
        );
        if (addedCaptcha) hasNewCaptcha = true;
      }
    }

    if (captchaRefreshed) {
      // 验证码换图后强制重新识别，覆盖旧值
      setTimeout(() => runRecognition(true), 300);
    } else if (hasNewCaptcha) {
      setTimeout(() => runRecognition(), 600);
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src']
  });
})();
