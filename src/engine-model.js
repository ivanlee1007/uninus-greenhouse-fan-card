// UNiNUS Greenhouse Fan Card — engine fingerprint layer (pure; no DOM/HA).
//
// Decision #4: the card locates the rule engine through READ-ONLY state
// fingerprints (attribute shapes), never through engine WebSocket commands —
// zero coupling, and the card degrades to pure display when no engine exists.
// Detection is ported from the rollup-causal-card precedent (detectEngine);
// action matching is retargeted from covers to fan/switch outputs.
//
// Known blind spot (plan §3.5): actions that drive entity-group MEMBERS
// carry no direct entity id and cannot fingerprint-match. Fan rules should
// target single fan entities (device_turn_on fan.X).

export const FAN_ACTION_KINDS = Object.freeze(['device_turn_on', 'device_turn_off', 'device_toggle']);
export const ENGINE_NO_READING = Object.freeze(new Set([null, '', 'unknown', 'unavailable', 'none']));
export const OP_SYMBOL = Object.freeze({ gt: '>', lt: '<', ge: '≥', le: '≤', eq: '=', ne: '≠' });

export const fmtEpochTime = (ts) => {
  if (ts === null || ts === undefined || ts === '') return '';
  const n = typeof ts === 'number' ? ts : Number(ts);
  if (!Number.isFinite(n)) return '';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const isNoReading = (value) => ENGINE_NO_READING.has(value);

// Attribute-shape detection (rollup precedent, retargeted):
//   results   — per-rule sensors: actions[] + conditions[] + actuation_enabled
//   summaries — per-group sensors: rules[] + enabled_count
//   feeds     — entry-level feed: recent[] + record_count + actuation_enabled + semantics
//   faults    — binary_sensor.* carrying faults[]
//   demands   — shared-demand sensors: target + demand_on + armed + members
export const detectEngine = (states) => {
  const results = [];
  const summaries = [];
  const feeds = [];
  const faults = [];
  const demands = [];
  for (const eid of Object.keys(states || {})) {
    const s = states[eid];
    const a = s && s.attributes;
    if (!a || typeof a !== 'object') continue;
    const st = typeof s.state === 'string' ? s.state : '';
    if (Array.isArray(a.actions) && Array.isArray(a.conditions) && a.actuation_enabled !== undefined) {
      results.push({ id: eid, st, a });
    } else if (Array.isArray(a.rules) && a.enabled_count !== undefined) {
      summaries.push({ id: eid, st, a });
    } else if (Array.isArray(a.recent) && a.record_count !== undefined && a.actuation_enabled !== undefined && a.semantics !== undefined) {
      feeds.push({ id: eid, a });
    } else if (eid.startsWith('binary_sensor.') && Array.isArray(a.faults)) {
      faults.push({ id: eid, st, a });
    } else if (a.target && typeof a.demand_on === 'boolean' && typeof a.armed === 'boolean' && Array.isArray(a.members)) {
      demands.push({ id: eid, st, a });
    }
  }
  return { results, summaries, feeds, faults, demands };
};

// True when one serialized action drives the given fan entity. Device kinds
// carry the entity in `target`; service_call in `service` + `data.entity_id`
// (the engine's serialize_action shape). Everything else never matches.
export const actionTargetsFan = (action, fanId) => {
  if (!action || typeof action !== 'object' || !fanId) return false;
  if (FAN_ACTION_KINDS.includes(action.kind)) return action.target === fanId;
  if (action.kind === 'service_call') {
    const service = typeof action.service === 'string' ? action.service : '';
    if (!/^(?:fan|switch)\.turn_(?:on|off|toggle)$/.test(service)) return false;
    const data = action.data && typeof action.data === 'object' ? action.data : null;
    return !!data && data.entity_id === fanId;
  }
  return false;
};

// Link engine sensors to this card's fans: a result belongs to a fan when any
// of its actions targets that fan; summaries/faults hang off the result's
// group_id. Returns per-fan bundles + coarse discovery counts for the editor.
export const matchEngineToItems = (engine, items) => {
  const fanIds = [...new Set((items || []).map((it) => (it && it.fan_entity) || '').filter(Boolean))];
  const byGroup = new Map();
  const groupOf = (gid) => {
    if (!byGroup.has(gid)) byGroup.set(gid, {});
    return byGroup.get(gid);
  };
  for (const s of engine.summaries) if (s.a.group_id) groupOf(s.a.group_id).summary = s;
  for (const f of engine.faults) if (f.a.group_id) groupOf(f.a.group_id).fault = f;
  const fans = {};
  for (const fanId of fanIds) {
    const results = engine.results.filter((r) =>
      (Array.isArray(r.a.actions) ? r.a.actions : []).some((a) => actionTargetsFan(a, fanId)));
    const groupIds = [...new Set(results.map((r) => r.a.group_id).filter(Boolean))];
    fans[fanId] = {
      results,
      summaries: groupIds.map((g) => byGroup.get(g)?.summary).filter(Boolean),
      faults: groupIds.map((g) => byGroup.get(g)?.fault).filter(Boolean),
    };
  }
  return {
    fans,
    matchedFanCount: fanIds.filter((id) => fans[id].results.length > 0).length,
    resultCount: engine.results.length,
    summaryCount: engine.summaries.length,
    feedCount: engine.feeds.length,
    faultCount: engine.faults.length,
    hasEngine: engine.results.length + engine.summaries.length + engine.feeds.length + engine.faults.length > 0,
  };
};

// Condition snapshot chips (rollup precedent, plus the attribute kind).
// `label` is the value-timestamp wording: 最近評估 for live sensors.
export const engineConditionChips = (snaps, label) => {
  const tag = label || '最近評估';
  const out = [];
  for (const s of snaps || []) {
    if (!s || typeof s !== 'object') continue;
    const cur = s.current;
    if (s.kind === 'compare' || s.kind === 'attribute') {
      const cls = isNoReading(cur) || s.resolved === null || s.resolved === undefined
        ? 'wn' : s.matched ? 'ok' : 'no';
      const attrNote = s.kind === 'attribute' && s.attr ? `.${s.attr}` : '';
      out.push({
        k: `${s.sensor || ''}${attrNote}`,
        cls,
        txt: `${OP_SYMBOL[s.op] || s.op || '?'} ${s.resolved ?? '—'} · ${tag} ${cur ?? '—'}`,
      });
    } else if (s.kind === 'band') {
      const cls = isNoReading(cur) || s.low === null || s.low === undefined || s.high === null || s.high === undefined
        ? 'wn' : s.matched ? 'ok' : 'no';
      out.push({
        k: s.sensor || '',
        cls,
        txt: `${s.zone || '?'}（${s.low ?? '—'}–${s.high ?? '—'}，${tag} ${cur ?? '—'}，判定 ${s.computed_zone || '?'}）`,
      });
    } else if (s.kind === 'state') {
      const cls = isNoReading(cur) ? 'wn' : s.matched ? 'ok' : 'no';
      out.push({
        k: s.sensor || '',
        cls,
        txt: `${s.op === 'ne' ? '≠' : '='} ${s.value ?? '—'} · ${tag} ${cur ?? '—'}`,
      });
    }
  }
  return out;
};

// Per-fan engine trigger lines for the tile (plan M3: 成立規則、最後觸發、
// 觸發次數、條件現值標籤). Condition chips ride along for matched rules only.
export const engineTileLines = (bundle) => {
  const lines = [];
  for (const r of bundle?.results || []) {
    const a = (r && r.a) || {};
    const name = typeof a.friendly_name === 'string' && a.friendly_name.trim() ? a.friendly_name : (r?.id || '');
    lines.push({
      id: r?.id || '',
      name,
      status: r?.st === 'match' ? 'hit' : r?.st === 'no_match' ? 'miss' : 'off',
      last: fmtEpochTime(a.last_fired),
      count: Number.isFinite(a.fired_count) ? a.fired_count : 0,
      chips: r?.st === 'match' ? engineConditionChips(a.conditions) : [],
    });
  }
  return lines;
};

// Aggregated group status for the global strip (plan M3: D5/auto_master 狀態
// 顯示、故障顯示). Aggregation is conservative: D5/auto_master count as ON
// only when EVERY linked summary reports ON; fault count sums linked fault
// sensors that are actually ON.
export const engineGroupStatus = (match) => {
  const summaries = [];
  const faults = [];
  const seenGroup = new Set();
  for (const fanId of Object.keys(match?.fans || {})) {
    const bundle = match.fans[fanId];
    for (const s of bundle.summaries || []) {
      const gid = s.a?.group_id;
      if (gid && seenGroup.has(gid)) continue;
      if (gid) seenGroup.add(gid);
      summaries.push(s);
    }
    for (const f of bundle.faults || []) {
      const gid = f.a?.group_id;
      if (gid && seenGroup.has('fault:' + gid)) continue;
      if (gid) seenGroup.add('fault:' + gid);
      faults.push(f);
    }
  }
  const onCount = (key) => summaries.filter((s) => s.a?.[key] === true).length;
  const faultTotal = faults.reduce((sum, f) => sum + (f.st === 'on' ? (Array.isArray(f.a?.faults) ? f.a.faults.length : 1) : 0), 0);
  return {
    hasSummaries: summaries.length > 0,
    actuationOn: summaries.length > 0 && onCount('actuation_enabled') === summaries.length,
    autoMasterOn: summaries.length > 0 && onCount('auto_master') === summaries.length,
    matched: summaries.reduce((sum, s) => sum + (Number.isFinite(s.a?.matched) ? s.a.matched : 0), 0),
    enabledCount: summaries.reduce((sum, s) => sum + (Number.isFinite(s.a?.enabled_count) ? s.a.enabled_count : 0), 0),
    faultTotal,
  };
};

// --- M5 fault derivation (plan §8, decisions #4/#8) -------------------------
//
// A fan fault = the engine actually drove one of this card's fans and the
// commanded state never arrived. Two record encodings are handled:
//   - actions[].status === 'unconfirmed' — the engine's own negative
//     terminal (feedback_check: commanded + waited + state never observed).
//   - actions[].status === 'executed' with the fan's current state still
//     contradicting the command after FAULT_GRACE_SECONDS — defensive
//     fallback for records that carry only the step status.
// Recovery per decision #8: once the fan reports the commanded state (or the
// record ages out of the feed window), the fault condition is gone and the
// banner/capsule remove themselves — a NEW fire (later ts) is a new key and
// re-shows fully, never inheriting the old acknowledgement.

export const FAULT_GRACE_SECONDS = 90;

export const faultKey = (fault) => `${fault.fan}|${fault.kind}|${fault.ts}`;

export const deriveFanFaults = (engine, items, hass, now = Date.now() / 1000) => {
  const fanSet = new Set((items || []).map((it) => (it && it.fan_entity) || '').filter(Boolean));
  const byFanKind = new Map();
  for (const feed of engine?.feeds || []) {
    for (const rec of (Array.isArray(feed.a?.recent) ? feed.a.recent : [])) {
      if (!rec || rec.cooldown_skipped) continue;
      const ts = Number(rec.ts);
      if (!Number.isFinite(ts)) continue;
      for (const action of (Array.isArray(rec.actions) ? rec.actions : [])) {
        if (!action || typeof action !== 'object') continue;
        const isOn = action.kind === 'device_turn_on';
        const isOff = action.kind === 'device_turn_off';
        if (!isOn && !isOff) continue;
        const target = typeof action.target === 'string' ? action.target : '';
        if (!fanSet.has(target)) continue;
        const status = typeof action.status === 'string' ? action.status : '';
        const fanState = hass?.states?.[target]?.state;
        const expected = isOn ? 'on' : 'off';
        if (status === 'unconfirmed') {
          // Engine's own verdict — trust it unless the fan visibly recovered.
          if (fanState === expected) continue;
        } else if (status === 'executed' && now - ts >= FAULT_GRACE_SECONDS) {
          // Card-side inference: require a definitive contradicting state.
          if (fanState === expected) continue;
          if (fanState !== 'on' && fanState !== 'off') continue;
        } else {
          continue; // record-only / pending / failed / skipped / too fresh
        }
        const dedupeKey = `${target}|${isOn ? 'on' : 'off'}`;
        const prev = byFanKind.get(dedupeKey);
        if (!prev || ts > prev.ts) {
          byFanKind.set(dedupeKey, {
            fan: target,
            kind: isOn ? 'on' : 'off',
            ts,
            rule: typeof rec.rule === 'string' ? rec.rule : '',
            group: typeof rec.group === 'string' ? rec.group : '',
          });
        }
      }
    }
  }
  return [...byFanKind.values()].sort((a, b) => b.ts - a.ts);
};

// Structural faults (plan §8 second source): linked group fault binary
// sensors that are ON. One entry per group, carrying the linked summary's
// friendly name when available.
export const deriveStructuralFaults = (match) => {
  const out = [];
  const seen = new Set();
  for (const fanId of Object.keys(match?.fans || {})) {
    const bundle = match.fans[fanId];
    for (const f of bundle.faults || []) {
      const gid = f.a?.group_id;
      if (!gid || seen.has(gid)) continue;
      seen.add(gid);
      if (f.st !== 'on') continue;
      const summary = (bundle.summaries || []).find((s) => s.a?.group_id === gid);
      const name = typeof summary?.a?.friendly_name === 'string' && summary.a.friendly_name
        ? summary.a.friendly_name : gid;
      const faults = Array.isArray(f.a?.faults) ? f.a.faults : [];
      out.push({ key: `structural|${gid}`, groupId: gid, name, count: faults.length || 1, sensorId: f.id });
    }
  }
  return out;
};

export const collectFaults = (engine, match, items, hass, now = Date.now() / 1000) => ({
  fanFaults: deriveFanFaults(engine, items, hass, now),
  structuralFaults: deriveStructuralFaults(match),
});
