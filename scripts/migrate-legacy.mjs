#!/usr/bin/env node
// UNiNUS Greenhouse Fan Card — legacy migration tool (M4).
//
// Converts an old `uninus_greenhouse_fan` integration inventory snapshot
// (the group-level snapshot the legacy card holds: entry_id/devices/policy/
// control_mode/threshold_entities/runtime) into:
//   1. engine-import.json  — a paste-ready rule-engine envelope
//      (format "uninus_greenhouse_rule_engine.rules", version 1) carrying
//      one group per legacy entry, TWO rules per fan (on: OR-condition
//      group; off: AND-condition group), the four legacy thresholds as
//      engine-exported thresholds, and duration_seconds carried over.
//   2. migration-report.md — audit + mapping + warnings (zh-Hant).
//   3. card-starter.yaml   — new-card config with the known device bindings
//      pre-filled; thresholds/auto_master get bound after engine import.
//
// Legacy semantics preserved (controller.py decision logic):
//   on  = temp > temperature_on  OR  humidity > humidity_on   (strict >)
//   off = temp <= temperature_off AND humidity <= humidity_off (non-strict <=)
//   → engine ops: gt / le. Duration gate → rule.duration_seconds.
//   NO_READING fail-closed parity comes free: the engine never matches
//   unknown/unavailable/none, so a missing sensor drives nothing.
//
// Usage: node scripts/migrate-legacy.mjs <snapshots.json> [--out <dir>]
// Input shapes: a single snapshot object, an array of snapshots, or
// { snapshots: [{ name?, snapshot }] }. `name` becomes the engine group
// name (defaults to entry_id).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ENGINE_FORMAT = 'uninus_greenhouse_rule_engine.rules';
const ENGINE_VERSION = 1;
const DEVICE_RE = /^(?:fan|switch)\.[a-z0-9_]+$/;
const SENSOR_RE = /^sensor\.[a-z0-9_]+$/;
const HOLD_MODES = new Set(['on', 'off']);

const shortHash = (text) => createHash('sha1').update(String(text)).digest('hex').slice(0, 10);

const finiteNumber = (value) => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

// Normalize the accepted input shapes into [{ name, snapshot, warnings }].
export const normalizeInput = (data) => {
  const warnings = [];
  let rows = [];
  if (Array.isArray(data)) {
    rows = data.map((row) => (row && row.snapshot && typeof row.snapshot === 'object' ? row : { snapshot: row }));
  } else if (data && Array.isArray(data.snapshots)) {
    rows = data.snapshots;
  } else if (data && typeof data === 'object' && data.snapshot && typeof data.snapshot === 'object') {
    rows = [data]; // a single wrapped { name?, snapshot } row
  } else if (data && typeof data === 'object') {
    rows = [{ snapshot: data }];
  } else {
    throw new Error('輸入必須是快照物件、快照陣列,或 { snapshots: [...] }');
  }
  return rows.map((row, index) => {
    const snapshot = row && row.snapshot;
    if (!snapshot || typeof snapshot !== 'object') {
      throw new Error(`第 ${index + 1} 筆缺少 snapshot 物件`);
    }
    const name = typeof row.name === 'string' && row.name.trim()
      ? row.name.trim()
      : (typeof snapshot.entry_id === 'string' && snapshot.entry_id ? snapshot.entry_id : `群組 ${index + 1}`);
    return { name, snapshot, warnings };
  });
};

// Threshold bounds mirror the legacy helpers' prepare(): temperature spans at
// least 0..50 and includes every value; humidity spans 0..100.
const thresholdBounds = (kind, values) => {
  if (kind === 'humidity') return { min: 0, max: 100 };
  const min = Math.min(0, ...values);
  const max = Math.max(50, ...values);
  return { min, max };
};

export const buildEnvelope = (entries) => {
  const groups = [];
  const thresholds = [];
  const warnings = [];
  for (const { name, snapshot } of entries) {
    const policy = snapshot.policy && typeof snapshot.policy === 'object' ? snapshot.policy : null;
    if (!policy) {
      warnings.push(`${name}:缺少 policy(門檻/持續時間),已跳過此項——請確認快照來自舊卡或舊整合。`);
      continue;
    }
    const tempOn = finiteNumber(policy.temperature_on);
    const tempOff = finiteNumber(policy.temperature_off);
    const humOn = finiteNumber(policy.humidity_on);
    const humOff = finiteNumber(policy.humidity_off);
    const duration = finiteNumber(policy.duration_seconds);
    if ([tempOn, tempOff, humOn, humOff].some((v) => v === null)) {
      warnings.push(`${name}:policy 門檻不是有限數值,已跳過此項。`);
      continue;
    }
    if (duration === null || duration < 0 || duration > 86400) {
      warnings.push(`${name}:duration_seconds 不在 0..86400,以 0 代替(立即動作)。`);
    }
    const safeDuration = duration !== null && duration >= 0 && duration <= 86400 ? Math.round(duration) : 0;

    // Engine-exported thresholds (decision #2: engine-owned number entities).
    const defs = [
      ['temperature_on', '溫度上限(↑)', '°C', tempOn],
      ['temperature_off', '溫度下限(↓)', '°C', tempOff],
      ['humidity_on', '濕度上限(↑)', '%', humOn],
      ['humidity_off', '濕度下限(↓)', '%', humOff],
    ];
    const bounds = {
      temperature_on: thresholdBounds('temperature', [tempOn, tempOff]),
      temperature_off: thresholdBounds('temperature', [tempOn, tempOff]),
      humidity_on: thresholdBounds('humidity', [humOn, humOff]),
      humidity_off: thresholdBounds('humidity', [humOn, humOff]),
    };
    for (const [id, label, unit, value] of defs) {
      thresholds.push({
        id, name: label, value, unit, exported: true,
        min: bounds[id].min, max: bounds[id].max, step: 0.1,
      });
    }

    const devices = Array.isArray(snapshot.devices) ? snapshot.devices : [];
    const rules = [];
    let kept = 0;
    for (const device of devices) {
      const fan = typeof device?.fan_entity === 'string' ? device.fan_entity : '';
      const tSensor = typeof device?.temperature_entity === 'string' ? device.temperature_entity : '';
      const hSensor = typeof device?.humidity_entity === 'string' ? device.humidity_entity : '';
      if (!DEVICE_RE.test(fan) || !SENSOR_RE.test(tSensor) || !SENSOR_RE.test(hSensor)) {
        warnings.push(`${name}:裝置 ${device?.name || fan || '(未命名)'} 綁定不完整或網域不符,已跳過——請在新卡片重新綁定。`);
        continue;
      }
      kept += 1;
      const label = typeof device.name === 'string' && device.name.trim() ? device.name.trim() : fan;
      const deviceId = typeof device.device_id === 'string' && device.device_id ? device.device_id : shortHash(`${name}|${fan}`);
      rules.push({
        id: `d_${deviceId}_on`,
        name: `${label} 高溫/高濕開啟`,
        enabled: true,
        trigger: 'level',
        duration_seconds: safeDuration,
        conditions: {
          logic: 'any',
          children: [
            { kind: 'compare', sensor: tSensor, op: 'gt', target: { threshold_id: 'temperature_on' } },
            { kind: 'compare', sensor: hSensor, op: 'gt', target: { threshold_id: 'humidity_on' } },
          ],
        },
        actions: [{ kind: 'device_turn_on', target: fan }],
      });
      rules.push({
        id: `d_${deviceId}_off`,
        name: `${label} 低溫且低濕關閉`,
        enabled: true,
        trigger: 'level',
        duration_seconds: safeDuration,
        conditions: {
          logic: 'all',
          children: [
            { kind: 'compare', sensor: tSensor, op: 'le', target: { threshold_id: 'temperature_off' } },
            { kind: 'compare', sensor: hSensor, op: 'le', target: { threshold_id: 'humidity_off' } },
          ],
        },
        actions: [{ kind: 'device_turn_off', target: fan }],
      });
    }
    if (kept === 0) {
      warnings.push(`${name}:沒有任何有效的風扇裝置,已跳過此項。`);
      continue;
    }
    groups.push({
      id: `g_${shortHash(name)}`,
      name,
      enabled: true,
      auto_master: snapshot.control_mode !== 'manual',
      rules,
    });
  }
  return {
    envelope: { format: ENGINE_FORMAT, version: ENGINE_VERSION, groups, thresholds },
    warnings,
  };
};

// Audit section of the report: holds, control mode, threshold entities.
export const buildReport = (entries, warnings) => {
  const lines = [
    '# 舊整合移轉報告',
    '',
    '> 由 `scripts/migrate-legacy.mjs` 產生。引擎信封:`engine-import.json`;新卡片起始設定:`card-starter.yaml`。',
    '> 操作步驟見 `docs/MIGRATION.zh-hant.md`。',
    '',
    '## 清點',
    '',
  ];
  const cardLines = ['type: custom:uninus-greenhouse-fan-card'];
  for (const { name, snapshot } of entries) {
    const devices = Array.isArray(snapshot.devices) ? snapshot.devices : [];
    const runtime = snapshot.runtime && typeof snapshot.runtime === 'object' ? snapshot.runtime : {};
    const holds = Object.entries(runtime)
      .filter(([, status]) => status && HOLD_MODES.has(status.mode))
      .map(([fan, status]) => `  - ${fan}:手動持有(${status.mode === 'on' ? '開' : '關'})`);
    lines.push(`### ${name}`);
    lines.push('');
    lines.push(`- 控制模式:${snapshot.control_mode === 'manual' ? '手動(引擎群組 auto_master 設為關)' : '自動'}`);
    lines.push(`- 裝置數:${devices.length}`);
    for (const d of devices) {
      lines.push(`  - ${d.name || '(未命名)'}:${d.fan_entity || '?'} ← ${d.temperature_entity || '?'}/${d.humidity_entity || '?'}`);
    }
    if (holds.length) {
      lines.push('- 手動持有(不隨移轉自動解除,移轉前請逐臺決定):');
      lines.push(...holds);
    }
    const entities = snapshot.threshold_entities && typeof snapshot.threshold_entities === 'object' ? snapshot.threshold_entities : {};
    const entityList = Object.values(entities).filter(Boolean);
    if (entityList.length) {
      lines.push(`- 舊門檻 helper 實體(${entityList.join('、')})隸屬舊整合,退役後消失;引擎將匯出新門檻實體,請在新卡片編輯器重新綁定。`);
    }
    lines.push('');
    const title = typeof snapshot.entry_id === 'string' && snapshot.entry_id ? `${name} · ${snapshot.entry_id.slice(0, 8)}` : name;
    cardLines.push(`title: ${JSON.stringify(title)}`);
    cardLines.push('items:');
    for (const d of devices) {
      if (!DEVICE_RE.test(d.fan_entity || '') || !SENSOR_RE.test(d.temperature_entity || '') || !SENSOR_RE.test(d.humidity_entity || '')) continue;
      cardLines.push(`  - name: ${JSON.stringify(d.name || d.fan_entity)}`);
      cardLines.push(`    fan_entity: ${d.fan_entity}`);
      cardLines.push(`    temperature_entity: ${d.temperature_entity}`);
      cardLines.push(`    humidity_entity: ${d.humidity_entity}`);
    }
  }
  lines.push('## 警告');
  lines.push('');
  if (warnings.length) {
    for (const w of warnings) lines.push(`- ${w}`);
  } else {
    lines.push('- 無');
  }
  lines.push('');
  lines.push('## 語意對照(舊→新)');
  lines.push('');
  lines.push('| 舊整合 | 引擎 |');
  lines.push('|---|---|');
  lines.push('| 高溫**或**高濕 → 開(嚴格 >) | 開規則:any 條件群,compare gt 門檻 |');
  lines.push('| 低溫**且**低濕 → 關(非嚴格 <=) | 關規則:all 條件群,compare le 門檻 |');
  lines.push('| 持續時間閘(duration_seconds) | rule.duration_seconds(連續真實閘) |');
  lines.push('| 感測缺值 → 不動作 | 引擎 NO_READING 永不成立(fail-closed 一致) |');
  lines.push('| 全域手動(control_mode=manual) | 群組 auto_master=關(引擎只記錄不驅動) |');
  lines.push('| 每扇手動持有 | 不移轉——移轉前逐臺決定(見清點) |');
  cardLines.push('# 門檻與 auto_master 開關:引擎匯入後,至卡片編輯器綁定引擎匯出的');
  cardLines.push('# number 門檻實體與「{群組名} 自動控制」switch 實體(見 MIGRATION 文件)。');
  return { report: lines.join('\n') + '\n', cardStarter: cardLines.join('\n') + '\n' };
};

const main = async () => {
  const args = process.argv.slice(2);
  const inputPath = args.find((a) => !a.startsWith('--'));
  const outFlag = args.indexOf('--out');
  const outDir = outFlag >= 0 && args[outFlag + 1] ? args[outFlag + 1] : 'migration-output';
  if (!inputPath) {
    console.error('用法:node scripts/migrate-legacy.mjs <snapshots.json> [--out <dir>]');
    process.exit(2);
  }
  const data = JSON.parse(await readFile(inputPath, 'utf8'));
  const entries = normalizeInput(data);
  const { envelope, warnings } = buildEnvelope(entries);
  if (!envelope.groups.length) {
    console.error('沒有產生任何群組——請檢查輸入快照。');
    for (const w of warnings) console.error('警告:', w);
    process.exit(1);
  }
  const { report, cardStarter } = buildReport(entries, warnings);
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'engine-import.json'), JSON.stringify(envelope, null, 2) + '\n');
  await writeFile(path.join(outDir, 'migration-report.md'), report);
  await writeFile(path.join(outDir, 'card-starter.yaml'), cardStarter);
  console.log(`已輸出至 ${outDir}/:engine-import.json(${envelope.groups.length} 群組、${envelope.groups.reduce((n, g) => n + g.rules.length, 0)} 條規則、${envelope.thresholds.length} 個門檻)、migration-report.md、card-starter.yaml`);
  for (const w of warnings) console.warn('警告:', w);
};

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) main().catch((error) => { console.error(error.message); process.exit(1); });
