#!/usr/bin/env python3
"""M4 一致性驗證:用「真實引擎」的驗證器與評估器檢驗移轉工具的輸出。

rules.py 與 engine.py 是純模組(無 Home Assistant 依賴,支援 flat import),
因此本 harness 不需要 HA——直接引入引擎元件目錄,跑:

  1. parse_engine(envelope)      —— 引擎自身的Envelope驗證(replace/merge
                                     匯入走同一條路徑),拒絕任何 schema 漂移。
  2. rule_level_match(rule, …)   —— 引擎自身的位平評估,跑一致性情境矩陣:
       高溫 → 開規則命中(gt 嚴格)      高濕 → 開規則命中
       雙低 → 關規則命中(le 非嚴格)     溫度恰在上限 → 開規則不命中
       溫度恰在下限 → 關規則命中         中間帶 → 兩者皆不命中
       感測缺值 → fail-closed 皆不命中  持續閘單位語意(duration_qualified)

用法:
  python scripts/verify-migration.py --envelope migration-output/engine-import.json \
      [--engine-dir <…/custom_components/uninus_greenhouse_rule_engine>]

--engine-dir 預設指向相鄰倉庫的引擎元件目錄;找不到時以結束碼 2 提示。
所有輸出為繁體中文;全數通過時結束碼 0,任何 FAIL 結束碼 1。
"""
from __future__ import annotations

import argparse
import json
import os
import sys

FAILURES: list[str] = []


def check(name: str, ok: bool) -> None:
    print(("OK   " if ok else "FAIL ") + name)
    if not ok:
        FAILURES.append(name)


def find_engine_dir(explicit: str | None) -> str | None:
    candidates = []
    if explicit:
        candidates.append(explicit)
    here = os.path.dirname(os.path.abspath(__file__))
    candidates.append(os.path.normpath(os.path.join(
        here, "..", "..", "uninus-greenhouse-rule-engine",
        "custom_components", "uninus_greenhouse_rule_engine")))
    for cand in candidates:
        if os.path.isfile(os.path.join(cand, "rules.py")):
            return cand
    return None


def run_matrix(group, th_values) -> None:
    """對一個引擎群組的每一對(開/關)規則跑情境矩陣。"""
    on_rules = [r for r in group.rules if any(a.kind == "device_turn_on" for a in r.actions)]
    off_rules = [r for r in group.rules if any(a.kind == "device_turn_off" for a in r.actions)]
    # 依動作目標配對(同一颱風扇的開/關規則)
    on_by_target = {r.actions[0].target: r for r in on_rules}
    off_by_target = {r.actions[0].target: r for r in off_rules}
    check(f"群組 {group.name}:開/關規則目標一一配對",
          set(on_by_target) == set(off_by_target) and len(on_by_target) > 0)

    for target in sorted(set(on_by_target) & set(off_by_target)):
        on_rule, off_rule = on_by_target[target], off_by_target[target]
        leaves = list(on_rule.conditions.children)
        if len(leaves) != 2:
            check(f"{target}:開規則應有 2 個葉條件", False)
            continue
        t_sensor, h_sensor = leaves[0].sensor, leaves[1].sensor

        # 結構不變量(舊→新語意對照)
        check(f"{target}:開規則為 any 條件群且皆為 gt",
              on_rule.conditions.logic == "any"
              and all(c.kind == "compare" and c.op == "gt" for c in leaves))
        off_leaves = list(off_rule.conditions.children)
        check(f"{target}:關規則為 all 條件群且皆為 le",
              off_rule.conditions.logic == "all"
              and all(c.kind == "compare" and c.op == "le" for c in off_leaves))
        check(f"{target}:開規則門檻參照正確",
              {c.target.threshold_id for c in leaves} == {"temperature_on", "humidity_on"})
        check(f"{target}:關規則門檻參照正確",
              {c.target.threshold_id for c in off_leaves} == {"temperature_off", "humidity_off"})

        scenarios = [
            ("高溫→開命中", {t_sensor: "31", h_sensor: "50"}, True, False),
            ("高濕→開命中", {t_sensor: "20", h_sensor: "96"}, True, False),
            ("雙低→關命中", {t_sensor: "24", h_sensor: "70"}, False, True),
            ("溫度恰上限→開不命中(gt 嚴格)", {t_sensor: "29", h_sensor: "50"}, False, False),
            ("濕度恰上限→開不命中", {t_sensor: "20", h_sensor: "93.4"}, False, False),
            ("溫度恰下限→關命中(le)", {t_sensor: "25", h_sensor: "70"}, False, True),
            ("中間帶→皆不命中", {t_sensor: "27", h_sensor: "85"}, False, False),
            ("感測缺值 unknown→fail-closed", {t_sensor: "unknown", h_sensor: "70"}, False, False),
            ("感測缺值 unavailable→fail-closed", {t_sensor: "unavailable", h_sensor: "unavailable"}, False, False),
            ("感測缺值 空字串→fail-closed", {t_sensor: "", h_sensor: "70"}, False, False),
        ]
        for label, states, exp_on, exp_off in scenarios:
            m_on, _ = rule_level_match(on_rule, states, th_values)
            m_off, _ = rule_level_match(off_rule, states, th_values)
            check(f"{target} [{label}] 開={exp_on} 關={exp_off}(實際 開={m_on} 關={m_off})",
                  m_on == exp_on and m_off == exp_off)

        # 門檻不可解析→fail-closed(門檻值存在但感測器缺值已covered;
        # 這裡驗證門檻 dict 缺 id 時也不命中)
        m_on, _ = rule_level_match(on_rule, {t_sensor: "31", h_sensor: "50"}, {})
        check(f"{target}:門檻不可解析→開規則不命中", m_on is False)


def main() -> int:
    parser = argparse.ArgumentParser(description="M4 移轉一致性驗證(真實引擎評估器)")
    parser.add_argument("--envelope", required=True, help="migrate-legacy.mjs 輸出的 engine-import.json")
    parser.add_argument("--engine-dir", default=None, help="引擎元件目錄(含 rules.py/engine.py/const.py)")
    args = parser.parse_args()

    engine_dir = find_engine_dir(args.engine_dir)
    if engine_dir is None:
        print("FAIL:找不到引擎元件目錄——以 --engine-dir 指到 "
              "uninus-greenhouse-rule-engine/custom_components/uninus_greenhouse_rule_engine")
        return 2
    sys.path.insert(0, engine_dir)
    global rule_level_match, duration_qualified
    from rules import parse_engine  # noqa: E402
    from engine import rule_level_match, duration_qualified  # noqa: E402

    with open(args.envelope, encoding="utf-8") as fh:
        envelope = json.load(fh)

    # 1) 引擎自身驗證(與 replace/merge 匯入同一條 parse 路徑)
    try:
        groups, thresholds = parse_engine(envelope)
    except ValueError as err:
        print(f"FAIL:引擎 parse_engine 拒絕信封:{err}")
        return 1
    print(f"OK   引擎 parse_engine 驗證通過——{len(groups)} 個群組、{len(thresholds)} 個門檻")
    if not groups:
        print("FAIL:信封沒有任何群組")
        return 1

    th_values = {t.id: t.value for t in thresholds}
    for t in thresholds:
        check(f"門檻 {t.id}:exported=true(引擎匯出 number 實體)", t.exported is True)

    # 2) 每組規則的情境矩陣
    for group in groups:
        run_matrix(group, th_values)

    # 3) 持續閘單位語意(與舊 duration_seconds 閘一致)
    check("duration_qualified:已持續 200s ≥ 120s → 合格", duration_qualified(0, 200, 120) is True)
    check("duration_qualified:僅持續 5s < 120s → 不合格", duration_qualified(0, 5, 120) is False)
    check("duration_qualified:delay=0 → 立即合格", duration_qualified(None, 0, 0) is True)
    check("duration_qualified:從未命中(since=None)→ 不合格", duration_qualified(None, 0, 120) is False)

    print()
    if FAILURES:
        print(f"結果:FAIL —— {len(FAILURES)} 項未通過")
        for name in FAILURES:
            print("  -", name)
        return 1
    print("結果:全數通過 —— 移轉輸出經真實引擎驗證器+評估器確認與舊整合語意一致")
    return 0


if __name__ == "__main__":
    sys.exit(main())
