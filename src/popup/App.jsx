import React, { useState, useEffect } from 'react';
import './App.css';

export default function App() {
  const [enabled, setEnabled] = useState(true);
  const [lastCaptcha, setLastCaptcha] = useState('');
  const [lastTime, setLastTime] = useState('');
  const [recognizing, setRecognizing] = useState(false);
  const [message, setMessage] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [keyMessage, setKeyMessage] = useState('');

  useEffect(() => {
    chrome.storage.local.get(['enabled', 'lastCaptcha', 'lastTime', 'deepseekApiKey'], (data) => {
      if (data.enabled !== undefined) setEnabled(data.enabled);
      if (data.lastCaptcha) setLastCaptcha(data.lastCaptcha);
      if (data.lastTime) setLastTime(data.lastTime);
      if (data.deepseekApiKey) setApiKey(data.deepseekApiKey);
    });

    const onChange = (changes) => {
      if (changes.enabled) setEnabled(changes.enabled.newValue);
      if (changes.lastCaptcha) setLastCaptcha(changes.lastCaptcha.newValue);
      if (changes.lastTime) setLastTime(changes.lastTime.newValue);
      if (changes.deepseekApiKey) setApiKey(changes.deepseekApiKey.newValue || '');
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  const toggleEnabled = () => {
    const next = !enabled;
    setEnabled(next);
    chrome.storage.local.set({ enabled: next });
    chrome.runtime.sendMessage({ type: 'SET_ENABLED', enabled: next });
  };

  const saveApiKey = () => {
    const next = apiKey.trim();
    saveApiKeyToStorage(next).then(() => {
      setKeyMessage(next ? '已保存' : '已清空');
      setTimeout(() => setKeyMessage(''), 1200);
    });
  };

  const handleRecognizeNow = async () => {
    const nextApiKey = apiKey.trim();
    if (!nextApiKey) {
      setMessage('请先填写 DeepSeek API Key');
      return;
    }

    setRecognizing(true);
    setMessage('');
    try {
      await saveApiKeyToStorage(nextApiKey);

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setMessage('无法获取当前标签页');
        return;
      }

      const resp = await sendTabMessage(tab.id, { type: 'TRIGGER_RECOGNIZE' });
      if (resp?.count > 0) {
        setMessage(`已识别并填充 ${resp.count} 个验证码`);
      } else {
        setMessage('当前页面未找到验证码图片');
      }
    } catch (err) {
      setMessage(err.message.includes('Receiving end does not exist') ? '页面未检测到验证码' : `操作失败：${err.message}`);
    } finally {
      setRecognizing(false);
    }
  };

  return (
    <div className="container">
      <header className="header">
        <span className="icon">🔐</span>
        <h1 className="title">验证码自动填充</h1>
      </header>

      <div className="section">
        <div className="row">
          <span className="label">自动识别</span>
          <button
            className={`toggle ${enabled ? 'on' : 'off'}`}
            onClick={toggleEnabled}
          >
            {enabled ? '已开启' : '已关闭'}
          </button>
        </div>
        <p className="hint">
          {enabled ? '检测到验证码时将自动识别并填充' : '已暂停自动填充功能'}
        </p>
      </div>

      <div className="section api-key">
        <label className="field-label" htmlFor="apiKey">DeepSeek API Key</label>
        <div className="field-row">
          <input
            id="apiKey"
            className="api-input"
            type="password"
            value={apiKey}
            placeholder="请输入 DeepSeek API Key"
            autoComplete="off"
            onChange={(event) => setApiKey(event.target.value)}
          />
          <button className="btn-save" onClick={saveApiKey}>保存</button>
        </div>
        {keyMessage && <p className="hint success">{keyMessage}</p>}
      </div>

      <div className="section">
        <button
          className="btn-primary"
          onClick={handleRecognizeNow}
          disabled={recognizing}
        >
          {recognizing ? '识别中...' : '立即识别当前页面'}
        </button>
        {message && <p className="message">{message}</p>}
      </div>

      {lastCaptcha && (
        <div className="section record">
          <p className="record-label">上次识别结果</p>
          <p className="record-value">{lastCaptcha}</p>
          {lastTime && <p className="record-time">{lastTime}</p>}
        </div>
      )}

      <footer className="footer">
        由 DeepSeek（deepseek-flash）提供识别服务
      </footer>
    </div>
  );
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (resp) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      resolve(resp);
    });
  });
}

function saveApiKeyToStorage(apiKey) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ deepseekApiKey: apiKey }, resolve);
  });
}
