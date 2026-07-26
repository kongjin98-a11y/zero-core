import {
  aiPickAction,
  cloneCore,
  coreApply,
  coreLegal,
  coreResolveAfterAction,
  newRoundCore,
  RING_OUT_TARGET,
} from "../public/polaris-core.mjs";

const RULES = { ringOutTarget: RING_OUT_TARGET };
const GAME_LIMIT = 60;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function playGame({ seed, first, normalPlayer }) {
  const originalRandom = Math.random;
  Math.random = seededRandom(seed);

  try {
    const core = newRoundCore(first);
    const levels = ["easy", "easy"];
    levels[normalPlayer] = "normal";
    const flipsUsed = [0, 0];
    let actions = 0;
    let result = { winner: null, draw: false, reason: "limit" };

    while (actions < GAME_LIMIT && result.winner === null && !result.draw) {
      const player = core.cur;
      const legal = coreLegal(core, player);
      if (!legal.length) {
        result = coreResolveAfterAction(core, player, RULES);
        continue;
      }

      const action = aiPickAction(
        cloneCore(core),
        player,
        RULES,
        { level: levels[player] },
      );
      if (action.t === "flip") flipsUsed[player]++;
      coreApply(core, action, player, RULES);
      actions++;
      result = coreResolveAfterAction(core, player, RULES);
    }

    return {
      seed,
      first,
      normalPlayer,
      winner: result.winner,
      winnerLevel:
        result.winner === null ? "draw" : levels[result.winner],
      reason: result.reason ?? "limit",
      actions,
      normalFlips: flipsUsed[normalPlayer],
      easyFlips: flipsUsed[1 - normalPlayer],
      ringScore: [...core.ringScore],
      control: [...core.control],
    };
  } finally {
    Math.random = originalRandom;
  }
}

function average(games, key) {
  return Number(
    (
      games.reduce((sum, game) => sum + game[key], 0)
      / games.length
    ).toFixed(1),
  );
}

const games = Array.from({ length: 20 }, (_, index) =>
  playGame({
    seed: 1001 + index,
    normalPlayer: index % 2,
    first: Math.floor(index / 2) % 2,
  }),
);

const summary = {
  games: games.length,
  normalWins: games.filter((game) => game.winnerLevel === "normal").length,
  easyWins: games.filter((game) => game.winnerLevel === "easy").length,
  draws: games.filter((game) => game.winnerLevel === "draw").length,
  normalWinsAsFirst: games.filter(
    (game) =>
      game.winnerLevel === "normal" && game.normalPlayer === game.first,
  ).length,
  normalWinsAsSecond: games.filter(
    (game) =>
      game.winnerLevel === "normal" && game.normalPlayer !== game.first,
  ).length,
  winsByReason: {
    control: games.filter(
      (game) => game.winnerLevel === "normal" && game.reason === "control",
    ).length,
    ringout: games.filter(
      (game) => game.winnerLevel === "normal" && game.reason === "ringout",
    ).length,
    exhaustion: games.filter(
      (game) => game.winnerLevel === "normal" && game.reason === "exhaustion",
    ).length,
  },
  averageActions: average(games, "actions"),
  averageNormalFlips: average(games, "normalFlips"),
  averageEasyFlips: average(games, "easyFlips"),
};

console.table(games);
console.log(JSON.stringify(summary, null, 2));
