import {
  aiPickAction,
  cloneCore,
  coreApply,
  coreLegal,
  coreResolveAfterAction,
  newRoundCore,
  RING_OUT_TARGET,
  TI,
} from "../public/polaris-core.mjs";

const GAME_LIMIT = 60;
const GAMES_PER_VARIANT = 20;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function playGame({ seed, first, controlTurns, levels, matchup }) {
  const originalRandom = Math.random;
  Math.random = seededRandom(seed);

  try {
    const rules = {
      controlTurns,
      ringOutTarget: RING_OUT_TARGET,
    };
    const core = newRoundCore(first);
    const flipsUsed = [0, 0];
    const maxControl = [0, 0];
    let coreCaptures = 0;
    let previousCoreOwner = null;
    let actions = 0;
    let result = { winner: null, draw: false, reason: "limit" };

    while (actions < GAME_LIMIT && result.winner === null && !result.draw) {
      const player = core.cur;
      const legal = coreLegal(core, player);
      if (!legal.length) {
        result = coreResolveAfterAction(core, player, rules);
        continue;
      }

      const action = aiPickAction(
        cloneCore(core),
        player,
        rules,
        { level: levels[player] },
      );
      if (action.t === "flip") flipsUsed[player]++;
      coreApply(core, action, player, rules);
      const coreOwner = core.board[TI]?.owner ?? null;
      if (coreOwner !== null && coreOwner !== previousCoreOwner) coreCaptures++;
      previousCoreOwner = coreOwner;
      actions++;
      result = coreResolveAfterAction(core, player, rules);
      maxControl[0] = Math.max(maxControl[0], core.control[0]);
      maxControl[1] = Math.max(maxControl[1], core.control[1]);
    }

    return {
      matchup,
      controlTurns,
      seed,
      first,
      winner: result.winner,
      draw: result.draw || result.winner === null,
      reason: result.reason ?? "limit",
      actions,
      flipsUsed,
      maxControl,
      coreCaptures,
      ringScore: [...core.ringScore],
      control: [...core.control],
    };
  } finally {
    Math.random = originalRandom;
  }
}

function average(games, value) {
  return Number(
    (
      games.reduce((sum, game) => sum + value(game), 0)
      / games.length
    ).toFixed(1),
  );
}

function summarize(games) {
  return {
    games: games.length,
    wins: {
      player0: games.filter((game) => game.winner === 0).length,
      player1: games.filter((game) => game.winner === 1).length,
      firstPlayer: games.filter((game) => game.winner === game.first).length,
      secondPlayer: games.filter(
        (game) => game.winner !== null && game.winner !== game.first,
      ).length,
    },
    draws: games.filter((game) => game.draw).length,
    winsByReason: {
      control: games.filter((game) => game.reason === "control").length,
      ringout: games.filter((game) => game.reason === "ringout").length,
      exhaustion: games.filter((game) => game.reason === "exhaustion").length,
    },
    averageActions: average(games, (game) => game.actions),
    averageFlips: [
      average(games, (game) => game.flipsUsed[0]),
      average(games, (game) => game.flipsUsed[1]),
    ],
    averageRingScore: [
      average(games, (game) => game.ringScore[0]),
      average(games, (game) => game.ringScore[1]),
    ],
    gamesWithCoreCapture: games.filter((game) => game.coreCaptures > 0).length,
    averageCoreCaptures: average(games, (game) => game.coreCaptures),
    gamesReachingControl2: games.filter(
      (game) => Math.max(...game.maxControl) >= 2,
    ).length,
  };
}

const matchups = [
  {
    name: "normal-normal",
    levels: () => ["normal", "normal"],
  },
  {
    name: "normal-easy",
    levels: (index) =>
      index % 2 === 0 ? ["normal", "easy"] : ["easy", "normal"],
  },
  {
    name: "easy-easy",
    levels: () => ["easy", "easy"],
  },
];

const variants = [3, 2].map((controlTurns) => {
  const games = matchups.flatMap((matchup, matchupIndex) =>
    Array.from({ length: GAMES_PER_VARIANT }, (_, index) =>
      playGame({
        controlTurns,
        matchup: matchup.name,
        levels: matchup.levels(index),
        seed: 3001 + matchupIndex * 100 + index,
        first: index % 2,
      }),
    ),
  );
  return {
    controlTurns,
    summary: summarize(games),
    byMatchup: Object.fromEntries(
      matchups.map((matchup) => [
        matchup.name,
        summarize(games.filter((game) => game.matchup === matchup.name)),
      ]),
    ),
    games,
  };
});

for (const variant of variants) {
  console.log(`\nCONTROL ${variant.controlTurns}`);
  console.log(JSON.stringify(variant.summary, null, 2));
  console.log(JSON.stringify(variant.byMatchup, null, 2));
}

console.log(
  "\nCOMPARISON\n"
  + JSON.stringify(
    Object.fromEntries(
      variants.map((variant) => [
        `control${variant.controlTurns}`,
        {
          overall: variant.summary,
          byMatchup: variant.byMatchup,
        },
      ]),
    ),
    null,
    2,
  ),
);
