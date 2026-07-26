import { writeFile } from "node:fs/promises";
import {
  aiPickAction,
  cloneCore,
  CONTROL_TURNS,
  coreApply,
  coreLegal,
  coreResolveControl,
  coreResolveAfterAction,
  exhaustionResult,
  newRoundCore,
  RING_OUT_TARGET,
} from "../public/polaris-core.mjs";

const RULES = {
  controlTurns: CONTROL_TURNS,
  ringOutTarget: RING_OUT_TARGET,
  coreReentryCooldown: true,
};
function argumentValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const HUMAN_POLICY = argumentValue("--human-policy", "hard");
const FIRST_PLAYER = argumentValue("--first-player", "human") === "computer" ? 1 : 0;
const GAME_COUNT = Number(argumentValue("--games", "10"));
const COMPUTER_ONBOARDING =
  argumentValue("--computer-onboarding", "false") === "true";
const EASY_STOCK = Number(argumentValue("--easy-stock", "5"));
const DIFFICULTIES = argumentValue("--difficulties", "easy,normal,hard")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const SEEDS = Array.from({ length: GAME_COUNT }, (_, index) => 202607241 + index);
const MAX_TURNS = 80;

for (const level of [HUMAN_POLICY, ...DIFFICULTIES]) {
  if (!["easy", "greedy", "normal", "hard"].includes(level)) {
    throw new Error(`Unknown policy level: ${level}`);
  }
}
if (!Number.isInteger(GAME_COUNT) || GAME_COUNT < 1) {
  throw new Error("--games must be a positive integer");
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function finalRecord(core, difficulty, seed, winner, reason, actions, passes) {
  const winnerLabel = winner === 0 ? "human_proxy" : winner === 1 ? "computer" : "draw";
  return {
    difficulty,
    seed,
    winner: winnerLabel,
    human_win: winner === 0 ? 1 : 0,
    computer_win: winner === 1 ? 1 : 0,
    draw: winner === null ? 1 : 0,
    reason,
    turns: core.turn,
    actions,
    passes,
    human_ringouts: core.ringScore[0],
    computer_ringouts: core.ringScore[1],
    human_control: core.control[0],
    computer_control: core.control[1],
    human_flips_used: 3 - core.flips[0],
    computer_flips_used: 3 - core.flips[1],
  };
}

function runGame(difficulty, seed) {
  const originalRandom = Math.random;
  Math.random = seededRandom(seed);

  try {
    const core = newRoundCore(FIRST_PLAYER);
    if (difficulty === "easy") {
      core.stock[1] = { p: EASY_STOCK, m: EASY_STOCK };
    }
    let actions = 0;
    let passes = 0;

    while (core.turn <= MAX_TURNS) {
      const player = core.cur;
      const legal = coreLegal(core, player, RULES);

      if (legal.length === 0) {
        const controlResult = coreResolveControl(core, player, CONTROL_TURNS);
        if (controlResult.winner !== null) {
          return finalRecord(
            core,
            difficulty,
            seed,
            controlResult.winner,
            "control",
            actions,
            passes,
          );
        }

        const exhausted = exhaustionResult(core, RULES);
        if (exhausted) {
          return finalRecord(
            core,
            difficulty,
            seed,
            exhausted.winner,
            exhausted.draw ? "draw" : "exhaustion",
            actions,
            passes,
          );
        }

        core.passes++;
        passes++;
        core.cur = 1 - player;
        core.turn++;
        continue;
      }

      const level = player === 0 ? HUMAN_POLICY : difficulty;
      const action = aiPickAction(cloneCore(core), player, RULES, {
        level,
        onboarding: player === 1 && COMPUTER_ONBOARDING,
      });
      if (action.t === "pass") {
        throw new Error(
          `AI returned pass with ${legal.length} legal actions (${difficulty}, seed ${seed})`,
        );
      }

      core.passes = 0;
      coreApply(core, action, player, RULES);
      actions++;
      const outcome = coreResolveAfterAction(core, player, RULES);
      if (outcome.winner !== null || outcome.draw) {
        return finalRecord(
          core,
          difficulty,
          seed,
          outcome.winner,
          outcome.reason,
          actions,
          passes,
        );
      }
    }

    throw new Error(`Turn limit exceeded (${difficulty}, seed ${seed})`);
  } finally {
    Math.random = originalRandom;
  }
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function aggregate(rows, difficulty) {
  const selected = rows.filter((row) => row.difficulty === difficulty);
  const winsByReason = Object.fromEntries(
    ["control", "ringout", "exhaustion", "draw"].map((reason) => [
      reason,
      selected.filter((row) => row.reason === reason).length,
    ]),
  );
  const humanWinsByReason = Object.fromEntries(
    ["control", "ringout", "exhaustion"].map((reason) => [
      reason,
      selected.filter(
        (row) => row.winner === "human_proxy" && row.reason === reason,
      ).length,
    ]),
  );
  const computerWinsByReason = Object.fromEntries(
    ["control", "ringout", "exhaustion"].map((reason) => [
      reason,
      selected.filter(
        (row) => row.winner === "computer" && row.reason === reason,
      ).length,
    ]),
  );
  const totalTurns = selected.reduce((sum, row) => sum + row.turns, 0);
  const humanWins = selected.reduce((sum, row) => sum + row.human_win, 0);
  const computerWins = selected.reduce((sum, row) => sum + row.computer_win, 0);
  const draws = selected.reduce((sum, row) => sum + row.draw, 0);

  return {
    difficulty,
    games: selected.length,
    human_wins: humanWins,
    computer_wins: computerWins,
    draws,
    human_win_rate: humanWins / selected.length,
    computer_win_rate: computerWins / selected.length,
    average_turns: Number((totalTurns / selected.length).toFixed(1)),
    median_turns: median(selected.map((row) => row.turns)),
    minimum_turns: Math.min(...selected.map((row) => row.turns)),
    maximum_turns: Math.max(...selected.map((row) => row.turns)),
    wins_by_reason: winsByReason,
    human_wins_by_reason: humanWinsByReason,
    computer_wins_by_reason: computerWinsByReason,
    average_human_ringouts: Number(
      (
        selected.reduce((sum, row) => sum + row.human_ringouts, 0)
        / selected.length
      ).toFixed(1),
    ),
    average_computer_ringouts: Number(
      (
        selected.reduce((sum, row) => sum + row.computer_ringouts, 0)
        / selected.length
      ).toFixed(1),
    ),
  };
}

function validate(rows, summary) {
  const errors = [];
  for (const item of summary) {
    if (item.games !== SEEDS.length) {
      errors.push(`${item.difficulty}: expected ${SEEDS.length} games`);
    }
    if (item.human_wins + item.computer_wins + item.draws !== item.games) {
      errors.push(`${item.difficulty}: outcome totals do not match`);
    }
    const reasonTotal = Object.values(item.wins_by_reason).reduce(
      (sum, value) => sum + value,
      0,
    );
    if (reasonTotal !== item.games) {
      errors.push(`${item.difficulty}: reason totals do not match`);
    }
  }

  for (const row of rows) {
    if (row.reason === "ringout") {
      const winningScore =
        row.winner === "human_proxy"
          ? row.human_ringouts
          : row.computer_ringouts;
      if (winningScore < RING_OUT_TARGET) {
        errors.push(`${row.difficulty}/${row.seed}: invalid ringout result`);
      }
    }
    if (row.reason === "control") {
      const winningControl =
        row.winner === "human_proxy"
          ? row.human_control
          : row.computer_control;
      if (winningControl < CONTROL_TURNS) {
        errors.push(`${row.difficulty}/${row.seed}: invalid control result`);
      }
    }
  }

  const determinism = DIFFICULTIES.map((difficulty) => {
    const expected = rows.find(
      (row) => row.difficulty === difficulty && row.seed === SEEDS[0],
    );
    const repeated = runGame(difficulty, SEEDS[0]);
    const matches = JSON.stringify(expected) === JSON.stringify(repeated);
    if (!matches) errors.push(`${difficulty}: deterministic replay mismatch`);
    return { difficulty, seed: SEEDS[0], matches };
  });

  return {
    passed: errors.length === 0,
    checks: {
      games_per_difficulty: SEEDS.length,
      outcome_and_reason_totals: errors.length === 0,
      terminal_thresholds: !errors.some((error) => error.includes("invalid")),
      deterministic_replays: determinism,
    },
    errors,
  };
}

const rows = [];
for (const difficulty of DIFFICULTIES) {
  for (const seed of SEEDS) {
    const row = runGame(difficulty, seed);
    rows.push(row);
    if (!process.argv.includes("--quiet")) {
      process.stderr.write(
        `${difficulty.padEnd(6)} seed=${seed} ${row.winner.padEnd(11)} `
        + `${row.reason.padEnd(10)} turn=${row.turns}\n`,
      );
    }
  }
}

const summary = DIFFICULTIES.map((difficulty) =>
  aggregate(rows, difficulty),
);
const validation = validate(rows, summary);
if (!validation.passed) {
  throw new Error(`Benchmark validation failed: ${validation.errors.join("; ")}`);
}

const result = {
  generated_at: new Date().toISOString(),
  benchmark: {
    games: rows.length,
    games_per_difficulty: SEEDS.length,
    first_player: FIRST_PLAYER === 0 ? "human_proxy" : "computer",
    human_proxy_policy: HUMAN_POLICY,
    computer_policies: DIFFICULTIES,
    control_turns: CONTROL_TURNS,
    ring_out_target: RING_OUT_TARGET,
    core_reentry_cooldown: true,
    computer_onboarding: COMPUTER_ONBOARDING,
    easy_computer_stock_per_polarity: EASY_STOCK,
    seeds: SEEDS,
    note:
      "Deterministic AI-vs-AI proxy benchmark using the production game core. "
      + "It compares relative difficulty; it is not a measured beginner human win rate.",
  },
  summary,
  games: rows,
  validation,
};

const outputIndex = process.argv.indexOf("--output");
if (outputIndex >= 0) {
  const outputPath = process.argv[outputIndex + 1];
  if (!outputPath) throw new Error("--output requires a file path");
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

if (process.argv.includes("--quiet")) {
  process.stdout.write(
    `${JSON.stringify({ benchmark: result.benchmark, summary, validation }, null, 2)}\n`,
  );
} else {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
