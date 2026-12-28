# 舊整合移轉指南(uninus-greenhouse-fan → 規則引擎 + 新卡片)

> 對應實作計畫 M4(決定 #5:移轉加一致性驗證後退役)。
> 工具:`scripts/migrate-legacy.mjs`(產生移轉包)與 `scripts/verify-migration.py`(真實引擎驗證)。
> 語意對照表由工具一併產生於 `migration-report.md`。

## 語意不漂移原則

- 開規則:**或**條件群(溫度 **>** 上限 **或** 濕度 **>** 上限,嚴格大於)→ `device_turn_on`。
- 關規則:**且**條件群(溫度 **<=** 下限 **且** 濕度 **<=** 下限,非嚴格)→ `device_turn_off`。
- 持續時間閘 → 規則 `duration_seconds`(連續真實閘)。
- 感測缺值 → 引擎 `NO_READING` 永不成立,fail-closed 與舊整合一致。
- 每扇手動持有**不自動移轉**——移轉前逐臺決定(報告「清點」節會列出)。
- **雙控制是移轉期最大風險**:務必先讓舊整合停驅動(設手動),再開引擎 `auto_master`。

## 步驟

### 1. 準備

- 目標執行個體已安裝規則引擎與新卡片 bundle(部署見 README/M6)。
- 引擎已有設定項目(config entry);建議風扇規則用**獨立的新設定項目**,與其它規則隔離。

### 2. 稽核並匯出舊快照

1. 開啟任何含舊卡(`uninus-greenhouse-fan-card`)的儀表板頁面,等卡片載入完成。
2. 瀏覽器控制台(F12)執行:

   ```js
   copy(JSON.stringify(
     [...document.querySelectorAll('uninus-greenhouse-fan-card')]
       .filter((el) => el.snapshot)
       .map((el) => ({
         name: el.config?.name || el.config?.entry_id || '未命名',
         snapshot: el.snapshot,
       })),
     null, 2));
   ```

   `copy()` 會把 JSON 放進剪貼簿;貼進 `legacy-snapshots.json`。
3. 每張舊卡對應一個舊整合設定項目;多張卡一次全部匯出。
4. 把每筆的 `name` 改成整合設定項目的標題(整合頁面可看),方便辨識。
5. 舊卡不在任何儀表板上時:先臨時新增一張舊卡(選對應設定項目),匯出後再移除。

### 3. 產生移轉包

```
node scripts/migrate-legacy.mjs legacy-snapshots.json --out migration-output
```

產生三個檔案:

| 檔案 | 用途 |
|---|---|
| `engine-import.json` | 引擎信封(貼進規則引擎卡片匯入) |
| `migration-report.md` | 清點+警告+語意對照+卡片起始設定 |
| `card-starter.yaml` | 新卡片起始設定(裝置綁定已填) |

**先處理報告中的所有警告**(綁定不完整、手動持有、policy 缺值),再繼續。

### 4. 匯入引擎(引擎貼上路徑)

1. 開規則引擎卡片 → 匯入區段 → 貼上 `engine-import.json` 內容。
2. 模式選擇:
   - **全新設定項目**:用 replace(信封即整個引擎;依先例須輸入 REPLACE 確認)。
   - **已有規則的項目**:用 merge(依 id upsert,可重跑——工具的 id 是決定性的)。
3. 匯入後引擎會匯出:4 個門檻 `number` 實體(exported)與每群組一個「{群組名} 自動控制」`switch` 實體。

### 5. 設置新卡片(卡片貼上路徑)

1. Lovelace 新增卡片 `custom:uninus-greenhouse-fan-card`。
2. YAML 模式:貼上 `card-starter.yaml`,再於編輯器(或 YAML)綁定:
   - 四個門檻實體 = 引擎匯出的 `number` 實體(決定 #2:引擎匯出與 `input_number` 並存,卡片只認實體)。
   - `auto_master_switch` = 「{群組名} 自動控制」`switch` 實體(決定 #3:使用者選取)。
3. 風扇/感測器綁定已預填在 `card-starter.yaml`;有警告被跳過的裝置需手動補。

### 6. 驗證「門檻寫入→引擎重評估」路徑

1. 在新卡片拖動任一門檻滑桿 → 引擎門檻實體值變化 → 引擎帶動作重評估。
2. 確認每扇的觸發資訊行(命中/未命中、最後觸發、次數)隨規則狀態更新。
3. 離線驗證(不需要 HA):

   ```
   python scripts/verify-migration.py --envelope migration-output/engine-import.json
   ```

   以**真實引擎**的 `parse_engine` + `rule_level_match` 跑一致性情境矩陣
   (高溫→開、雙低→關、邊界、中間帶、缺值 fail-closed、持續閘)。
   `--engine-dir` 預設指向相鄰倉庫的引擎元件目錄,必要時明確指定。

### 7. 切換(避免雙控制,順序不可逆)

1. **先**把舊整合設為手動(舊卡的全域手動開關,或整合選項)——確認舊整合不再驅動風扇。
2. **再**開啟引擎群組 `auto_master`(新卡片頁首開關,或引擎卡片)。
3. 觀察引擎記錄:規則命中應只由引擎記錄,風扇狀態跟隨引擎動作。

### 8. 退役舊整合(決定 #5)

1. 觀察至少一週,確認引擎+新卡片運作正常、無殘留綁定需求。
2. 從儀表板移除舊卡 → HA 整合頁面移除舊整合。
3. **絕不因「後繼存在」就刪**——刪除前提:稽核確認無殘留綁定 + 切換成功 + 觀察期通過。
4. 舊門檻 helper 實體隸屬舊整合,退役後自動消失;新卡片綁定的是引擎匯出的門檻實體,不受影響。

## 疑難

- **快照匯出是空的**:舊卡還沒載入完成(等頁首出現群組資料),或舊卡不在頁面上。
- **報告出現「綁定不完整」**:舊整合該裝置缺溫濕感測器其一——移轉包會跳過它,新卡片上手動補綁或於舊整合補齊後重跑工具。
- **merge 匯入出現 id 衝突**:代表同 id 規則已存在(重跑工具為 upsert,屬正常);要完全重建請用 replace(先確認備份——引擎 replace 前會自動快照)。
