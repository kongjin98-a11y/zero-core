// ◎ 후보의 '이탈 가능 응수 수' 분포 측정
//
// r40 평가 결론: 공개 유도 4판에서 표시된 ◎ 후보 18/18이 ⚠(이탈 가능
// 응수 ≥1). 다음 설계(위험 정도 구분)를 정하려면 두 가지를 알아야 한다.
//   ① 안전(응수 0개) ◎가 구조적으로 얼마나 희소한가
//   ② 안전이 없을 때, 후보 간 응수 수 격차(spread)가 선택 정보를
//      줄 만큼 벌어지는가 — 격차가 없으면 등급 배지도 포화된다
//
// 사람 대신 AI가 두는 판의 상태 표본이므로 '사람 체감'이 아니라
// '규칙 구조'의 분포만 읽는다(함정 1 유의). 상태 다양성을 위해
// p0 난이도를 바꿔 두 번 잰다.
//
// 사용:
//   node scripts/measure-core-entry-risk.mjs --games 50 --p0 easy
//   node scripts/measure-core-entry-risk.mjs --games 50 --p0 normal --json out.json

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

const options = { games: 50, seed: 1, p0: "easy", p1: "easy", maxturns: 400, json: null };
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index++) {
  const key = argv[index].replace(/^--/, "");
  const value = argv[++index];
  if (key === "games" || key === "seed" || key === "maxturns") options[key] = Number(value);
  else if (key in options) options[key] = value;
}

// polaris.html coreEntryAtRisk와 같은 판정을 개수로 확장한 것.
// 소유자 기준 근사도 동일하게 유지한다.
function displacingReplies(nextCore) {
  let count = 0;
  let total = 0;
  for (const reply of coreLegal(nextCore, 1, rules)) {
    total++;
    const sim = cloneCore(nextCore);
    coreApply(sim, reply, 1, rules);
    if (sim.board[TI]?.owner !== 0) count++;
  }
  return { count, total };
}

const allCounts = [];      // 후보별 이탈 가능 응수 수
const byTurn = [];         // {turn,count} — 종반에 응수가 줄어드는지 확인용
const allRatios = [];      // 후보별 (이탈 응수 / 전체 응수)
const perTurnSpread = [];  // 같은 턴 후보 간 max-min
const perTurnMin = [];     // 같은 턴 최소 응수 수
let turnsWithCandidate = 0;
let turnsWithSafe = 0;
let gamesPlayed = 0;

for (let g = 0; g < options.games; g++) {
  setCoreRandom(makeSeededRandom(options.seed + g));
  const core = newRoundCore(0);
  gamesPlayed++;
  for (let step = 0; step < options.maxturns; step++) {
    const player = core.cur;
    const legal = coreLegal(core, player, rules);
    if (legal.length === 0) {
      const passResult = coreResolveAfterAction(core, player, rules);
      if (passResult.winner !== null || passResult.draw) break;
      continue;
    }
    if (player === 0) {
      // renderAttackCells의 ◎ 필터와 동일: 거부·자기 링아웃 제외, 코어 진입만.
      const counts = [];
      for (const action of legal) {
        const preview = corePreviewAction(core, action, 0, rules);
        if (preview.rejected || preview.ownRingOuts > 0) continue;
        if (preview.next.board[TI]?.owner !== 0) continue;
        const { count, total } = displacingReplies(preview.next);
        counts.push(count);
        allCounts.push(count);
        byTurn.push({ turn: core.turn, count });
        allRatios.push(total ? count / total : 0);
      }
      if (counts.length) {
        turnsWithCandidate++;
        if (counts.some((c) => c === 0)) turnsWithSafe++;
        perTurnSpread.push(Math.max(...counts) - Math.min(...counts));
        perTurnMin.push(Math.min(...counts));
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

const bucketOf = (n) => n === 0 ? "0(안전)" : n <= 2 ? "1-2" : n <= 5 ? "3-5" : n <= 10 ? "6-10" : "11+";
const histogram = {};
for (const count of allCounts) {
  const bucket = bucketOf(count);
  histogram[bucket] = (histogram[bucket] ?? 0) + 1;
}
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const summary = {
  config: { games: gamesPlayed, seed: options.seed, p0: options.p0, p1: options.p1 },
  candidates: allCounts.length,
  turnsWithCandidate,
  safeCandidates: allCounts.filter((c) => c === 0).length,
  safeCandidateShare: allCounts.length
    ? `${(allCounts.filter((c) => c === 0).length / allCounts.length * 100).toFixed(1)}%` : null,
  turnsWithSafeShare: turnsWithCandidate
    ? `${(turnsWithSafe / turnsWithCandidate * 100).toFixed(1)}%` : null,
  histogram,
  countMean: mean(allCounts)?.toFixed(2) ?? null,
  countMedian: median(allCounts),
  ratioMean: mean(allRatios) === null ? null : `${(mean(allRatios) * 100).toFixed(1)}%`,
  perTurnSpreadMean: mean(perTurnSpread)?.toFixed(2) ?? null,
  perTurnSpreadMedian: median(perTurnSpread),
  spreadZeroTurnShare: perTurnSpread.length
    ? `${(perTurnSpread.filter((s) => s === 0).length / perTurnSpread.length * 100).toFixed(1)}%` : null,
  perTurnMinMedian: median(perTurnMin),
  // 종반 가설: 상대 자원이 줄면 이탈 응수도 줄어 안전 진입이 생기는가.
  byTurnPhase: Object.fromEntries(
    [[1, 8], [9, 16], [17, 24], [25, 999]].map(([lo, hi]) => {
      const xs = byTurn.filter((e) => e.turn >= lo && e.turn <= hi).map((e) => e.count);
      return [`${lo}-${hi === 999 ? "" : hi}턴`, {
        n: xs.length,
        median: median(xs),
        safeShare: xs.length
          ? `${(xs.filter((c) => c === 0).length / xs.length * 100).toFixed(1)}%` : null,
      }];
    }),
  ),
};

console.log(JSON.stringify(summary, null, 2));
if (options.json) writeFileSync(options.json, JSON.stringify(summary, null, 2));
