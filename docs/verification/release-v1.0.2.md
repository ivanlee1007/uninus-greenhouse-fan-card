# v1.0.2 發布收據

- 發布日期:2026-12-28
- 類型:設計迴歸修正(門檻面板還原 v0.7.3 gauge)
- 版本契約:package.json = bundle banner = buildVersion = README(v1.0.2)

## 修正

M3 圖省事用原生 `<input type=range>` 滑桿做門檻調整,違反計畫明列約束
「卡片設計語彙必須與 v0.7.3 一致,不得迴歸」。用戶實機目擊並要求迴歸。

v1.0.2 把門檻面板完整移植回 v0.7.3 的 gauge 設計:

- 溫度/濕度**兩個 threshold-group**,各一條**三色風險色帶**
  (green 低於停止下限 → amber 遲滯區 → red 高於啟動上限,分段位置隨門檻移動)。
- 每條色帶上 **off(綠)/on(紅) 兩個可拖曳 grip** + 兩個**數值膠囊**
  (拖曳時放大、即時反饋)、min/max 邊緣刻度、色帶圖例。
- **Stop≤Start 包邊**:off grip 不會拖過 on、on grip 不會拖過 off。
- 鍵盤可及性:方向鍵 ±1、PageUp/Down ±10、Home/End。

## 純卡片適配(與舊版的差異)

舊版 gauge 接舊整合的「草稿→版本 CAS→原子儲存」(有「未儲存」pill、取消/儲存按鈕)。
新卡片是純卡片、沒有整合儲存,所以:

- **拖曳放開創即寫原生服務**(`number.set_value` / `input_number.set_value`),沒有草稿態、沒有 dirty-pill、沒有取消/儲存按鈕。
- **gauge scale = 綁定實體的 min/max**(而非舊版固定 [0,50]/[0,100]),確保每個拖曳位置都落在實體有效範圍內、寫入不會失敗;實體未聲明 min/max 時退回舊版固定範圍。

## 驗證

- 瀏覽器閘(離線展示臺):gauge 渲染(三色帶、grip 定位、膠囊值、邊緣刻度、圖例)、
  拖曳即時反饋(chip「32 啟動」、grip 80%)、放開創寫入(`input_number.set_value(t_on, 32)`)、
  Stop≤Start 包邊(拖 off 到 31 > on 29 → clamp 29)、深/淺雙主題截圖。
- 幾何單元測試:gaugePct(百分比+clamp)、thresholdScale(實體範圍+fallback)、bandGradient(三色分段)。
- 全套測試綠;esbuild bundle v1.0.2;繁中掃描變更檔案 CLEAN。
- 截圖:`design-previews/fan-card-gauge-v1.0.2-dark.png`、`fan-card-gauge-v1.0.2-light.png`。

## 部署

- .223 測試執行個體:Marketplace 更新至 v1.0.2(見 IMPLEMENTATION-PLAN M6)。
