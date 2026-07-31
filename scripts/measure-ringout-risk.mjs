// '다음 상대 수 링아웃 위험'(r41 C) 포화 자동점검
//
// 평가자 계약 §5: 시각 표시를 확정하기 전에 분포를 확인한다.
// 핵심은 '회피 가능 턴 비율' — 낮으면 C는 선택 도구가 아니라 전역
// 상황 알림으로만 설계해야 한다.
//
// 위험 정의(계약 §3): 사용자 합법 행동 a를 실행하고(즉시 종료면 제외),
// 이어지는 상대의 모든 합법 응수를 실행해 실제 낙하 목록에 내 말이
// 하나 이상 있으면 a는 위험 행동이다. 점수 델타가 아니라 낙하 말
// 기준. CORE LOCK·재고·FLIP은 실제 실행 판정과 동일.
//
// 사용:
//   node scripts/measure-ringout-risk.mjs --games 20 --p0 easy
//   node scripts/measure-ringout-risk.mjs --games 20 --p0 normal --json out.json

import { writeFileSync } from "node:fs";

const mod = await import("../public/polaris-core.mjs");
const {
  CONTROL_TURNS, RING_OUT_TARGET, TI,
  aiPickAction, cloneCore, coreApply, coreLegal, corePreviewAction,
  coreResolveAfterAction, makeSeededRandom, newRoundCore, setCoreRandom,
} = mod;

const rules = {
  controlTurns: CONTROL_TURNS,
  ringOutTarget: RING_OUT_TARGET,
  coreReentryCooldown: true,
  chainReactivation: true,
};

const options = { games: 20, seed: 1, p0: "easy", p1: "easy", maxturns: 400, json: null };
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const key = argv[index].replace(/^--/, "");
  const value = argv[++index];
  if (key === "games" || key === "seed" || key === "maxturns") options[key] = Number(value);
  else if (key in options) options[key] = value;
}

// 계약 §3 그대로. 반환: null(즉시 종료 — 위험 계산 제외) 또는
// {risky, riskyReplies, totalReplies}
function analyzeAction(core, action) {
  const sim = cloneCore(core);
  const applied = coreApply(sim, action, 0, rules);
  if (applied.rejected) return null;
  if (sim.ringScore[0] >= RING_OUT_TARGET || sim.ringScore[1] >= RING_OUT_TARGET) {
    return null; // 이 수로 게임이 즉시 끝난다
  }
  let riskyReplies = 0;
  let totalReplies = 0;
  for (const reply of coreLegal(sim, 1, rules)) {
    totalReplies++;
    const sim2 = cloneCore(sim);
    const result = coreApply(sim2, reply, 1, rules);
    if (result.moves.some((mv) => mv.removed && mv.owner === 0)) riskyReplies++;
  }
  return { risky: riskyReplies > 0, riskyReplies, totalReplies };
}

let turns = 0;                 // 분석된 사람(선공) 턴
let exposedTurns = 0;          // 위험 행동 ≥1
let avoidableTurns = 0;        // 위험·안전 행동이 모두 존재
let allRiskyTurns = 0;         // 합법 행동 전부 위험
let actionsTotal = 0, actionsRisky = 0;
let arrowActions = 0, arrowRisky = 0;       // ▸ 행동(상대 링아웃 수)
let otherActions = 0, otherRisky = 0;
const riskyPerTurn = [];       // 같은 턴 위험 행동 수 분포
const replyRatios = [];        // 위험 응수 / 전체 합법 응수 (위험 행동만)

for (let g = 0; g < options.games; g++) {
  setCoreRandom(makeSeededRandom(options.seed + g));
  const core = newRoundCore(0);
  for (let step = 0; step < options.maxturns; step++) {
    const player = core.cur;
    const legal = coreLegal(core, player, rules);
    if (legal.length === 0) {
      const passResult = coreResolveAfterAction(core, player, rules);
      if (passResult.winner !== null || passResult.draw) break;
      continue;
    }
    if (player === 0) {
      let risky = 0, safe = 0;
      for (const action of legal) {
        const verdict = analyzeAction(core, action);
        if (!verdict) continue; // 즉시 종료 수는 위험 계산 제외
        actionsTotal++;
        // ▸ 행동 여부(마커와 같은 관점): 상대 말을 떨어뜨리는 수인가.
        const preview = corePreviewAction(core, action, 0, rules);
        const isArrow = !preview.rejected && preview.opponentRingOuts > 0;
        if (isArrow) arrowActions++; else otherActions++;
        if (verdict.risky) {
          risky++;
          actionsRisky++;
          if (isArrow) arrowRisky++; else otherRisky++;
          replyRatios.push(verdict.riskyReplies / (verdict.totalReplies || 1));
        } else {
          safe++;
        }
      }
      if (risky + safe > 0) {
        turns++;
        riskyPerTurn.push(risky);
        if (risky > 0) exposedTurns++;
        if (risky > 0 && safe > 0) avoidableTurns++;
        if (risky > 0 && safe === 0) allRiskyTurns++;
      }
    }
    const action = aiPickAction(core, player, rules, {
      level: player === 0 ? options.p0 : options.p1,
    });
    if (!action || action.t === "pass") {
      const passResult = coreResolveAfterAction(core, player, rules);
      if (passResult.winner !== null || passResult.draw) break;
      continue;
    }
    coreApply(core, action, player, rules);
    const result = coreResolveAfterAction(core, player, rules);
    if (result.winner !== null || result.draw) break;
  }
}

const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const pct = (a, b) => b ? `${(a / b * 100).toFixed(1)}%` : null;

const summary = {
  config: { games: options.games, seed: options.seed, p0: options.p0, p1: options.p1 },
  turns,
  riskyActionShare: pct(actionsRisky, actionsTotal),
  exposedTurnShare: pct(exposedTurns, turns),
  avoidableAmongExposed: pct(avoidableTurns, exposedTurns),   // ← 핵심 지표
  allRiskyAmongExposed: pct(allRiskyTurns, exposedTurns),
  riskyPerTurnMedian: median(riskyPerTurn),
  riskyPerTurnMean: mean(riskyPerTurn)?.toFixed(2) ?? null,
  arrowActionRiskShare: pct(arrowRisky, arrowActions),
  otherActionRiskShare: pct(otherRisky, otherActions),
  riskyReplyRatioMean: mean(replyRatios) === null ? null
    : `${(mean(replyRatios) * 100).toFixed(1)}%`,
};

console.log(JSON.stringify(summary, null, 2));
if (options.json) writeFileSync(options.json, JSON.stringify(summary, null, 2));
