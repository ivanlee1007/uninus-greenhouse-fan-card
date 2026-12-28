# v1.0.0 發布收據

- 發布日期:2026-12-28
- 版本契約:package.json = bundle banner = buildVersion = README(v1.0.0)
- 驗證 commit:tag `v1.0.0` 所指 commit(`git rev-list -n1 v1.0.0`)

## 閘結果

| 閘 | 結果 |
|---|---|
| node 契約測試 | 74/74(6 檔:模型/編輯器/引擎指紋/移轉包/視圖層/版本契約) |
| esbuild bundle | `uninus-greenhouse-fan-card.js` v1.0.0 |
| 瀏覽器閘(離線展示臺) | 引擎行、門檻滑桿、確認列、故障橫幅、已知悉折疊/展開、手動按鈕門控、雙主題截圖——DOM 斷言全過 |
| 移轉一致性(真實引擎) | `scripts/verify-migration.py`:以引擎 `parse_engine` + `rule_level_match` 跑情境矩陣(高溫→開、雙低→關、邊界、中間帶、缺值 fail-closed、持續閘)——全數通過 |
| 繁中三閘 | `zh_hant_scan` 25 個追蹤檔案 CLEAN;`supp_shortlist_check` CLEAN;s2tw 往返零差異(儀表板/控制台兩個假陽性依 skill 文件保留) |
| repo 衛生 | 無正式站 IP/憑證/實體名(計畫 §9);`.conv`/`.rt` 產物已忽略 |

## 重現指令

```
npm run check
node scripts/migrate-legacy.mjs tests/fixtures/legacy-snapshots.json --out <dir>
python scripts/verify-migration.py --envelope <dir>/engine-import.json
```

## 已知 deferred(不阻擋發布)

- 風雨連動綁定(計畫列為 optional):屬引擎規則範疇;卡片已能顯示此類規則的觸發資訊。
- 舊整合切換/退役(計畫 §六步驟 7–8):需在目標執行個體執行;步驟與工具完備(`docs/MIGRATION.zh-hant.md`)。
