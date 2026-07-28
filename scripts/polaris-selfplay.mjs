// POLARIS 헤드리스 셀프플레이 러너
//
// QA 핸드오프 5절 개발 도구 + 6절 성공 지표 측정용.
// 화면 없이 규칙 모듈만으로 판을 돌리고, 시드로 같은 판을 재현하며,
// 매 수를 기보(JSON)로 남기고, 지표를 표/CSV로 뽑는다.
//
// 사용 예:
//   node scripts/polaris-selfplay.mjs --games 200 --p0 easy --p1 normal
//   node scripts/polaris-selfplay.mjs --games 200 --ringout 2 --csv out.csv
//   node scripts/polaris-selfplay.mjs --games 1 --seed 7 --replay game.json
//
// 옵션:
//   --games N        판 수 (기본 100)
//   --seed N         시작 시드 (기본 1). 판마다 seed+i 를 쓴다.
//   --p0 LEVEL       선공 AI: easy|normal|hard|greedy (기본 normal)
//   --p1 LEVEL       후공 AI (기본 easy)
//   --swap           절반은 선후공을 바꿔 선공 이점을 상쇄
//   --ringout N      RING_OUT_TARGET 덮어쓰기 (D1 실험용)
//   --control N      CONTROL_TURNS 덮어쓰기
//   --anchor         D2 제안 B(앵커) 규칙 켜기
//   --chain          D2 제안 A(연쇄 재활성화) 규칙 켜기 (기본 ON = 배포 규칙)
//   --nochain        연쇄를 끈 옛 규칙으로 비교 측정
//   --maxturns N     무한 루프 방지 상한 (기본 400)
//   --csv PATH       판별 결과 CSV 저장
//   --replay PATH    기보 JSON 저장 (판이 1개일 때만 전체, 여러 판이면 배열)
//   --quiet          표 출력 생략
//   --core PATH      규칙 모듈 경로 (A/B 비교용, 기본 public/polaris-core.mjs)
//   --difficulty L   p0·p1을 같은 난이도로 (npm run selfplay -- --difficulty easy)

// 규칙 모듈은 동적으로 불러온다. --core 로 다른 사본을 지정하면
// 규칙/AI를 바꾼 버전과 현재 버전을 같은 판정기로 A/B 비교할 수 있다.
let CONTROL_TURNS, N, RING_OUT_TARGET, TI, aiPickAction, cloneCore,
  coreApply, coreLegal, coreResolveAfterAction, corePreviewAction,
  makeSeededRandom, newRoundCore, setCoreRandom;

async function loadCore(path) {
  const mod = await import(path);
  ({
    CONTROL_TURNS, N, RING_OUT_TARGET, TI, aiPickAction, cloneCore,
    coreApply, coreLegal, coreResolveAfterAction, corePreviewAction,
    makeSeededRandom, newRoundCore, setCoreRandom,
  } = mod);
}
import { writeFileSync } from "node:fs";

function parseArgs(argv) {
  const options = {
    games: 100,
    seed: 1,
    p0: "normal",
    p1: "easy",
    swap: false,
    ringout: null,
    control: null,
    anchor: false,
    // 기본값은 배포 규칙(polaris.html GAME_RULES)과 일치시킨다.
    // 러너 기본값이 게임과 어긋나면 측정 전체가 헛돈다.
    chain: true,
    maxturns: 400,
    csv: null,
    replay: null,
    quiet: false,
    core: "../public/polaris-core.mjs",
    difficulty: null,
  };
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index].replace(/^--/, "");
    if (key === "swap" || key === "anchor" || key === "chain"
      || key === "quiet") {
      options[key] = true;
      continue;
    }
    if (key === "nochain") {
      options.chain = false;
      continue;
    }
    const value = argv[++index];
    if (["games", "seed", "ringout", "control", "maxturns"].includes(key)) {
      options[key] = Number(value);
    } else if (key in options) {
      options[key] = value;
    }
  }
  // QA 문서 형식(--difficulty easy) 지원: 같은 난이도끼리 붙인다.
  if (options.difficulty) {
    options.p0 = options.difficulty;
    options.p1 = options.difficulty;
  }
  return options;
}

const COORD = (row, col) => `${"ABCDEFG"[col]}${row + 1}`;

function describeAction(action) {
  if (action.t === "pass") return "pass";
  if (action.t === "flip") return `FLIP ${COORD(action.r, action.c)}`;
  return `${action.pol === "p" ? "+" : "-"} ${COORD(action.r, action.c)}`;
}

// 자살 수 판정 (QA B1 수락 기준).
// 1) 자기 말을 링아웃시킨다  2) 상대에게 코어를 헌납한다  3) 자기 코어 말을 스스로 뺀다
// 두 가지는 자살로 세지 않는다.
//   - 그 수로 바로 이기는 수 (링아웃 목표 달성 등). 승리를 위한 희생은 실수가 아니다.
//   - 대안이 없어 강제된 수.
function classifySuicide(core, action, player, rules) {
  const preview = corePreviewAction(core, action, player, rules);
  const outcome = coreResolveAfterAction(
    cloneCore(preview.next),
    player,
    rules,
  );
  if (outcome.winner === player) {
    return { selfRingOut: false, giftsCore: false, dropsOwnCore: false };
  }
  return {
    selfRingOut: preview.ownRingOuts > 0,
    giftsCore:
      core.board[TI]?.owner !== 1 - player
      && preview.next.board[TI]?.owner === 1 - player,
    dropsOwnCore: preview.losesCore,
  };
}

function hasSaferAlternative(core, player, rules) {
  for (const candidate of coreLegal(core, player, rules)) {
    const verdict = classifySuicide(core, candidate, player, rules);
    if (!verdict.selfRingOut && !verdict.giftsCore && !verdict.dropsOwnCore) {
      return true;
    }
  }
  return false;
}

function playGame({ seed, levels, rules, maxTurns, keepLog }) {
  setCoreRandom(makeSeededRandom(seed));
  const core = newRoundCore(0);
  const log = [];
  const suicides = [0, 0];
  const suicideKinds = { selfRingOut: 0, giftsCore: 0, dropsOwnCore: 0 };
  const decisions = [0, 0];
  const flipsUsed = [0, 0];
  let relayCount = 0;
  const opening = [];
  let outcome = { winner: null, draw: true, reason: "maxturns" };

  for (let step = 0; step < maxTurns; step++) {
    const player = core.cur;
    const legal = coreLegal(core, player, rules);

    if (legal.length === 0) {
      // 행동 없음 → 자동 패스. UI의 autoPass와 같은 순서로 처리한다.
      if (keepLog) log.push({ turn: core.turn, player, action: "pass" });
      const passResult = coreResolveAfterAction(core, player, rules);
      if (passResult.winner !== null || passResult.draw) {
        outcome = passResult;
        break;
      }
      continue;
    }

    const action = aiPickAction(core, player, rules, { level: levels[player] });
    if (!action || action.t === "pass") {
      const passResult = coreResolveAfterAction(core, player, rules);
      if (passResult.winner !== null || passResult.draw) {
        outcome = passResult;
        break;
      }
      continue;
    }

    decisions[player]++;
    const verdict = classifySuicide(core, action, player, rules);
    const isSuicide =
      (verdict.selfRingOut || verdict.giftsCore || verdict.dropsOwnCore)
      && hasSaferAlternative(core, player, rules);
    if (isSuicide) {
      suicides[player]++;
      if (verdict.selfRingOut) suicideKinds.selfRingOut++;
      if (verdict.giftsCore) suicideKinds.giftsCore++;
      if (verdict.dropsOwnCore) suicideKinds.dropsOwnCore++;
    }
    if (action.t === "flip") flipsUsed[player]++;
    if (opening.length < 3) opening.push(describeAction(action));

    const applied = coreApply(core, action, player, rules);
    relayCount += applied.moves.filter((move) => move.relay).length;
    if (keepLog) {
      log.push({
        turn: core.turn,
        player,
        action: describeAction(action),
        raw: action,
        suicide: isSuicide ? verdict : null,
        moves: applied.moves.map((move) => ({
          from: COORD(move.fr, move.fc),
          to: move.removed ? "OUT" : COORD(move.tr, move.tc),
          type: move.type,
          relay: !!move.relay,
          owner: move.owner,
          pol: move.pol,
        })),
        chain: applied.moves.length,
        core: core.board[TI]
          ? { owner: core.board[TI].owner, pol: core.board[TI].pol }
          : null,
        control: [...core.control],
        ringScore: [...core.ringScore],
      });
    }

    const result = coreResolveAfterAction(core, player, rules);
    if (result.winner !== null || result.draw) {
      outcome = result;
      break;
    }
  }

  setCoreRandom(null);
  return {
    seed,
    winner: outcome.draw ? null : outcome.winner,
    draw: !!outcome.draw,
    reason: outcome.reason ?? (outcome.draw ? "draw" : "unknown"),
    turns: core.turn,
    ringScore: [...core.ringScore],
    control: [...core.control],
    suicides,
    suicideKinds,
    decisions,
    flipsUsed,
    relayCount,
    opening: opening.join(" / "),
    log,
  };
}

function stddev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values
    .reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  await loadCore(
    options.core.startsWith(".") ? options.core : `file://${options.core}`,
  );
  options.ringout ??= RING_OUT_TARGET;
  options.control ??= CONTROL_TURNS;
  const rules = {
    ringOutTarget: options.ringout,
    controlTurns: options.control,
    coreReentryCooldown: true,
    anchor: options.anchor,
    chainReactivation: options.chain,
  };

  const games = [];
  for (let index = 0; index < options.games; index++) {
    const swapped = options.swap && index % 2 === 1;
    const levels = swapped
      ? [options.p1, options.p0]
      : [options.p0, options.p1];
    const game = playGame({
      seed: options.seed + index,
      levels,
      rules,
      maxTurns: options.maxturns,
      keepLog: !!options.replay,
    });
    // swap 판은 지표를 항상 p0/p1 기준으로 되돌려 집계한다.
    games.push({
      ...game,
      swapped,
      levels,
      winnerLevel: game.winner === null ? null : levels[game.winner],
    });
  }

  const total = games.length;
  const reasons = {};
  for (const game of games) reasons[game.reason] = (reasons[game.reason] ?? 0) + 1;
  const turnValues = games.map((game) => game.turns);
  const openings = {};
  for (const game of games) {
    openings[game.opening] = (openings[game.opening] ?? 0) + 1;
  }
  const topOpening = Object.entries(openings)
    .sort((left, right) => right[1] - left[1])[0] ?? ["-", 0];
  const suicideGames = games.filter((game) =>
    game.suicides[0] + game.suicides[1] > 0).length;
  // QA가 말한 자살 수는 "그 수 때문에 진 수"다. 이긴 쪽의 희생은 포석이므로
  // 진 쪽(무승부면 양쪽)이 둔 자멸 수만 따로 센다. 이게 진짜 수락 기준이다.
  let loserSuicides = 0;
  let loserDecisions = 0;
  for (const game of games) {
    for (const seat of [0, 1]) {
      if (game.winner === seat) continue;
      loserSuicides += game.suicides[seat];
      loserDecisions += game.decisions[seat];
    }
  }
  const totalSuicides = games.reduce((sum, game) =>
    sum + game.suicides[0] + game.suicides[1], 0);
  const totalDecisions = games.reduce((sum, game) =>
    sum + game.decisions[0] + game.decisions[1], 0);
  const levelWins = {};
  for (const game of games) {
    if (game.winnerLevel === null) continue;
    levelWins[game.winnerLevel] = (levelWins[game.winnerLevel] ?? 0) + 1;
  }
  // 난이도별 자살 수 비율 — 어느 AI가 자멸하는지 분리해서 본다.
  const byLevel = {};
  for (const game of games) {
    for (const seat of [0, 1]) {
      const level = game.levels[seat];
      byLevel[level] ??= { suicides: 0, decisions: 0 };
      byLevel[level].suicides += game.suicides[seat];
      byLevel[level].decisions += game.decisions[seat];
    }
  }
  const kindTotals = { selfRingOut: 0, giftsCore: 0, dropsOwnCore: 0 };
  for (const game of games) {
    for (const kind of Object.keys(kindTotals)) {
      kindTotals[kind] += game.suicideKinds[kind];
    }
  }
  const relayTotals = games.map((game) => game.relayCount);
  const relayGames = relayTotals.filter((count) => count > 0).length;
  const suicidesByLevel = Object.fromEntries(
    Object.entries(byLevel).map(([level, stat]) => [
      level,
      `${stat.suicides}/${stat.decisions}`
      + ` (${(stat.suicides / Math.max(1, stat.decisions) * 100).toFixed(2)}%)`,
    ]),
  );

  const summary = {
    games: total,
    matchup: `${options.p0} vs ${options.p1}${options.swap ? " (swap)" : ""}`,
    rules: `ringout=${options.ringout} control=${options.control}`
      + `${options.anchor ? " anchor" : ""}${options.chain ? " chain" : ""}`,
    endReason: Object.fromEntries(
      Object.entries(reasons).map(([key, count]) =>
        [key, `${count} (${(count / total * 100).toFixed(1)}%)`]),
    ),
    turnMin: Math.min(...turnValues),
    turnMax: Math.max(...turnValues),
    turnMean: (turnValues.reduce((sum, value) => sum + value, 0) / total)
      .toFixed(1),
    turnStddev: stddev(turnValues).toFixed(2),
    topOpeningShare: `${(topOpening[1] / total * 100).toFixed(1)}%`
      + ` [${topOpening[0]}]`,
    distinctOpenings: Object.keys(openings).length,
    winsByLevel: levelWins,
    suicideGameRate: `${suicideGames}/${total}`
      + ` (${(suicideGames / total * 100).toFixed(1)}%)`,
    // 기준 지표는 '진 쪽이 둔 자살 수'다. 전체 기준은 승리를 위한 희생까지
    // 함께 세어, 3수를 읽는 어려움에서 거짓 양성이 난다(코어를 잠시 내주고
    // 이기는 수순). 자세한 것은 measurements/README.md 참고.
    suicideMoveRate: `${totalSuicides}/${totalDecisions}`
      + ` (${(totalSuicides / Math.max(1, totalDecisions) * 100).toFixed(2)}%)`,
    suicidesByLevel,
    suicideKinds: kindTotals,
    loserSuicideRate: `${loserSuicides}/${loserDecisions}`
      + ` (${(loserSuicides / Math.max(1, loserDecisions) * 100).toFixed(2)}%)`,
    // 연쇄 재활성화가 실제로 얼마나 발생하는가. 외부 평가가 사람 대전 8판에서
    // RELAY를 한 번도 못 봤다고 해서 노출 빈도를 계측한다.
    relayPerGame: (relayTotals.reduce((sum, n) => sum + n, 0) / total)
      .toFixed(2),
    relayGameShare: `${relayGames}/${total}`
      + ` (${(relayGames / total * 100).toFixed(1)}%)`,
    relayMax: Math.max(...relayTotals),
    // 외부 평가 지적: 결판율 하나로는 사람 체감을 설명하지 못한다.
    // 승률·무승부율·조기 패배율 셋을 함께 본다.
    drawRate: `${games.filter((game) => game.draw).length}/${total}`
      + ` (${(games.filter((game) => game.draw).length / total * 100)
        .toFixed(1)}%)`,
    earlyLossRate: (() => {
      const early = games.filter((game) =>
        !game.draw && game.turns <= 7).length;
      return `${early}/${total} (${(early / total * 100).toFixed(1)}%)`;
    })(),
    // '7턴 이하'만 보면 11~13턴 코어 패배가 지표 밖으로 빠진다는 지적.
    // 초보자에게는 11턴도 충분히 빠르다.
    coreLossBy13: (() => {
      const early = games.filter((game) =>
        !game.draw && game.reason === "control" && game.turns <= 13).length;
      return `${early}/${total} (${(early / total * 100).toFixed(1)}%)`;
    })(),
    // 무승부가 줄었다면 그 감소분이 어디로 갔는지 봐야 한다.
    endTurnBuckets: (() => {
      const bucket = { "≤7": 0, "8-13": 0, "14-19": 0, "20-26": 0, "27": 0 };
      for (const game of games) {
        const t = game.turns;
        if (t <= 7) bucket["≤7"]++;
        else if (t <= 13) bucket["8-13"]++;
        else if (t <= 19) bucket["14-19"]++;
        else if (t <= 26) bucket["20-26"]++;
        else bucket["27"]++;
      }
      return bucket;
    })(),
    firstCoreEntryTurnMedian: (() => {
      const turns = games.map((game) => game.turns).sort((a, b) => a - b);
      return turns.length ? turns[Math.floor(turns.length / 2)] : 0;
    })(),
  };

  if (!options.quiet) {
    console.log(JSON.stringify(summary, null, 2));
  }

  if (options.csv) {
    const header = "seed,swapped,p0,p1,winner,winnerLevel,draw,reason,turns,"
      + "ring0,ring1,suicide0,suicide1,decisions0,decisions1,flip0,flip1,opening";
    const rows = games.map((game) => [
      game.seed,
      game.swapped ? 1 : 0,
      game.levels[0],
      game.levels[1],
      game.winner ?? "",
      game.winnerLevel ?? "",
      game.draw ? 1 : 0,
      game.reason,
      game.turns,
      game.ringScore[0],
      game.ringScore[1],
      game.suicides[0],
      game.suicides[1],
      game.decisions[0],
      game.decisions[1],
      game.flipsUsed[0],
      game.flipsUsed[1],
      `"${game.opening}"`,
    ].join(","));
    writeFileSync(options.csv, [header, ...rows].join("\n") + "\n");
    if (!options.quiet) console.log(`CSV 저장: ${options.csv}`);
  }

  if (options.replay) {
    const payload = games.length === 1
      ? { ...games[0], board: N * N, coreIndex: TI }
      : games.map((game) => ({ seed: game.seed, log: game.log }));
    writeFileSync(options.replay, JSON.stringify(payload, null, 2));
    if (!options.quiet) console.log(`기보 저장: ${options.replay}`);
  }
}

await main();
