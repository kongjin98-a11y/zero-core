export const N = 7;
export const TARGET_R = 3;
export const TARGET_C = 3;
export const TI = TARGET_R * N + TARGET_C;
export const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]];
export const CONTROL_TURNS = 2;
export const STOCK = 5;
export const FLIP_LIMIT = 3;
export const RING_OUT_TARGET = 4;
export const CORE_ZONE_RADIUS = 2;
// 쉬움 AI가 상대 코어 점령 1/2를 실제로 저지하는 확률.
// 1.0이면 급소 방어를 100% 해내 초보자보다 정확해진다(외부 평가 3판 전패).
// 값을 낮추는 것은 '자살 수를 고르게' 하는 것이 아니라 '위협을 가끔 놓치게'
// 하는 것이다. 자멸 방지 필터는 그대로 유지된다.
export const EASY_CORE_DEFENSE_AWARENESS = 0.6;
// 쉬움이 '승리로 가는 수'를 일부러 피하는 확률.
// 예전 값은 승리 수 회피 0.85, 코어 점령 회피 0.7, 링아웃 회피 0.85였다.
// 즉 두 승리 조건 어느 쪽으로도 나아가지 않아서 판이 자원 소진까지 갔다.
// 실제로 쉬움끼리는 93%가 무승부였고, 외부 평가자도 사람 대전 3판이 전부
// 27턴 무승부로 끝났다. '이길 수 있는데 안 이기는' 것은 쉬운 게 아니라 고장 나
// 보인다. 빈틈은 남기되 결판은 내게 한다.
export const EASY_DECLINE_WIN = 0.15;
export const EASY_DECLINE_CORE = 0.3;
export const EASY_DECLINE_RINGOUT = 0.5;
// 쉬움이 코어 근처(반경 2)에 자기 말을 몇 개까지 두어도 되는가, 그리고 그
// 이상일 때 얼마나 감점하는가. 예전에는 1개 초과를 320씩 깎고 후보 자체를
// '코어 근처 1개 이하'로 걸렀다. 그래서 쉬움은 코어 점령을 준비할 수 없었고
// 판이 무승부로 흘렀다. 결판이 안 나는 것과 약한 것은 다른 문제다.
export const EASY_CORE_ZONE_ALLOWANCE = 2;
export const EASY_EXCESS_DEFENSE_PENALTY = 160;
// 쉬움이 링아웃 획득 자체를 깎던 값. 두 승리 조건 중 하나를 스스로 닫고 있었다.
export const EASY_RINGOUT_PENALTY = 240;
// 쉬움이 '초반에' 코어 점령을 미루는 구간과 그때의 회피 확률.
// 결판을 내게 고친 뒤 외부 평가 8판에서 7패 중 4판이 5~7턴 코어 패배였다.
// 무승부 문제(27턴 소진)는 종반 현상이고 이건 초반 현상이라, 턴으로 갈라
// 다르게 다룬다. 초반에는 코어 마무리를 미루고 종반에는 결판을 낸다.
// 승리 수 회피를 되살리면 무승부가 다시 늘어나므로 그 축은 건드리지 않는다.
export const EASY_EARLY_TURNS = 13;
export const EASY_EARLY_DECLINE_CORE = 0.85;
// 종반에는 반대로 결판을 재촉한다. 초반 러시를 늦춘 대가로 27턴 소진 무승부가
// 늘었다(사람 대전 5판 중 3판, 셀프플레이 24%). 초반을 더 늦추는 대신
// 종반 공격성을 올려 균형을 잡는다. 무승부는 '이길 수 없어서'가 아니라
// '아무도 코어에 들어가지 않아서' 나므로, 늦게라도 들어가게 하면 줄어든다.
export const EASY_LATE_TURNS = 17;
export const EASY_LATE_CORE_ZONE_ALLOWANCE = 3;

// 난수원(亂數源). 기본은 Math.random이고, 셀프플레이·리플레이에서만
// setCoreRandom으로 시드 고정 난수를 끼워 넣어 같은 판을 재현한다.
// null이면 그때그때 Math.random을 찾아 쓴다. 로드 시점에 붙잡아 두면
// 테스트가 Math.random을 스텁해도 먹지 않아서, 반드시 호출 시점에 읽는다.
let randomSource = null;

export function setCoreRandom(source) {
  randomSource = typeof source === "function" ? source : null;
}

export function coreRandom() {
  return (randomSource ?? Math.random)();
}

// mulberry32 — 시드 하나로 재현되는 난수. 외부 의존성 없음.
export function makeSeededRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newRoundCore(first = 0) {
  return {
    board: Array(N * N).fill(null),
    stock: [{ p: STOCK, m: STOCK }, { p: STOCK, m: STOCK }],
    flips: [FLIP_LIMIT, FLIP_LIMIT],
    cur: first,
    passes: 0,
    control: [0, 0],
    ringScore: [0, 0],
    coreCooldown: null,
    turn: 1,
  };
}

export function cloneCore(core) {
  return {
    board: core.board.map((piece) => piece ? { ...piece } : null),
    stock: [{ ...core.stock[0] }, { ...core.stock[1] }],
    flips: [...core.flips],
    cur: core.cur,
    passes: core.passes,
    control: [...core.control],
    ringScore: [...(core.ringScore ?? [0, 0])],
    coreCooldown: core.coreCooldown ? { ...core.coreCooldown } : null,
    turn: core.turn,
  };
}

export function inB(row, col) {
  return row >= 0 && row < N && col >= 0 && col < N;
}

export function computeForceMoves(
  board,
  sourceRow,
  sourceCol,
  { chainReactivation = false } = {},
) {
  const actor = board[sourceRow * N + sourceCol];
  if (!actor) return [];

  const moves = [];
  for (const [dr, dc] of DIRS) {
    for (let distance = 1; distance < N; distance++) {
      const row = sourceRow + dr * distance;
      const col = sourceCol + dc * distance;
      if (!inB(row, col)) break;

      const target = board[row * N + col];
      if (!target) continue;

      if (target.pol !== actor.pol) {
        if (distance > 1) {
          moves.push({
            fr: row,
            fc: col,
            tr: row - dr,
            tc: col - dc,
            type: "attract",
          });
        }
      } else {
        moves.push({
          fr: row,
          fc: col,
          tr: row + dr,
          tc: col + dc,
          type: "repel",
        });
        // D2 제안 A — 연쇄 재활성화.
        // 밀려난 같은 극 자석이 2차 발생점이 되어, 같은 방향으로 빈 칸을
        // 사이에 둔 다음 같은 극 자석을 한 칸 더 밀어낸다.
        // 타깃에 붙어 있는 말은 이미 연쇄(chain)로 같이 밀리므로 제외하고,
        // 반드시 빈 칸 하나 이상 건너에 있는 자석만 릴레이 대상이 된다.
        if (chainReactivation) {
          let hop = distance + 1;
          while (hop < N) {
            const chainRow = sourceRow + dr * hop;
            const chainCol = sourceCol + dc * hop;
            if (!inB(chainRow, chainCol)) break;
            if (!board[chainRow * N + chainCol]) break;
            hop++; // 타깃에 이어 붙은 연쇄 구간은 건너뛴다.
          }
          let sawGap = false;
          for (; hop < N; hop++) {
            const nextRow = sourceRow + dr * hop;
            const nextCol = sourceCol + dc * hop;
            if (!inB(nextRow, nextCol)) break;
            const relay = board[nextRow * N + nextCol];
            if (!relay) {
              sawGap = true;
              continue;
            }
            if (sawGap && relay.pol === target.pol) {
              moves.push({
                fr: nextRow,
                fc: nextCol,
                tr: nextRow + dr,
                tc: nextCol + dc,
                type: "repel",
                relay: true,
              });
            }
            break;
          }
        }
      }
      break;
    }
  }
  return moves;
}

// D2 제안 B — 진형 앵커.
// 같은 극 자석이 상하좌우로 붙어 있으면 그 무리는 밀리지 않는다.
// 배치가 한 번 쓰고 버리는 소모품이 아니라 쌓아 두는 자산이 된다.
export function isGroupAnchored(board, row, col) {
  const piece = board[row * N + col];
  if (!piece) return false;
  for (const [dr, dc] of DIRS) {
    const nextRow = row + dr;
    const nextCol = col + dc;
    if (!inB(nextRow, nextCol)) continue;
    const neighbor = board[nextRow * N + nextCol];
    if (neighbor && neighbor.pol === piece.pol) return true;
  }
  return false;
}

function forceWouldReenterBlockedCore(board, move, cooldown, actingPlayer) {
  if (
    !cooldown
    || cooldown.player !== actingPlayer
  ) {
    return false;
  }

  if (move.type === "attract") {
    return (
      move.tr * N + move.tc === TI
      && board[move.fr * N + move.fc]?.owner === actingPlayer
    );
  }

  const dr = Math.sign(move.tr - move.fr);
  const dc = Math.sign(move.tc - move.fc);
  let row = move.fr;
  let col = move.fc;
  while (inB(row, col) && board[row * N + col]) {
    if (
      (row + dr) * N + col + dc === TI
      && board[row * N + col]?.owner === actingPlayer
    ) {
      return true;
    }
    row += dr;
    col += dc;
  }
  return false;
}

export function filterCoreCooldownMoves(
  board,
  moves,
  cooldown,
  actingPlayer,
) {
  if (!cooldown || cooldown.player !== actingPlayer) {
    return { moves: [...moves], blockedMoves: [] };
  }
  const allowed = [];
  const blockedMoves = [];
  for (const move of moves) {
    (forceWouldReenterBlockedCore(board, move, cooldown, actingPlayer)
      ? blockedMoves
      : allowed).push(move);
  }
  return { moves: allowed, blockedMoves };
}

export function coreCooldownViolation(
  core,
  action,
  actingPlayer,
  { coreReentryCooldown = false, chainReactivation = false } = {},
) {
  const cooldown = coreReentryCooldown
    && core.coreCooldown?.player === actingPlayer
    ? core.coreCooldown
    : null;
  if (!cooldown) return { rejected: false, moves: [], blockedMoves: [] };

  const board = core.board.map((piece) => piece ? { ...piece } : null);
  const actionIndex = action.r * N + action.c;
  if (action.t === "place") {
    if (actionIndex === TI || board[actionIndex]) {
      return { rejected: false, moves: [], blockedMoves: [] };
    }
    board[actionIndex] = { pol: action.pol, owner: actingPlayer };
  } else if (action.t === "flip") {
    if (actionIndex === TI || board[actionIndex]?.owner !== actingPlayer) {
      return { rejected: false, moves: [], blockedMoves: [] };
    }
    board[actionIndex].pol = board[actionIndex].pol === "p" ? "m" : "p";
  } else {
    return { rejected: false, moves: [], blockedMoves: [] };
  }

  const moves = computeForceMoves(board, action.r, action.c, {
    chainReactivation,
  });
  const filtered = filterCoreCooldownMoves(
    board,
    moves,
    cooldown,
    actingPlayer,
  );
  return {
    rejected: filtered.blockedMoves.length > 0,
    moves: filtered.moves,
    blockedMoves: filtered.blockedMoves,
  };
}

export function applyForceMoves(
  board,
  moves,
  {
    respectAnchors = false,
    groupAnchor = false,
    coreCooldown = null,
    actingPlayer = null,
  } = {},
) {
  const applied = [];
  const filtered = filterCoreCooldownMoves(
    board,
    moves,
    coreCooldown,
    actingPlayer,
  );

  for (const move of filtered.moves) {
    const fromIndex = move.fr * N + move.fc;
    if (!board[fromIndex]) continue;
    if (respectAnchors && board[fromIndex].anchored) continue;

    if (move.type === "attract") {
      const toIndex = move.tr * N + move.tc;
      if (board[toIndex]) continue;
      if (groupAnchor && isGroupAnchored(board, move.fr, move.fc)) continue;
      const piece = board[fromIndex];
      board[toIndex] = piece;
      board[fromIndex] = null;
      applied.push({
        ...move,
        id: piece?.id,
        owner: piece?.owner,
        pol: piece?.pol,
      });
      continue;
    }

    const dr = Math.sign(move.tr - move.fr);
    const dc = Math.sign(move.tc - move.fc);
    const chain = [];
    let row = move.fr;
    let col = move.fc;

    while (inB(row, col) && board[row * N + col]) {
      chain.push({ row, col });
      row += dr;
      col += dc;
    }
    if (
      respectAnchors
      && chain.some(({ row: chainRow, col: chainCol }) =>
        board[chainRow * N + chainCol]?.anchored)
    ) {
      continue;
    }
    if (
      groupAnchor
      && chain.some(({ row: chainRow, col: chainCol }) =>
        isGroupAnchored(board, chainRow, chainCol))
    ) {
      continue;
    }

    for (let index = chain.length - 1; index >= 0; index--) {
      const from = chain[index];
      const toRow = from.row + dr;
      const toCol = from.col + dc;
      const piece = board[from.row * N + from.col];
      board[from.row * N + from.col] = null;
      if (inB(toRow, toCol)) board[toRow * N + toCol] = piece;
      applied.push({
        fr: from.row,
        fc: from.col,
        tr: toRow,
        tc: toCol,
        type: "repel",
        relay: !!move.relay,
        removed: !inB(toRow, toCol),
        id: piece.id,
        owner: piece.owner,
        pol: piece.pol,
      });
    }
  }
  return applied;
}

export function coreApplyForceMoves(
  core,
  moves,
  actingPlayer,
  {
    respectAnchors = false,
    groupAnchor = false,
    coreReentryCooldown = false,
  } = {},
) {
  const previousCorePiece = core.board[TI];
  const activeCooldown = coreReentryCooldown
    && core.coreCooldown?.player === actingPlayer
    ? core.coreCooldown
    : null;
  const filtered = filterCoreCooldownMoves(
    core.board,
    moves,
    activeCooldown,
    actingPlayer,
  );
  const applied = applyForceMoves(core.board, filtered.moves, {
    respectAnchors,
    groupAnchor,
  });

  if (activeCooldown) core.coreCooldown = null;

  const displaced = previousCorePiece
    ? applied.find((move) =>
      move.fr * N + move.fc === TI
      && move.owner === previousCorePiece.owner
      && (previousCorePiece.id == null || move.id === previousCorePiece.id))
    : null;
  if (
    coreReentryCooldown
    && displaced
    && previousCorePiece.owner !== actingPlayer
  ) {
    core.coreCooldown = {
      player: previousCorePiece.owner,
    };
  }

  return {
    moves: applied,
    blockedMoves: filtered.blockedMoves,
    cooldown: core.coreCooldown ? { ...core.coreCooldown } : null,
  };
}

export function scoreRingOutMoves(core, moves) {
  core.ringScore ??= [0, 0];
  const gains = [0, 0];
  for (const move of moves) {
    if (!move.removed || (move.owner !== 0 && move.owner !== 1)) continue;
    const scorer = 1 - move.owner;
    core.ringScore[scorer]++;
    gains[scorer]++;
  }
  return gains;
}

// {t:"place", pol:"p"|"m", r, c} | {t:"flip", r, c}
export function coreLegal(core, player, rules = {}) {
  const actions = [];

  for (let index = 0; index < N * N; index++) {
    if (index === TI || core.board[index]) continue;
    const row = Math.floor(index / N);
    const col = index % N;
    if (core.stock[player].p > 0) actions.push({ t: "place", pol: "p", r: row, c: col });
    if (core.stock[player].m > 0) actions.push({ t: "place", pol: "m", r: row, c: col });
  }

  if (core.flips[player] > 0) {
    for (let index = 0; index < N * N; index++) {
      if (index === TI) continue;
      const piece = core.board[index];
      if (piece?.owner === player) {
        actions.push({ t: "flip", r: Math.floor(index / N), c: index % N });
      }
    }
  }

  if (
    !rules.coreReentryCooldown
    || core.coreCooldown?.player !== player
  ) {
    return actions;
  }
  return actions.filter((action) =>
    !coreCooldownViolation(core, action, player, rules).rejected);
}

export function coreApply(
  core,
  action,
  player,
  {
    anchor = false,
    groupAnchor = false,
    chainReactivation = false,
    ringOutTarget = 0,
    coreReentryCooldown = false,
  } = {},
) {
  let moves = [];
  let blockedMoves = [];
  const cooldownCheck = coreCooldownViolation(
    core,
    action,
    player,
    { coreReentryCooldown, chainReactivation },
  );
  if (cooldownCheck.rejected) {
    return {
      moves: [],
      blockedMoves: cooldownCheck.blockedMoves,
      rejected: true,
    };
  }
  const previousCorePiece = core.board[TI];

  if (action.t === "place") {
    core.board[action.r * N + action.c] = { pol: action.pol, owner: player };
    core.stock[player][action.pol]--;
    const forceResult = coreApplyForceMoves(
      core,
      computeForceMoves(core.board, action.r, action.c, { chainReactivation }),
      player,
      { respectAnchors: anchor, groupAnchor, coreReentryCooldown },
    );
    moves = forceResult.moves;
    blockedMoves = forceResult.blockedMoves;
  } else if (action.t === "flip") {
    const piece = core.board[action.r * N + action.c];
    piece.pol = piece.pol === "p" ? "m" : "p";
    core.flips[player]--;
    const forceResult = coreApplyForceMoves(
      core,
      computeForceMoves(core.board, action.r, action.c, { chainReactivation }),
      player,
      { respectAnchors: anchor, groupAnchor, coreReentryCooldown },
    );
    moves = forceResult.moves;
    blockedMoves = forceResult.blockedMoves;
  }

  const currentCorePiece = core.board[TI];
  if (anchor && currentCorePiece && currentCorePiece !== previousCorePiece) {
    currentCorePiece.anchored = true;
  }
  if (ringOutTarget > 0) {
    scoreRingOutMoves(core, moves);
  }

  return { moves, blockedMoves, rejected: false };
}

export function coreResolveControl(
  core,
  actingPlayer,
  controlTurns = CONTROL_TURNS,
) {
  const owner = core.board[TI]?.owner;
  let advanced = false;
  if (owner === 0 || owner === 1) {
    const newlyCaptured = core.control[owner] === 0;
    const survivedOpponentTurn = owner !== actingPlayer;
    core.control[1 - owner] = 0;
    advanced = newlyCaptured || survivedOpponentTurn;
    if (advanced) core.control[owner]++;
  } else {
    core.control = [0, 0];
  }

  return {
    winner:
      owner === 0 || owner === 1
        ? core.control[owner] >= controlTurns ? owner : null
        : null,
    owner: owner === 0 || owner === 1 ? owner : null,
    advanced,
    control: [...core.control],
  };
}

export function corePreviewAction(core, action, player, rules = {}) {
  const beforeCore = core.board[TI];
  const next = cloneCore(core);
  const { moves, blockedMoves, rejected } = coreApply(
    next,
    action,
    player,
    rules,
  );
  const afterCore = next.board[TI];
  const removed = moves.filter((move) => move.removed);
  const opponent = 1 - player;
  const opponentCoreEntrants = new Set();
  if (
    afterCore?.owner !== opponent
    && (
      beforeCore?.owner !== afterCore?.owner
      || (!beforeCore && afterCore)
    )
  ) {
    for (const reply of coreLegal(next, opponent, rules)) {
      const response = cloneCore(next);
      const replyResult = coreApply(response, reply, opponent, rules);
      if (response.board[TI]?.owner !== opponent) continue;
      const entryMove = replyResult.moves.find((move) =>
        move.owner === opponent
        && move.tr * N + move.tc === TI
      );
      const entrant = response.board[TI];
      const entrantKey = entrant?.id != null
        ? `id:${entrant.id}`
        : entryMove
          ? `from:${entryMove.fr},${entryMove.fc}:${entryMove.pol}`
          : `action:${reply.t}:${reply.r},${reply.c}:${reply.pol ?? "flip"}`;
      opponentCoreEntrants.add(entrantKey);
    }
  }

  return {
    next,
    moves,
    blockedMoves,
    rejected,
    ownRingOuts: removed.filter((move) => move.owner === player).length,
    opponentRingOuts: removed.filter((move) => move.owner === 1 - player).length,
    losesCore:
      beforeCore?.owner === player && afterCore?.owner !== player,
    capturesCore:
      beforeCore?.owner !== player && afterCore?.owner === player,
    opponentCoreReplies: opponentCoreEntrants.size,
    coreCooldown: next.coreCooldown ? { ...next.coreCooldown } : null,
  };
}

export function coreResolveAfterAction(core, actingPlayer, rules = {}) {
  if (
    rules.ringOutTarget > 0
    && core.ringScore[actingPlayer] >= rules.ringOutTarget
  ) {
    return { winner: actingPlayer, draw: false, reason: "ringout" };
  }
  const opponent = 1 - actingPlayer;
  if (
    rules.ringOutTarget > 0
    && core.ringScore[opponent] >= rules.ringOutTarget
  ) {
    return { winner: opponent, draw: false, reason: "ringout" };
  }

  const controlResult = coreResolveControl(
    core,
    actingPlayer,
    rules.controlTurns ?? CONTROL_TURNS,
  );
  if (controlResult.winner !== null) {
    return {
      winner: controlResult.winner,
      draw: false,
      reason: "control",
    };
  }

  if (rules.anchor) {
    for (const piece of core.board) {
      if (piece?.anchored && piece.owner !== actingPlayer) {
        delete piece.anchored;
      }
    }
  }

  core.cur = 1 - actingPlayer;
  core.turn++;
  const exhausted = exhaustionResult(core, rules);
  if (exhausted) {
    return {
      ...exhausted,
      reason: exhausted.draw ? "draw" : "exhaustion",
    };
  }
  return { winner: null, draw: false, reason: null };
}

export function evalCore(core, me) {
  let value = 0;
  for (let index = 0; index < N * N; index++) {
    const piece = core.board[index];
    if (!piece) continue;
    const row = Math.floor(index / N);
    const col = index % N;
    const distance = Math.abs(row - TARGET_R) + Math.abs(col - TARGET_C);
    const weight = Math.pow(7 - distance, 2);
    value += (piece.owner === me ? 1 : -1) * weight;
  }
  value += (core.flips[me] - core.flips[1 - me]) * 4;
  value += (
    core.stock[me].p + core.stock[me].m
    - core.stock[1 - me].p - core.stock[1 - me].m
  ) * 2;
  value += (
    (core.ringScore?.[me] ?? 0) - (core.ringScore?.[1 - me] ?? 0)
  ) * 40;
  return value;
}

function strategicEvalCore(core, me) {
  const opponent = 1 - me;
  let value = evalCore(core, me);
  value += (core.control[me] - core.control[opponent]) * 150;
  value += (
    (core.ringScore?.[me] ?? 0) - (core.ringScore?.[opponent] ?? 0)
  ) * 70;
  const coreOwner = core.board[TI]?.owner;
  if (coreOwner === me) value += 180 + core.control[me] * 90;
  if (coreOwner === opponent) value -= 210 + core.control[opponent] * 110;
  return value;
}

// 내 수가 곧바로 나를 해치는 정도.
// easy·greedy는 rankImmediateActions에서 자멸 수를 걸러내는데 normal·hard는
// strategicEvalCore 정적 평가만 써서 같은 장치가 없었다. 그래서 루트 수에만
// 같은 크기의 페널티를 명시적으로 매긴다. 이겨서 끝나는 수는 outcomeValue가
// 먼저 잡으므로 승리를 위한 희생은 막지 않는다.
export function selfHarmPenalty(next, me, beforeCoreOwner, beforeRingScore) {
  const opponent = 1 - me;
  let penalty = 0;

  // 내 말이 밖으로 나가면 상대 링아웃 점수가 오른다.
  const selfRingOuts = Math.max(
    0,
    (next.ringScore?.[opponent] ?? 0) - (beforeRingScore?.[opponent] ?? 0),
  );
  penalty += selfRingOuts * 900;

  const afterCoreOwner = next.board[TI]?.owner;
  if (beforeCoreOwner !== opponent && afterCoreOwner === opponent) {
    penalty += 900;
  }
  if (beforeCoreOwner === me && afterCoreOwner !== me) penalty += 500;

  return penalty;
}

function outcomeValue(outcome, me, ply = 0) {
  if (outcome.draw) return 0;
  if (outcome.winner === me) return 100000 - ply * 100;
  if (outcome.winner === 1 - me) return -100000 + ply * 100;
  return null;
}

function rankImmediateActions(core, me, rules = {}) {
  const opponent = 1 - me;
  const actions = coreLegal(core, me, rules);
  if (actions.length === 0) return [];

  return actions.map((action) => {
    const beforeCoreOwner = core.board[TI]?.owner;
    const beforeRingScore = [...(core.ringScore ?? [0, 0])];
    const next = cloneCore(core);
    const result = coreApply(next, action, me, rules);
    let value = evalCore(next, me);
    const coreOwner = next.board[TI]?.owner;
    const ownRingOutGain = Math.max(
      0,
      next.ringScore[me] - beforeRingScore[me],
    );
    const opponentRingOutGain = Math.max(
      0,
      next.ringScore[opponent] - beforeRingScore[opponent],
    );
    const giftsOpponentCore =
      beforeCoreOwner !== opponent
      && coreOwner === opponent;
    if (coreOwner === me) value += 160 + next.control[me] * 80;
    if (coreOwner === opponent) value -= 180 + next.control[opponent] * 100;
    value += ownRingOutGain * 260;
    value -= opponentRingOutGain * 900;
    if (giftsOpponentCore) value -= 900;
    if (rules.ringOutTarget > 0) {
      if (next.ringScore[me] >= rules.ringOutTarget) value += 2000;
      if (next.ringScore[opponent] >= rules.ringOutTarget) value -= 2000;
    }
    if (action.t === "flip") value -= 3;
    value += coreRandom();
    return {
      action,
      value,
      next,
      moves: result.moves,
      ownRingOutGain,
      opponentRingOutGain,
      giftsOpponentCore,
      coreZoneCount: countCoreZone(next, me),
      immediateWin:
        rules.ringOutTarget > 0
        && next.ringScore[me] >= rules.ringOutTarget,
    };
  }).sort((left, right) => right.value - left.value);
}

export function aiPickActionGreedy(core, me, rules = {}) {
  const ranked = rankImmediateActions(core, me, rules);
  return ranked[0]?.action ?? { t: "pass" };
}

export function countCoreZone(
  core,
  player,
  radius = CORE_ZONE_RADIUS,
) {
  let count = 0;
  for (let index = 0; index < N * N; index++) {
    if (index === TI || core.board[index]?.owner !== player) continue;
    const row = Math.floor(index / N);
    const col = index % N;
    if (
      Math.abs(row - TARGET_R) + Math.abs(col - TARGET_C)
      <= radius
    ) {
      count++;
    }
  }
  return count;
}

export function aiPickActionEasy(
  core,
  me,
  rules = {},
  { onboarding = false } = {},
) {
  const beforeCoreOwner = core.board[TI]?.owner;
  const beforeCoreZone = countCoreZone(core, me);
  const beforeRingScore = core.ringScore?.[me] ?? 0;
  let ranked = rankImmediateActions(core, me, rules)
    .map((candidate) => {
      const excessDefense = Math.max(
        0,
        candidate.coreZoneCount - EASY_CORE_ZONE_ALLOWANCE,
      );
      const grewDefense = candidate.coreZoneCount > beforeCoreZone;
      const ownsCore = candidate.next.board[TI]?.owner === me;
      const ringOutGain = Math.max(
        0,
        (candidate.next.ringScore?.[me] ?? 0) - beforeRingScore,
      );
      return {
        ...candidate,
        ringOutGain,
        capturesCore: beforeCoreOwner !== me && ownsCore,
        removesOpponentCore:
          beforeCoreOwner === 1 - me
          && candidate.next.board[TI]?.owner !== 1 - me,
        leavesOpponentCore:
          beforeCoreOwner === 1 - me
          && candidate.next.board[TI]?.owner === 1 - me,
        easyValue:
          candidate.value
          - excessDefense * EASY_EXCESS_DEFENSE_PENALTY
          - (grewDefense && ownsCore ? 180 : 0)
          - ringOutGain * EASY_RINGOUT_PENALTY,
      };
    })
    .sort((left, right) => right.easyValue - left.easyValue);
  if (ranked.length === 0) return { t: "pass" };

  // 쉬움은 전술적인 빈틈은 보이되, 한 수로 상대 코어를 헌납하거나
  // 자기 말을 링아웃시키는 명백한 자멸은 안전한 대안이 있으면 하지 않는다.
  const coreSafe = ranked.filter((candidate) => !candidate.giftsOpponentCore);
  if (coreSafe.length) ranked = coreSafe;
  const ringOutSafe = ranked.filter((candidate) =>
    candidate.opponentRingOutGain === 0);
  if (ringOutSafe.length) ranked = ringOutSafe;

  // 쉬움은 공격에서는 빈틈을 보이면서도 급소 방어는 전지적으로 해냈다.
  // 외부 평가에서 세 판 모두 코어 1/2를 저지당해 사람이 이길 수 없었다.
  // 그래서 방어 수를 '항상 최선으로' 고르지 않고 위협을 가끔 놓치게 한다.
  // 자멸 수 필터(coreSafe·ringOutSafe)는 위에서 이미 적용됐으므로, 놓치더라도
  // 자기 말을 링아웃시키거나 코어를 헌납하는 수를 고르지는 않는다.
  if (beforeCoreOwner === 1 - me) {
    const coreDefenses = ranked.filter((candidate) =>
      candidate.removesOpponentCore);
    if (
      coreDefenses.length
      && coreRandom() < EASY_CORE_DEFENSE_AWARENESS
    ) {
      return coreDefenses[0].action;
    }
  }

  let pool = ranked;
  if (onboarding && core.turn <= 14) {
    const delayedCoreDefense = ranked.filter((candidate) =>
      candidate.next.board[TI]?.owner !== me
      && candidate.coreZoneCount <= 1
      && candidate.ringOutGain === 0);
    if (delayedCoreDefense.length) pool = delayedCoreDefense;
  } else {
    // 종반 전환은 아래 회피 확률과 코어 근처 허용치에 함께 쓰인다.
    const late = core.turn > EASY_LATE_TURNS;
    const zoneCap = late
      ? EASY_LATE_CORE_ZONE_ALLOWANCE
      : EASY_CORE_ZONE_ALLOWANCE;
    const imperfectDefense = ranked.filter((candidate) =>
      candidate.coreZoneCount <= zoneCap);
    if (imperfectDefense.length) pool = imperfectDefense;

    const deliberateMistake = coreRandom();
    const nonRingOutChoices = pool.filter((candidate) =>
      candidate.ringOutGain === 0);
    if (
      nonRingOutChoices.length
      && !late
      && deliberateMistake < EASY_DECLINE_RINGOUT
    ) {
      pool = nonRingOutChoices;
    }

    const nonWinningChoices = pool.filter((candidate) =>
      !candidate.immediateWin);
    if (
      nonWinningChoices.length
      && pool.some((candidate) => candidate.immediateWin)
      && deliberateMistake < EASY_DECLINE_WIN
    ) {
      pool = nonWinningChoices;
    }

    const nonCaptureChoices = pool.filter((candidate) =>
      !candidate.capturesCore);
    const declineCore = core.turn <= EASY_EARLY_TURNS
      ? EASY_EARLY_DECLINE_CORE
      : late ? 0 : EASY_DECLINE_CORE;
    if (
      nonCaptureChoices.length
      && pool.some((candidate) => candidate.capturesCore)
      && deliberateMistake < declineCore
    ) {
      pool = nonCaptureChoices;
    }

    const missedDefense = pool.filter((candidate) =>
      candidate.leavesOpponentCore);
    if (
      beforeCoreOwner === 1 - me
      && missedDefense.length
      && deliberateMistake < 0.3
    ) {
      pool = missedDefense;
    }
  }

  // 회피 필터를 통과하고도 승리 수가 후보에 남아 있으면 그건 '이 판을 끝내기로
  // 정했다'는 뜻이다. 마지막 무작위 선택에서 그것을 버리면 이길 수 있는데 안
  // 이기는 것처럼 보인다(균등 추출이 최악 수를 고르는 경우까지 있었다).
  const finisher = pool.find((candidate) => candidate.immediateWin);
  if (finisher) return finisher.action;

  const roll = coreRandom();
  if (roll < (onboarding ? 0.35 : 0.45)) return pool[0].action;
  if (roll < (onboarding ? 0.75 : 0.82)) {
    const topChoices = pool.slice(0, Math.min(10, pool.length));
    return topChoices[Math.floor(coreRandom() * topChoices.length)].action;
  }
  return pool[Math.floor(coreRandom() * pool.length)].action;
}

// 보통 난이도 사다리: 완결 거절 층 (r45, GPT_DESIGN_REQUEST_R45 합의안).
// r42·r44 보통 사람 대전 누적 0승 16패 — 정보 계층 정상 판정에서의 전패라
// 병목은 난이도다. 7/28 실험에서 수 품질 레버(시야·채택률)는 깊이 차이
// 때문에 실패했으므로, 2수 전술·방어는 그대로 두고 승리 조건을 실제로
// 완결하는 수(링아웃 득점·코어 점령)만 확률적으로 미룬다. 즉승(4번째
// 링아웃·코어 2/2 확정)은 항상 잡는다 — 다 이긴 판을 고의로 놓치면
// 난이도 완화가 아니라 불신으로 읽힌다는 평가자 합의.
export const NORMAL_DECLINE_RING = 0.7;
export const NORMAL_DECLINE_CORE = 0.7;
// TURN >= 17부터 거절률 0. 상시 거절은 셀프플레이에서 무승부 폭발을
// 만들었다(0.7 상시 52%) — 종반 컷오프로 8~12%대 복귀(사다리 실험 2).
export const NORMAL_DECLINE_UNTIL_TURN = 17;
// 폴백 다양성 (r47): 창을 남기는 후보 중 '첫 번째'만 고르면 같은
// 국면에서 늘 같은 수가 나온다 — r46 2차에서 4판·7판이 완전히 동일한
// 수순으로 반복되며 보정이 플레이어 눈에 보였다. 상위 후보 K개 중
// 무작위로 골라 수순을 흩뜨린다. 전부 창을 남기는 수이므로 목적
// (플레이어에게 공격 기회)은 유지된다.
export const NORMAL_FALLBACK_CHOICES = 3;

// 거절이 실제로 수를 바꾼 순간의 기록. 화면·러너·검사가 같이 읽는다.
// (엔진에만 배선하고 호출부를 빠뜨리는 함정 2 대비 — 화면이 이 배열을
// 판마다 비우고 종료 화면에 집계한다.)
export const normalDeclineEvents = [];

// r46 폴백 교정의 판정: 이 국면에서 플레이어(다음 차례)에게 '안전한 공격
// 행동'이 하나라도 남는가. 정의는 화면 captureAttackChance와 동일 —
// 거부되지 않고, 내 말 즉시 낙하가 없고, 코어 진입 또는 상대 링아웃을
// 만드는 수. 즉시 자기 낙하를 공격 가능성으로 세지 않는 것은 r44 안전
// 정의 교정과 같은 원칙이다.
export function playerHasSafeAttack(core, player, rules = {}) {
  for (const action of coreLegal(core, player, rules)) {
    const preview = corePreviewAction(core, action, player, rules);
    if (preview.rejected || preview.ownRingOuts > 0) continue;
    if (
      preview.next.board[TI]?.owner === player
      || preview.opponentRingOuts > 0
    ) return true;
  }
  return false;
}

export function aiPickActionNormal(core, me, rules = {}) {
  const opponent = 1 - me;
  const actions = coreLegal(core, me, rules);
  if (actions.length === 0) return { t: "pass" };

  const beforeCoreOwner = core.board[TI]?.owner;
  const beforeRingScore = [...(core.ringScore ?? [0, 0])];
  const scored = [];
  for (const action of actions) {
    const next = cloneCore(core);
    coreApply(next, action, me, rules);
    const selfHarm = selfHarmPenalty(
      next,
      me,
      beforeCoreOwner,
      beforeRingScore,
    );
    const outcome = coreResolveAfterAction(next, me, rules);
    let value = outcomeValue(outcome, me, 0);
    const immediateWin = value !== null && value > 0;

    if (value === null) {
      const immediateValue = strategicEvalCore(next, me);
      const replies = coreLegal(next, opponent, rules);
      let worstReplyValue = immediateValue;

      if (replies.length) {
        worstReplyValue = Infinity;
        for (const reply of replies) {
          const afterReply = cloneCore(next);
          coreApply(afterReply, reply, opponent, rules);
          const replyOutcome = coreResolveAfterAction(
            afterReply,
            opponent,
            rules,
          );
          const terminal = outcomeValue(replyOutcome, me, 1);
          const replyValue = terminal ?? strategicEvalCore(afterReply, me);
          worstReplyValue = Math.min(worstReplyValue, replyValue);
          if (worstReplyValue <= -99900) break;
        }
      }
      value = immediateValue * 0.25 + worstReplyValue * 0.75 - selfHarm;
    }

    value += coreRandom() * 0.001;
    scored.push({
      action,
      next,
      value,
      immediateWin,
      capturesCore: beforeCoreOwner !== me && next.board[TI]?.owner === me,
      ringOutGain:
        (next.ringScore?.[me] ?? 0) > (beforeRingScore[me] ?? 0),
    });
  }
  scored.sort((a, b) => b.value - a.value);
  const best = scored[0];

  // 즉승은 거절 판정보다 우선한다.
  if (best.immediateWin) return best.action;

  let pool = scored;
  if (core.turn < NORMAL_DECLINE_UNTIL_TURN) {
    // 한 행동이 링아웃·코어 조건을 함께 만족해도 판정은 한 번이다.
    const deliberateMistake = coreRandom();

    const nonRing = pool.filter((c) => !c.ringOutGain);
    if (
      nonRing.length
      && pool.some((c) => c.ringOutGain)
      && deliberateMistake < NORMAL_DECLINE_RING
    ) pool = nonRing;

    const nonCapture = pool.filter((c) => !c.capturesCore);
    if (
      nonCapture.length
      && pool.some((c) => c.capturesCore)
      && deliberateMistake < NORMAL_DECLINE_CORE
    ) pool = nonCapture;
  }

  // 폴백 교정 (r46): 평가 최선 비완결 수만 고르면 거절해도 폴백이 계속
  // 최강 압박을 만든다 — r45 사람 대전에서 거절 25회에 공격 창 1턴,
  // 실현 0으로 확인된 병목. 비완결 수를 평가 순서로 훑어 '플레이어에게
  // 안전한 공격 행동을 남기는' 수를 고르고, 그런 수가 없으면 기존
  // 최선 비완결 수 그대로. 대안 자체가 없으면 원래 수를 실행한다.
  // r47: 창을 남기는 상위 후보 K개 중 무작위 선택 (위 상수 주석 참조).
  let chosen = pool[0] ?? best;
  if (chosen !== best) {
    const windowChoices = [];
    for (const candidate of pool) {
      if (playerHasSafeAttack(candidate.next, opponent, rules)) {
        windowChoices.push(candidate);
        if (windowChoices.length >= NORMAL_FALLBACK_CHOICES) break;
      }
    }
    let windowLeft = false;
    if (windowChoices.length) {
      chosen = windowChoices[
        Math.floor(coreRandom() * windowChoices.length)
      ];
      windowLeft = true;
    }
    normalDeclineEvents.push({
      turn: core.turn,
      ring: best.ringOutGain,
      core: best.capturesCore,
      window: windowLeft,
    });
  }
  return chosen.action;
}

export function aiPickActionHard(core, me, rules = {}) {
  const opponent = 1 - me;
  const actions = coreLegal(core, me, rules);
  if (actions.length === 0) return { t: "pass" };

  const beforeCoreOwner = core.board[TI]?.owner;
  const beforeRingScore = [...(core.ringScore ?? [0, 0])];
  let best = null;
  let bestValue = -Infinity;
  for (const action of actions) {
    const next = cloneCore(core);
    coreApply(next, action, me, rules);
    const selfHarm = selfHarmPenalty(
      next,
      me,
      beforeCoreOwner,
      beforeRingScore,
    );
    const outcome = coreResolveAfterAction(next, me, rules);
    let value = outcomeValue(outcome, me, 0);

    if (value === null) {
      const immediateValue = strategicEvalCore(next, me);
      const replyBranches = [];

      for (const reply of coreLegal(next, opponent, rules)) {
        const afterReply = cloneCore(next);
        coreApply(afterReply, reply, opponent, rules);
        const replyOutcome = coreResolveAfterAction(
          afterReply,
          opponent,
          rules,
        );
        const terminal = outcomeValue(replyOutcome, me, 1);
        replyBranches.push({
          core: afterReply,
          terminal,
          value: terminal ?? strategicEvalCore(afterReply, me),
        });
      }

      replyBranches.sort((left, right) => left.value - right.value);
      const dangerousReplies = replyBranches.slice(0, 12);
      let worstReplyValue = immediateValue;

      if (dangerousReplies.length) {
        worstReplyValue = Infinity;
        for (const branch of dangerousReplies) {
          let branchValue = branch.value;
          if (branch.terminal === null) {
            const responses = coreLegal(branch.core, me, rules);
            if (responses.length) {
              let bestResponseValue = -Infinity;
              for (const response of responses) {
                const afterResponse = cloneCore(branch.core);
                coreApply(afterResponse, response, me, rules);
                const responseOutcome = coreResolveAfterAction(
                  afterResponse,
                  me,
                  rules,
                );
                const terminal = outcomeValue(responseOutcome, me, 2);
                bestResponseValue = Math.max(
                  bestResponseValue,
                  terminal ?? strategicEvalCore(afterResponse, me),
                );
              }
              branchValue = bestResponseValue;
            }
          }
          worstReplyValue = Math.min(worstReplyValue, branchValue);
          if (worstReplyValue <= -99900) break;
        }
      }
      value = immediateValue * 0.15 + worstReplyValue * 0.85 - selfHarm;
    }

    value += coreRandom() * 0.0001;
    if (value > bestValue) {
      bestValue = value;
      best = action;
    }
  }
  return best ?? { t: "pass" };
}

export function aiPickAction(
  core,
  me,
  rules = {},
  { level = "normal", onboarding = false } = {},
) {
  if (level === "easy") {
    return aiPickActionEasy(core, me, rules, { onboarding });
  }
  if (level === "greedy") return aiPickActionGreedy(core, me, rules);
  if (level === "hard") return aiPickActionHard(core, me, rules);
  return aiPickActionNormal(core, me, rules);
}

export function exhaustionResult(core, rules = {}) {
  if (
    coreLegal(core, 0, rules).length
    || coreLegal(core, 1, rules).length
  ) return null;
  const owner = core.board[TI]?.owner;
  if (owner === 0 || owner === 1) return { winner: owner, draw: false };
  return { winner: null, draw: true };
}
