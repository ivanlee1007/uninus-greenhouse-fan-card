# UNiNUS Greenhouse Fan Card

UNiNUS 溫室風扇卡片 — Home Assistant Lovelace 自訂卡片。

一張卡片代表一群風扇:共用一組溫/濕門檻,卡內可自建不定數量風扇子卡,每扇綁定自己的溫濕感測器。卡片負責顯示(風扇動畫、讀值、門檻配色)與手動操作;控制邏輯由 [UNiNUS Greenhouse Rule Engine](https://github.com/ivanlee1007/uninus-greenhouse-rule-engine) 承擔。

## 狀態

**開發中** — M0 骨架+M1 顯示層+M2 編輯器+M3 引擎協作完成(卡片渲染、風扇動畫、讀值門檻配色、佈局、副標題、more-info 捷徑、keyed DOM 修補、明暗主題;Lovelace 卡片編輯器;引擎指紋探索、每扇觸發資訊行、D5/自動狀態顯示、結構故障提示、auto_master 切換含確認、門檻滑桿原生服務寫入;53 項契約測試+離線展示台驗證)。M4 控制移轉工具進行中。尚未發布。完整實作計畫見 [docs/IMPLEMENTATION-PLAN.md](docs/IMPLEMENTATION-PLAN.md)。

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
