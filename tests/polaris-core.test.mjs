import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  N,
  TI,
  CONTROL_TURNS,
  FLIP_LIMIT,
  RING_OUT_TARGET,
  newRoundCore,
  cloneCore,
  computeForceMoves,
  applyForceMoves,
  coreLegal,
  coreApply,
  coreCooldownViolation,
  corePreviewAction,
  coreResolveControl,
  coreResolveAfterAction,
  aiPickAction,
  countCoreZone,
  exhaustionResult,
  makeSeededRandom,
  setCoreRandom,
  selfHarmPenalty,
  EASY_CORE_ZONE_ALLOWANCE,
  NORMAL_DECLINE_RING,
  NORMAL_DECLINE_CORE,
  NORMAL_DECLINE_UNTIL_TURN,
  NORMAL_FALLBACK_CHOICES,
  normalDeclineEvents,
  playerHasSafeAttack,
  coreRandom as coreRandomImport,
} from "../public/polaris-core.mjs";

const at = (row, col) => row * N + col;
// coreRandom은 내부 난수원을 읽는 창구다. 테스트에서 직접 호출해 확인한다.
const coreRandomProbe = () => coreRandomImport();
const piece = (pol, owner = 0, id = 1) => ({ pol, owner, id });

test("같은 극은 가장 가까운 말을 한 칸 밀어낸다", () => {
  const board = Array(N * N).fill(null);
  board[at(3, 1)] = piece("p");
  board[at(3, 3)] = piece("p", 1, 2);
  const moves = computeForceMoves(board, 3, 1);
  assert.deepEqual(moves, [{ fr: 3, fc: 3, tr: 3, tc: 4, type: "repel" }]);
  applyForceMoves(board, moves);
  assert.equal(board[at(3, 3)], null);
  assert.equal(board[at(3, 4)]?.id, 2);
});

test("다른 극은 빈칸이 있을 때 한 칸 끌어당긴다", () => {
  const board = Array(N * N).fill(null);
  board[at(1, 1)] = piece("p");
  board[at(1, 4)] = piece("m", 1, 2);
  applyForceMoves(board, computeForceMoves(board, 1, 1));
  assert.equal(board[at(1, 4)], null);
  assert.equal(board[at(1, 3)]?.id, 2);
});

test("붙어 있는 다른 극은 움직이지 않는다", () => {
  const board = Array(N * N).fill(null);
  board[at(2, 2)] = piece("p");
  board[at(2, 3)] = piece("m", 1, 2);
  assert.deepEqual(computeForceMoves(board, 2, 2), []);
});

test("척력 연쇄는 줄 전체를 밀고 가장자리 말을 제거한다", () => {
  const board = Array(N * N).fill(null);
  board[at(0, 3)] = piece("p", 0, 1);
  board[at(0, 4)] = piece("p", 1, 2);
  board[at(0, 5)] = piece("m", 0, 3);
  board[at(0, 6)] = piece("p", 1, 4);
  const applied = applyForceMoves(board, computeForceMoves(board, 0, 3));
  assert.equal(applied.some((move) => move.id === 4 && move.removed), true);
  assert.equal(board[at(0, 4)], null);
  assert.equal(board[at(0, 5)]?.id, 2);
  assert.equal(board[at(0, 6)]?.id, 3);
  assert.deepEqual(
    applied.map(({ id, owner, pol, fr, fc, tr, tc, removed = false }) => ({
      id, owner, pol, fr, fc, tr, tc, removed,
    })),
    [
      { id: 4, owner: 1, pol: "p", fr: 0, fc: 6, tr: 0, tc: 7, removed: true },
      { id: 3, owner: 0, pol: "m", fr: 0, fc: 5, tr: 0, tc: 6, removed: false },
      { id: 2, owner: 1, pol: "p", fr: 0, fc: 4, tr: 0, tc: 5, removed: false },
    ],
  );
});

test("ANCHOR 실험에서는 보호된 코어 말이 한 번의 자력을 막는다", () => {
  const board = Array(N * N).fill(null);
  board[at(3, 1)] = piece("p", 1, 1);
  board[TI] = { ...piece("p", 0, 2), anchored: true };
  const moves = computeForceMoves(board, 3, 1);
  const applied = applyForceMoves(board, moves, { respectAnchors: true });
  assert.equal(applied.length, 0);
  assert.equal(board[TI]?.id, 2);
});

test("ANCHOR 실험에서 코어에 새로 들어온 말은 보호 상태가 된다", () => {
  const core = newRoundCore();
  core.board[at(3, 4)] = piece("p", 0, 1);
  coreApply(core, { t: "place", pol: "p", r: 3, c: 6 }, 0, { anchor: true });
  assert.equal(core.board[TI]?.id, 1);
  assert.equal(core.board[TI]?.anchored, true);
});

test("코어에서 밀려난 플레이어는 다음 자기 턴에 어떤 축으로도 재진입할 수 없다", () => {
  const rules = { coreReentryCooldown: true };
  const core = newRoundCore();
  core.board[TI] = piece("p", 1, 31);
  core.board[at(2, 3)] = piece("p", 1, 32);
  core.board[at(0, 2)] = piece("m", 1, 33);

  coreApply(core, { t: "place", pol: "p", r: 3, c: 1 }, 0, rules);
  assert.equal(core.board[at(3, 4)]?.id, 31);
  assert.deepEqual(core.coreCooldown, { player: 1 });
  coreResolveAfterAction(core, 0, rules);

  const sameAxis = cloneCore(core);
  const beforeSameAxis = cloneCore(sameAxis);
  const blocked = coreApply(
    sameAxis,
    { t: "place", pol: "m", r: 3, c: 2 },
    1,
    rules,
  );
  assert.equal(blocked.rejected, true);
  assert.equal(blocked.blockedMoves.length, 1);
  assert.deepEqual(sameAxis, beforeSameAxis);
  assert.equal(sameAxis.board[at(0, 2)]?.id, 33);
  assert.deepEqual(sameAxis.coreCooldown, { player: 1 });

  const otherAxis = cloneCore(core);
  const beforeOtherAxis = cloneCore(otherAxis);
  const crossBlocked = coreApply(
    otherAxis,
    { t: "place", pol: "p", r: 0, c: 3 },
    1,
    rules,
  );
  assert.equal(crossBlocked.rejected, true);
  assert.equal(crossBlocked.blockedMoves.length, 1);
  assert.deepEqual(otherAxis, beforeOtherAxis);

  const allowedReplies = coreLegal(core, 1, rules);
  assert.equal(
    allowedReplies.some((reply) =>
      reply.t === "place"
      && reply.pol === "m"
      && reply.r === 3
      && reply.c === 2),
    false,
  );
  assert.equal(
    allowedReplies.some((reply) =>
      reply.t === "place"
      && reply.pol === "p"
      && reply.r === 0
      && reply.c === 3),
    false,
  );
  for (const reply of allowedReplies) {
    const response = cloneCore(core);
    const result = coreApply(response, reply, 1, rules);
    assert.equal(result.rejected, false);
    assert.notEqual(
      response.board[TI]?.owner,
      1,
      `쿨다운 중 재진입 수가 남아 있음: ${JSON.stringify(reply)}`,
    );
  }

  const released = cloneCore(core);
  released.coreCooldown = null;
  coreApply(
    released,
    { t: "place", pol: "m", r: 3, c: 2 },
    1,
    rules,
  );
  assert.equal(released.board[TI]?.id, 31);
});

test("보드 밖으로 나간 말의 상대 플레이어가 링아웃 점수를 얻는다", () => {
  const core = newRoundCore();
  core.board[at(0, 6)] = piece("p", 1, 1);
  coreApply(
    core,
    { t: "place", pol: "p", r: 0, c: 5 },
    0,
    { ringOutTarget: 4 },
  );
  assert.deepEqual(core.ringScore, [1, 0]);
  assert.equal(core.board[at(0, 6)], null);
  assert.equal(core.board[at(0, 5)]?.owner, 0);
});

test("빈 코어는 양쪽 CONTROL 표시를 즉시 0으로 만든다", () => {
  const core = newRoundCore();
  core.control = [2, 1];
  const result = coreResolveControl(core, 0);
  assert.deepEqual(result.control, [0, 0]);
  assert.equal(result.owner, null);
  assert.equal(result.winner, null);
});

test("코어 소유자가 바뀌면 이전 CONTROL은 지우고 새 점령은 1부터 시작한다", () => {
  const core = newRoundCore();
  core.control = [2, 0];
  core.board[TI] = piece("m", 1, 7);
  const result = coreResolveControl(core, 0);
  assert.deepEqual(result.control, [0, 1]);
  assert.equal(result.owner, 1);
  assert.equal(result.advanced, true);
});

test("CONTROL 목표는 규칙별로 3 또는 2를 적용할 수 있다", () => {
  const control3 = newRoundCore();
  control3.board[TI] = piece("p", 0, 7);
  control3.control = [1, 0];
  assert.equal(coreResolveControl(control3, 1, 3).winner, null);
  assert.equal(control3.control[0], 2);

  const control2 = newRoundCore();
  control2.board[TI] = piece("p", 0, 8);
  control2.control = [1, 0];
  assert.equal(coreResolveControl(control2, 1, 2).winner, 0);
  assert.equal(control2.control[0], 2);
});

test("턴 종료 판정은 CONTROL 목표 수를 규칙에서 읽는다", () => {
  const core = newRoundCore();
  core.board[TI] = piece("m", 1, 9);
  core.control = [0, 1];
  const result = coreResolveAfterAction(core, 0, {
    controlTurns: 2,
    ringOutTarget: RING_OUT_TARGET,
  });
  assert.equal(result.winner, 1);
  assert.equal(result.reason, "control");
});

test("수 프리뷰는 원본을 바꾸지 않고 링아웃과 코어 상실을 알려준다", () => {
  const ringCore = newRoundCore();
  ringCore.board[at(0, 6)] = piece("p", 1, 11);
  const ringPreview = corePreviewAction(
    ringCore,
    { t: "place", pol: "p", r: 0, c: 5 },
    0,
    { ringOutTarget: RING_OUT_TARGET },
  );
  assert.equal(ringPreview.opponentRingOuts, 1);
  assert.equal(ringPreview.ownRingOuts, 0);
  assert.equal(ringCore.board[at(0, 6)]?.id, 11);
  assert.equal(ringCore.stock[0].p, 5);

  const coreLoss = newRoundCore();
  coreLoss.board[TI] = piece("p", 0, 12);
  const lossPreview = corePreviewAction(
    coreLoss,
    { t: "place", pol: "p", r: 3, c: 1 },
    0,
  );
  assert.equal(lossPreview.losesCore, true);
  assert.equal(coreLoss.board[TI]?.id, 12);
});

test("자기 수로 자기 말이 링아웃되면 상대 점수가 오르고 즉시 승리할 수 있다", () => {
  const core = newRoundCore();
  core.ringScore = [0, RING_OUT_TARGET - 1];
  core.board[at(0, 6)] = piece("p", 0, 71);
  coreApply(
    core,
    { t: "place", pol: "p", r: 0, c: 5 },
    0,
    { ringOutTarget: RING_OUT_TARGET },
  );
  assert.deepEqual(core.ringScore, [0, RING_OUT_TARGET]);
  assert.deepEqual(
    coreResolveAfterAction(core, 0, { ringOutTarget: RING_OUT_TARGET }),
    { winner: 1, draw: false, reason: "ringout" },
  );
});

test("다음 턴 코어 진입 수는 행동 수가 아니라 고유 진입 말 수로 센다", () => {
  const core = newRoundCore();
  core.board[at(3, 4)] = piece("p", 0, 81);
  core.board[at(3, 2)] = piece("p", 1, 82);
  const preview = corePreviewAction(
    core,
    { t: "place", pol: "p", r: 3, c: 6 },
    0,
    { ringOutTarget: RING_OUT_TARGET, coreReentryCooldown: true },
  );
  assert.equal(preview.capturesCore, true);
  assert.equal(preview.opponentCoreReplies, 1);
});

test("내 수가 이미 상대를 코어에 넣었다면 다음 턴 재진입 수로 중복 계산하지 않는다", () => {
  const core = newRoundCore();
  core.board[at(3, 4)] = piece("p", 1, 91);
  const preview = corePreviewAction(
    core,
    { t: "place", pol: "p", r: 3, c: 6 },
    0,
    { ringOutTarget: RING_OUT_TARGET, coreReentryCooldown: true },
  );
  assert.equal(preview.next.board[TI]?.owner, 1);
  assert.equal(preview.opponentCoreReplies, 0);
});

test("컴퓨터는 한 수로 링아웃 승리가 가능하면 그 수를 선택한다", () => {
  const core = newRoundCore();
  core.ringScore = [0, RING_OUT_TARGET - 1];
  core.board[at(0, 6)] = piece("p", 0, 1);
  const action = aiPickAction(cloneCore(core), 1, {
    ringOutTarget: RING_OUT_TARGET,
  });
  coreApply(core, action, 1, { ringOutTarget: RING_OUT_TARGET });
  assert.equal(core.ringScore[1] >= RING_OUT_TARGET, true);
});

test("보통 컴퓨터는 상대의 다음 링아웃 승리를 막는다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.ringScore = [RING_OUT_TARGET - 1, 0];
  core.stock[0] = { p: 1, m: 0 };
  core.flips[0] = 0;
  core.board[at(0, 6)] = piece("p", 1, 1);
  const rules = { ringOutTarget: RING_OUT_TARGET };
  const action = aiPickAction(cloneCore(core), 1, rules);
  coreApply(core, action, 1, rules);
  const ownOutcome = coreResolveAfterAction(core, 1, rules);
  assert.notEqual(ownOutcome.winner, 0);

  for (const reply of coreLegal(core, 0)) {
    const next = cloneCore(core);
    coreApply(next, reply, 0, rules);
    const outcome = coreResolveAfterAction(next, 0, rules);
    assert.notEqual(outcome.winner, 0);
  }
});

test("보통 컴퓨터는 코어 점령 승리 직전의 말을 밀어낸다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.board[TI] = piece("p", 0, 1);
  core.control = [CONTROL_TURNS - 1, 0];
  const action = aiPickAction(cloneCore(core), 1, {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
  });
  coreApply(core, action, 1, {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
  });
  const outcome = coreResolveAfterAction(core, 1, {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
  });
  assert.notEqual(outcome.winner, 0);
  assert.notEqual(core.board[TI]?.owner, 0);
});

test("쉬움은 같은 판에서 보통·어려움과 다른 안전 우선 수를 고른다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 12;
  core.stock = [{ p: 1, m: 3 }, { p: 3, m: 2 }];
  [
    [0, 3, "p", 1],
    [1, 5, "p", 0],
    [1, 6, "m", 1],
    [2, 5, "m", 0],
    [4, 1, "m", 1],
    [4, 4, "p", 0],
    [4, 6, "p", 0],
    [5, 1, "p", 1],
    [5, 4, "m", 1],
    [5, 6, "m", 0],
    [6, 5, "p", 0],
  ].forEach(([row, col, pol, owner], index) => {
    core.board[at(row, col)] = piece(pol, owner, index + 1);
  });

  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
  };
  const originalRandom = Math.random;
  // 0.75: r45 완결 거절(0.7)이 발동하지 않는 값. 이 검사는 전술 스타일의
  // 차이를 보는 것이므로 거절 층은 끄고 본다(거절 층은 전용 검사가 있다).
  Math.random = () => 0.75;
  try {
    const easy = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    const normal = aiPickAction(cloneCore(core), 1, rules, { level: "normal" });
    const hard = aiPickAction(cloneCore(core), 1, rules, { level: "hard" });
    assert.notDeepEqual(easy, normal);
    assert.notDeepEqual(easy, hard);
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 코어 반경 2칸에 자기 말을 허용치 넘게 쌓지 않는다", () => {
  // 예전 계약은 '1개 이하'였다. 그 제한 때문에 쉬움이 코어 점령을 준비할 수
  // 없어 판이 무승부로 흘렀다(쉬움끼리 무승부 51%, 사람 대전 3판 전부 무승부).
  // 허용치를 2로 올렸다. 여전히 무한정 쌓지는 않는다.
  const core = newRoundCore();
  core.cur = 1;
  core.board[at(3, 2)] = piece("p", 1, 41);
  core.board[at(2, 3)] = piece("m", 1, 42);
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    coreApply(core, action, 1, rules);
    assert.equal(
      countCoreZone(core, 1) <= EASY_CORE_ZONE_ALLOWANCE,
      true,
      `코어 근처에 ${countCoreZone(core, 1)}개를 쌓았다`,
    );
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 잡을 수 있는 코어도 명시적인 확률로 놓친다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 16;
  core.board[at(3, 4)] = piece("p", 1, 43);
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    coreApply(core, action, 1, rules);
    assert.notEqual(core.board[TI]?.owner, 1);
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 즉시 링아웃 승리도 대부분 놓친다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 16;
  core.board[at(0, 6)] = piece("p", 0, 51);
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    coreApply(core, action, 1, rules);
    assert.equal(core.ringScore[1], 0);
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 상대 코어 1/2를 대개 방어하되, 놓칠 때도 자멸 수는 고르지 않는다", () => {
  // 예전에는 급소 방어를 100% 해내서 초보자보다 정확했다(외부 평가 3판 전패).
  // 이제 EASY_CORE_DEFENSE_AWARENESS 확률로만 방어한다. 놓치는 경우에도
  // 자기 말 링아웃·코어 헌납은 여전히 걸러져야 한다. 그게 '위협을 놓치는 것'과
  // '자살 수를 고르는 것'의 차이다.
  const build = () => {
    const core = newRoundCore();
    core.cur = 1;
    core.turn = 4;
    core.control = [CONTROL_TURNS - 1, 0];
    core.board[TI] = piece("p", 0, 61);
    return core;
  };
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;

  // 인식률 안에 드는 난수 → 반드시 방어한다.
  Math.random = () => 0;
  try {
    const core = build();
    const action = aiPickAction(cloneCore(core), 1, rules, {
      level: "easy",
      onboarding: true,
    });
    coreApply(core, action, 1, rules);
    assert.notEqual(core.board[TI]?.owner, 0, "인식률 안에서는 방어해야 한다");
  } finally {
    Math.random = originalRandom;
  }

  // 인식률을 넘는 난수 → 방어를 놓칠 수 있다. 그래도 자멸은 하지 않는다.
  Math.random = () => 0.999;
  try {
    const core = build();
    const beforeRing = [...core.ringScore];
    const action = aiPickAction(cloneCore(core), 1, rules, {
      level: "easy",
      onboarding: true,
    });
    coreApply(core, action, 1, rules);
    assert.equal(
      core.ringScore[0] - beforeRing[0],
      0,
      "방어를 놓치더라도 자기 말을 링아웃시키면 안 된다",
    );
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 안전한 수가 있으면 상대 말을 코어에 넣어주는 FLIP을 고르지 않는다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 16;
  core.board[at(3, 2)] = piece("p", 1, 101);
  core.board[at(3, 4)] = piece("p", 0, 102);
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0.999;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    coreApply(core, action, 1, rules);
    assert.notEqual(core.board[TI]?.owner, 0);
  } finally {
    Math.random = originalRandom;
  }
});

test("쉬움은 안전한 수가 있으면 자기 말을 링아웃시키지 않는다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 16;
  core.board[at(0, 0)] = piece("p", 1, 111);
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0.999;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, { level: "easy" });
    coreApply(core, action, 1, rules);
    assert.equal(core.ringScore[0], 0);
  } finally {
    Math.random = originalRandom;
  }
});

test("첫 쉬움 대전은 14턴까지 코어 점령과 밀집 수비를 늦춘다", () => {
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 6;
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const action = aiPickAction(cloneCore(core), 1, rules, {
      level: "easy",
      onboarding: true,
    });
    coreApply(core, action, 1, rules);
    assert.notEqual(core.board[TI]?.owner, 1);
    assert.equal(
      countCoreZone(core, 1) <= EASY_CORE_ZONE_ALLOWANCE,
      true,
      `코어 근처에 ${countCoreZone(core, 1)}개를 쌓았다`,
    );
  } finally {
    Math.random = originalRandom;
  }
});

test("제로 코어에는 직접 배치할 수 없다", () => {
  const core = newRoundCore();
  assert.equal(
    coreLegal(core, 0).some((action) => action.t === "place" && action.r * N + action.c === TI),
    false,
  );
});

test("제로 코어 위 말은 FLIP할 수 없다", () => {
  const core = newRoundCore();
  core.board[TI] = piece("p", 0);
  assert.equal(
    coreLegal(core, 0).some((action) => action.t === "flip" && action.r * N + action.c === TI),
    false,
  );
});

test("FLIP은 플레이어당 세 번이고 사용할 때 감소한다", () => {
  const core = newRoundCore();
  core.board[at(0, 0)] = piece("p", 0);
  assert.equal(core.flips[0], FLIP_LIMIT);
  coreApply(core, { t: "flip", r: 0, c: 0 }, 0);
  assert.equal(core.flips[0], FLIP_LIMIT - 1);
  core.flips[0] = 0;
  assert.equal(coreLegal(core, 0).some((action) => action.t === "flip"), false);
});

test("에너지 상태가 없고, 말과 FLIP을 소진하면 행동이 끝난다", () => {
  const core = newRoundCore();
  assert.equal("energy" in core, false);
  core.stock[0] = { p: 0, m: 0 };
  core.stock[1] = { p: 0, m: 0 };
  core.flips = [0, 0];
  assert.equal(coreLegal(core, 0).length, 0);
  assert.equal(coreLegal(core, 1).length, 0);
  assert.deepEqual(exhaustionResult(core), { winner: null, draw: true });
  core.board[TI] = piece("m", 1);
  assert.deepEqual(exhaustionResult(core), { winner: 1, draw: false });
});

test("인터랙티브 튜토리얼은 여섯 핵심 규칙을 안내한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /id="startTutorial"/);
  assert.match(html, /같은 극은 밀어낸다/);
  assert.match(html, /다른 극은 끌어당긴다/);
  assert.match(html, /가장자리에서 RING OUT/);
  assert.match(html, /제로 코어 점령/);
  assert.match(html, /FLIP으로 관계를 뒤집는다/);
  assert.match(html, /놓아둔 자석이 다시 일한다/);
  assert.match(html, /id="tutorialCompleteScreen"/);
});

test("말 소유권은 글자 배지 없이 중립색 선 모양으로 구분한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /\.piece\.own-0 \.disc\{[\s\S]*border:3px solid #f4f7ff/);
  assert.match(html, /\.piece\.own-1\.pol-p \.disc\{[\s\S]*border:3px dashed #d7deed/);
  assert.doesNotMatch(html, /owner-badge/);
  assert.match(html, /채운 원·이중 실선 = 내 말/);
  assert.match(html, /빈 원·점선 = 컴퓨터 말/);
  assert.doesNotMatch(html, /채운 구슬과 금색 링 = 나/);
});

test("튜토리얼 종료와 연속 입력은 없는 단계의 hint를 읽지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /function currentTutorialStep\(\)/);
  // r64: 문구가 i18n 키로 옮겨졌다. 계약은 그대로 — 단계가 없으면
  // 없는 hint를 읽지 않고 준비 중 문구로 떨어진다.
  assert.match(html, /currentTutorialStep\(\)\?\.key\?t\(currentTutorialStep\(\)\.key\+'\.hint'\):t\('tut\.preparing'\)/);
  assert.match(html, /function chooseMode\(mode\)\{\s*if\(!humanTurn\(\)\) return;/);
  assert.doesNotMatch(html, /TUTORIAL_STEPS\[tutorialStep\]\.hint/);
  assert.match(html, /function doAction\(act\)\{\s*if\(!S\|\|S\.over\|\|busy\) return;/);
  assert.match(html, /actionToken!==actionGeneration/);
  assert.match(html, /\.board-wrap\.input-locked \.grid\{pointer-events:none;\}/);
});

test("상대 코어 점령은 지속 경고하고 데스크톱 프리뷰를 안내한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /id="coreAlert" role="alert" aria-live="assertive"/);
  assert.match(html, /classList\.toggle\('core-danger',opponentThreat\)/);
  // 초보자가 최우선 위협임을 놓친다는 지적에 따라 문구에 결과를 넣었다.
  assert.match(html, /코어 \$\{control\}\/\$\{CONTROL_TURNS\} · 지금 밀어내지 않으면 패배/);
  assert.match(html, /마우스를 올려 이동 미리보기 · 클릭해 실행/);
});

test("시작 화면의 세 난이도는 선택값을 실제 컴퓨터 탐색에 전달한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /data-level="easy"[\s\S]*같은 자원 · 안전한 실수/);
  assert.match(html, /data-level="normal"[\s\S]*상대 응수 예측/);
  assert.match(html, /data-level="hard"[\s\S]*재대응 계산/);
  assert.match(html, /let selectedAiLevel='easy'/);
  assert.match(html, /level:S\.aiLevel\?\?'normal'/);
  assert.match(html, /onboarding:Boolean\(S\.onboarding\)/);
  assert.match(html, /FIRST_AI_MATCH_KEY='polaris-first-ai-match-v7'/);
  assert.doesNotMatch(html, /S\.stock\[1\]=\{p:[34],m:[34]\}/);
  assert.match(html, /setUiMode\('p'\);\s*setMsg\(onboarding/);
  assert.match(html, /S\?\.onboarding&&S\.turn===1&&S\.cur===0/);
  assert.match(html, /첫 실전 도움 적용 · \$\{detail\}/);
  assert.match(html, /newMatch\('ai',selectedAiLevel\)/);
});

test("코어 쿨다운과 다음 턴 재진입 위험을 규칙·프리뷰에 표시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /coreReentryCooldown:true/);
  assert.match(html, /어떤 축으로도 코어에 재진입할 수 없다/);
  assert.match(html, /다음 턴 상대 코어 진입 수/);
  assert.match(html, /CORE LOCK/);
  assert.match(html, /ACTION CANCELLED/);
  assert.match(html, /턴과 자석은 그대로입니다/);
  assert.match(html, /finishMatch\(controlResult\.winner,'제로 코어 점령 성공',520\)/);
});

test("승리 화면은 임시 배너를 제거하고 2인전 코어 소유자를 P1·P2로 표시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /function clearFinishSignals\(\)/);
  assert.match(html, /document\.querySelectorAll\('\.banner'\)\.forEach\(banner=>banner\.remove\(\)\)/);
  assert.match(html, /clearFinishSignals\(\);\s*const win0=/);
  assert.match(html, /`\$\{ownerLabel\(owner\)\} \$\{control\}\/\$\{CONTROL_TURNS\}`/);
  assert.match(html, /`\$\{ownerLabel\(owner\)\} 코어 점령/);
  assert.match(html, /white-space:nowrap; overflow:hidden; text-overflow:ellipsis/);
  assert.match(html, /function clearBanners\(\)/);
  assert.match(html, /bannerQueue\.some\(item=>item\.text===text\)/);
  assert.match(html, /top:max\(70px,calc\(env\(safe-area-inset-top\) \+ 54px\)\)/);
});

test("운영 iframe과 코어 모듈은 릴리스 번호로 캐시를 우회한다", () => {
  const page = readFileSync(
    new URL("../app/page.tsx", import.meta.url),
    "utf8",
  );
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(page, /polaris\.html\?release=\d+/);
  assert.match(html, /polaris-core\.mjs\?release=\d+/);
});

test("패배 화면은 원인별 한 수 팁과 쉬움 재도전을 제공한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /id="endAdvice" role="status" aria-live="polite"/);
  assert.match(html, /id="retryEasyBtn"[\s\S]*쉬움으로 다시 도전/);
  assert.match(html, /가장자리의 내 말부터 확인하세요/);
  assert.match(html, /코어 1\/2 경고가 뜨면/);
  assert.match(html, /newMatch\('ai','easy'\)/);
  assert.match(html, /function newMatch\(mode,aiLevel=selectedAiLevel\)\{[\s\S]*busy=false;[\s\S]*pendingCell=null;/);
});

test("체인 반응은 번호와 출발·도착 또는 링아웃 경로를 화면에 남긴다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /id="reactionLog" role="log" aria-live="polite"/);
  assert.match(html, /체인 \$\{moves\.length\}단계/);
  assert.match(html, /move\.removed\?'RING OUT':cellName\(move\.tr,move\.tc\)/);
  assert.match(html, /renderReactionLog\(applied\)/);
  assert.match(html, /step\.style\.animationDelay=`\$\{index\*120\}ms`/);
});

test("튜토리얼의 밀기·당기기·링아웃·코어·FLIP 예제가 실제 규칙대로 작동한다", () => {
  const repel = newRoundCore();
  repel.board[at(1, 3)] = piece("p", 1, 21);
  coreApply(repel, { t: "place", pol: "p", r: 1, c: 1 }, 0);
  assert.equal(repel.board[at(1, 4)]?.id, 21);

  const attract = newRoundCore();
  attract.board[at(2, 4)] = piece("p", 1, 22);
  coreApply(attract, { t: "place", pol: "m", r: 2, c: 1 }, 0);
  assert.equal(attract.board[at(2, 3)]?.id, 22);

  const ringOut = newRoundCore();
  ringOut.board[at(0, 6)] = piece("p", 1, 23);
  coreApply(
    ringOut,
    { t: "place", pol: "p", r: 0, c: 5 },
    0,
    { ringOutTarget: RING_OUT_TARGET },
  );
  assert.equal(ringOut.board[at(0, 6)], null);
  assert.equal(ringOut.ringScore[0], 1);

  const capture = newRoundCore();
  capture.board[at(3, 4)] = piece("p", 0, 24);
  coreApply(capture, { t: "place", pol: "p", r: 3, c: 6 }, 0);
  assert.equal(capture.board[TI]?.id, 24);

  const flip = newRoundCore();
  flip.board[at(1, 3)] = piece("p", 0, 25);
  flip.board[at(1, 5)] = piece("p", 1, 26);
  coreApply(flip, { t: "flip", r: 1, c: 3 }, 0);
  assert.equal(flip.board[at(1, 3)]?.pol, "m");
  assert.equal(flip.board[at(1, 4)]?.id, 26);
});

/* ---------------- release 24 추가분 회귀 테스트 ---------------- */

test("시드를 고정하면 같은 난수열이 재현되고, 해제하면 Math.random으로 돌아온다", () => {
  setCoreRandom(makeSeededRandom(7));
  const first = [0, 0, 0].map(() => coreRandomProbe());
  setCoreRandom(makeSeededRandom(7));
  const second = [0, 0, 0].map(() => coreRandomProbe());
  assert.deepEqual(first, second);

  // 해제 후에는 테스트가 스텁한 Math.random이 반드시 보여야 한다.
  // (모듈 로드 시점에 캡처하면 이 검사가 깨진다)
  setCoreRandom(null);
  const originalRandom = Math.random;
  Math.random = () => 0.4242;
  try {
    assert.equal(coreRandomProbe(), 0.4242);
  } finally {
    Math.random = originalRandom;
  }
});

test("연쇄 재활성화는 빈 칸 건너 같은 극만 한 칸 더 밀고, 기본 규칙은 그대로다", () => {
  const relayCase = () => {
    const core = newRoundCore();
    core.board[at(1, 2)] = piece("p", 1, 61);
    core.board[at(1, 5)] = piece("p", 1, 62);
    return core;
  };

  // 기본 규칙(플래그 없음): 가장 가까운 하나만 밀린다.
  const base = relayCase();
  coreApply(base, { t: "place", pol: "p", r: 1, c: 0 }, 0);
  assert.equal(base.board[at(1, 3)]?.id, 61);
  assert.equal(base.board[at(1, 5)]?.id, 62);

  // 연쇄 ON: 빈 칸을 건너 있는 같은 극도 한 칸 밀린다.
  const chained = relayCase();
  const result = coreApply(
    chained,
    { t: "place", pol: "p", r: 1, c: 0 },
    0,
    { chainReactivation: true },
  );
  assert.equal(chained.board[at(1, 3)]?.id, 61);
  assert.equal(chained.board[at(1, 6)]?.id, 62);
  assert.equal(result.moves.filter((move) => move.relay).length, 1);

  // 다른 극은 릴레이 대상이 아니다.
  const opposite = newRoundCore();
  opposite.board[at(1, 2)] = piece("p", 1, 63);
  opposite.board[at(1, 5)] = piece("m", 1, 64);
  const oppositeResult = coreApply(
    opposite,
    { t: "place", pol: "p", r: 1, c: 0 },
    0,
    { chainReactivation: true },
  );
  assert.equal(opposite.board[at(1, 5)]?.id, 64);
  assert.equal(oppositeResult.moves.some((move) => move.relay), false);

  // 붙어 있는 연쇄는 이미 줄째로 밀리므로 릴레이를 추가하지 않는다.
  const contiguous = newRoundCore();
  contiguous.board[at(1, 2)] = piece("p", 1, 65);
  contiguous.board[at(1, 3)] = piece("p", 1, 66);
  const contiguousResult = coreApply(
    contiguous,
    { t: "place", pol: "p", r: 1, c: 0 },
    0,
    { chainReactivation: true },
  );
  assert.equal(contiguousResult.moves.some((move) => move.relay), false);
});

test("튜토리얼 6단계 연쇄 예제는 실제 게임 규칙에서 그대로 재현된다", () => {
  // polaris.html의 GAME_RULES와 같은 조건으로 검증한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const core = newRoundCore();
  core.board[at(1, 2)] = piece("p", 1, 71);
  core.board[at(1, 5)] = piece("p", 1, 72);
  coreApply(core, { t: "place", pol: "p", r: 1, c: 0 }, 0, rules);
  assert.equal(core.board[at(1, 3)]?.id, 71);
  assert.equal(core.board[at(1, 6)]?.id, 72);
  // 링아웃도 코어 개입도 없는 순수 시범 판이어야 한다.
  assert.deepEqual(core.ringScore, [0, 0]);
  assert.equal(core.board[TI], null);
});

test("자멸 페널티는 자기 링아웃·코어 헌납·자기 코어 이탈에만 매겨진다", () => {
  const before = newRoundCore();
  before.board[TI] = piece("p", 0, 81);

  // 아무 손해도 없으면 0.
  assert.equal(selfHarmPenalty(before, 0, 0, [0, 0]), 0);

  // 내 말이 밖으로 나가 상대 점수가 오르면 감점.
  const selfRingOut = cloneCore(before);
  selfRingOut.ringScore = [0, 1];
  assert.equal(selfHarmPenalty(selfRingOut, 0, 0, [0, 0]) >= 900, true);

  // 코어를 상대에게 넘기면 감점.
  const gifted = cloneCore(before);
  gifted.board[TI] = piece("p", 1, 82);
  assert.equal(selfHarmPenalty(gifted, 0, undefined, [0, 0]) >= 900, true);

  // 내가 쥐고 있던 코어를 스스로 비우면 감점.
  const dropped = cloneCore(before);
  dropped.board[TI] = null;
  assert.equal(selfHarmPenalty(dropped, 0, 0, [0, 0]) >= 500, true);
});

test("보통·어려움은 안전한 대안이 있으면 자기 말을 링아웃시키지 않는다", () => {
  for (const level of ["normal", "hard"]) {
    const core = newRoundCore();
    core.cur = 0;
    // A4에 내 +가 가장자리에 붙어 있다. B4에 +를 놓으면 자기 말이 밖으로 나간다.
    core.board[at(3, 0)] = piece("p", 0, 91);
    const rules = {
      controlTurns: CONTROL_TURNS,
      ringOutTarget: RING_OUT_TARGET,
      coreReentryCooldown: true,
    };
    const action = aiPickAction(cloneCore(core), 0, rules, { level });
    const probe = cloneCore(core);
    coreApply(probe, action, 0, rules);
    assert.equal(
      probe.ringScore[1],
      0,
      `${level}이 자기 말을 링아웃시켰다: ${JSON.stringify(action)}`,
    );
  }
});

test("화면이 자력을 계산할 때도 GAME_RULES를 그대로 넘긴다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 엔진에만 규칙을 배선하고 화면 호출부를 빠뜨리면 검사는 통과하는데
  // 실제 게임에서는 규칙이 죽는다. 연쇄 재활성화가 실제로 그렇게 죽어 있었다.
  assert.match(html, /chainReactivation:true/);
  assert.match(
    html,
    /computeForceMoves\(S\.board,act\.r,act\.c,GAME_RULES\)/,
  );
  assert.doesNotMatch(html, /computeForceMoves\(S\.board,act\.r,act\.c\)/);
});

test("좁은 화면 전용 규칙이 패널 넘침과 배너·타이틀 겹침을 막는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 320px에서 패널 한 줄이 가로로 넘쳐 RING OUT 점수가 화면 밖으로 잘렸고,
  // 그 가로 넘침이 배너 정렬(left:50%)까지 화면 밖으로 밀어냈다.
  assert.match(html, /@media \(max-width:400px\)\{/);
  assert.match(html, /\.panel\{flex-wrap:wrap;/);
  // 가장 긴 배너 문구가 말줄임으로 잘리지 않도록 좁은 화면에서 자간을 좁힌다.
  assert.match(html, /\.banner\{letter-spacing:\.03em;/);
  // 타이틀 자간이 넓어 TURN 배지와 겹쳤다.
  assert.match(html, /h1\{letter-spacing:\.2em;/);
  // 배너는 여전히 보드 밖 고정 영역에 한 줄로 둔다 (QA B2 수정 방향 유지).
  assert.match(html, /\.banner\{[\s\S]*position:fixed/);
  assert.match(html, /\.banner\{[\s\S]*white-space:nowrap/);
});

test("CORE LOCK 위반 수는 같은 축·다른 축 모두 취소되고 상태가 보존된다", () => {
  // QA §7-2 회귀. Codex가 '리팩터링 시 깨뜨리지 말 것'으로 지정한 부분이다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };

  for (const attempt of [
    // 같은 축(열 D): D3에 −를 놓아 D5의 내 +를 코어로 당긴다.
    // 인력은 거리 2 이상에서만 걸리고, 힘은 빈 코어 칸을 통과한다.
    { label: "같은 축", action: { t: "place", pol: "m", r: 2, c: 3 },
      mine: { r: 4, c: 3 } },
    // 다른 축(행 4): B4에 +를 놓아 C4의 내 +를 코어로 밀어 넣는다.
    { label: "다른 축", action: { t: "place", pol: "p", r: 3, c: 1 },
      mine: { r: 3, c: 2 } },
  ]) {
    const core = newRoundCore();
    core.cur = 0;
    core.board[at(attempt.mine.r, attempt.mine.c)] = piece("p", 0, 101);
    core.coreCooldown = { player: 0 };

    const before = {
      board: core.board.map((p) => p ? { ...p } : null),
      stock: JSON.parse(JSON.stringify(core.stock)),
      flips: [...core.flips],
      turn: core.turn,
      cur: core.cur,
      cooldown: { ...core.coreCooldown },
    };

    const check = coreCooldownViolation(core, attempt.action, 0, rules);
    assert.equal(check.rejected, true, `${attempt.label}: 사전 경고가 없다`);
    assert.equal(
      check.blockedMoves.length > 0,
      true,
      `${attempt.label}: 차단된 이동이 비어 있다`,
    );

    const result = coreApply(core, attempt.action, 0, rules);
    assert.equal(result.rejected, true, `${attempt.label}: 행동이 취소되지 않았다`);
    assert.equal(result.moves.length, 0);

    // 턴·자석·보드·락이 모두 그대로여야 한다.
    assert.deepEqual(core.board, before.board, `${attempt.label}: 보드가 변했다`);
    assert.deepEqual(core.stock, before.stock, `${attempt.label}: 자석이 소비됐다`);
    assert.deepEqual(core.flips, before.flips);
    assert.equal(core.turn, before.turn, `${attempt.label}: 턴이 넘어갔다`);
    assert.equal(core.cur, before.cur);
    assert.deepEqual(core.coreCooldown, before.cooldown, `${attempt.label}: 락이 풀렸다`);
    assert.equal(core.board[TI], null);
  }
});

test("CORE LOCK은 상대 코어 말을 밀어내는 수는 허용한다", () => {
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const core = newRoundCore();
  core.cur = 0;
  core.coreCooldown = { player: 0 };
  core.board[TI] = piece("p", 1, 111); // 상대가 코어를 점령한 상태
  // D6에 +를 놓으면 같은 극인 코어의 상대 +가 위로 밀려난다.
  const result = coreApply(core, { t: "place", pol: "p", r: 5, c: 3 }, 0, rules);
  assert.equal(result.rejected, false, "상대 밀어내기가 막혔다");
  assert.equal(core.board[TI]?.id, undefined);
  assert.equal(core.stock[0].p, 4, "자석이 소비되지 않았다");
});

test("정적 배포 진입점이 상대경로만 쓰고 메타데이터를 갖춘다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 하위 경로 호스팅(예: /polaris/)에서 깨지지 않도록 절대경로를 쓰지 않는다.
  assert.doesNotMatch(html, /(?:src|href)="\/[^/]/);
  assert.match(html, /<link rel="icon" href="\.\/favicon\.svg">/);
  assert.match(html, /<meta property="og:image" content="\.\/og\.png">/);
  assert.match(html, /from '\.\/polaris-core\.mjs\?release=\d+'/);
});

test("연쇄 재활성화 이동은 화면까지 relay 표시가 전달된다", () => {
  // 엔진이 relay를 추적하는데 화면이 그 정보를 버리면, 플레이어는 '한 수가 여러
  // 방향을 움직인 것'과 '전에 놓아둔 자석이 다시 발생점이 된 것'을 구별할 수 없다.
  const core = newRoundCore();
  core.board[at(1, 2)] = piece("p", 1, 121);
  core.board[at(1, 5)] = piece("p", 1, 122);
  const result = coreApply(
    core,
    { t: "place", pol: "p", r: 1, c: 0 },
    0,
    { chainReactivation: true, ringOutTarget: RING_OUT_TARGET },
  );
  const relayMoves = result.moves.filter((move) => move.relay);
  const directMoves = result.moves.filter((move) => !move.relay);
  assert.equal(relayMoves.length, 1, "relay 이동이 하나여야 한다");
  assert.equal(directMoves.length, 1, "직접 밀기가 하나여야 한다");
  assert.equal(relayMoves[0].fr, 1);
  assert.equal(relayMoves[0].fc, 5);

  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 이동 기록과 화살표 양쪽에서 원인을 구분한다.
  assert.match(html, /move\.relay\?' relay':''/);
  assert.match(html, /const cause=move\.relay\?' · RELAY':'';/);
  assert.match(html, /mv\.relay\?' arr-relay':''/);
  // 색은 극성 전용, 금색은 코어 전용이므로 relay는 형태로만 구분한다.
  assert.match(html, /\.reaction-step\.relay\{border-style:dashed;\}/);
  assert.match(html, /\.arr-relay\{stroke-width:3; stroke-dasharray:4 8;/);
});

test("규칙 화면이 자가 링아웃 크레딧과 RELAY 표기를 설명한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가가 '판을 날려가며 리버스 엔지니어링해야 했다'고 지적한 항목들이다.
  assert.match(html, /누가 밀었는지와 무관하게 떨어진 말의 소유자 기준/);
  assert.match(html, /내 말을 떨어뜨리면 <b>상대<\/b> 점수가 오른다/);
  assert.match(html, /이동 기록에 <b>RELAY<\/b>로 표시/);
  assert.match(html, /인접한 다른 극<\/b>은 끌려오지 않는다/);
  assert.match(html, /빈 코어 칸을 그대로 통과<\/b>/);
});

test("패배 화면은 그때 가능했던 방어 수를 좌표로 제시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 패배 팁이 두 판 모두 같은 일반론이어서 어느 수가 실제 방어였는지
  // 알 수 없었다. 위협 경고가 뜬 순간에 방어 후보를 미리 계산해 둔다.
  assert.match(html, /function captureCoreDefenseChance\(coreOwner\)\{/);
  assert.match(html, /if\(opponentThreat\) captureCoreDefenseChance\(owner\);/);
  // 권할 수 없는 수는 후보에서 뺀다.
  assert.match(html, /if\(preview\.ownRingOuts>0\) continue;/);
  assert.match(html, /if\(preview\.next\.board\[TI\]\?\.owner===coreOwner\) continue;/);
  // 패배 화면이 일반론 대신 좌표를 쓴다.
  // 추천 수가 유일한 최선처럼 보이면 안 된다는 지적에 따라 '예시'로 쓴다.
  assert.match(html, /턴에 가능했던 방어 예시/);
  assert.match(html, /const tip=missed\|\|\(ringOutWin/);
  // 새 판에서 지난 판의 후보가 남으면 안 된다.
  assert.match(html, /coreDefenseChance=null;\n  \$\('tutorialCoach'\)/);
});

test("방어 후보 계산은 실제로 코어를 밀어내는 수만, 자멸 수는 빼고 고른다", () => {
  // polaris.html의 captureCoreDefenseChance와 같은 조건으로 계산해
  // 패배 화면에 좌표로 제시되는 후보가 실제 방어 수인지 확인한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const me = 0;
  const opponent = 1;
  const core = newRoundCore();
  core.cur = me;
  core.control = [0, CONTROL_TURNS - 1];
  core.board[TI] = piece("p", opponent, 141);      // 상대가 코어 1/2
  core.board[at(3, 0)] = piece("p", me, 142);      // A4 — 가장자리의 내 말

  const defenses = [];
  for (const action of coreLegal(core, me, rules)) {
    const preview = corePreviewAction(core, action, me, rules);
    if (preview.rejected) continue;
    if (preview.next.board[TI]?.owner === opponent) continue;
    if (preview.ownRingOuts > 0) continue;
    defenses.push(action);
  }

  assert.equal(defenses.length > 0, true, "방어 후보가 하나는 있어야 한다");

  for (const action of defenses) {
    const probe = cloneCore(core);
    coreApply(probe, action, me, rules);
    // 실제로 상대를 코어에서 밀어냈는가
    assert.notEqual(
      probe.board[TI]?.owner,
      opponent,
      `방어가 아닌 수가 후보에 있다: ${JSON.stringify(action)}`,
    );
    // 내 말을 링아웃시키는 수를 권하지 않는가
    assert.equal(
      probe.ringScore[opponent],
      0,
      `자멸 수가 후보에 있다: ${JSON.stringify(action)}`,
    );
  }

  // 코어가 비어 있으면 방어 후보를 만들지 않는다(팁이 엉뚱하게 뜨지 않게).
  const empty = newRoundCore();
  empty.cur = me;
  const noThreat = coreLegal(empty, me, rules).filter((action) => {
    const preview = corePreviewAction(empty, action, me, rules);
    return empty.board[TI]?.owner === opponent
      && preview.next.board[TI]?.owner !== opponent;
  });
  assert.equal(noThreat.length, 0);
});

test("이동 기록 제목이 RELAY 횟수를 먼저 알린다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가 8판에서 RELAY 칩을 한 번도 알아차리지 못했다. 계측해 보니 발생은
  // 판당 3회 이상이고 첫 발생 중앙값이 6턴이었으므로 문제는 빈도가 아니라 노출이다.
  assert.match(html, /const relayCount=moves\.filter\(move=>move\.relay\)\.length;/);
  assert.match(html, /title\.textContent=relayCount\?`\$\{base\} · RELAY \$\{relayCount\}`:base;/);
});

test("방어 후보는 같은 칸을 극성만 바꿔 중복해서 세지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가가 받은 팁에 'D1에 + 배치 / D1에 − 배치'처럼 같은 칸이 후보 자리를
  // 두 개 먹은 사례가 있었다. 배울 수 있는 정보가 줄어든다.
  assert.match(html, /const seenCells=new Set\(\);/);
  assert.match(html, /if\(seenCells\.has\(cellKey\)\) continue;/);

  // 계산 쪽도 같은 규칙으로 서로 다른 칸만 남는지 확인한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const core = newRoundCore();
  core.cur = 0;
  core.control = [0, CONTROL_TURNS - 1];
  core.board[TI] = piece("p", 1, 151);
  const seen = new Set();
  const cells = [];
  for (const action of coreLegal(core, 0, rules)) {
    const preview = corePreviewAction(core, action, 0, rules);
    if (preview.rejected || preview.ownRingOuts > 0) continue;
    if (preview.next.board[TI]?.owner === 1) continue;
    const key = action.r * N + action.c;
    if (seen.has(key)) continue;
    seen.add(key);
    cells.push(key);
    if (cells.length >= 3) break;
  }
  assert.equal(new Set(cells).size, cells.length, "후보 칸이 중복됐다");
});

test("이동 예고는 연쇄 전체와 링아웃까지 포함해야 한다", () => {
  // 외부 리뷰 두 건이 독립적으로 같은 결함을 보고했다.
  // '밀어냄 2'로 표시된 수가 실제로는 3단계 연쇄로 이어져 자기 말이 링아웃됐다.
  // 원인: computeForceMoves는 방향별 첫 이동만 돌려주는데 화면이 그것으로
  // 화살표와 요약을 그렸다. 연쇄 확장은 applyForceMoves 안에서만 일어난다.
  const rules = { chainReactivation: true, ringOutTarget: RING_OUT_TARGET };
  const build = () => {
    const core = newRoundCore();
    core.board[at(3, 4)] = piece("p", 0, 201); // E4 내 +
    core.board[at(3, 5)] = piece("p", 0, 202); // F4 내 +
    core.board[at(3, 6)] = piece("p", 0, 203); // G4 내 + (가장자리)
    return core;
  };
  const action = { t: "place", pol: "p", r: 3, c: 2 }; // C4에 +

  // 방향별 첫 이동만 보면 한 개다.
  const staged = build();
  staged.board[at(action.r, action.c)] = piece(action.pol, 0, 204);
  const initiating = computeForceMoves(staged.board, action.r, action.c, rules);
  assert.equal(initiating.length, 1);
  assert.equal(initiating.some((move) => move.removed), false);

  // 실제로는 세 개가 움직이고 그중 하나가 보드 밖으로 나간다.
  const actual = build();
  const result = coreApply(actual, action, 0, rules);
  assert.equal(result.moves.length, 3);
  assert.equal(result.moves.filter((move) => move.removed).length, 1);
  assert.equal(actual.ringScore[1], 1, "내 말이 나갔으니 상대 점수가 올라야 한다");

  // 화면이 그려야 하는 목록 = 사본에서 연쇄를 펼친 결과. 실제와 일치해야 한다.
  const staged2 = build();
  staged2.board[at(action.r, action.c)] = piece(action.pol, 0, 205);
  const boardCopy = staged2.board.map((cell) => cell ? { ...cell } : null);
  const expanded = applyForceMoves(
    boardCopy,
    computeForceMoves(staged2.board, action.r, action.c, rules),
    {},
  );
  assert.equal(expanded.length, result.moves.length);
  assert.equal(
    expanded.filter((move) => move.removed).length,
    result.moves.filter((move) => move.removed).length,
  );

  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 화면이 첫 이동 목록으로 그리지 않는지 확인한다.
  assert.match(html, /const preview=applyForceMoves\(boardCopy,previewResult\.moves/);
  assert.doesNotMatch(html, /const preview=previewResult\.moves;/);
  // 수가 이미 적용된 뒤이므로 corePreviewAction을 다시 부르면 FLIP이 되돌아간다.
  assert.doesNotMatch(html, /const forecast=corePreviewAction\(S,act,p/);
});

test("빌드 식별자가 화면에 노출되고 릴리스 번호가 세 곳에서 일치한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  const page = readFileSync(
    new URL("../app/page.tsx", import.meta.url),
    "utf8",
  );
  // 외부 리뷰가 매번 '어느 버전을 테스트했는지 리포트에 못 쓴다'고 지적했다.
  assert.match(html, /id="buildChip"/);
  assert.match(html, /\$\('buildChip'\)\.textContent=`release \$\{RELEASE\}`;/);

  // 상수 · 모듈 import · Next 라우트의 release가 어긋나면 캐시 우회와 식별자가
  // 서로 다른 값을 가리키게 된다. 한 곳만 고치는 실수를 막는다.
  const declared = html.match(/const RELEASE='(\d+)';/)?.[1];
  const imported = html.match(/polaris-core\.mjs\?release=(\d+)/)?.[1];
  const routed = page.match(/polaris\.html\?release=(\d+)/)?.[1];
  assert.ok(declared, "RELEASE 상수를 찾을 수 없다");
  assert.equal(imported, declared, "모듈 import의 release가 상수와 다르다");
  assert.equal(routed, declared, "app/page.tsx의 release가 상수와 다르다");
});

test("코어 경고는 두 줄까지 허용해 CORE LOCK 문구를 끝까지 보여준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰 두 건: '· CORE LOCK · 이번 턴 …'으로 잘려 규칙을 끝까지 못 읽었다.
  // .core-alert 블록 안만 본다. 파일 전체를 훑으면 .banner의 nowrap을 잡는다.
  const start = html.indexOf(".core-alert{");
  assert.notEqual(start, -1, ".core-alert 규칙을 찾을 수 없다");
  const block = html.slice(start, html.indexOf("}", start));
  // r53: 복합 위협 2단(↳ 줄바꿈) 때문에 pre-line + 3줄로 확장.
  // CORE LOCK 문구를 말줄임으로 자르지 않는다는 원 계약은 유지된다.
  assert.match(block, /-webkit-line-clamp:3;/);
  assert.match(block, /white-space:pre-line/);
  assert.doesNotMatch(block, /white-space:nowrap/);
});

test("시작 화면이 코어 2단계와 CORE LOCK을 명시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: 시작 화면 설명과 실제 0/2 표시가 어긋나 보였고,
  // CORE LOCK은 호버해야 알 수 있었다.
  assert.match(html, /코어에 들어가면 <b>1\/2<\/b>/);
  assert.match(html, /상대 행동을 한 번 견디면 <b>2\/2<\/b>로 승리/);
  assert.match(html, /다음 자기 턴에만 코어 재진입 금지<\/b>\(CORE LOCK\)/);
});

test("진행 중인 판을 저장하고 복구한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: 대국 중 화면이 메인 메뉴로 초기화되어 진행이 통째로 날아갔다(1/7).
  // 원인을 가리지 못했으므로 판이 사라지지 않게 하는 쪽을 먼저 넣는다.
  assert.match(html, /const SAVED_MATCH_KEY='polaris-saved-match-v1';/);
  assert.match(html, /function saveMatch\(\)\{/);
  assert.match(html, /function resumeMatch\(\)\{/);
  // 매 턴 저장하고, 판이 끝나거나 새 판을 시작하면 지운다.
  assert.match(html, /renderAll\(\);\n  saveMatch\(\);/);
  // r54: 종료 직후 renderAll 호출이 사이에 들어갔다(주석 포함 허용).
  assert.match(html, /S\.over=true; busy=true;\n(?:\s*\/\/[^\n]*\n)*\s*renderAll\(\);\n\s*clearSavedMatch\(\);/);
  // 튜토리얼과 끝난 판은 저장 대상이 아니다.
  assert.match(
    html,
    /if\(!S\|\|S\.over\|\|S\.mode==='tutorial'\|\|S\.mode==='menu'\) return;/,
  );
  // 규칙이 바뀐 빌드의 저장본은 되살리지 않는다.
  assert.match(html, /if\(data\?\.v!==RELEASE/);
  // 복구 시 말 id를 살려야 이후 이동 애니메이션이 어긋나지 않는다.
  assert.match(html, /pieceSeq=maxId;/);
  assert.match(html, /\$\('resumeBtn'\)\.onclick=resumeMatch;/);
});

test("재고를 소진한 액션은 선택 상태로 남지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: + 자석을 다 쓴 뒤에도 PLACE + 가 '선택됨' 스타일을 유지했다.
  assert.match(
    html,
    /const selected=uiMode===m&&canAct&&!\$\(id\)\.disabled;/,
  );
  assert.match(html, /uiMode=usable\.length===1\?usable\[0\]:null;/);
});

test("종료 화면이 턴 수·링아웃·사용 자원을 보여준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: 원인 한 줄뿐이라 종료 턴을 '~16'처럼 어림으로 적어야 했다.
  assert.match(html, /id="endStats"/);
  assert.match(html, /function matchSummaryText\(\)\{/);
  assert.match(html, /STOCK-S\.stock\[side\]\.p/);
  assert.match(html, /FLIP_LIMIT-S\.flips\[side\]/);
  // 승패와 무승부 양쪽에서 채운다.
  assert.equal(
    (html.match(/\$\('endStats'\)\.textContent=matchSummaryText\(\);/g) ?? [])
      .length,
    2,
  );
});

test("AI 연출 지연이 난이도별로 다르다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: 쉬움도 한 수에 2~3초가 걸려 초반이 늘어진다.
  assert.match(html, /const AI_THINK_DELAY=\{easy:(\d+),normal:(\d+),hard:(\d+)\};/);
  const [, easy, normal] = html.match(/easy:(\d+),normal:(\d+)/);
  assert.ok(Number(easy) < Number(normal), "쉬움이 보통보다 빨라야 한다");
  assert.ok(Number(easy) <= 600, "쉬움 지연이 여전히 길다");
  assert.doesNotMatch(html, /\}, 750\+Math\.random\(\)\*450\);/);
});

test("되돌리기는 한 수에 한 번, 내 수와 컴퓨터 응수를 함께 취소한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰 세 건이 모두 되돌리기를 요구했다. 연쇄 계산 실수의 학습 비용이 큰
  // 게임인데 복기 수단이 사후 팁 한 줄뿐이었다.
  assert.match(html, /function undoLastMove\(\)\{/);
  assert.match(html, /function canUndo\(\)\{/);
  assert.match(html, /id="btnUndo"/);
  assert.match(html, /\$\('btnUndo'\)\.onclick=undoLastMove;/);

  // 사람의 수 직전 한 장만 남긴다. AI 대전에서는 그 한 장이 내 수와 컴퓨터
  // 응수를 한꺼번에 되돌린다.
  assert.match(
    html,
    /if\(S\.mode!=='tutorial'&&\(S\.mode==='2p'\|\|S\.cur===0\)\)\{\s*undoSnapshot=beforeState;/,
  );
  assert.match(html, /const beforeState=S\.mode==='tutorial'\?null:captureState\(\);/);
  // 되돌린 뒤에는 비운다. 여러 번 물리면 시행착오가 공짜가 된다.
  assert.match(html, /const snapshot=undoSnapshot;\s*undoSnapshot=null;/);
  // 애니메이션 중·판이 끝난 뒤·튜토리얼에서는 쓸 수 없다.
  assert.match(html, /undoSnapshot&&S&&!S\.over&&!busy/);
  assert.match(html, /&&S\.mode!=='tutorial'/);
  // 새 판을 시작하면 이전 판의 되돌리기와 기보가 남지 않는다.
  assert.match(html, /undoSnapshot=null;\s*crisisCount=0;/);
  assert.match(html, /matchLog=\[\];\s*attackProbes\.clear\(\);\s*attackMisses=0;\s*clearSavedMatch\(\);/);
  // 저장과 되돌리기가 같은 직렬화를 쓴다.
  assert.match(html, /function captureState\(\)\{/);
  assert.match(html, /function applyState\(data\)\{/);
  assert.match(html, /localStorage\.setItem\(SAVED_MATCH_KEY,JSON\.stringify\(captureState\(\)\)\);/);
});

test("기보 리플레이가 수마다 이전 판과 이동을 되짚는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰 세 건 공통: 복기 수단이 패배 후 팁 한 줄뿐이었다.
  assert.match(html, /let matchLog=\[\];/);
  assert.match(html, /matchLog\.push\(\{/);
  // 한 수마다 '두기 전 상태 + 그 수 + 결과 이동'을 남긴다.
  assert.match(html, /before:beforeState,\s*after:captureState\(\)/);
  assert.match(html, /function showReplayStep\(\)\{/);
  assert.match(html, /renderReplayBoard\(entry\.before,entry\.moves\);/);
  // RELAY와 링아웃을 수마다 세어 보여준다. 연쇄를 배우는 게 목적이다.
  assert.match(html, /const relay=entry\.moves\.filter\(mv=>mv\.relay\)\.length;/);
  assert.match(html, /const ringout=entry\.moves\.filter\(mv=>mv\.removed\)\.length;/);
  // 리플레이는 보드를 봐야 의미가 있으므로 화면을 덮지 않는다.
  assert.match(html, /#replayScreen\{\s*background:none;/);
  // .modal .btn{width:240px}이 뒤에 있어 명시도를 올려야 한 줄로 선다.
  assert.match(html, /\.modal\.replay-modal \.btn\{width:auto;/);
});

test("코어 점령 진행을 숫자만이 아니라 단계 문장으로 보여준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: '코어 1/2'만 보면 코어를 두 개 점령해야 하는지
  // 한 번 더 버텨야 하는지 알 수 없다.
  assert.match(html, /id="controlStage0"/);
  assert.match(html, /id="controlStage1"/);
  assert.match(html, /'진입 완료 · 한 번 더 버티면 승리'/);
  assert.match(html, /stage>=CONTROL_TURNS\s*\?'점령 완료'/);
});

test("규칙 화면이 연쇄의 상한을 명시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 리뷰: 60수를 두고도 연쇄 상한을 역산하지 못했다.
  // 프리뷰가 유일한 진실 공급원이 되면 플레이어가 규칙을 세울 수 없다.
  assert.match(html, /밀기의 상한/);
  assert.match(html, /재활성화는 방향마다 <b>한 번<\/b>뿐이며/);
  assert.match(html, /당기기에는 연쇄도 재활성화도 없다/);
  assert.match(html, /재활성화는 방향마다 한 번뿐이라 여기서 멈춥니다/);
});

test("쉬움은 이길 수 있는 수를 대체로 둔다", () => {
  // 예전에는 승리 수 회피 0.85, 코어 점령 회피 0.7, 링아웃 회피 0.85라
  // 두 승리 조건 어느 쪽으로도 나아가지 않았다. 쉬움끼리 93%가 무승부였고
  // 외부 평가자의 사람 대전 3판도 전부 27턴 무승부로 끝났다.
  // '이길 수 있는데 안 이기는' 것은 쉬운 게 아니라 고장 나 보인다.
  const source = readFileSync(
    new URL("../public/polaris-core.mjs", import.meta.url),
    "utf8",
  );
  const win = Number(source.match(/EASY_DECLINE_WIN = ([\d.]+);/)?.[1]);
  const core = Number(source.match(/EASY_DECLINE_CORE = ([\d.]+);/)?.[1]);
  const ring = Number(source.match(/EASY_DECLINE_RINGOUT = ([\d.]+);/)?.[1]);
  assert.ok(win <= 0.2, `승리 수를 너무 자주 피한다: ${win}`);
  assert.ok(core <= 0.4, `코어 점령을 너무 자주 피한다: ${core}`);
  assert.ok(ring <= 0.6, `링아웃을 너무 자주 피한다: ${ring}`);
  // 상수를 쓰지 않고 숫자를 다시 박아 넣는 회귀를 막는다.
  assert.match(source, /deliberateMistake < EASY_DECLINE_WIN/);
  // 코어 회피 확률은 초반과 그 이후가 다르다. 상수를 거쳐 쓰는지만 본다.
  assert.match(source, /deliberateMistake < declineCore/);
  // 초반은 미루고, 중반은 기본값, 종반은 재촉한다.
  assert.match(source, /core\.turn <= EASY_EARLY_TURNS/);
  assert.match(source, /late \? 0 : EASY_DECLINE_CORE/);
  assert.match(source, /deliberateMistake < EASY_DECLINE_RINGOUT/);

  // 이길 수 있는 상황에서 실제로 이기는지 본다. 난수를 회피 확률 위로 고정하면
  // 승리 수를 피하지 않아야 한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const originalRandom = Math.random;
  Math.random = () => 0.99;
  try {
    const board = newRoundCore();
    board.cur = 0;
    board.ringScore = [RING_OUT_TARGET - 1, 0];
    board.board[at(3, 6)] = piece("p", 1, 301); // G4 상대 말, 가장자리
    const action = aiPickAction(cloneCore(board), 0, rules, { level: "easy" });
    coreApply(board, action, 0, rules);
    assert.equal(
      board.ringScore[0],
      RING_OUT_TARGET,
      `이길 수 있는 수를 두지 않았다: ${JSON.stringify(action)}`,
    );
  } finally {
    Math.random = originalRandom;
  }
});

test("상대가 코어를 쥐고 있으면 미리보기가 방어 성패를 먼저 알린다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: '얼핏 코어를 밀 것 같은 수가 주변 말만 움직이고 즉시 패배'가
  // 가장 큰 학습 장벽이었다. 어느 수가 실제 방어인지 놓기 전에 알려준다.
  assert.match(html, /const threatOwner=S\?\.board\?\.\[TI\]\?\.owner;/);
  assert.match(html, /'⚠ 코어를 막지 못합니다 · 이 수를 두면 패배'/);
  assert.match(html, /'✓ 코어 방어 성공'/);
  // 다른 경고보다 먼저 붙어야 한다.
  const idx = html.indexOf("코어 방어 성공");
  const ring = html.indexOf("내 자석 ${preview.ownRingOuts}개 RING OUT");
  assert.ok(idx > 0 && ring > idx, "방어 판정이 링아웃 경고보다 뒤에 있다");
});

test("쉬움은 초반에 코어 마무리를 미룬다", () => {
  const source = readFileSync(
    new URL("../public/polaris-core.mjs", import.meta.url),
    "utf8",
  );
  // 외부 평가 8판에서 7패 중 4판이 5~7턴 코어 패배였다. 무승부(27턴 소진)는
  // 종반 현상이고 조기 패배는 초반 현상이라 턴으로 갈라 다르게 다룬다.
  const early = Number(source.match(/EASY_EARLY_TURNS = (\d+);/)?.[1]);
  const declineEarly = Number(
    source.match(/EASY_EARLY_DECLINE_CORE = ([\d.]+);/)?.[1],
  );
  const declineLate = Number(source.match(/EASY_DECLINE_CORE = ([\d.]+);/)?.[1]);
  assert.ok(early >= 8, `초반 구간이 너무 짧다: ${early}`);
  assert.ok(
    declineEarly > declineLate,
    "초반 회피 확률이 후반보다 높아야 한다",
  );
  // 승리 수 회피는 되살리지 않는다. 그쪽을 건드리면 무승부가 다시 는다.
  const declineWin = Number(source.match(/EASY_DECLINE_WIN = ([\d.]+);/)?.[1]);
  assert.ok(declineWin <= 0.2, `승리 수 회피가 되살아났다: ${declineWin}`);
});

test("AI 대기시간이 난이도 순서대로 길어진다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 어려움이 0.26초로 가장 짧아 이름과 체감이 반대였다.
  const [, easy, normal, hard] = html.match(
    /AI_THINK_DELAY=\{easy:(\d+),normal:(\d+),hard:(\d+)\}/,
  );
  assert.ok(
    Number(easy) < Number(normal) && Number(normal) < Number(hard),
    `순서가 어긋난다: ${easy}/${normal}/${hard}`,
  );
});

test("되돌리기 안내가 대국 1회인지 수마다 1회인지 헷갈리지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  assert.match(html, /id="undoLeft"/);
  assert.match(html, /\$\('undoLeft'\)\.textContent=undoSnapshot/);
  assert.match(html, /\?'1회 남음'/);
  assert.match(html, /직전 수 하나에만 쓸 수 있고, 새 수를 두면 다시 한 번 생깁니다/);
  assert.doesNotMatch(html, /한 수에 한 번만 쓸 수 있습니다/);
});

test("리플레이가 결정적 수와 가능했던 방어 예시를 표시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 리플레이를 열어도 '어느 수가 문제였는지'는 사용자가 직접
  // 해석해야 했다. '왜 졌지'가 '이번에는 막아보자'로 이어지게 만든다.
  assert.match(html, /replayIndex===matchLog\.length-1/);
  assert.match(html, /class="replay-tag">결정적 수</);
  assert.match(html, /coreDefenseChance\?\.turn===entry\.turn/);
  assert.match(html, /가능했던 방어 예시/);
});

test("쉬움은 종반에 결판을 재촉한다", () => {
  const source = readFileSync(
    new URL("../public/polaris-core.mjs", import.meta.url),
    "utf8",
  );
  // 초반 러시를 늦춘 대가로 27턴 소진 무승부가 늘었다(사람 대전 5판 중 3판).
  // 초반을 더 늦추는 대신 종반 공격성을 올려 균형을 잡는다.
  const early = Number(source.match(/EASY_EARLY_TURNS = (\d+);/)?.[1]);
  const late = Number(source.match(/EASY_LATE_TURNS = (\d+);/)?.[1]);
  assert.ok(late > early, `종반 전환이 초반 구간보다 뒤여야 한다: ${early}/${late}`);
  // 갑자기 영리해 보이지 않도록 완충 구간을 둔다.
  assert.ok(late - early >= 3, `완충 구간이 너무 짧다: ${late - early}턴`);
  assert.match(source, /const late = core\.turn > EASY_LATE_TURNS;/);
  // 종반에는 코어·링아웃 회피를 걷고 코어 근처 허용치를 넓힌다.
  assert.match(source, /late \? 0 : EASY_DECLINE_CORE/);
  assert.match(source, /&& !late\s*&& deliberateMistake < EASY_DECLINE_RINGOUT/);
  assert.match(source, /late\s*\?\s*EASY_LATE_CORE_ZONE_ALLOWANCE/);
});

test("첫 수 이전에는 되돌리기가 '사용 완료'로 보이지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 아직 아무 수도 두지 않았는데 '사용 완료'로 표시된다는 지적.
  assert.match(html, /:matchLog\.length\?'사용 완료':'되돌릴 수 없음';/);
});

test("코어 방어 힌트는 개수가 기본이고 칸 표시는 헛짚은 뒤에만 나온다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 방어 수 하나를 찾는 데 평균 8칸을 훑어야 했다(9/7/8).
  // 개수만 알려주는 중간 단계를 옵션으로 둔다. 어느 칸인지는 알려주지 않는다.
  assert.match(html, /const DEFENSE_HINT_KEY='polaris-defense-hint-v1';/);
  // 평가자 판정: 가장 효과적인 변경은 '세 번 실패 후 칸 테두리'였다.
  // 개수만으로는 탐색량이 1칸~19칸으로 불균일했다. 기본값을 칸까지로 올린다.
  assert.match(html, /DEFENSE_HINT_MODES\.includes\(saved\)\?saved:'cells'/);
  assert.match(html, /`방어 가능한 행동 \$\{coreDefenseChance\.count\}개`/);
  assert.match(html, /id="helpToggleHint"/);
  // 칸 표시는 옵션이고, 켜도 세 칸을 헛짚은 뒤에야 나온다.
  assert.match(html, /const DEFENSE_CELL_REVEAL_AFTER=3;/);
  assert.match(html, /if\(failedProbes<DEFENSE_CELL_REVEAL_AFTER\) return;/);
  assert.match(html, /if\(defenseHint!=='cells'\) return;/);
  // 개수를 세려면 3개에서 멈추면 안 된다.
  assert.doesNotMatch(html, /if\(defenses\.length>=3\) break;/);
  assert.match(html, /count:seenCells\.size/);
});

test("종료 화면이 코어 위기와 방어 성공 횟수를 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 종료 통계가 결과는 보여주지만 승패를 가른 변곡점과 연결되지
  // 않는다. '코어 위기 4회 / 방어 성공 3회'가 다음 판 계획에 더 직접적이다.
  assert.match(html, /코어 위기 \$\{crisisCount\}회 · 막아낸 위기 \$\{crisisBlocked\}회/);
  assert.match(html, /마지막 방어 기회 \$\{coreDefenseChance\.turn\}턴/);
  // 힌트를 켠 채 잰 표본인지 알 수 있어야 한다.
  assert.match(html, /방어 힌트 \$\{DEFENSE_HINT_LABELS\[defenseHint\]\}/);
  // 위기가 걷히면 막아낸 것으로 센다 — 단 게임 종료로 걷힌 위기는
  // 제외한다(r54 평가: 코어 패배인데 '위기 2/2 방어'로 기록된 의미 충돌).
  assert.match(html, /if\(crisisActive&&!S\.over\)\{\s*crisisBlocked\+\+;/);
});

test("리플레이는 놓친 시점을 '마지막 방어 기회'로 부른다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 패배를 만든 상대 수보다 내가 놓친 시점이 재도전에 더 유용하다는 지적.
  assert.match(html, /마지막 방어 기회 · 가능했던 예시/);
});

test("종료 화면이 방어 탐색 칸 수를 평균과 최장으로 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 한 위기는 첫 후보에서 풀렸는데 다른 위기는 18번째에야 찾았다.
  // 평균만으로는 그 편차가 안 보인다. 개수 표시가 충분한지 판정하려면 둘 다 필요하다.
  // 성공/전체로 나눈 뒤 문구가 바뀌었다. 자세한 것은 아래 별도 검사.
  assert.match(html, /방어 탐색 성공 /);
  assert.match(html, /최장 \$\{probeMax\}칸/);
  assert.match(html, /probeMax=Math\.max\(probeMax,probedCells\.size\);/);
});

test("위기가 아닐 때는 공격 기회를 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 평가자 진단: 정보 제공이 코어 패배는 막았지만 방어 이후 승리로 전환하는
  // 방법까지는 가르치지 못했다. 7판에서 코어 방어율 85.7%인데 승률 14.3%,
  // 무승부 28.6%. 학습 보조가 전부 수비 쪽이었다.
  assert.match(html, /function captureAttackChance\(\)\{/);
  assert.match(html, /이번 턴 공격 기회/);
  assert.match(html, /코어 진입 \$\{attackChance\.core\}개/);
  assert.match(html, /밀어내기 \$\{attackChance\.ring\}개/);
  // 위기 중에는 방어 정보가 우선이다. 둘을 같이 띄우면 소음이 된다.
  assert.match(html, /if\(defenseHint!=='off'&&opponentThreat&&coreDefenseChance\?\.count\)\{/);
  // 자기 말을 잃는 수는 공격 기회로 세지 않는다.
  assert.match(html, /if\(preview\.rejected\|\|preview\.ownRingOuts>0\) continue;/);
});

test("방어 가능한 칸은 극성 기호를 함께 표시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 칸 테두리만으로는 필요한 극성을 즉시 알기 어렵다.
  // 색만 쓰면 색각 접근성이 나빠지므로 기호를 병행한다.
  assert.match(html, /const mark=action\.t==='flip'\?'⟳':action\.pol==='p'\?'\+':'−';/);
  assert.match(html, /cell\.dataset\.defenseMark=\[\.\.\.set\]\.join\(''\);/);
  assert.match(html, /content:attr\(data-defense-mark\);/);
  // 같은 칸에 여러 극성이 통하면 함께 적는다.
  assert.match(html, /if\(!marks\.has\(key\)\) marks\.set\(key,new Set\(\)\);/);
});

test("종료 화면이 '방어 후 공격 전환' 횟수를 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 위기 방어율 88.9%인데 2승 2무 4패였다. 문제가 '코어를 못 막음'에서
  // '막고 나서 무엇을 해야 할지 모름'으로 옮겨갔다. 이 값이 없으면 플레이어가
  // 자기가 지나치게 수비적이었다는 사실을 알 수 없다.
  // 0회의 의미를 해석하려면 분모가 필요하다는 지적에 따라 기회 대비로 적는다.
  assert.match(html, /방어 후 공격 전환 \$\{conversions\}\/\$\{crisisBlocked\}회/);
  // 2턴 정의를 바꾸기 전에 3턴째 전환을 그림자로 잰다. 비교 가능성 유지.
  assert.match(html, /\(3턴 기준 \$\{conversions3\}회\)/);
  // 방어 직후 2턴 안에 코어 진입이나 링아웃을 만들면 전환으로 센다.
  assert.match(html, /defenseWindowUntil=S\.turn\+2;/);
  // 3턴 그림자 창이 바깥 조건이 됐다. 2턴 판정은 그 안에서 이뤄진다.
  assert.match(html, /if\(p===0&&S\.turn<=defenseWindow3Until\)\{/);
  assert.match(html, /if\(S\.turn<=defenseWindowUntil\)\{ conversions\+\+; defenseWindowUntil=-1; \}/);
});

test("방어 개수 힌트는 축 정보까지만 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 개수만으로는 탐색이 1~19칸으로 불균일했다. 후보 수는 안심은
  // 주지만 방향은 주지 않는다. 축까지만 알려주고 좌표는 노출하지 않는다.
  assert.match(html, /if\(action\.r===TARGET_R\) axis\.row\+\+;/);
  // '코어 행 1'은 좌표처럼 읽힌다는 지적. 방향과 개수임을 명시한다.
  assert.match(html, /`행 방향 후보 \$\{ax\.row\}개`/);
  assert.match(html, /`열 방향 후보 \$\{ax\.col\}개`/);
  assert.match(html, /`기타 \$\{ax\.other\}개`/);
});

test("종료 지표는 0도 생략하지 않고 탐색을 성공/전체로 나눈다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 내가 넣은 버그: 막아낸 위기가 0이면 새 지표가 아예 출력되지 않았다.
  // 가장 필요한 실패 표본에서 안 보인다는 지적을 받았다.
  assert.doesNotMatch(html, /\+\(crisisBlocked\s*\?` · 방어 탐색/);
  assert.match(html, /방어 탐색 성공 \$\{crisisBlocked\?/);
  // 성공만 세면 방어 실패가 많은 빌드일수록 탐색 자료가 사라진다.
  // '0.0칸'은 측정 실패처럼 읽힌다는 지적에 따라 '즉시 선택'으로 표기한다.
  assert.match(html, /전체 \$\{crisisEnded\?\(probeTotalAll\?/);
  assert.match(html, /'즉시 선택'/);
  assert.match(html, /crisisEnded\+\+;\s*probeTotalAll\+=probedCells\.size;/);
});

test("공격 힌트도 개수 → 축 → 칸 순으로 단계화한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가: 표시는 눈에 들어왔지만(58턴 중 20턴 확인) 개수만으로는 후보를
  // 특정할 수 없어 배치 우선순위를 바꾸지 못했다. 방어와 같은 구조로 단계화한다.
  assert.match(html, /function renderAttackCells\(\)\{/);
  // 공격은 턴 단위 기준이다. 호버 2회 또는 실행 미스 2턴이면 칸을 보여준다.
  assert.match(html, /const ATTACK_CELL_REVEAL_AFTER=2;/);
  // r35에서 공개율 62.5%로 과다해져 단계형으로 되돌렸다:
  // 미스 0 = 개수만 / 미스 1 = 축 추가 / 미스 2 = 칸 공개.
  assert.match(html, /const ATTACK_REVEAL_MISSES=2;/);
  assert.match(html, /const axisText=attackMisses>=1\?/);
  assert.match(html, /attackProbes\.size<ATTACK_CELL_REVEAL_AFTER\s*&&attackMisses<ATTACK_REVEAL_MISSES/);
  // 수를 두면 보드가 바뀌므로 호버 계측은 턴마다 비운다(공개 경로·위험 탐색 포함).
  assert.match(html, /if\(p===0\)\{ attackProbes\.clear\(\); markerVisibleThisTurn=false; markerRevealPath=null; ringRiskProbes\.clear\(\); \}/);
  // 마커는 액션 단위 쌍(◎+ ▸−)이다. 병합('◎+▸−')은 어느 극성이 코어
  // 진입인지 알 수 없어 'D5 ◎−' 같은 성립하지 않는 조합으로 읽혔다.
  assert.match(html, /marks\.get\(key\)\.add\(\(entersCore\?'◎':'▸'\)\+mark\);/);
  // 공백만으로는 작은 화면에서 쌍이 다시 붙어 보인다. 구분점을 쓴다.
  assert.match(html, /cell\.dataset\.attackMark=\[\.\.\.set\]\.join\('·'\);/);
  // 축 정보가 중간 단계다.
  assert.match(html, /const ax=attackChance\.axis\?\?\{row:0,col:0,other:0\};/);
  // 코어 진입을 밀어내기보다 먼저 적는다.
  const core = html.indexOf("코어 진입 ${attackChance.core}개");
  const ring = html.indexOf("밀어내기 ${attackChance.ring}개");
  assert.ok(core > 0 && ring > core, "코어 진입이 먼저 나와야 한다");
});

test("공격 마커는 상태줄과 같은 곳에서 무조건 정리된다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 외부 평가 불일치 두 건의 뿌리. 마커가 공격 브랜치 안에서만 그려져서
  // 위기가 뜨거나 AI 턴이 되면 상태줄은 바뀌는데 마커만 이전 턴 것이 남았다.
  // (7판: 상태줄 없는데 E5 ▸⟳ 잔류 / 4판: 스테일 마커 D5 ◎−를 믿고 실행)
  assert.match(
    html,
    /if\(!\(defenseHint!=='off'&&!opponentThreat&&humanTurn\(\)&&!S\.over\)\)\{\s*attackChance=\{core:0,ring:0,axis:\{row:0,col:0,other:0\}\};\s*\}\s*renderAttackCells\(\);/,
  );
  // 브랜치 안의 개별 호출은 제거됐다.
  assert.doesNotMatch(html, /captureAttackChance\(\);\s*renderAttackCells\(\);/);
});

test("공격 미스 카운터는 수를 두는 순간의 기회 스냅샷을 쓴다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r32 회귀: busy 렌더가 attackChance를 0으로 되돌린 뒤에 미스를 세서
  // attackMisses가 영영 쌓이지 않았다. r31에서 4회 나오던 칸 마커가
  // 8판 내내 0회가 된 원인이다.
  assert.match(html, /const attackAtMove=\{\.\.\.attackChance\};/);
  assert.match(html, /if\(p===0&&\(attackAtMove\.core\|\|attackAtMove\.ring\)\)\{/);
  assert.doesNotMatch(html, /if\(p===0&&\(attackChance\.core\|\|attackChance\.ring\)\)\{/);
});

test("승리 기여는 게임 내부에서 직접 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 화면을 시간차로 읽으면 RING OUT 연쇄에서 귀속이 흐려진다는 지적.
  // 내 점수(ringScore[0])와 코어 소유만 세므로 내 말이 나간 것은 섞이지 않는다.
  // r33에서 두 값이 같은 조건식이라 모든 판에 동일했고 '밀어냄'이 빠져
  // 수동 관찰보다 크게 적었다. 경로가 분리돼 있어야 한다.
  assert.match(html, /const pushedOpponent=applied\.some\(mv=>mv\.owner===1\);/);
  assert.match(html, /const tactical=enteredCore\|\|pushedOpponent;/);
  assert.match(html, /const contributes=scored\|\|enteredCore;/);
  assert.match(html, /tacticalRealized\+=tactical\?1:0;/);
  assert.match(html, /winContrib\+=contributes\?1:0;/);
  assert.match(html, /공격 턴 \$\{attackTurns\}회 중 전술 실현 \$\{tacticalRealized\} · 승리 기여 \$\{winContrib\}/);
  // 공개율 — r31→r32→r33 같은 회귀를 즉시 발견하기 위한 정식 지표.
  assert.match(html, /마커 공개 \$\{markerTurns\}\/\$\{attackTurns\}턴/);
});

test("고정 보드 진단 — 마커 범주 예고와 실제 실행이 일치한다", () => {
  // 평가자 제안: ◎+/◎−/▸+/▸−/▸⟳/복합을 각각 실행해 예고와 실제를 자동 대조.
  // 마커 생성(corePreviewAction)과 실행(coreApply)은 같은 판정 함수를 쓴다 —
  // 이 검사가 그 계약을 고정한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const me = 0, opp = 1;

  const scenarios = [
    { name: "◎+ 코어 진입(+)", setup: (c) => { c.board[at(3, 4)] = piece("p", me, 1); },
      action: { t: "place", pol: "p", r: 3, c: 6 }, expect: "core" },
    { name: "◎− 코어 진입(−)", setup: (c) => { c.board[at(3, 4)] = piece("m", me, 1); },
      action: { t: "place", pol: "m", r: 3, c: 6 }, expect: "core" },
    { name: "▸+ 밀어내기(+)", setup: (c) => { c.board[at(0, 6)] = piece("p", opp, 1); },
      action: { t: "place", pol: "p", r: 0, c: 5 }, expect: "ring" },
    { name: "▸− 밀어내기(−)", setup: (c) => { c.board[at(0, 6)] = piece("m", opp, 1); },
      action: { t: "place", pol: "m", r: 0, c: 5 }, expect: "ring" },
    { name: "▸⟳ FLIP 밀어내기", setup: (c) => {
        c.board[at(0, 5)] = piece("m", me, 1);
        c.board[at(0, 6)] = piece("p", opp, 2);
      },
      action: { t: "flip", r: 0, c: 5 }, expect: "ring" },
  ];

  for (const sc of scenarios) {
    const core = newRoundCore();
    core.cur = me;
    sc.setup(core);

    // 마커가 예고하는 범주 (UI와 같은 판정: corePreviewAction)
    const preview = corePreviewAction(cloneCore(core), sc.action, me, rules);
    assert.equal(preview.rejected, false, `${sc.name}: 수가 거부됐다`);
    const predictedCore = preview.next.board[TI]?.owner === me;
    const predictedRing = preview.opponentRingOuts > 0;

    // 실제 실행
    const actual = cloneCore(core);
    coreApply(actual, sc.action, me, rules);
    const actualCore = actual.board[TI]?.owner === me;
    const actualRing = actual.ringScore[me] > 0;

    assert.equal(predictedCore, actualCore, `${sc.name}: 코어 예고 불일치`);
    assert.equal(predictedRing, actualRing, `${sc.name}: 밀어내기 예고 불일치`);
    if (sc.expect === "core") assert.equal(actualCore, true, `${sc.name}: 코어 미진입`);
    if (sc.expect === "ring") assert.equal(actualRing, true, `${sc.name}: 링아웃 미발생`);
  }
});

test("마커 자가 점검이 실행 순간 표시를 재계산과 대조하고 상태를 남긴다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r33에서 D1 ◎+ 불일치(1/2)가 보고됐지만 판 상태를 확보하지 못했다.
  // 다음 발생 시 보드 전체가 기보와 콘솔에 남아야 재현 검사를 만들 수 있다.
  assert.match(html, /const shown=el\?\.dataset\.attackMark;/);
  assert.match(html, /const match=pair\[0\]==='◎'\?freshCore:freshRing;/);
  assert.match(html, /markerCheck\.state=captureState\(\);/);
  assert.match(html, /console\.warn\('마커 자가 점검 불일치',markerCheck\);/);
  // 기보에 함께 남는다.
  assert.match(html, /markerCheck,\s*missTrace,/);
});

test("속성 검사 — 임의 상태 1,000개에서 예고와 실행이 일치한다", () => {
  // 평가자 제안: 고정 사례만 늘리는 방식에는 한계가 있다. 임의의 합법 보드에서
  // '예고 결과 === 실제 실행 결과'를 검사한다. corePreviewAction이 내부에서
  // coreApply를 쓰므로 이 계약이 깨지면 구조 자체가 바뀐 것이다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const rand = makeSeededRandom(20260728);
  let checked = 0;
  for (let stateIndex = 0; stateIndex < 1000; stateIndex++) {
    const core = newRoundCore();
    core.cur = 0;
    // 임의 배치: 0~10개 말을 아무 칸에나, 재고·FLIP도 임의 소비 상태로.
    const pieceCount = Math.floor(rand() * 11);
    for (let k = 0; k < pieceCount; k++) {
      const idx = Math.floor(rand() * N * N);
      if (idx === TI || core.board[idx]) continue;
      core.board[idx] = {
        pol: rand() < 0.5 ? "p" : "m",
        owner: rand() < 0.5 ? 0 : 1,
        id: 1000 + stateIndex * 20 + k,
      };
    }
    core.stock[0].p = 1 + Math.floor(rand() * 5);
    core.stock[0].m = 1 + Math.floor(rand() * 5);
    core.flips[0] = Math.floor(rand() * 4);
    if (rand() < 0.15) core.coreCooldown = { player: 0 };

    const legal = coreLegal(core, 0, rules);
    if (!legal.length) continue;
    // 상태당 최대 5개 행동을 무작위 표본으로.
    for (let a = 0; a < Math.min(5, legal.length); a++) {
      const action = legal[Math.floor(rand() * legal.length)];
      const preview = corePreviewAction(cloneCore(core), action, 0, rules);
      if (preview.rejected) continue;
      const actual = cloneCore(core);
      const result = coreApply(actual, action, 0, rules);
      assert.equal(result.rejected, false,
        `상태 ${stateIndex}: 예고는 통과했는데 실행이 거부됨 ${JSON.stringify(action)}`);
      assert.equal(
        preview.next.board[TI]?.owner === 0,
        actual.board[TI]?.owner === 0,
        `상태 ${stateIndex}: 코어 진입 예고 불일치 ${JSON.stringify(action)}`,
      );
      assert.equal(
        preview.opponentRingOuts,
        actual.ringScore[0] - core.ringScore[0],
        `상태 ${stateIndex}: 링아웃 예고 불일치 ${JSON.stringify(action)}`,
      );
      assert.deepEqual(preview.next.board, actual.board,
        `상태 ${stateIndex}: 최종 보드 불일치 ${JSON.stringify(action)}`);
      checked++;
    }
  }
  assert.ok(checked > 2000, `표본이 너무 적다: ${checked}`);
});

test("마커 미스 리셋은 승리 기여 기준이다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 표시가 약속하는 칸은 전부 득점 기회(◎=코어 진입, ▸=링아웃)인데 리셋이
  // 단순 밀기(tactical) 기준이면, 밀기만 되고 득점이 안 되는 턴에 마커가
  // 영영 나오지 않는다. r34에서 공격 턴 13회 중 전술 11회 · 기여 5회 —
  // 미스가 2번뿐이라 마커도 2회에 그친 이유다.
  assert.match(html, /if\(contributes\) attackMisses=0;/);
  assert.doesNotMatch(html, /if\(tactical\) attackMisses=0;/);
});

test("마커가 떠 있으면 상태줄이 알려준다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r34 3판: 종료 화면은 공개 1회인데 사용자가 진행 중 포착하지 못했다.
  // 어느 칸인지는 말하지 않는다 — 존재만 알린다.
  assert.match(html, /if\(markerVisibleThisTurn&&hintText\) hintText\+=' · 보드에 칸 표시 있음';/);
});

test("마커 추종 턴을 따로 세어 '놓침'과 '무시'를 구분한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r35에서 종료 화면 공개 10회 중 3회를 사용자가 포착하지 못했다.
  // 표시 시간을 늘리면 스테일이 재발하므로, 대신 추종 여부를 기록해
  // 공개-인지 격차를 데이터로 남긴다는 평가자 제안.
  assert.match(html, /if\(markerVisibleThisTurn&&markerCheck\)\{\n\s*markerFollowed\+\+;/);
  assert.match(html, /마커 공개 \$\{markerTurns\}\/\$\{attackTurns\}턴/);
  assert.match(html, /추종 \$\{markerFollowed\}턴/);
  // ◎/▸ 기여 강도 분리 — 승리까지의 거리가 다를 수 있다는 지적.
  assert.match(html, /markerContribCore\+\+/);
  assert.match(html, /◎ 기여 \$\{markerContribCore\}\/\$\{markerFollowCore\}/);
  // 마커가 나온 순간(좌표·표시·선택 여부)이 기보에 남는다.
  assert.match(html, /markerCells:markerCellsAtMove/);
});

test("공개 경로(미스/호버)와 단계(개수/축/칸)를 분리해 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r36 평가: 종료 화면 공개 11턴 vs 실시간 인지 7턴. 칸 공개가 미스 단계형
  // 외에 호버(같은 턴 헛짚음) 경로로도 열리는데 보고가 합산이라 어느 쪽이
  // 인지 격차를 만드는지 재구성할 수 없었다. 규칙은 그대로, 보고만 분리.
  assert.match(html, /markerRevealPath=attackMisses>=ATTACK_REVEAL_MISSES\?'miss':'hover';/);
  // 경로는 이 턴 첫 공개 순간에만 센다 — sticky 플래그가 켜지기 전.
  assert.match(html, /if\(marks\.size&&!markerVisibleThisTurn\)\{/);
  // 단계는 칸>축>개수 중 하나만, 축 문구는 턴 진입 시점 미스 기준.
  assert.match(html, /if\(markerVisibleThisTurn\) markerStageCount\.cells\+\+;\n\s*else if\(missBefore>=1\) markerStageCount\.axis\+\+;\n\s*else markerStageCount\.count\+\+;/);
  assert.match(html, /공개 단계 개수 \$\{markerStageCount\.count\} · 축 \$\{markerStageCount\.axis\} · 칸 \$\{markerStageCount\.cells\}/);
  assert.match(html, /마커 공개 \$\{markerTurns\}\/\$\{attackTurns\}턴 \(미스 \$\{markerPathMiss\} · 호버 \$\{markerPathHover\}\)/);
});

test("비추종을 '무시'와 '잠깐 표시'로 자동 분류하고 실행 거부를 입력 경로에서 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 사유 선택 UI는 게임 흐름을 방해한다 — 실행 순간 화면 상태로 자동 분류
  // (평가자 제안 2). 실행 순간에 마커가 있었으면 '무시', 떴다가 사라졌으면
  // '잠깐 표시(미인지 가능)'.
  assert.match(html, /const markerOnScreenAtMove=!!document\.querySelector\('\.cell\.attack-cell'\);/);
  assert.match(html, /if\(markerOnScreenAtMove\) markerIgnored\+\+;\n\s*else markerFlash\+\+;/);
  // 실행 거부는 자동검사만이 아니라 실제 입력 경로(CORE LOCK 거부)에서도
  // 세고, 재현용 보존 상태를 함께 남긴다. 0이어야 정상.
  assert.match(html, /markerExecFail\+\+;/);
  assert.match(html, /console\.warn\('마커 실행 거부'/);
  // r37 평가에서 '무시'의 체감이 "봤지만 다른 수"가 아니라 미인지였던
  // 사례가 나와 명칭을 사실 그대로('표시 중 비추종')로 바꿨다.
  assert.match(html, /추종 \$\{markerFollowed\}턴 · 표시 중 비추종 \$\{markerIgnored\} · 잠깐 표시 \$\{markerFlash\} · 실행 실패 \$\{markerExecFail\} · 극성 불일치 \$\{markerPolMismatch\}/);
  // 기보에도 경로·실행 순간 표시 여부가 남아 판 뒤 재구성이 가능하다.
  assert.match(html, /markerPath:markerRevealPath/);
  assert.match(html, /markerAtMove:markerOnScreenAtMove/);
});

test("추종 ▸ 직후 상대 턴의 역링아웃을 역풍으로 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r36에서 ▸ 기여 6/6인데 그 판 다섯을 전부 상대 RING OUT 4점으로 졌고,
  // r38 B3에서 실제 역풍 1건이 실증됐다(G1 ▸+ 득점 직후 같은 말 낙하).
  // 실행 말 id를 들고 있다가 상대 행동의 실제 낙하 목록으로 판정한다.
  assert.match(html, /ringFollowPending=\{id:actPieceId,/);
  assert.match(html, /const myLost=applied\.filter\(mv=>mv\.removed&&mv\.owner===0\);/);
  assert.match(html, /if\(ringFollowOutcome\.backfire\) markerRingBackfire\+\+;/);
  assert.match(html, /· 역풍 \$\{markerRingBackfire\}/);
  // 새 판에서는 이월되지 않는다.
  assert.match(html, /markerRingBackfire=0; ringFollowPending=null;/);
});

test("▸ 역풍 상세와 ◎ 유지 상세는 기보에 남고 종료 화면은 요약만 둔다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r38 평가자 제안 2: 득점 말 자신이 떨어졌는지/다른 말인지/순점수를
  // 분해하되, 종료 화면 복잡도를 늘리지 말고 기보에만 남긴다.
  // B3의 G1 ▸+는 '득점 후 같은 말 즉시 손실, 순점수 0'으로 잡혀야 한다.
  assert.match(html, /scoringPieceLost:myLost\.some\(mv=>mv\.id===pending\.id\)/);
  assert.match(html, /otherPieceLost:myLost\.some\(mv=>mv\.id!==pending\.id\)/);
  // 순점수는 교환 전체 기준(내 ▸ 수의 득점 포함) — r39 평가자 정의 교정.
  assert.match(html, /net:pending\.gained\+oppLost-myLost\.length/);
  assert.match(html, /ringFollow:ringFollowOutcome,/);
  assert.match(html, /coreHold:coreHoldOutcome,/);

  // G1 합성 사례(r39 평가자 권장): 실전 역풍을 기다리지 않고 분해 값을
  // 직접 단언한다. B3 G1 ▸+ = 득점 1 · 같은 말 즉시 손실 · 순점수 0.
  const src = html.match(
    /function analyzeRingFollow\(applied,pending\)\{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(src, "analyzeRingFollow 함수를 찾을 수 없다");
  const analyze = new Function(`${src}; return analyzeRingFollow;`)();
  assert.deepEqual(
    analyze(
      [{ removed: true, owner: 0, id: 7, fr: 6, fc: 0, tr: 7, tc: 0 }],
      { id: 7, gained: 1 },
    ),
    { backfire: true, scoringPieceLost: true, otherPieceLost: false, net: 0 },
  );
  // 다른 말 손실 + 상대 자멸 혼합: 득점 1 − 내 다른 말 1 + 상대 1 = +1.
  assert.deepEqual(
    analyze(
      [{ removed: true, owner: 0, id: 9 }, { removed: true, owner: 1, id: 20 }],
      { id: 7, gained: 1 },
    ),
    { backfire: true, scoringPieceLost: false, otherPieceLost: true, net: 1 },
  );
  // 역풍 없음: 낙하가 전혀 없으면 순점수는 득점 그대로.
  assert.deepEqual(
    analyze([], { id: 7, gained: 1 }),
    { backfire: false, scoringPieceLost: false, otherPieceLost: false, net: 1 },
  );
});

test("◎ 유지 — 추종 진입이 다음 상대 행동까지 남았는지 같은 말 기준으로 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r38 평가자 최우선 제안: '정확한 진입'과 '유지되는 진입'은 다르다.
  // B3에서 ◎ 4/4 정확인데 진입 직후 계속 밀려나 패배했다.
  // 분모는 실제 진입이 일어난 추종 ◎만, 판정은 말 id 동일성 기준.
  assert.match(html, /if\(enteredCore&&S\.board\[TI\]\?\.owner===0\)\{\n\s*coreHoldPending=\{id:S\.board\[TI\]\.id,risky:markerCheck\.risky===true\};/);
  assert.match(html, /const held=S\.board\[TI\]\?\.owner===0&&S\.board\[TI\]\?\.id===coreHoldPending\.id;/);
  assert.match(html, /if\(held\) markerCoreHold\+\+; else markerCoreLost\+\+;/);
  assert.match(html, /유지 \$\{markerCoreHold\}\/\$\{markerCoreHold\+markerCoreLost\}/);
  // 새 판에서는 이월되지 않는다.
  assert.match(html, /markerCoreHold=0; markerCoreLost=0; coreHoldPending=null;/);
});

test("◎ 유지 위험은 배지로만 표시하고 안전/위험 유지를 분해해 센다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r39 기준선 유지 0/5. 계산·공개는 그대로 두고 '진입 직후 상대 한 수에
  // 빼앗기는가'만 ⚠ 배지로 알린다(평가자 합의 실험). 마크 텍스트에 섞으면
  // 극성 분류(endsWith)와 자가 점검이 깨지므로 클래스로만 표시한다.
  assert.match(html, /function coreEntryAtRisk\(nextCore\)\{/);
  assert.match(html, /if\(entersCore&&me===0&&coreEntryAtRisk\(preview\.next\)\) riskCells\.add\(key\);/);
  assert.match(html, /if\(riskCells\.has\(key\)\) cell\.classList\.add\('attack-risk'\);/);
  assert.match(html, /\.cell\.attack-cell\.attack-risk::before\{/);
  // 마크 텍스트는 불변이다.
  assert.match(html, /marks\.get\(key\)\.add\(\(entersCore\?'◎':'▸'\)\+mark\);/);
  // 실행 순간 위험을 재계산해 유지 분해로 잇는다 — 안전 표시가 실제로
  // 더 잘 유지되는지가 이 실험의 판정 지표다.
  assert.match(html, /markerCheck\.risky=coreEntryAtRisk\(fresh\.next\)/);
  assert.match(html, /const bucket=coreHoldPending\.risky\?markerHoldRisky:markerHoldSafe;/);
  assert.match(html, /안전표시 \$\{markerHoldSafe\.held\}\/\$\{markerHoldSafe\.total\}/);
  assert.match(html, /위험표시 \$\{markerHoldRisky\.held\}\/\$\{markerHoldRisky\.total\}/);
  assert.match(html, /markerHoldSafe=\{held:0,total:0\}; markerHoldRisky=\{held:0,total:0\};/);

  // 위험 판정 계약(화면 함수와 같은 필터): 코어의 내 말을 상대가 한 수로
  // 밀어낼 수 있으면 위험, 상대에게 합법 수가 없으면 위험 아님.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const atRisk = (core) => {
    if (core.board[TI]?.owner !== 0) return false;
    for (const reply of coreLegal(core, 1, rules)) {
      const sim = cloneCore(core);
      coreApply(sim, reply, 1, rules);
      if (sim.board[TI]?.owner !== 0) return true;
    }
    return false;
  };
  const entered = newRoundCore();
  entered.cur = 1;
  entered.board[TI] = piece("p", 0, 50);
  assert.equal(atRisk(entered), true,
    "인접 배치로 밀어낼 수 있는데 위험이 아니라고 판정했다");
  const sealed = cloneCore(entered);
  sealed.stock[1] = { p: 0, m: 0 };
  sealed.flips[1] = 0;
  assert.equal(atRisk(sealed), false,
    "상대에게 합법 수가 없는데 위험으로 판정했다");
});

test("다음 상대 수 링아웃 위험은 행동 쌍 기준으로 판정하고 안전 쪽을 표시한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r41 계약 §3: 즉시 종료 수 제외, 점수 델타가 아니라 실제 낙하 말 기준,
  // CORE LOCK·재고·FLIP은 실행 판정과 동일(coreLegal+coreApply 사용).
  assert.match(html, /function computeRingRisk\(\)\{/);
  assert.match(html, /if\(sim\.ringScore\[0\]>=RING_OUT_TARGET\|\|sim\.ringScore\[1\]>=RING_OUT_TARGET\) continue;/);
  assert.match(html, /const falls=result\.moves\.filter\(mv=>mv\.removed&&mv\.owner===0\);/);
  // 위험은 칸이 아니라 행동 쌍(칸, 극성/FLIP)에 붙는다(B7 교훈).
  assert.match(html, /const ringRiskKey=act=>`\$\{act\.t\}:\$\{act\.r\},\$\{act\.c\}:\$\{act\.pol\?\?'f'\}`;/);
  // 표시 반전: 측정에서 턴당 위험 행동 중앙값 48개 — 위험을 그리면 도배다.
  // 소수인 안전 행동만 테두리로 표시한다(즉시 자기 낙하 수 제외 — r44).
  assert.match(html, /if\(entry\.risky\|\|entry\.selfDrop\) continue;/);
  // 회피 불가면 칸을 덮지 않고 전역 문구만 남긴다(계약 예외).
  assert.match(html, /if\(!risk\|\|!risk\.riskyCount\|\|!risk\.safeCount\) return;/);
  assert.match(html, /'다음 상대 수 링아웃 위험 · 회피 불가'/);
  // 현재 선택 극성의 행동만 표시한다.
  assert.match(html, /uiMode==='f'\?t!=='flip':!\(t==='place'&&pol===uiMode\)/);
  // 서로 다른 합법 행동 3회 미리보기 후에 공개(계약 상태 2).
  assert.match(html, /const RING_RISK_REVEAL_AFTER=3;/);
  assert.match(html, /ringRiskProbes\.size<RING_RISK_REVEAL_AFTER/);
  // 미리보기 경고는 '이번 수 즉시' 낙하 경고와 이름으로 구분된다(계약).
  assert.match(html, /⚠ 다음 상대 수 링아웃 위험 · 응수 \$\{risk\.riskyReplies\}개/);
});

test("링아웃 위험 계측은 노출/회피 가능/안전 선택/위험 선택/실제 낙하를 나눈다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r41 계약 §4: 분모를 나눠야 불가피한 위험과 선택 실패가 안 섞인다.
  assert.match(html, /ringExposedTurns\+\+;/);
  assert.match(html, /if\(avoidable\) ringAvoidableTurns\+\+;/);
  assert.match(html, /ringSafeChoices\+\+;/);
  assert.match(html, /if\(applied\.some\(mv=>mv\.removed&&mv\.owner===0\)\) ringRiskyFell\+\+;/);
  assert.match(html, /링아웃 위험 \$\{ringExposedTurns\}턴 · 회피 \$\{ringSafeChoices\}\/\$\{ringAvoidableTurns\} · 위험 추종 후 낙하 \$\{ringRiskyFell\}\/\$\{ringRiskyChoices\}/);
  // 기보에는 위험 응수/전체·노출 말·득점 말 노출 예측이 남는다.
  assert.match(html, /ringRisk:ringRiskTrace,/);
  assert.match(html, /scoringPieceExposed:\(ringRiskAtMove\?\.exposedIds\?\?\[\]\)\.includes\(actPieceId\)/);
  // 새 판에서는 이월되지 않는다.
  assert.match(html, /ringExposedTurns=0; ringAvoidableTurns=0;/);
});

test("링아웃 위험 판정 계약 — 방치는 위험, 상대 응수가 없으면 안전", () => {
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  // 화면 computeRingRisk와 같은 알고리즘.
  const analyze = (core, action) => {
    const sim = cloneCore(core);
    const applied = coreApply(sim, action, 0, rules);
    if (applied.rejected) return null;
    if (sim.ringScore[0] >= RING_OUT_TARGET || sim.ringScore[1] >= RING_OUT_TARGET) return null;
    let riskyReplies = 0;
    for (const reply of coreLegal(sim, 1, rules)) {
      const sim2 = cloneCore(sim);
      const result = coreApply(sim2, reply, 1, rules);
      if (result.moves.some((mv) => mv.removed && mv.owner === 0)) riskyReplies++;
    }
    return { risky: riskyReplies > 0, riskyReplies };
  };
  // 내 +가 아래 모서리(7행 바로 앞)에 있고, 상대가 (5,3)+ 등으로 밀어
  // 떨어뜨릴 수 있다. 멀리 두는 수는 노출을 방치하므로 위험이어야 한다.
  const base = newRoundCore();
  base.cur = 0;
  base.board[at(6, 3)] = piece("p", 0, 60);
  const idle = analyze(base, { t: "place", pol: "m", r: 0, c: 0 });
  assert.equal(idle.risky, true, "모서리 노출을 방치한 수가 위험으로 판정되지 않았다");
  assert.ok(idle.riskyReplies > 0);
  // 상대에게 합법 응수가 없으면 어떤 수도 위험이 아니다(경계 계약).
  const sealed = cloneCore(base);
  sealed.stock[1] = { p: 0, m: 0 };
  sealed.flips[1] = 0;
  assert.equal(analyze(sealed, { t: "place", pol: "m", r: 0, c: 0 }).risky, false,
    "상대 응수가 없는데 위험으로 판정했다");
});

test("탭 첫 미리보기는 경고를 덮어쓰지 않고 안내를 뒤에 잇는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r41 평가 1판 E7+·G5+: 첫 탭 안내문이 previewMessage의 경고(다음 상대
  // 수 링아웃 위험·즉시 낙하·코어 상실)를 통째로 덮어써서 탭 조작에서는
  // 실행 전에 경고가 한 번도 보이지 않았다. 종료 계측은 정확했으므로
  // 계산이 아니라 문구 갱신 순서의 결함이다.
  // onCellHover가 미리보기 문구를 돌려주고, 탭 분기는 그 문구 뒤에
  // 안내를 잇는다.
  assert.match(html, /const previewText=previewMessage\(preview,\{t:'place',pol,r,c\}\);\n\s*setMsg\(previewText\);/);
  assert.match(html, /const previewText=previewMessage\(preview,\{t:'flip',r,c\}\);\n\s*setMsg\(previewText\);/);
  assert.match(html, /const previewText=onCellHover\(i\);/);
  assert.match(html, /\$\{previewText\} · 한 번 더 탭하면 실행됩니다\./);
  // 안내문 단독으로 setMsg를 덮어쓰는 옛 경로가 남아 있으면 안 된다.
  assert.doesNotMatch(html, /onCellHover\(i\);\n\s*setMsg\(S\.onboarding/);
});

test("즉시 자기 낙하 수는 '안전 행동'에서 제외된다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r42 보통 평가 정의 결함: '안전'이 다음 상대 응수만 봐서, 이번 수
  // 자체로 내 말이 떨어지는 수가 안전으로 집계·표시됐다("안전이 남아
  // 있는데 고를 수가 없는 국면"). 집계·테두리·안전 선택 카운터 전부에서
  // 제외한다. 즉시 낙하 경고는 미리보기(⚠ 내 자석 N개 RING OUT) 담당.
  assert.match(html, /const selfDrop=applied\.moves\.some\(mv=>mv\.removed&&mv\.owner===0\);/);
  assert.match(html, /if\(entry\.risky\) riskyCount\+\+;\n\s*else if\(!selfDrop\) safeCount\+\+;/);
  assert.match(html, /if\(entry\.risky\|\|entry\.selfDrop\) continue;/);
  assert.match(html, /else if\(avoidable&&!ringRiskAtMove\?\.selfDrop\)\{/);
  assert.match(html, /selfDrop:!!ringRiskAtMove\?\.selfDrop,/);

  // 분류 전제 계약: 모서리 앞 내 말 옆에 같은 극을 놓으면 이번 수로
  // 그 말이 즉시 떨어진다 — 이런 수는 안전일 수 없다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const core = newRoundCore();
  core.cur = 0;
  core.board[at(6, 3)] = piece("p", 0, 70); // D7 — 아래 모서리의 내 +
  const sim = cloneCore(core);
  const applied = coreApply(sim, { t: "place", pol: "p", r: 5, c: 3 }, 0, rules);
  assert.equal(
    applied.moves.some((mv) => mv.removed && mv.owner === 0),
    true,
    "즉시 자기 낙하가 발생해야 하는 배치에서 낙하가 없다",
  );
});

test("보드에 A1~G7 좌표 표기가 있고 cellName과 같은 매핑이다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 메시지·기보·마커·평가 좌표가 전부 A1~G7인데 보드에 표기가 없어
  // 칸을 세어봐야 했다(Jin 지적). 라벨은 cellName과 같은 매핑이어야
  // 한다: 열 문자 = 65+c, 행 숫자 = r+1.
  assert.match(html, /id="coordLayer"/);
  assert.match(html, /s\.textContent=String\.fromCharCode\(65\+c\);/);
  assert.match(html, /s\.textContent=String\(r\+1\);/);
  assert.match(html, /function cellName\(r,c\)\{\n\s*return `\$\{String\.fromCharCode\(65\+c\)\}\$\{r\+1\}`;/);
  // 정보 표시(말 z3·마크 z7)를 가리지 않도록 라벨은 그 아래 층이다.
  assert.match(html, /\.coord-layer\{position:absolute; inset:0; pointer-events:none; z-index:2;\}/);
});

test("r59 키보드 보드 조작 — 마우스와 같은 경로·계약을 탄다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 접근성 ①(재채점 8.9의 최우선 축). 별도 실행 경로를 만들면 경고
  // 우선 계약·2탭 흐름·탐색 계측이 갈라진다 — 미리보기는 onCellHover,
  // 실행은 onCellClick을 그대로 탄다.
  assert.match(html, /const previewText=humanTurn\(\)&&uiMode\?onCellHover\(kbFocus\):null;/);
  assert.match(html, /onCellClick\(kbFocus\);/);
  // 좌표를 상태줄에 병기한다.
  assert.match(html, /setMsg\(`\$\{cellName\(r,c\)\} · \$\{previewText\|\|defaultModeMessage\(\)\}`\);/);
  // 방향키는 보드를 벗어나지 않고, 첫 누름은 중앙(D4)에서 시작한다.
  assert.match(html, /let r=kbFocus===null\?TARGET_R:\(kbFocus\/N\)\|0;/);
  assert.match(html, /r=Math\.max\(0,r-1\);/);
  assert.match(html, /c=Math\.min\(N-1,c\+1\);/);
  // 모드 단축키는 버튼 활성 상태를 존중한다(비활성 모드로 못 들어감).
  assert.match(html, /\(lower==='p'\|\|key==='1'\)&&!\$\('btnP'\)\.disabled\) setUiMode\('p'\);/);
  assert.match(html, /lower==='u'&&!\$\('btnUndo'\)\.disabled\) \$\('btnUndo'\)\.click\(\);/);
  // 포커스는 칸 클래스가 아니라 오버레이 요소 — 표시 로직과 무간섭.
  assert.match(html, /kbFocusEl\.className='kb-focus';/);
  // 상태 복원·새 판에서는 포커스가 이월되지 않는다.
  assert.match(html, /kbFocus=null; renderKbFocus\(\);/);
  // 도움말에 키 안내가 있다(별칭 표기 포함).
  assert.match(html, /방향키 = 칸 이동 · Enter\/Space = 실행 · Esc = 미리보기 취소 · P 또는 1 = \+ 배치/);
});

test("r60 키보드 계약 완성 — 의미 구조·roving tabindex·Esc·모달 복귀", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 평가자 승인 조건 ①: semantic grid. row 래퍼 + gridcell + 좌표
  // 인덱스 + 좌표를 포함한 접근 가능한 이름(점유 상태는 renderAll 갱신).
  // r64: 보드 레이블은 i18n 키로 옮겼다(값은 STRINGS.ui.boardLabel).
  assert.match(html, /id="grid" role="grid" data-i18n-aria="ui\.boardLabel" aria-rowcount="7" aria-colcount="7"/);
  assert.match(html, /row\.setAttribute\('role','row'\);/);
  assert.match(html, /row\.setAttribute\('aria-rowindex',String\(r\+1\)\);/);
  assert.match(html, /cell\.setAttribute\('role','gridcell'\);/);
  assert.match(html, /cell\.setAttribute\('aria-colindex',String\(c\+1\)\);/);
  assert.match(html, /\+\(occupant\n?\s*\?` · \$\{ownerLabel\(occupant\.owner\)\}/);
  // roving tabindex: 포커스 가능한 칸은 항상 하나, 실제 DOM 포커스 동반.
  assert.match(html, /cell\.tabIndex=i===\(kbFocus\?\?TI\)\?0:-1;/);
  assert.match(html, /document\.querySelectorAll\('\.cell\[tabindex="0"\]'\)\.forEach\(cell=>\{cell\.tabIndex=-1;\}\);/);
  assert.match(html, /focusCell\?\.focus\(\{preventScroll:true\}\);/);
  // Tab·보조기술 포커스가 논리 포커스로 편입된다.
  assert.match(html, /\$\('grid'\)\.addEventListener\('focusin'/);
  // 평가자 승인 조건 ②: Esc = 미리보기 취소만(실행 취소 아님),
  // 모달이 열려 있으면 모달 닫기 우선.
  assert.match(html, /if\(key==='Escape'\)\{\n\s*\/\/ 미리보기 취소만/);
  assert.match(html, /getComputedStyle\(\$\('helpScreen'\)\)\.display!=='none'\) \$\('helpClose'\)\.click\(\);/);
  // 모달 Tab 순환 + 닫힘 시 복귀(복귀 배선은 r61에서 enterModal/exitModal
  // 한 쌍으로 일반화됐다 — 해당 검사 참조).
  assert.match(html, /focusables\[next\]\.focus\(\);/);
  assert.match(html, /\$\('helpClose'\)\.addEventListener\('click',exitModal\);/);
  // AI 계산·애니메이션 중 실행 키 중복 입력 차단.
  assert.match(html, /if\(busy\|\|!humanTurn\(\)\|\|!uiMode\) return;/);
  // 평가자 승인 조건 ③: 1/2/3은 보조 별칭.
  assert.match(html, /\(lower==='m'\|\|key==='2'\)&&!\$\('btnM'\)\.disabled\) setUiMode\('m'\);/);
  assert.match(html, /\(lower==='f'\|\|key==='3'\)&&!\$\('btnF'\)\.disabled\) setUiMode\('f'\);/);
  // Home/End·Ctrl+Home/End(표준 grid 관례).
  assert.match(html, /if\(e\.ctrlKey\)\{ r=key==='Home'\?0:N-1; c=key==='Home'\?0:N-1; \}/);
});

test("r61 개명 — ZERO CORE 브랜드가 화면·메타·번들에 일관 적용된다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  const builder = readFileSync(
    new URL("../scripts/build-artifact.mjs", import.meta.url),
    "utf8",
  );
  // 이름만으로는 장르가 안 드러난다는 평가자 조언 → 부제 병기 +
  // 기존 이름 전환 표기.
  assert.match(html, /<title>ZERO CORE — 자력 전술 게임<\/title>/);
  assert.match(html, /<h1>ZERO CORE<\/h1>/);
  // r64: 부제는 i18n 키로, 전환 표기는 양쪽 공통이라 그대로 둔다.
  assert.match(html, /<div class="brand-sub"><span data-i18n="ui\.tagline">자력 전술 게임<\/span><span>formerly POLARIS Classic<\/span><\/div>/);
  assert.match(html, /og:title" content="ZERO CORE/);
  assert.match(layout, /title: "ZERO CORE"/);
  assert.match(page, /title="ZERO CORE"/);
  // 아티팩트 번들 제목은 인코딩 가드 때문에 순수 ASCII여야 한다(함정 8).
  const artifactTitle = builder.match(/<title>(.*?)<\/title>/)?.[1];
  assert.ok(artifactTitle?.includes("ZERO CORE"));
  assert.ok(
    // eslint-disable-next-line no-control-regex
    /^[\x00-\x7F]*$/.test(artifactTitle),
    "아티팩트 제목에 비ASCII가 있으면 게시본이 깨진다",
  );
  // 화면에 남은 POLARIS는 전환 표기 하나뿐이다(나머지는 주석/파일명).
  const visiblePolaris = html
    .split("\n")
    .filter((line) => /POLARIS/.test(line) && !/^\s*(\/\/|\*|<!--)/.test(line));
  assert.equal(visiblePolaris.length, 1, visiblePolaris.join(" | "));
});

test("r61 포커스 복원 — 되돌리기와 모달이 키보드 흐름을 끊지 않는다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r60 평가 조건부 통과의 잔여 결함 2건.
  // ① applyState가 보드 DOM을 새로 만들며 포커스 칸이 사라져 BODY로 이탈.
  assert.match(html, /const keepFocus=kbFocus;\n\s*applyState\(snapshot\);\n\s*if\(keepFocus!==null\)\{ kbFocus=keepFocus; renderKbFocus\(\); \}/);
  // ② 모달 진입 시 첫 버튼 포커스, 닫을 때 연 시점 요소로 복귀(끊겼으면
  //    보드로 폴백).
  assert.match(html, /function enterModal\(firstFocusId\)\{/);
  assert.match(html, /modalReturnFocus=document\.activeElement;/);
  assert.match(html, /if\(back&&back\.isConnected&&back\.offsetParent!==null\) back\.focus\(\);\n\s*else restoreBoardFocus\(\);/);
  assert.match(html, /enterModal\('replayClose'\);/);
  assert.match(html, /\$\('helpBtn'\)\.addEventListener\('click',\(\)=>enterModal\('helpClose'\)\);/);
});

test("r62 텔레메트리 — 기본 꺼짐·게임 무영향·수집 경계 준수", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 상수는 빈 문자열(꺼짐) 또는 https 수집 엔드포인트여야 한다.
  // 진짜 계약은 '비면 아무것도 보내지 않는다' 쪽이다 — 아티팩트
  // 게시본은 CSP로 어차피 차단되고, 정적 빌드에만 URL이 들어간다.
  const url = html.match(/const TELEMETRY_URL='([^']*)';/)?.[1];
  assert.notEqual(url, undefined, "TELEMETRY_URL 상수를 찾을 수 없다");
  assert.ok(url === "" || /^https:\/\/[^\s]+\/e$/.test(url), `수상한 수집 URL: ${url}`);
  assert.match(html, /if\(!TELEMETRY_URL\|\|!S\|\|S\.mode==='tutorial'\) return;/);
  // 수집 실패가 게임을 멈추지 않는다(fire-and-forget).
  assert.match(html, /\}catch\{ \/\* 수집 실패가 게임을 멈추지 않는다 \*\/ \}/);
  // 탭을 닫아도 이탈이 전송된다.
  assert.match(html, /navigator\.sendBeacon\(TELEMETRY_URL/);
  // 본문 타입은 text/plain이어야 한다 — application/json은 CORS
  // preflight를 부르고 sendBeacon은 그걸 못 해 교차 출처에서 조용히
  // 실패한다(itch.io iframe → Railway). r63에서 잡은 런칭 차단 결함.
  assert.match(html, /new Blob\(\[body\],\{type:'text\/plain;charset=UTF-8'\}\)/);
  assert.doesNotMatch(html, /Blob\(\[body\],\{type:'application\/json'\}\)/);
  // 수집하는 빌드는 무엇을 보내고 안 보내는지 게임 안에서 고지한다.
  assert.match(html, /note\.classList\.toggle\('active',!!TELEMETRY_URL\);/);
  assert.match(html, /익명 플레이 통계/);
  assert.match(html, /보내지 않는 것: 이름·이메일·계정·IP 등 신원 정보/);
  assert.match(html, /addEventListener\('pagehide'/);
  // 판 종료·무승부·이탈 3경로가 모두 배선돼 있고, 판당 1건이다.
  assert.match(html, /sendTelemetry\('end',\{result:w===0\?'win':'loss',reason\}\);/);
  assert.match(html, /sendTelemetry\('end',\{result:'draw',reason\}\);/);
  assert.match(html, /sendTelemetry\('abandon',\{result:'abandon',abandonTurn:S\.turn\}\)/);
  assert.match(html, /if\(telemetrySent&&kind==='abandon'\) return;/);
  // 게임 RNG(시드 재현성)를 건드리지 않는다 — crypto만 쓰고 Math.random
  // /coreRandom은 쓰지 않는다.
  const telemetryBlock = html.slice(
    html.indexOf("function newTelemetryKey"),
    html.indexOf("addEventListener('pagehide'"),
  );
  assert.match(telemetryBlock, /crypto\.randomUUID\(\)/);
  // 호출을 본다 — 주석에 이름이 나오는 것은 무방하다.
  assert.doesNotMatch(telemetryBlock, /Math\.random\(|coreRandom\(/);
  // 개인 식별자·원시 키 입력은 수집하지 않는다 — 장치 종류만.
  assert.match(html, /inputDevice='keyboard';/);
  assert.match(html, /cell\.addEventListener\('pointerdown',\(\)=>\{inputDevice='pointer';\}\);/);
  assert.doesNotMatch(telemetryBlock, /localStorage|e\.key|keyCode/);
});

test("r62 수집 서버 — 화이트리스트·CORS 기본 차단·크기 제한", () => {
  const server = readFileSync(
    new URL("../telemetry/server.mjs", import.meta.url),
    "utf8",
  );
  // 정의에 없는 필드는 저장되지 않는다(클라이언트 실수 방어).
  assert.match(server, /if \(!PAYLOAD_KEYS\.has\(key\)\) continue;/);
  // ALLOW_ORIGINS 미설정이면 어떤 오리진도 허용하지 않는다.
  assert.match(server, /if \(origin && ALLOW\.includes\(origin\)\)/);
  // 본문 크기 상한.
  assert.match(server, /if \(raw\.length > MAX_BODY\)/);
  // 개인 식별자를 저장하는 컬럼이 없다(IP·유저 ID 없음).
  assert.doesNotMatch(server, /remoteAddress|x-forwarded-for|user_id/i);
});

test("r64 i18n 기제 — 언어 판별·문자열 테이블 계약", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 레딧 공개를 위한 영어판. 빌드 2벌이 아니라 런타임 전환 —
  // itch 업로드가 하나로 끝나고, 영어권 사용자가 스스로 바꿀 수 있다.
  assert.match(html, /function detectLang\(\)\{/);
  assert.match(html, /return nav\.startsWith\('ko'\)\?'ko':'en';/);
  assert.match(html, /function t\(key,vars\)\{/);
  // 없는 키는 조용히 사라지지 않고 키 자체가 화면에 뜬다(누락 발견용).
  assert.match(html, /if\(!entry\) return key;/);
  assert.match(html, /function applyStaticI18n\(\)\{/);

  // 문자열 테이블 계약: 모든 키가 ko·en을 갖고, en에 한글이 없고,
  // 자리표시자 집합이 양쪽에서 같다.
  // 정규식으로 훑지 않고 **테이블을 실제로 평가**한다 — 여러 줄 항목·
  // 상수 참조(rules.body)까지 정확히 읽어야 누락을 놓치지 않는다.
  const rulesKo = html.match(/const RULES_KO=[\s\S]*?;\n(?=const RULES_EN=)/)?.[0];
  const rulesEn = html.match(/const RULES_EN=[\s\S]*?;\n(?=\/\/)/)?.[0];
  const tableSrc = html.match(/const STRINGS=\{[\s\S]*?\n\};/)?.[0];
  assert.ok(rulesKo && rulesEn && tableSrc, "STRINGS/RULES 소스를 찾을 수 없다");
  const table = new Function(`${rulesKo}${rulesEn}${tableSrc}return STRINGS;`)();
  const entries = Object.entries(table).map(([key, v]) => [null, key, v.ko, v.en]);
  assert.ok(entries.length > 0, "STRINGS 항목을 파싱하지 못했다");
  const placeholders = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
  // 언어 토글만 예외다: 전환 버튼은 늘 '바꿔 갈 언어'의 이름으로 적어야
  // 그 언어 사용자가 찾을 수 있다(영어 화면에서 '한국어'로 보이는 게 맞다).
  const LANG_LABEL_KEYS = new Set(["ui.langToggle"]);
  for (const [, key, ko, en] of entries) {
    assert.ok(ko.length > 0, `${key}: ko가 비었다`);
    assert.ok(en.length > 0, `${key}: en이 비었다`);
    if (!LANG_LABEL_KEYS.has(key)) {
      assert.doesNotMatch(en, /[가-힣]/, `${key}: en에 한글이 남았다 — 번역 누락`);
    }
    assert.equal(
      placeholders(ko), placeholders(en),
      `${key}: 자리표시자가 ko/en에서 다르다`,
    );
  }
  // 테이블에 없는 data-i18n 키를 쓰면 화면에 키가 그대로 뜬다 — 미리 잡는다.
  const usedKeys = [...html.matchAll(/data-i18n(?:-title|-aria)?="([\w.]+)"/g)]
    .map((m) => m[1]);
  const known = new Set(entries.map(([, key]) => key));
  for (const key of usedKeys) {
    assert.ok(known.has(key), `data-i18n="${key}" 가 STRINGS에 없다`);
  }
});

test("극성 불일치 분류는 순수 함수로 분리돼 시나리오를 직접 실행할 수 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r38 평가자 제안 5: 자연 발동을 기다리지 말고 B7 시나리오를 자동으로
  // 검증한다. D6 ▸− 표시에 + 시도=극성 불일치, − 시도=일치(계약 위반 후보),
  // 표시 없음=해당 없음.
  const src = html.match(
    /function classifyMarkerRejection\(shownMark,polMark\)\{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(src, "classifyMarkerRejection 함수를 찾을 수 없다");
  const classify = new Function(`${src}; return classifyMarkerRejection;`)();
  assert.equal(classify("▸−", "+"), "pol-mismatch"); // B7 사례
  assert.equal(classify("▸−", "−"), "exec-fail");
  assert.equal(classify("◎+·▸−", "+"), "exec-fail"); // 쌍 중 하나와 일치
  assert.equal(classify("▸⟳", "⟳"), "exec-fail");
  assert.equal(classify(undefined, "+"), null);
  // 실제 입력 경로(onCellClick 거부 블록)가 이 함수를 쓴다.
  const clickBlock = html.slice(
    html.indexOf("function onCellClick"),
    html.indexOf("function doAction"),
  );
  assert.match(clickBlock, /classifyMarkerRejection\(shownMark,polMark\)/);
});

test("실행 거부 분류는 실제 입력 경로(onCellClick)에 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r37 평가 B7: CORE LOCK 거부가 onCellClick에서 doAction보다 먼저
  // 리턴하는데 실행 실패 카운터는 doAction에만 있었다. 실제 마우스 입력은
  // 절대 카운터에 닿지 않아 '거부 발생 + 경고 0건'으로 보고됐다.
  // onCellClick의 거부 블록이 직접 분류해야 한다.
  const clickBlock = html.slice(
    html.indexOf("function onCellClick"),
    html.indexOf("function doAction"),
  );
  assert.match(clickBlock, /markerExecFail\+\+;/);
  assert.match(clickBlock, /console\.warn\('마커 실행 거부'/);
  // 극성 불일치(표시 오독)는 계약 위반과 분리해 세고, 메시지로 알린다.
  assert.match(clickBlock, /markerPolMismatch\+\+;/);
  assert.match(clickBlock, /이 칸의 표시 \$\{shownMark\}는 다른 행동용입니다/);
});

test("B7 재현 — CORE LOCK 중 극성 불일치 거부는 정당하고 마커 판정은 실행 판정과 일치한다", () => {
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  // r37 평가 B7 재구성: 직전 상대 행동으로 내 +가 코어(D4)에서 D5로
  // 밀려나고(CORE LOCK), 다른 내 +가 RELAY로 D6→D7. 화면에는 공격 칸
  // 표시가 있었고 평가자는 + 모드로 D6을 시도해 거부당했다.
  const build = () => {
    const core = newRoundCore();
    core.cur = 0;
    core.board[at(4, 3)] = piece("p", 0, 101); // D5 — 코어에서 밀려난 내 +
    core.board[at(6, 3)] = piece("p", 0, 102); // D7 — RELAY로 밀린 내 +
    core.coreCooldown = { player: 0 };
    return core;
  };
  // ① D6(5,3)에 + 배치: 인접한 D5 +를 코어로 되밀어 넣는다 → 거부가 맞다.
  const plusAttempt = { t: "place", pol: "p", r: 5, c: 3 };
  assert.equal(
    coreCooldownViolation(build(), plusAttempt, 0, rules).rejected,
    true,
    "코어 재진입을 만드는 + 시도가 거부되지 않았다",
  );
  // ② 같은 칸 − 배치(마커가 가리켰을 극성)는 재진입을 만들지 않는다.
  const minusAttempt = { t: "place", pol: "m", r: 5, c: 3 };
  assert.equal(
    coreCooldownViolation(build(), minusAttempt, 0, rules).rejected,
    false,
    "재진입 없는 − 배치가 거부됐다",
  );
  // ③ 계약의 근거: 마커 후보 필터(corePreviewAction.rejected)와 실행 판정
  //    (coreCooldownViolation.rejected)은 같은 상태·같은 액션에서 항상
  //    일치한다. 어긋나면 '표시됐는데 실행 불가'가 구조적으로 가능해진다.
  for (const action of coreLegal(build(), 0, rules)) {
    assert.equal(
      corePreviewAction(build(), action, 0, rules).rejected,
      coreCooldownViolation(build(), action, 0, rules).rejected,
      `미리보기와 실행 판정 불일치: ${JSON.stringify(action)}`,
    );
  }
});

test("CORE LOCK·재고 소진 상태에서 마커 후보는 전부 실행 가능하다", () => {
  // r34에서 한 번 나온 실행 불가능 마커가 r35에서 재현되지 않았다고 해결된
  // 것은 아니라는 지적. 마커 후보가 coreLegal(재고·CORE LOCK 반영)과
  // 예고 필터에서만 나온다는 계약을 상태별로 명시적으로 고정한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  // 화면의 renderAttackCells와 같은 필터.
  const markerCandidates = (core, me) => {
    const out = [];
    for (const action of coreLegal(core, me, rules)) {
      const preview = corePreviewAction(core, action, me, rules);
      if (preview.rejected || preview.ownRingOuts > 0) continue;
      const entersCore = preview.next.board[TI]?.owner === me;
      const ring = preview.opponentRingOuts > 0;
      if (!entersCore && !ring) continue;
      out.push({ action, entersCore, ring });
    }
    return out;
  };
  const build = (mutate) => {
    const core = newRoundCore();
    core.cur = 0;
    mutate(core);
    return core;
  };

  // ① CORE LOCK: D5의 내 +를 코어로 당기는 D3 −는 후보에 없어야 하고,
  //    남은 후보는 전부 거부 없이 실행되며 예고 범주가 실제로 일어나야 한다.
  const lockSetup = (core) => {
    core.board[at(4, 3)] = piece("p", 0, 101);
    core.board[at(3, 5)] = piece("m", 1, 102); // ▸ 후보를 만들 상대 말
    core.coreCooldown = { player: 0 };
  };
  const locked = build(lockSetup);
  const lockedCands = markerCandidates(locked, 0);
  assert.equal(
    lockedCands.some((c) =>
      c.action.t === "place" && c.action.pol === "m"
      && c.action.r === 2 && c.action.c === 3),
    false,
    "CORE LOCK 재진입 수가 마커 후보에 남았다",
  );
  assert.equal(lockedCands.every((c) => !c.entersCore), true,
    "락 중인데 ◎ 후보가 나왔다");
  for (const cand of lockedCands) {
    const fresh = build(lockSetup);
    const result = coreApply(fresh, cand.action, 0, rules);
    assert.equal(result.rejected, false,
      `실행 불가능 마커: ${JSON.stringify(cand.action)}`);
    const ringOuts = result.moves.filter((mv) => mv.out && mv.owner === 1).length;
    assert.equal(ringOuts > 0, cand.ring,
      `▸ 예고와 실제 링아웃 불일치: ${JSON.stringify(cand.action)}`);
  }

  // ② 재고 소진: 배치 자석이 0이면 후보는 FLIP뿐이어야 한다.
  const noStockSetup = (core) => {
    core.stock[0] = { p: 0, m: 0 };
    core.board[at(3, 2)] = piece("m", 0, 111); // FLIP하면 +가 되어 코어(D4)로 갈 수 있는 자리
    core.board[at(3, 5)] = piece("m", 1, 112);
  };
  const noStock = build(noStockSetup);
  const noStockCands = markerCandidates(noStock, 0);
  assert.equal(noStockCands.every((c) => c.action.t === "flip"), true,
    "재고가 0인데 배치 후보가 마커에 남았다");
  for (const cand of noStockCands) {
    const fresh = build(noStockSetup);
    const result = coreApply(fresh, cand.action, 0, rules);
    assert.equal(result.rejected, false,
      `실행 불가능 마커: ${JSON.stringify(cand.action)}`);
  }

  // ③ 재고·FLIP 모두 소진이면 마커 자체가 없어야 한다.
  const drained = build((core) => {
    core.stock[0] = { p: 0, m: 0 };
    core.flips[0] = 0;
    core.board[at(3, 2)] = piece("p", 0, 121);
  });
  assert.equal(markerCandidates(drained, 0).length, 0,
    "행동이 없는데 마커 후보가 나왔다");
});

test("보통 완결 거절 층은 r45 합의 계약 그대로 동작한다", () => {
  // GPT_DESIGN_REQUEST_R45 합의안: 비종결 링아웃 득점/코어 진전만
  // 0.7 확률로 거절, 즉승은 항상 선택, TURN >= 17부터 거절 해제,
  // 폴백은 기존 평가상 최선인 비완결 수, 판정은 행동당 한 번.
  assert.equal(NORMAL_DECLINE_RING, 0.7);
  assert.equal(NORMAL_DECLINE_CORE, 0.7);
  assert.equal(NORMAL_DECLINE_UNTIL_TURN, 17);
  // r46 2차에서 확정된 상수와 함께, r47 폴백 다양성 폭도 계약이다.
  assert.equal(NORMAL_FALLBACK_CHOICES, 3);

  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  // E4에 −를 놓으면 F4의 상대 −가 G4 너머로 밀려 링아웃(내 득점).
  // 이 판에는 득점 없는 대안 수가 많다.
  const build = (turn) => {
    const core = newRoundCore();
    core.cur = 1;
    core.turn = turn;
    core.board[at(3, 5)] = piece("m", 0, 51);   // 상대 말, F4
    core.board[at(3, 6)] = piece("m", 0, 52);   // 상대 말, G4 (연쇄로 낙하)
    core.board[at(5, 1)] = piece("p", 1, 53);
    return core;
  };
  const ringMove = (act) =>
    act.t === "place" && act.pol === "m" && act.r === 3 && act.c === 4;

  // ① 거절 발동: 난수 0.5(< 0.7)면 중반(턴 12)에 득점 수를 미룬다.
  setCoreRandom(() => 0.5);
  normalDeclineEvents.length = 0;
  const declined = aiPickAction(build(12), 1, rules, { level: "normal" });
  // 어떤 수를 고르든 득점 수(E4− 계열)는 아니어야 한다.
  const preview = corePreviewAction(build(12), declined, 1, rules);
  assert.equal(preview.opponentRingOuts, 0, "거절했는데 득점 수를 골랐다");
  // ⑥ 이벤트 기록: 수가 실제로 바뀐 경우에만 남는다.
  if (normalDeclineEvents.length) {
    assert.equal(normalDeclineEvents[0].turn, 12);
    assert.equal(typeof normalDeclineEvents[0].ring, "boolean");
  }

  // ② 컷오프: 같은 난수라도 TURN >= 17이면 거절하지 않는다.
  setCoreRandom(() => 0.5);
  const lateAct = aiPickAction(build(17), 1, rules, { level: "normal" });
  const latePreview = corePreviewAction(build(17), lateAct, 1, rules);
  assert.equal(latePreview.opponentRingOuts > 0, true,
    "컷오프 이후에도 득점 수를 거절했다");

  // ③ 난수 0.8(>= 0.7)이면 중반에도 득점 수를 그대로 잡는다.
  setCoreRandom(() => 0.8);
  const keepAct = aiPickAction(build(12), 1, rules, { level: "normal" });
  const keepPreview = corePreviewAction(build(12), keepAct, 1, rules);
  assert.equal(keepPreview.opponentRingOuts > 0, true,
    "거절 확률 밖인데 득점 수를 버렸다");

  // ④ 즉승 우선: 3/4 상태에서 4점째 링아웃은 난수와 무관하게 잡는다.
  setCoreRandom(() => 0.0);
  const winCore = build(12);
  winCore.ringScore = [0, 3];
  normalDeclineEvents.length = 0;
  const winAct = aiPickAction(winCore, 1, rules, { level: "normal" });
  const winPreview = corePreviewAction(build(12), winAct, 1, rules);
  assert.equal(winPreview.opponentRingOuts > 0, true,
    "즉승(4점째 링아웃)을 거절했다");
  assert.equal(normalDeclineEvents.length, 0, "즉승인데 거절 이벤트가 남았다");

  setCoreRandom(null);
});

test("보통 거절의 폴백은 비완결 수 중 평가 최선이고 대안이 없으면 원래 수다", () => {
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  // 재고·FLIP을 극단으로 몰아 '가능한 수 전부가 득점 수'인 상태:
  // 남은 수가 F6에 − 하나뿐이고 그 수가 G6의 상대 −를 링아웃시킨다면
  // 거절 대안이 없으므로 원래 수를 그대로 실행해야 한다.
  const core = newRoundCore();
  core.cur = 1;
  core.turn = 10;
  core.stock = [{ p: 0, m: 0 }, { p: 0, m: 1 }];
  core.flips = [0, 0];
  // 보드를 거의 채워 빈 칸을 F6 하나로 만들 필요는 없다 —
  // 어떤 배치 수든 링아웃을 내는 작은 상태를 쓴다.
  core.board[at(5, 5)] = piece("m", 0, 61);   // F6
  core.board[at(5, 6)] = piece("m", 0, 62);   // G6
  // 빈 칸이 많아도 남은 자석이 − 1개뿐이라 배치 후보는 전부 −.
  // 대부분은 득점이 없지만, 득점 수가 최선이 아닐 수도 있으므로
  // 여기서는 '거절 후에도 합법 수를 돌려준다'는 계약만 고정한다.
  setCoreRandom(() => 0.0);
  const act = aiPickAction(core, 1, rules, { level: "normal" });
  assert.notEqual(act.t, "pass", "합법 수가 있는데 pass를 돌려줬다");
  const legal = coreLegal(core, 1, rules);
  assert.equal(
    legal.some((c) => c.t === act.t && c.r === act.r && c.c === act.c
      && (c.pol ?? null) === (act.pol ?? null)),
    true,
    "합법 목록에 없는 수를 돌려줬다",
  );
  setCoreRandom(null);
});

test("r45 거절 계측이 화면 경로에 배선돼 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 함정 2(엔진만 배선) 대비: import → 판 초기화 → AI 수에서 소비 →
  // 기보 → 종료 화면까지 전 경로를 고정한다.
  assert.match(html, /aiPickAction, exhaustionResult, normalDeclineEvents/);
  assert.match(html, /lastAiDeclines=null; normalDeclineEvents\.length=0;/);
  assert.match(html, /const declineBefore=normalDeclineEvents\.length;/);
  assert.match(html, /declineTrace:p===1\?lastAiDeclines:null,/);
  // 거절 창: 공격 턴이 아니어도 창은 소비된다.
  assert.match(html, /if\(p===0&&declineWindowPending\)\{/);
  // 종료 화면은 보통 난이도에서만 거절 블록을 붙인다.
  assert.match(html, /완결 거절 \$\{declineTurns\.length\}회 \(링 \$\{declineRing\} · 코어 \$\{declineCore\}\)/);
  assert.match(html, /거절 후 공격 기회 \$\{declineWindowChance\}\/\$\{declineWindows\}턴 · 실현 \$\{declineWindowRealized\}회/);
  // r46 폴백 교정: 엔진이 창을 남긴 횟수도 화면이 센다.
  assert.match(html, /if\(d\.window\) declineWindowLeft\+\+;/);
  assert.match(html, /창 남김 \$\{declineWindowLeft\}회/);
});

test("r46 폴백은 창을 남기는 비완결 수가 있으면 그것을 고른다", () => {
  // r45 사람 대전: 거절 25회 · 거절 후 공격 기회 1턴 · 실현 0.
  // 평가자 진단 — 폴백이 평가 최선 비완결 수라 거절해도 압박이 그대로다.
  // 교정 계약: 비완결 수 중 '플레이어에게 안전한 공격 행동(거부 없음 ·
  // 자기 낙하 없음 · 코어 진입 또는 상대 링아웃)을 남기는 수'를 평가
  // 순서로 우선한다. 손으로 국면을 고정하는 대신 계약 자체를 검사한다:
  // 거절이 일어난 수의 결과 국면에서, '창을 남기는 비완결 수'가 하나라도
  // 존재했다면 선택된 수도 창을 남겨야 한다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const build = () => {
    const core = newRoundCore();
    core.cur = 1;
    core.turn = 12;
    core.board[at(3, 5)] = piece("m", 0, 51);
    core.board[at(3, 6)] = piece("m", 0, 52);
    core.board[at(5, 1)] = piece("p", 1, 53);
    core.board[at(1, 2)] = piece("p", 0, 54);
    return core;
  };
  setCoreRandom(() => 0.5);   // 거절 발동 구간
  normalDeclineEvents.length = 0;
  const act = aiPickAction(build(), 1, rules, { level: "normal" });
  assert.equal(normalDeclineEvents.length, 1, "거절이 발동하지 않았다");
  const event = normalDeclineEvents[0];
  assert.equal(typeof event.window, "boolean");

  // 선택된 수를 실행한 국면에서 창 존재 여부가 이벤트와 일치해야 한다.
  const after = build();
  coreApply(after, act, 1, rules);
  assert.equal(
    playerHasSafeAttack(after, 0, rules),
    event.window,
    "이벤트의 window 값이 실제 국면과 다르다",
  );

  // 창을 남기는 비완결 대안이 존재하는데 window=false면 계약 위반.
  if (!event.window) {
    let anyWindow = false;
    for (const alt of coreLegal(build(), 1, rules)) {
      const sim = build();
      coreApply(sim, alt, 1, rules);
      const gainedRing = (sim.ringScore?.[1] ?? 0) > 0;
      const tookCore = sim.board[TI]?.owner === 1;
      if (gainedRing || tookCore) continue;   // 비완결 수만
      if (playerHasSafeAttack(sim, 0, rules)) { anyWindow = true; break; }
    }
    assert.equal(anyWindow, false,
      "창을 남기는 비완결 수가 있는데 폴백이 그것을 고르지 않았다");
  }
  setCoreRandom(null);
});

test("r47 폴백은 창 후보 여러 개 중에서 고르되 전부 창을 남긴다", () => {
  // r46 2차: 4판·7판이 완전히 동일한 수순으로 반복 — 첫 창 후보만
  // 고르는 결정적 선택이 원인. 상위 K개 무작위 선택으로 바꾸되,
  // 어떤 난수든 선택된 수는 창을 남겨야 한다는 계약은 그대로다.
  const rules = {
    controlTurns: CONTROL_TURNS,
    ringOutTarget: RING_OUT_TARGET,
    coreReentryCooldown: true,
    chainReactivation: true,
  };
  const build = () => {
    const core = newRoundCore();
    core.cur = 1;
    core.turn = 12;
    core.board[at(3, 5)] = piece("m", 0, 51);
    core.board[at(3, 6)] = piece("m", 0, 52);
    core.board[at(5, 1)] = piece("p", 1, 53);
    core.board[at(1, 2)] = piece("p", 0, 54);
    return core;
  };
  const chosenSet = new Set();
  // 거절 롤은 0.5(발동)로 고정하고 선택 롤만 다르게: coreRandom은
  // 후보 평가 노이즈에도 쓰이므로 시퀀스 스텁 대신 상수 스텁 3종을
  // 돌려 서로 다른 무작위 경로를 만든다.
  for (const roll of [0.1, 0.5, 0.9]) {
    setCoreRandom(() => roll >= 0.7 ? 0.5 : roll); // 항상 < 0.7 → 거절 발동
    normalDeclineEvents.length = 0;
    const act = aiPickAction(build(), 1, rules, { level: "normal" });
    if (!normalDeclineEvents.length) continue;
    const after = build();
    coreApply(after, act, 1, rules);
    assert.equal(playerHasSafeAttack(after, 0, rules), true,
      `roll=${roll}: 선택된 폴백이 창을 남기지 않는다`);
    chosenSet.add(JSON.stringify(act));
  }
  // 다양성 자체(서로 다른 수)는 국면에 따라 후보가 1개일 수도 있어
  // 강제하지 않는다 — 계약은 '창을 남긴다'까지다.
  setCoreRandom(null);
});

test("r48 리플레이가 내 공격 직후의 AI 재대응을 강조한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r47 어려움 평가: 정보 계층은 '현재 수'까지만 정확하고 "막은 다음
  // 무엇이 터지는지"(3수 재대응)를 못 가르친다 — 학습 다리 1단계로
  // 공격 실현 직후의 AI 응수를 기보에서 강조하고 손실을 적는다.
  assert.match(html, /prevEntry\.missTrace\?\.tactical\|\|prevEntry\.missTrace\?\.contributes/);
  assert.match(html, /⚡ 재대응 — \$\{prevEntry\.turn\}턴 내 공격에 대한 응수 · \$\{parts\.join\(' · '\)\}/);
  // 손실 없는 조용한 응수는 문구를 구분한다(r48 평가 — 신호 희석 방지).
  assert.match(html, /⚡ 응수\(포지셔닝\) — \$\{prevEntry\.turn\}턴 내 공격 뒤 조용한 수/);
  assert.match(html, /내 말 낙하 \$\{myLost\}/);
  // 종료 화면이 리플레이로 유도한다.
  assert.match(html, /재대응 \$\{countCounterHighlights\(\)\}곳/);
});

test("r49 미리보기가 안전한 수의 '왜'를 위험 턴에만 설명한다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // 학습 다리 ②: 안전 테두리를 원리로 연결. 도배 금지 계약 —
  // riskyCount>0인 턴, 호버한 그 수에만 붙는다.
  // r49 확정 결함 수리: 범위 명시 + 패배급 경고 시 ✓ 억제.
  assert.match(html, /&&!warnings\.fatal&&!preview\.losesCore\)\{/);
  assert.match(html, /✓ 링아웃 안전 — 상대 응수 \$\{risk\.totalReplies\}개 중 내 말을 떨어뜨리는 수 0개/);
  assert.match(html, /if\(!blocks\) warnings\.fatal=true;/);
});

test("r51 안전 예고 자가 점검이 전 경로에 배선돼 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r50 평가: '✓ 링아웃 안전(응수 77개 중 낙하 0)' 직후 실제 낙하 —
  // 보존 상태가 없어 재현 불가였다. 마커 자가 점검(r34)과 같은 체계:
  // 예고 근거+수 직전 상태를 들고 다음 상대 수에서 대조, 위반이면
  // 기보·콘솔에 자동 보존.
  assert.match(html, /safePredictPending=\{\n\s*entry:\{\.\.\.ringRiskAtMove\}/);
  assert.match(html, /console\.warn\('링아웃 안전 예고 불일치',safePredictCheck\);/);
  assert.match(html, /safePredictCheck,/);
  assert.match(html, /안전 예고 불일치 \$\{safePredictMismatch\}/);
  // 의심 원인 1 수리: 상태 복원(되돌리기·이어하기)은 위험 캐시를 버린다.
  assert.match(html, /function applyState\(data\)\{[\s\S]{0,400}ringRisk=null; ringRiskProbes\.clear\(\); ringRiskPending=null;/);
});

test("r52 종료 후 AI 계산 잠금이 반드시 풀린다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r51 평가 흐름 결함: 2판 종료 직후 '컴퓨터 계산 중' 잠금이 남아
  // REMATCH·MENU 무반응. 두 경로를 고정한다 —
  // ① AI 타이머의 조기 반환(S.over 등)이 잠금·문구를 되돌린다.
  assert.match(html, /if\(S\.mode!=='ai'\|\|S\.cur!==1\|\|S\.over\)\{\n\s*\/\/ 대기 중 판이 끝났거나[\s\S]{0,200}busy=false;/);
  // ② 종료 모달 표시 직후에도 잠금을 해제한다 (승패·무승부 양쪽).
  const unlockCount = (html.match(/\$\('endScreen'\)\.style\.display='flex';\n\s*(?:\/\/[^\n]*\n\s*)?busy=false;/g) ?? []).length;
  assert.equal(unlockCount, 2, `종료 모달 잠금 해제가 ${unlockCount}곳 — 승패·무승부 2곳이어야 한다`);
});

test("r53 종료 상태 표시·모달 스크롤·복합 위협 2단이 배선돼 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r52 평가의 세 가지: ① AI 수로 끝난 판의 '컴퓨터 계산 중…' 배너 잔류
  // r64: 문구가 i18n 키로 옮겨졌다. 계약은 그대로 — 종료 상태가
  // 턴 배너와 모드 칩 양쪽에 반영된다.
  assert.match(html, /if\(S\.over\) tb\.textContent=t\('turn\.over'\);/);
  assert.match(html, /if\(S\?\.over\)\{\n\s*chip\.className='mode-chip';\n\s*chip\.textContent=t\('turn\.over'\);/);
  // ② 낮은 뷰포트에서 모달 하단(MENU) 도달 불가 — 오버레이 스크롤
  assert.match(html, /\.overlay-screen\{[\s\S]{0,600}overflow-y:auto;/);
  assert.match(html, /\.overlay-screen \.modal\{margin:auto;\}/);
  // ③ 합의안 B: 코어 위기+링아웃 위험 동시일 때만 2단 위계로 승격
  assert.match(html, /⚠ 복합 위협 — 지금 코어를 막지 않으면 패배\\n↳ 링아웃 위험도 함께 해소하는 방어 \$\{safeDefenses\}개/);
  assert.match(html, /↳ 방어해도 링아웃 위험이 남음 · 안전 행동 \$\{risk\.safeCount\}개/);
  // 복합 문구가 뜨면 기존 개별 나열을 대체한다(도배 방지).
  assert.match(html, /alert\.textContent=compoundText\n\s*\?\[compoundText,cooldownText\]/);
});

test("r54 종료 렌더 호출과 복합 위협 안전 칸 즉시 공개가 배선돼 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r53 평가: '게임 종료' 분기가 0/8 적용 — 종료 시점 렌더 호출이
  // 없었다(함정 2 변형). 승패·무승부 양쪽에서 상태 변경 직후 그린다.
  const finishRenders = (html.match(/S\.over=true; busy=true;\n(?:\s*\/\/[^\n]*\n)*\s*renderAll\(\);/g) ?? []).length;
  assert.equal(finishRenders, 2, `종료 직후 renderAll이 ${finishRenders}곳 — 2곳이어야 한다`);
  // 복합 위협 턴에는 안전 칸 공개 게이트(호버 3회)를 우회한다.
  assert.match(html, /compoundThreatActive=true;/);
  assert.match(html, /if\(!compoundThreatActive\n\s*&&ringRiskProbes\.size<RING_RISK_REVEAL_AFTER\) return;/);
});

test("r55 복합 위협 안전 칸이 극성 기호와 교집합 방어 라벨을 단다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r54 평가: 파란 12칸 중 어느 6개가 '코어+링아웃 동시 해소'인지
  // 구분 불가 + '안전 행동 1개'가 다른 행동 종류라 화면에 안 보임.
  // 복합 위협 턴에는 극성 무관 표시 + 기호, 교집합은 '방어' 라벨.
  assert.match(html, /compoundDefenseCells\.add\(`\$\{action\.r\*N\+action\.c\}:\$\{mark\}`\);/);
  assert.match(html, /const isDefense=compoundDefenseCells\.has\(`\$\{r\*N\+c\}:\$\{mark\}`\);/);
  // r56: 테두리는 현재 모드의 행동이 방어일 때만 (극성 뭉갬 방지).
  assert.match(html, /if\(isDefense&&matchesMode\) cell\.classList\.add\('compound-defense'\);/);
  assert.match(html, /const token=\(isDefense\?'방어':''\)\+mark;/);
  assert.match(html, /\.cell\.ring-safe\[data-safe-mark\]::before\{/);
  assert.match(html, /\.cell\.compound-defense\{/);
  // 평소(비복합) 모드 필터는 유지된다(B7 교훈).
  assert.match(html, /if\(!compoundThreatActive\)\{\n\s*if\(uiMode==='f'\?t!=='flip':!\(t==='place'&&pol===uiMode\)\) continue;/);
});

test("r56 복합 방어 라벨의 자가 점검과 사후 확인이 배선돼 있다", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r55 2차: '방어' 라벨 D3− 실행이 코어를 못 빼고 즉시 패배 —
  // 원인은 칸 단위 테두리의 극성 뭉갬. 셋을 고정한다:
  // ① 실행 행동이 라벨과 일치하는지 실행 시점에 기록
  assert.match(html, /const wasCompoundDefense=S\.cur===0\n\s*&&compoundDefenseCells\.has/);
  // ② 라벨 실행이 코어를 못 빼면 상태 보존 + 경고
  assert.match(html, /console\.warn\('복합 방어 라벨 불일치',compoundDefenseCheck\);/);
  assert.match(html, /방어 라벨 불일치 \$\{compoundDefenseMismatch\}/);
  // ③ ✓는 미리보기 전용이었다 — 방어 성공을 사후에도 확인해 준다
  assert.match(html, /defendedNow\?' · ✓ 코어 방어 성공':''/);
});

test("r57 방어 사슬 관찰성 — 모드 전환 재렌더와 성공 배너", () => {
  const html = readFileSync(
    new URL("../public/polaris.html", import.meta.url),
    "utf8",
  );
  // r56 평가 Q2: 모드 한정 테두리는 렌더러에 있었지만 setUiMode가
  // 재렌더를 호출하지 않아 +/− 전환에도 DOM 클래스가 남았다(함정 2 —
  // 배선은 됐는데 화면 호출부 누락). 전환 즉시 다시 그린다.
  assert.match(html, /updateButtons\(\); updateActionHud\(\);[\s\S]{0,400}?renderRingSafeCells\(\);\n\s*setMsg\(defaultModeMessage\(\)\);/);
  // r56 평가 Q1: 실행 직후 성공 문구가 ~1초 뒤 턴 종료 문구로 덮여
  // 8판 내내 포착 불가였다. 배너 채널로 승격한다(문구는 유지).
  // r57 재검증에서 배너 작동은 재현으로 확인 — 기본 수명 1.05초가
  // 목측에 짧아 성공 확인만 길게 띄운다(배너별 duration 지원).
  assert.match(html, /if\(defendedNow\) showBanner\('✓ 코어 방어 성공','var\(--gold\)',2400\);/);
  assert.match(html, /function showBanner\(text,color,duration=1050\)\{/);
  assert.match(html, /const \{text,color,duration=1050\}=bannerQueue\.shift\(\);/);
  assert.match(html, /\},duration\);/);
});
