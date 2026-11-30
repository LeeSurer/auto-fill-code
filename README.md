# 验证码自动填充 Chrome 插件

自动识别页面上的验证码图片并填充到对应输入框，基于 **DeepSeek 视觉模型（deepseek-flash）**。

---

## 功能特性

- **自动检测**：页面加载时自动扫描 `img[alt="验证码"]` 标签
- **尺寸过滤**：宽度小于 100px 的图片（图标类）自动跳过
- **动态监听**：通过 MutationObserver 监听 DOM 变化，支持异步加载的验证码
- **DeepSeek 识别**：先通过 `isCaptchaImg` 判断是否是验证码图片，命中后调用 DeepSeek 视觉模型识别图片中的字母和数字
- **智能填充**：兼容 React / Vue / 原生表单，使用原生 setter 触发框架状态更新
- **弹窗控制**：React 开发的 Popup 界面，支持开关自动填充、手动触发识别

---

## 实现逻辑

### 整体架构

```
┌─────────────────────────────────────────────────────────┐
│  Chrome 插件（Manifest V3）                              │
│                                                          │
│  ┌─────────────┐    消息通信     ┌──────────────────┐   │
│  │ content.js  │ ─────────────► │  background.js   │   │
│  │（内容脚本）  │ ◄───────────── │ （Service Worker）│   │
│  └─────────────┘    识别结果     └────────┬─────────┘   │
│         │                                │              │
│         │ 填充输入框                      │ HTTP 请求    │
│         ▼                                ▼              │
│  ┌─────────────┐              ┌──────────────────────┐  │
│  │  页面 DOM   │              │   DeepSeek 视觉模型   │  │
│  │  (验证码+   │              │   deepseek-flash      │  │
│  │   输入框)   │              │   Chat Completions    │  │
│  └─────────────┘              └──────────────────────┘  │
│                                                          │
│  ┌─────────────────────────────────────┐                │
│  │  dist/popup.html（React 弹窗）       │                │
│  │  - 开启 / 关闭自动填充               │                │
│  │  - 手动触发识别                      │                │
│  │  - 显示上次识别结果                  │                │
│  └─────────────────────────────────────┘                │
└─────────────────────────────────────────────────────────┘
```

### 各模块说明

#### 1. `content.js` — 内容脚本（运行在页面上下文）

**验证码图片检测：**
- 查询所有 `img[alt="验证码"]` 元素
- 过滤掉宽度 < 100px 的图片（图标）及 base64 长度 < 200 的极小图
- 通过 `MutationObserver` 监听 DOM 新增节点，页面刷新验证码时自动重新识别

**关联输入框查找：**
```
img[alt="验证码"]
  └── 向上遍历 DOM 树
        └── 找到包含 <input> 的最近父节点 → 该 input 即为验证码输入框
  └── 兜底：document.querySelector('input[id="captcha"]') 等选择器
```

针对 Ant Design 组件结构：
```html
<span class="ant-input-affix-wrapper">
  <span class="ant-input-prefix">…</span>
  <input id="captcha" placeholder="请输入验证码" />   ← 目标输入框
  <span class="ant-input-suffix">
    <img alt="验证码" src="data:image/jpg;base64,…" />  ← 验证码图片
  </span>
</span>
```

**图片数据获取：**
- 若 `src` 为 `data:image/...;base64,...` → 直接截取 base64 字符串
- 若为 HTTP URL → 发消息给 background.js 代理 fetch（绕过跨域限制）

**填充输入框（兼容 React）：**
```javascript
// 直接赋值在 React 受控组件中无效，需使用原生属性描述符
const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
nativeSetter.call(input, captchaText);
// 触发合成事件让 React 感知变化
input.dispatchEvent(new Event('input', { bubbles: true }));
input.dispatchEvent(new Event('change', { bubbles: true }));
```

#### 2. `background.js` — Service Worker（后台脚本）

负责两件事：

**① 代理跨域图片请求**（`FETCH_IMAGE` 消息）
- content.js 无法直接 fetch 跨域资源
- background.js 在扩展上下文中 fetch，转换为 base64 返回

**② 调用 DeepSeek 视觉模型**（`RECOGNIZE_CAPTCHA` 消息）
```
POST https://api.deepseek.com/chat/completions
Content-Type: application/json
Authorization: Bearer <DEEPSEEK_API_KEY>

model=deepseek-flash
image_url=data:image/jpg;base64,...
thinking={"type":"disabled"}
temperature=0
max_tokens=128
```
- 关闭思考模式（`thinking.type=disabled`）：验证码 OCR 不需要思维链，开启会耗尽 `max_tokens` 并导致最终回答为空
- 使用 DeepSeek 官方视觉模型 `deepseek-flash`，支持 base64 内联图片
- 请求超时 20 秒，超时或网络异常会返回明确的错误提示
- 识别结果去除空格和非字母数字字符后填入输入框
- 结果存入 `chrome.storage.local`，供 Popup 展示

#### 3. `src/popup/App.jsx` — React 弹窗界面

- 从 `chrome.storage.local` 读取开关状态和上次识别结果
- 监听 `chrome.storage.onChanged` 实时同步状态
- "立即识别"按钮：向当前标签页 content.js 发送 `TRIGGER_RECOGNIZE` 消息，强制重新识别

---

## 目录结构

```
captcha-extension/
├── manifest.json          # Chrome 扩展清单（MV3）
├── background.js          # Service Worker，处理 DeepSeek 视觉模型调用
├── content.js             # 注入页面的内容脚本
├── src/
│   └── popup/
│       ├── index.html     # Popup 页面模板
│       ├── index.jsx      # React 入口
│       ├── App.jsx        # Popup 主组件
│       └── App.css        # 样式
├── dist/                  # webpack 构建输出（popup.html + popup.js）
├── icons/                 # 插件图标（16/48/128px）
├── webpack.config.js      # webpack 构建配置
└── package.json
```

---

## 安装与使用

### 构建

```bash
cd captcha-extension
npm install --registry https://registry.npmmirror.com
npm run build
```

构建完成后 `dist/` 目录会生成 `popup.html` 和 `popup.js`。

### 加载到 Chrome

1. 打开 Chrome，地址栏输入 `chrome://extensions/`
2. 右上角开启**开发者模式**
3. 点击**加载已解压的扩展程序**
4. 选择 `captcha-extension/` 目录（包含 `manifest.json` 的那一层）

### 使用方式

- 打开带有验证码的登录页面，插件会**自动识别并填充**
- 点击工具栏插件图标可打开控制面板：
  - 切换自动填充开关
  - 点击"立即识别当前页面"手动触发

---

## 注意事项

- DeepSeek API Key 需要在插件弹窗中手动填写并保存，代码中不再硬编码 key
- 识别前会先通过 `isCaptchaImg` 判断图片是否像验证码，非验证码图片不会调用大模型
- 某些反爬验证码（如滑块、点选）无法通过当前字符识别流程处理
