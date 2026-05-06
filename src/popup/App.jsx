import React, { useState, useEffect, useCallback } from 'react';
import './App.css';

export default function App() {
  const [enabled, setEnabled] = useState(true);
  const [lastCaptcha, setLastCaptcha] = useState('');
  const [lastTime, setLastTime] = useState('');
  const [recognizing, setRecognizing] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    chrome.storage.local.get(['enabled', 'lastCaptcha', 'lastTime'], (data) => {
      if (data.enabled !== undefined) setEnabled(data.enabled);
      if (data.lastCaptcha) setLastCaptcha(data.lastCaptcha);
      if (data.lastTime) setLastTime(data.lastTime);
    });

    const onChange = (changes) => {
      if (changes.enabled) setEnabled(changes.enabled.newValue);
      if (changes.lastCaptcha) setLastCaptcha(changes.lastCaptcha.newValue);
      if (changes.lastTime) setLastTime(changes.lastTime.newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  const toggleEnabled = useCallback(() => {
    const next = !enabled;
    setEnabled(next);
    chrome.storage.local.set({ enabled: next });
    chrome.runtime.sendMessage({ type: 'SET_ENABLED', enabled: next });
  }, [enabled]);

  const handleRecognizeNow = useCallback(async () => {
    setRecognizing(true);
    setMessage('');
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setMessage('无法获取当前标签页');
        return;
      }
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          return new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'TRIGGER_RECOGNIZE' }, resolve);
          });
        }
      });

      // Also send message directly to content script
      chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_RECOGNIZE' }, (resp) => {
        if (chrome.runtime.lastError) {
          setMessage('页面未检测到验证码');
        } else if (resp?.count > 0) {
          setMessage(`已识别并填充 ${resp.count} 个验证码`);
        } else {
          setMessage('当前页面未找到验证码图片');
        }
      });
    } catch (err) {
      setMessage('操作失败：' + err.message);
    } finally {
      setRecognizing(false);
    }
  }, []);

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
        由 OCR.space 提供识别服务
      </footer>
    </div>
  );
}
