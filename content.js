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

  function isCaptchaImg(img) {
    if (!img || img.tagName !== 'IMG') return false;
    if (img.alt !== '验证码') return false;
    const src = img.getAttribute('src') || '';
    if (!src) return false;

    // Filter out images narrower than 100px (icon-level size)
    if (img.offsetWidth > 0 && img.offsetWidth < 100) return false;
    if (img.naturalWidth > 0 && img.naturalWidth < 100) return false;

    // Must have meaningful image data
    if (src.startsWith('data:image')) {
      // Filter out tiny icons (base64 data shorter than ~200 chars is likely a small icon)
      if (src.length < 200) return false;
      return true;
    }

    // External URL — accept if it looks like a captcha endpoint
    return src.startsWith('http') || src.startsWith('/');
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

    const imgs = Array.from(document.querySelectorAll('img[alt="验证码"]'));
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
          const { base64Data, mimeType } = await getImageBase64(img);

          const result = await new Promise((resolve) => {
            chrome.runtime.sendMessage(
              { type: 'RECOGNIZE_CAPTCHA', imageData: base64Data, mimeType },
              (resp) => resolve(resp)
            );
          });

          if (result?.success && result.text) {
            fillInput(input, result.text);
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

  // Watch for dynamically injected captcha images
  const observer = new MutationObserver((mutations) => {
    const hasNewCaptcha = mutations.some((m) =>
      Array.from(m.addedNodes).some(
        (node) =>
          node.nodeType === 1 &&
          (isCaptchaImg(node) ||
            (node.querySelectorAll && node.querySelectorAll('img[alt="验证码"]').length > 0))
      )
    );

    if (hasNewCaptcha) {
      setTimeout(() => runRecognition(), 600);
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
})();
