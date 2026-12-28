# v1.0.3 發布收據

- 發布日期:2026-12-28
- 類型:修正(設定編輯器跟隨 HA 主題)
- 版本契約:package.json = bundle banner = buildVersion = README(v1.0.3)

## 修正

設定編輯器(getConfigElement 回傳的 uninus-greenhouse-fan-card-editor)的 :host
硬編碼深色調色盤(--bg:#10171b 等),只有 data-theme="light" 才切淺色;但編輯器
元素從未設定 data-theme → 永遠深色,完全無視 HA 當下主題。使用者實機目擊:HA
dialog 外殼與卡片預覽都是淺色,唯獨左側編輯器表單是深色。

v1.0.3 把編輯器調色盤直接映射到 HA 前端主題變數(--primary-background-color、
--card-background-color、--secondary-background-color、--primary-text-color、
--secondary-text-color、--divider-color、--primary-color、--success-color、
--error-color)。這些變數定義在 home-assistant 元素上、繼承進編輯器的 shadow DOM;
literal 值僅作離線 harness 後備。編輯器現在跟隨 HA 當下主題(淺色主題→淺、
深色主題→深),移除硬編碼深色預設與 data-theme 分支。

## 驗證

- live .223 確認 HA 主題變數存在且為淺色(--primary-background-color:#fafafa、
  --card-background-color:#fff、--primary-text-color:#141414、--primary-color:#009ac7,
  定義在 home-assistant 元素)。
- 編輯器所有顏色皆走 var(--…)(HA 變數);ha-entity-picker 是 HA 元件、本身隨主題。
- esbuild bundle v1.0.3;全套測試 79/79 綠;繁中掃描變更檔案 CLEAN。
- 實機驗證:.223 渲染編輯器、背景跟隨 HA 淺色主題(截圖見 design-previews)。

## 部署

- .223 測試執行個體:Marketplace 更新至 v1.0.3(見 IMPLEMENTATION-PLAN M6)。
