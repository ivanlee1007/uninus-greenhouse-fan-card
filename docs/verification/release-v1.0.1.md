# v1.0.1 發布收據

- 發布日期:2026-12-28
- 類型:patch 修正(設定編輯器無法開啟)
- 版本契約:package.json = bundle banner = buildVersion = README(v1.0.1)

## 修正

`getConfigElement()` 回傳編輯器「類別」(constructor)而非「元素」。HA 卡片選擇器
對函式呼叫 `addEventListener` 時擲錯:`設定錯誤: t.addEventListener is not a function`,
設定對話框退回 YAML 程式碼編輯器,視覺設定 UI 永遠出不來(測試執行個體實機目擊)。

修正:`getConfigElement()` 改回傳 `document.createElement('uninus-greenhouse-fan-card-editor')`
(已註冊 tag、真實元素)。一併移除 fan-card.js 的死 import,並修正三處誤導注釋
(「must return a REGISTERED class」→「must return an ELEMENT」)。

## 驗證

- 回歸測試 `tests/get-config-element.test.js`:getConfigElement 回傳元素(非函式/類別)、
  支援 addEventListener、請求正確 tag——2/2 過。
- 瀏覽器閘(真實註冊路徑):經 `cardEl.constructor.getConfigElement()` 回傳
  `UNINUS-GREENHOUSE-FAN-CARD-EDITOR` 元素(instanceof HTMLElement、hasAddEventListener true、
  isFunction false),完整表單渲染(24 欄位、2 扇子卡、4 門檻、新增按鈕、引擎面板、auto_master)。
- 截圖:`design-previews/fan-card-editor-complete-v1.0.1.png`、`fan-card-editor-items-v1.0.1.png`。
- 全套測試 76/76 過;esbuild bundle v1.0.1;繁中掃描變更檔案 CLEAN。

## 部署

- .223 測試執行個體:Marketplace 更新至 v1.0.1(見 IMPLEMENTATION-PLAN M6)。
