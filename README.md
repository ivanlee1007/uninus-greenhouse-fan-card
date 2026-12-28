# UNiNUS Greenhouse Fan Card

UNiNUS 溫室風扇卡片 — Home Assistant Lovelace 自訂卡片。

一張卡片代表一群風扇:共用一組溫/濕門檻,卡內可自建不定數量風扇子卡,每扇綁定自己的溫濕感測器。卡片負責顯示(風扇動畫、讀值、門檻配色)與手動操作;控制邏輯由 [UNiNUS Greenhouse Rule Engine](https://github.com/ivanlee1007/uninus-greenhouse-rule-engine) 承擔。

## 狀態

**已發布 v1.0.4**(2026-12-28)— M0–M6 完成:顯示層、編輯器、引擎協作、移轉工具、手動語意+故障橫幅、發布閘與收據。v1.0.1 修正卡片設定編輯器(`getConfigElement` 回傳元素而非類別);v1.0.2 把門檻面板回歸成 v0.7.3 的 gauge 設計(三色風險色帶+off/on 雙拖曳 grip+數值膠囊+Stop≤Start 包邊,拖放即寫原生服務);v1.0.3 讓設定編輯器跟隨 HA 當下主題(不再強制深色底);v1.0.4 新增「隱藏規則引擎資訊」選項(手動模式隱藏每扇規則命中行、條件膠囊、D5 狀態與結構故障提示,保留故障橫幅)。84 項契約測試+真實引擎移轉一致性驗證。見 [docs/IMPLEMENTATION-PLAN.md](docs/IMPLEMENTATION-PLAN.md)、[docs/MIGRATION.zh-hant.md](docs/MIGRATION.zh-hant.md)、[docs/verification/release-v1.0.4.md](docs/verification/release-v1.0.4.md)。

## 協作模式

本卡片是「卡片-only」設計,不附帶 Home Assistant 整合:

- 顯示資料來源一:使用者綁定的 HA 實體(風扇輸出、溫濕感測器、門檻實體、自動控制開關)。
- 顯示資料來源二:規則引擎的觸發資訊(以唯讀狀態指紋比對取得,零耦合)。
- 寫入路徑皆用 HA 原生服務;手動按鈕僅在自動控制開關關閉時可用。

協作原型參照 `uninus-greenhouse-rollup-causal-card` × `uninus-greenhouse-rule-engine` 的案例。

## 安裝(發布後)

尚未發布。發布後將透過 HACS / Home Assistant Marketplace 安裝。

## 授權

MIT
