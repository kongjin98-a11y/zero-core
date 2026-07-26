"use client";

import { useEffect, useMemo, useState } from "react";

type Player = "you" | "rival";
type Polarity = "+" | "−";
type Piece = { id: string; owner: Player; polarity: Polarity; core?: boolean };
type Cell = Piece | null;
type ActionKind = "plus" | "minus" | "flip" | "wait";
type Action = { kind: ActionKind; row?: number; col?: number };
type Phase = "choose" | "locked" | "reveal" | "resolve" | "over";

const SIZE = 7;
const MAX_TURNS = 12;
const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
const actionName: Record<ActionKind, string> = { plus: "+ 배치", minus: "− 배치", flip: "극성 반전", wait: "대기" };

function freshBoard(): Cell[][] {
  const board = Array.from({ length: SIZE }, () => Array<Cell>(SIZE).fill(null));
  board[1][3] = { id: "rival-core", owner: "rival", polarity: "−", core: true };
  board[5][3] = { id: "you-core", owner: "you", polarity: "+", core: true };
  return board;
}
function cloneBoard(board: Cell[][]) { return board.map((row) => row.map((cell) => cell ? { ...cell } : null)); }
function inside(row: number, col: number) { return row >= 0 && row < SIZE && col >= 0 && col < SIZE; }
function findPiece(board: Cell[][], id: string) {
  for (let row = 0; row < SIZE; row += 1) for (let col = 0; col < SIZE; col += 1) if (board[row][col]?.id === id) return { row, col };
  return null;
}
function nearestTargets(board: Cell[][], row: number, col: number) {
  const targets: { row: number; col: number; dr: number; dc: number }[] = [];
  for (const [dr, dc] of directions) {
    let r = row + dr, c = col + dc;
    while (inside(r, c)) {
      if (board[r][c]) { targets.push({ row: r, col: c, dr, dc }); break; }
      r += dr; c += dc;
    }
  }
  return targets;
}
function resolveField(boardInput: Cell[][], emitters: string[]) {
  const snapshot = cloneBoard(boardInput);
  const intents = new Map<string, { dr: number; dc: number }>();
  const affected = new Set<string>();
  for (const emitterId of emitters) {
    const sourcePos = findPiece(snapshot, emitterId);
    if (!sourcePos) continue;
    const source = snapshot[sourcePos.row][sourcePos.col]!;
    for (const target of nearestTargets(snapshot, sourcePos.row, sourcePos.col)) {
      const piece = snapshot[target.row][target.col]!;
      if (piece.id === emitterId) continue;
      const same = piece.polarity === source.polarity;
      const vector = same ? { dr: target.dr, dc: target.dc } : { dr: -target.dr, dc: -target.dc };
      const current = intents.get(piece.id) ?? { dr: 0, dc: 0 };
      intents.set(piece.id, { dr: current.dr + vector.dr, dc: current.dc + vector.dc });
      affected.add(piece.id);
    }
  }
  const board = cloneBoard(snapshot);
  const moves: { id: string; fromRow: number; fromCol: number; toRow: number; toCol: number }[] = [];
  const ringouts: Piece[] = [];
  for (const [id, vector] of intents) {
    const pos = findPiece(snapshot, id);
    if (!pos || (vector.dr === 0 && vector.dc === 0)) continue;
    const dr = Math.sign(vector.dr), dc = Math.sign(vector.dc);
    if (dr !== 0 && dc !== 0) continue;
    const toRow = pos.row + dr, toCol = pos.col + dc;
    const target = inside(toRow, toCol) ? snapshot[toRow][toCol] : null;
    if (target && !intents.has(target.id)) continue;
    moves.push({ id, fromRow: pos.row, fromCol: pos.col, toRow, toCol });
  }
  for (const move of moves) { const live = findPiece(board, move.id); if (live) board[live.row][live.col] = null; }
  for (const move of moves) {
    const piece = snapshot[move.fromRow][move.fromCol];
    if (!piece) continue;
    if (!inside(move.toRow, move.toCol)) ringouts.push(piece);
    else if (!board[move.toRow][move.toCol]) board[move.toRow][move.toCol] = piece;
    else board[move.fromRow][move.fromCol] = piece;
  }
  return { board, affected, ringouts };
}
function used(board: Cell[][], player: Player, polarity: Polarity) {
  return board.flat().filter((p) => p && p.owner === player && !p.core && p.polarity === polarity).length;
}
function legalCells(board: Cell[][], player: Player) {
  const rows = player === "you" ? [4, 5, 6] : [0, 1, 2];
  return rows.flatMap((row) => Array.from({ length: SIZE }, (_, col) => !board[row][col] ? { row, col } : null)).filter(Boolean) as { row: number; col: number }[];
}
function chooseAi(board: Cell[][], energy: number, turn: number): Action {
  const open = legalCells(board, "rival");
  const flips = board.flatMap((row, r) => row.map((p, c) => p?.owner === "rival" && !p.core ? { row: r, col: c } : null)).filter(Boolean) as { row: number; col: number }[];
  if (energy < 1 || (turn > 3 && Math.random() < .14)) return { kind: "wait" };
  if (energy >= 2 && flips.length && Math.random() < .22) return { kind: "flip", ...flips[Math.floor(Math.random() * flips.length)] };
  open.sort((a, b) => Math.abs(a.row - 5) + Math.abs(a.col - 3) - Math.abs(b.row - 5) - Math.abs(b.col - 3) + (Math.random() - .5) * 3);
  return open[0] ? { kind: Math.random() < .5 ? "plus" : "minus", ...open[0] } : { kind: "wait" };
}

export function PoleShiftGame() {
  const [board, setBoard] = useState<Cell[][]>(freshBoard);
  const [turn, setTurn] = useState(1);
  const [phase, setPhase] = useState<Phase>("choose");
  const [selectedKind, setSelectedKind] = useState<ActionKind>("plus");
  const [playerAction, setPlayerAction] = useState<Action | null>(null);
  const [rivalAction, setRivalAction] = useState<Action | null>(null);
  const [energy, setEnergy] = useState({ you: 3, rival: 3 });
  const [flips, setFlips] = useState({ you: 3, rival: 3 });
  const [message, setMessage] = useState("명령을 선택하세요. 상대의 수는 공개 전까지 보이지 않습니다.");
  const [winner, setWinner] = useState<Player | "draw" | null>(null);
  const [showRules, setShowRules] = useState(true);
  const [affected, setAffected] = useState<Set<string>>(new Set());
  const [lastRingouts, setLastRingouts] = useState<Piece[]>([]);
  const counts = useMemo(() => ({ youPlus: 4 - used(board, "you", "+"), youMinus: 4 - used(board, "you", "−"), rivalPlus: 4 - used(board, "rival", "+"), rivalMinus: 4 - used(board, "rival", "−") }), [board]);

  function canSelect(row: number, col: number) {
    if (phase !== "choose") return false;
    const piece = board[row][col];
    if (selectedKind === "flip") return !!piece && piece.owner === "you" && !piece.core && flips.you > 0 && energy.you >= 2;
    if (selectedKind === "wait") return false;
    return !piece && row >= 4 && energy.you >= 1 && (selectedKind === "plus" ? counts.youPlus > 0 : counts.youMinus > 0);
  }
  function selectCell(row: number, col: number) {
    if (!canSelect(row, col)) return;
    setPlayerAction({ kind: selectedKind, row, col });
    setMessage(`${actionName[selectedKind]} 위치를 정했습니다. 명령을 확정하세요.`);
  }
  function chooseKind(kind: ActionKind) {
    setSelectedKind(kind);
    setPlayerAction(kind === "wait" ? { kind: "wait" } : null);
    setMessage(kind === "wait" ? "대기하면 에너지를 2 회복합니다." : `${actionName[kind]}할 칸을 선택하세요.`);
  }
  function applyAction(target: Cell[][], action: Action, owner: Player) {
    const emitters: string[] = [];
    if (action.kind === "wait") return emitters;
    const row = action.row!, col = action.col!;
    if (action.kind === "flip") {
      const piece = target[row][col];
      if (piece) { piece.polarity = piece.polarity === "+" ? "−" : "+"; emitters.push(piece.id); }
    } else if (!target[row][col]) {
      const piece = { id: `${owner}-${turn}-${row}-${col}`, owner, polarity: (action.kind === "plus" ? "+" : "−") as Polarity };
      target[row][col] = piece; emitters.push(piece.id);
    }
    return emitters;
  }
  function spend(action: Action, owner: Player) {
    const cost = action.kind === "flip" ? 2 : action.kind === "wait" ? -2 : 1;
    setEnergy((v) => ({ ...v, [owner]: Math.max(0, Math.min(5, v[owner] - cost)) }));
    if (action.kind === "flip") setFlips((v) => ({ ...v, [owner]: v[owner] - 1 }));
  }
  function lockCommand() {
    if (!playerAction || phase !== "choose") { setMessage("먼저 행동과 위치를 선택하세요."); return; }
    setRivalAction(chooseAi(board, energy.rival, turn));
    setPhase("locked"); setMessage("COMMAND LOCKED · 상대 명령을 기다리는 중…");
    window.setTimeout(() => setPhase("reveal"), 650);
  }
  useEffect(() => {
    if (phase !== "reveal" || !playerAction || !rivalAction) return;
    setMessage(`REVEAL · 나: ${actionName[playerAction.kind]} / 상대: ${actionName[rivalAction.kind]}`);
    const timer = window.setTimeout(() => {
      const next = cloneBoard(board);
      const emitters = [...applyAction(next, playerAction, "you"), ...applyAction(next, rivalAction, "rival")];
      spend(playerAction, "you"); spend(rivalAction, "rival");
      const result = resolveField(next, emitters);
      setBoard(result.board); setAffected(result.affected); setLastRingouts(result.ringouts); setPhase("resolve");
      const lostYou = result.ringouts.some((p) => p.id === "you-core"), lostRival = result.ringouts.some((p) => p.id === "rival-core");
      if (lostYou || lostRival) {
        setWinner(lostYou && lostRival ? "draw" : lostRival ? "you" : "rival"); setPhase("over");
        setMessage("RING OUT · 코어의 자기장이 붕괴했습니다."); return;
      }
      setMessage(result.ringouts.length ? `RING OUT · 자석 ${result.ringouts.length}개가 필드 밖으로 밀려났습니다.` : result.affected.size ? `FIELD PULSE · 자석 ${result.affected.size}개가 반응했습니다.` : "FIELD LOCK · 발생한 이동이 없습니다.");
    }, 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  function nextTurn() {
    if (turn >= MAX_TURNS) {
      const y = findPiece(board, "you-core"), r = findPiece(board, "rival-core");
      const ys = y ? Math.min(y.row, y.col, 6 - y.row, 6 - y.col) : -1, rs = r ? Math.min(r.row, r.col, 6 - r.row, 6 - r.col) : -1;
      setWinner(ys === rs ? "draw" : ys > rs ? "you" : "rival"); setPhase("over"); return;
    }
    setTurn((v) => v + 1); setPlayerAction(null); setRivalAction(null); setAffected(new Set()); setLastRingouts([]); setSelectedKind("plus"); setPhase("choose"); setMessage("새 명령을 선택하세요.");
  }
  function reset() {
    setBoard(freshBoard()); setTurn(1); setPhase("choose"); setSelectedKind("plus"); setPlayerAction(null); setRivalAction(null); setEnergy({ you: 3, rival: 3 }); setFlips({ you: 3, rival: 3 }); setWinner(null); setAffected(new Set()); setLastRingouts([]); setMessage("명령을 선택하세요. 상대의 수는 공개 전까지 보이지 않습니다.");
  }
  const phaseLabel = phase === "choose" ? "비밀 명령" : phase === "locked" ? "명령 잠금" : phase === "reveal" ? "동시 공개" : phase === "resolve" ? "결과 확인" : "경기 종료";

  return <main className={`game-shell phase-${phase}`}>
    <header className="topbar"><div className="brand"><span>POLESHIFT</span><b>BLIND FIELD</b></div><div className="turn-chip">TURN {turn}<small>/ {MAX_TURNS}</small></div><button className="icon-button" onClick={() => setShowRules(true)} aria-label="게임 규칙">?</button></header>
    <section className="phase-rail">{["비밀 명령", "동시 공개", "자력 충돌", "결과 확인"].map((label, index) => <span key={label} className={(phase === "choose" && index === 0) || (phase === "reveal" && index === 1) || (phase === "resolve" && index >= 2) ? "active" : ""}>{index + 1}. {label}</span>)}</section>
    <section className="match">
      <aside className="player-card you-card"><small>PLAYER 01</small><h2>YOU</h2><div className="core-health"><i /> CORE ONLINE</div><dl><div><dt>에너지</dt><dd>⚡ {energy.you}/5</dd></div><div><dt>＋ 재고</dt><dd>{counts.youPlus}</dd></div><div><dt>− 재고</dt><dd>{counts.youMinus}</dd></div><div><dt>반전</dt><dd>{flips.you}</dd></div></dl><div className="command-readout"><small>내 명령</small><strong>{playerAction ? actionName[playerAction.kind] : "미선택"}</strong></div></aside>
      <div className="arena-wrap">
        <div className="arena-title"><span>{phaseLabel}</span><b>{phase === "locked" ? "COMMAND LOCKED" : phase === "reveal" ? "REVEAL" : phase === "resolve" ? "FIELD PULSE" : "CHOOSE IN SECRET"}</b></div>
        <div className="board" role="grid" aria-label="7 x 7 블라인드 필드">{board.map((row, rowIndex) => row.map((piece, colIndex) => {
          const selected = playerAction?.row === rowIndex && playerAction?.col === colIndex;
          const dense = rowIndex >= 2 && rowIndex <= 4 && colIndex >= 2 && colIndex <= 4;
          return <button key={`${rowIndex}-${colIndex}`} className={`cell ${rowIndex >= 4 ? "deploy" : ""} ${dense ? "dense" : ""} ${canSelect(rowIndex, colIndex) ? "selectable" : ""} ${selected ? "selected" : ""}`} onClick={() => selectCell(rowIndex, colIndex)} aria-label={`${rowIndex + 1}행 ${colIndex + 1}열`}>
            {piece && <span data-polarity={piece.polarity} className={`piece ${piece.owner} ${piece.core ? "core" : ""} ${affected.has(piece.id) ? "affected" : ""}`}>{piece.core && <em>CORE</em>}<b>{piece.polarity}</b></span>}
            {selected && !piece && <span className={`ghost ${selectedKind}`}>{selectedKind === "plus" ? "+" : "−"}</span>}
          </button>;
        }))}</div>
        <div className="status-line"><i />{message}</div>
      </div>
      <aside className="player-card rival-card"><small>ENEMY AI</small><h2>RIVAL</h2><div className="core-health"><i /> CORE ONLINE</div><dl><div><dt>에너지</dt><dd>⚡ {energy.rival}/5</dd></div><div><dt>＋ 재고</dt><dd>{counts.rivalPlus}</dd></div><div><dt>− 재고</dt><dd>{counts.rivalMinus}</dd></div><div><dt>반전</dt><dd>{flips.rival}</dd></div></dl><div className="command-readout hidden-command"><small>상대 명령</small><strong>{phase === "reveal" || phase === "resolve" || phase === "over" ? (rivalAction ? actionName[rivalAction.kind] : "—") : "?"}</strong></div></aside>
    </section>
    <section className="controls">
      <button className={selectedKind === "plus" ? "active plus" : "plus"} onClick={() => chooseKind("plus")} disabled={phase !== "choose" || energy.you < 1 || counts.youPlus < 1}><b>＋</b><span><small>에너지 1</small>플러스 배치</span></button>
      <button className={selectedKind === "minus" ? "active minus" : "minus"} onClick={() => chooseKind("minus")} disabled={phase !== "choose" || energy.you < 1 || counts.youMinus < 1}><b>−</b><span><small>에너지 1</small>마이너스 배치</span></button>
      <button className={selectedKind === "flip" ? "active flip" : "flip"} onClick={() => chooseKind("flip")} disabled={phase !== "choose" || energy.you < 2 || flips.you < 1}><b>↻</b><span><small>에너지 2</small>극성 반전</span></button>
      <button className={selectedKind === "wait" ? "active wait" : "wait"} onClick={() => chooseKind("wait")} disabled={phase !== "choose"}><b>◇</b><span><small>에너지 +2</small>대기</span></button>
      {phase === "resolve" ? <button className="confirm" onClick={nextTurn}>다음 턴 →</button> : <button className="confirm" onClick={lockCommand} disabled={phase !== "choose" || !playerAction}>명령 확정</button>}
    </section>
    <footer><span>같은 극은 밀고 · 다른 극은 당긴다</span><span>{lastRingouts.length ? `장외 ${lastRingouts.length}` : "상대 코어를 장외로 밀어내면 승리"}</span></footer>
    {showRules && <div className="modal-backdrop"><div className="modal"><div className="modal-symbol">±</div><p>HOW TO PLAY</p><h1>상대의 극성을 읽어라</h1><ol><li>행동과 위치를 고른 뒤 <b>명령 확정</b>을 누릅니다.</li><li>상대 명령과 동시에 공개되며 두 자석의 힘이 함께 작동합니다.</li><li>같은 극은 밀고, 다른 극은 당깁니다. 힘이 같으면 상쇄됩니다.</li><li>상대의 큰 코어 자석을 필드 밖으로 밀어내면 승리합니다.</li></ol><button onClick={() => setShowRules(false)}>첫 명령 선택</button></div></div>}
    {winner && <div className="modal-backdrop"><div className="modal result-modal"><div className="modal-symbol">{winner === "you" ? "◎" : winner === "rival" ? "×" : "◇"}</div><p>{winner === "draw" ? "FIELD LOCK" : "RING OUT"}</p><h1>{winner === "you" ? "ENEMY CORE LOST" : winner === "rival" ? "YOUR CORE LOST" : "DRAW"}</h1><button onClick={reset}>다시 시작</button></div></div>}
  </main>;
}
