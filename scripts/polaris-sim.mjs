import {
  TI,
  aiPickAction,
  cloneCore,
  coreApply,
  coreLegal,
  exhaustionResult,
  newRoundCore,
} from "../public/polaris-core.mjs";

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pieceCounts(core) {
  const counts = [0, 0];
  for (const piece of core.board) {
    if (piece) counts[piece.owner]++;
  }
  return counts;
}

function advanceControl(core) {
  const owner = core.board[TI]?.owner;
  if (owner === 0 || owner === 1) {
    const newlyCaptured = core.control[owner] === 0;
    const survivedOpponentTurn = owner !== core.cur;
    core.control[1 - owner] = 0;
    if (newlyCaptured || survivedOpponentTurn) core.control[owner]++;
    if (core.control[owner] >= 3) return owner;
  } else {
    core.control = [0, 0];
  }
  return null;
}

function expireOpponentAnchors(core, actingPlayer) {
  for (const piece of core.board) {
    if (piece?.anchored && piece.owner !== actingPlayer) delete piece.anchored;
  }
}

function playGame(seed, first, rules = {}) {
  const originalRandom = Math.random;
  Math.random = seededRandom(seed);

  try {
    const core = newRoundCore(first);
    const flips = [0, 0];
    const firstFlip = [null, null];
    const ringOuts = [0, 0];
    let actions = 0;
    let captureEvents = 0;
    let lastCoreOwner = null;
    let winner = null;
    let reason = "limit";

    while (actions < 60) {
      const player = core.cur;
      const legal = coreLegal(core, player);

      if (legal.length === 0) {
        winner = advanceControl(core);
        if (winner !== null) {
          reason = "control";
          break;
        }
        const exhausted = exhaustionResult(core);
        if (exhausted) {
          winner = exhausted.winner;
          reason = exhausted.draw ? "draw" : "exhaustion";
          break;
        }
        if (rules.anchor) expireOpponentAnchors(core, player);
        core.cur = 1 - core.cur;
        core.turn++;
        continue;
      }

      const before = pieceCounts(core);
      const action = aiPickAction(cloneCore(core), player, rules);
      if (action.t === "flip") {
        flips[player]++;
        if (firstFlip[player] === null) firstFlip[player] = actions + 1;
      }
      coreApply(core, action, player, rules);
      actions++;

      const after = pieceCounts(core);
      const expected = [...before];
      if (action.t === "place") expected[player]++;
      ringOuts[0] += Math.max(0, expected[0] - after[0]);
      ringOuts[1] += Math.max(0, expected[1] - after[1]);

      const coreOwner = core.board[TI]?.owner ?? null;
      if (coreOwner !== lastCoreOwner && coreOwner !== null) captureEvents++;
      lastCoreOwner = coreOwner;

      if (
        rules.ringOutTarget > 0
        && core.ringScore[player] >= rules.ringOutTarget
      ) {
        winner = player;
        reason = "ringout";
        break;
      }

      winner = advanceControl(core);
      if (winner !== null) {
        reason = "control";
        break;
      }
      if (rules.anchor) expireOpponentAnchors(core, player);

      core.cur = 1 - core.cur;
      core.turn++;

      const exhausted = exhaustionResult(core);
      if (exhausted) {
        winner = exhausted.winner;
        reason = exhausted.draw ? "draw" : "exhaustion";
        break;
      }
    }

    return {
      variant: rules.anchor
        ? "anchor"
        : rules.ringOutTarget
          ? `ring${rules.ringOutTarget}`
          : "base",
      game: seed,
      first,
      winner,
      reason,
      actions,
      flips0: flips[0],
      flips1: flips[1],
      firstFlip0: firstFlip[0],
      firstFlip1: firstFlip[1],
      coreCaptures: captureEvents,
      recaptures: Math.max(0, captureEvents - 1),
      ringOuts0: ringOuts[0],
      ringOuts1: ringOuts[1],
      ringScore0: core.ringScore[0],
      ringScore1: core.ringScore[1],
    };
  } finally {
    Math.random = originalRandom;
  }
}

function summarize(games) {
  const total = (key) => games.reduce((sum, game) => sum + game[key], 0);
  const average = (key) => total(key) / games.length;
  const averageFirstFlip = (player) => {
  const values = games
    .map((game) => game[`firstFlip${player}`])
    .filter((value) => value !== null);
    return values.length
      ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1))
      : null;
  };

  return {
    games: games.length,
    wins: [
      games.filter((game) => game.winner === 0).length,
      games.filter((game) => game.winner === 1).length,
    ],
    draws: games.filter((game) => game.winner === null).length,
    averageActions: Number(average("actions").toFixed(1)),
    gamesAtLeast22Actions: games.filter((game) => game.actions >= 22).length,
    averageFlips: [
      Number(average("flips0").toFixed(1)),
      Number(average("flips1").toFixed(1)),
    ],
    averageFirstFlipAction: [averageFirstFlip(0), averageFirstFlip(1)],
    totalCoreCaptures: total("coreCaptures"),
    gamesWithAtLeast3Recaptures:
      games.filter((game) => game.recaptures >= 3).length,
    totalRingOuts: [total("ringOuts0"), total("ringOuts1")],
    averageRingScore: [
      Number(average("ringScore0").toFixed(1)),
      Number(average("ringScore1").toFixed(1)),
    ],
  };
}

const baseGames = Array.from({ length: 10 }, (_, index) =>
  playGame(index + 1, index % 2),
);
const anchorGames = Array.from({ length: 10 }, (_, index) =>
  playGame(index + 1, index % 2, { anchor: true }),
);
const ring4Games = Array.from({ length: 10 }, (_, index) =>
  playGame(index + 1, index % 2, { ringOutTarget: 4 }),
);
const ring5Games = Array.from({ length: 10 }, (_, index) =>
  playGame(index + 1, index % 2, { ringOutTarget: 5 }),
);

console.log("BASELINE");
console.table(baseGames);
console.log(JSON.stringify(summarize(baseGames), null, 2));
console.log("ANCHOR");
console.table(anchorGames);
console.log(JSON.stringify(summarize(anchorGames), null, 2));
console.log("RING OUT 4");
console.table(ring4Games);
console.log(JSON.stringify(summarize(ring4Games), null, 2));
console.log("RING OUT 5");
console.table(ring5Games);
console.log(JSON.stringify(summarize(ring5Games), null, 2));
