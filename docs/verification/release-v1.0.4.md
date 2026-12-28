# v1.0.4 發布收據

- 發布日期:2026-12-29
- 類型:新功能(「隱藏規則引擎資訊」選項)
- 版本契約:package.json = bundle banner = README(v1.0.4)

## 功能

使用者決定(2026-12-29):手動模式下可選擇隱藏規則引擎資訊。卡片編輯器新增
「隱藏規則引擎資訊(僅手動模式隱藏)」checkbox(config key `hide_engine_info`,
預設 false)。勾選且卡片處於手動模式(auto_master off)時,隱藏:

- 每扇風扇子卡的規則命中行(命中/未命中、最後觸發、次數)
- 條件膠囊(>30/>85 與最近評估值)
- 全域引擎驅動(D5)狀態列
- 結構故障提示(全域 fault-note)

自動模式仍顯示全部引擎資訊(引擎驅動時該資訊有參考價值,選項在自動模式
不合作用)。M5 故障橫幅/故障子卡(引擎記錄未確認、故障徽章)屬安全資訊,
其程式碼路徑未動、不受此選項影響。

## 實作

- `src/editor-model.js`:`SCALAR_FIELDS` 加入 `hide_engine_info`(applyEditorChange 認得此欄位)。
- `src/fan-model.js`:`cleanConfig` 加入 `hide_engine_info: bool(v.hide_engine_info, false)`(嚴格布林)。
- `src/fan-editor.js`:新增 checkbox「隱藏規則引擎資訊(僅手動模式隱藏)」。
- `src/fan-view.js`:`buildCardMarkup` 計算 `hideEngineInfo = config.hide_engine_info && !autoMode`,
  傳入 `globalStrip`(門控 statusRow/faultNote)與 `fanTile`(門控 engineMarkup)。

## 驗證

- Node 契約測試:84 項全綠(fan-view 31、含 3 項新測試;fan-model +1;editor-model +1);
  全套 7 測試檔全過;`npm run check`(build + node --test + node --check bundle)過。
- 繁中掃描:4 個 src 檔 + 3 個測試檔 + README 全 CLEAN。
- 離線 harness(真實瀏覽器、檔案://):手動+勾選 → 命中行與 D5 隱藏;自動+勾選 → 仍顯示;
  模式標籤手動/自動正確;checkbox 標籤「隱藏規則引擎資訊(僅手動模式隱藏)」完整。
- 測試執行個體(.223)部署驗證:Marketplace repo `1514909398` 更新至 v1.0.4
  (installed_version v1.0.4、status installed);資源 `?v=1514909398-v1.0.4` 收斂;
  服務位元組 sha256 `159ec29fdf9785f9d856f30b1589a8366fc502d8d03db898c4d901bdb2f12c1c`
  與本地已測 bundle 完全一致(cmp IDENTICAL);重載頁面後編輯器 checkbox 正確渲染
  且響應 `hide_engine_info`(checked 跟隨 config);測試元素已移除、零殘留。

## 部署

- 測試執行個體(.223):Marketplace(repo `1514909398`)更新至 v1.0.4(詳見 IMPLEMENTATION-PLAN M6)。
- 正式執行個體:唯讀盤點、未部署、零寫入;發布到 GitHub 後由使用者經 Marketplace 自行更新。
