import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { parseUci } from 'chessops/util';
import {
  type CloudEval,
  type CloudEvalPv,
  type ExplorerResult,
  fetchCloudEval,
  fetchMastersExplorer,
} from './lichess';
import { type LineMove, formatMoveLabel, lineToSan } from './study';

export interface Insights {
  before: CloudEval | null;
  after: CloudEval | null;
  masters: ExplorerResult | null;
  errors: string[];
}

export async function gatherInsights(move: LineMove): Promise<Insights> {
  const [before, after, masters] = await Promise.allSettled([
    fetchCloudEval(move.fenBefore, 3),
    fetchCloudEval(move.fenAfter, 1),
    fetchMastersExplorer(move.fenBefore),
  ]);
  const errors = [before, after, masters]
    .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    .map((r) => String(r.reason?.message ?? r.reason));
  return {
    before: before.status === 'fulfilled' ? before.value : null,
    after: after.status === 'fulfilled' ? after.value : null,
    masters: masters.status === 'fulfilled' ? masters.value : null,
    errors: [...new Set(errors)],
  };
}

/** Formats an evaluation from White's point of view, e.g. "+0.35" or "#-3". */
export function formatEval(pv: Pick<CloudEvalPv, 'cp' | 'mate'> | undefined): string {
  if (!pv) return '?';
  if (pv.mate !== undefined) return `#${pv.mate}`;
  const v = (pv.cp ?? 0) / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

/** Converts a space separated UCI principal variation into numbered SAN. */
export function pvToSan(fen: string, uciMoves: string, maxPly = 8): string {
  const setup = parseFen(fen);
  if (setup.isErr) return uciMoves;
  const posRes = Chess.fromSetup(setup.value);
  if (posRes.isErr) return uciMoves;
  const pos = posRes.value;
  const parts: string[] = [];
  for (const uci of uciMoves.split(' ').slice(0, maxPly)) {
    const move = parseUci(uci);
    if (!move || !pos.isLegal(move)) break;
    const color = pos.turn;
    const moveNumber = pos.fullmoves;
    const san = makeSanAndPlay(pos, move);
    parts.push(formatMoveLabel({ san, color, moveNumber }, parts.length === 0));
  }
  return parts.join(' ');
}

export interface MastersMoveStat {
  san: string;
  games: number;
  whitePct: number;
  drawPct: number;
  blackPct: number;
}

export function mastersStats(result: ExplorerResult | null): { total: number; moves: MastersMoveStat[] } {
  if (!result) return { total: 0, moves: [] };
  const total = result.white + result.draws + result.black;
  const moves = result.moves.map((m) => {
    const games = m.white + m.draws + m.black;
    const pct = (n: number) => (games ? Math.round((n / games) * 100) : 0);
    return { san: m.san, games, whitePct: pct(m.white), drawPct: pct(m.draws), blackPct: pct(m.black) };
  });
  return { total, moves };
}

export interface ExplainContext {
  studyName: string;
  chapterName: string;
  opening?: string;
  moves: LineMove[];
  index: number;
  userPlaysThisMove: boolean;
}

export function buildPrompt(ctx: ExplainContext, insights: Insights): string {
  const move = ctx.moves[ctx.index];
  const label = formatMoveLabel(move, true);
  const side = move.color === 'white' ? 'White' : 'Black';
  const out: string[] = [];
  out.push(`Study: ${ctx.studyName} — Chapter: ${ctx.chapterName}`);
  const openingName = insights.masters?.moves.find((m) => m.uci === move.uci)?.opening?.name ?? ctx.opening;
  if (openingName) out.push(`Opening: ${openingName}`);
  out.push(`Moves before it: ${ctx.index ? lineToSan(ctx.moves, ctx.index) : '(none — starting position)'}`);
  out.push(`Position before the move (FEN): ${move.fenBefore}`);
  out.push(`Move to explain: ${label} (played by ${side})`);
  const others = move.options.filter((o) => o.uci !== move.uci).map((o) => o.san);
  if (others.length) out.push(`Other moves this study also covers here: ${others.join(', ')}`);
  if (move.comment) out.push(`Study author's comment on this move: "${move.comment}"`);

  if (insights.before?.pvs.length) {
    out.push(`Engine (Lichess cloud, depth ${insights.before.depth}) top moves, evaluations from White's view:`);
    insights.before.pvs.forEach((pv, i) =>
      out.push(`  ${i + 1}. ${formatEval(pv)}: ${pvToSan(move.fenBefore, pv.moves, 8)}`),
    );
  }
  if (insights.after?.pvs[0]) {
    out.push(`Engine evaluation after ${move.san}: ${formatEval(insights.after.pvs[0])}`);
  }
  const masters = mastersStats(insights.masters);
  if (masters.total) {
    const played = masters.moves.find((m) => m.san === move.san);
    out.push(
      played
        ? `Master games: ${move.san} was played in ${played.games} of ${masters.total} games from this position (White won ${played.whitePct}%, drew ${played.drawPct}%, Black won ${played.blackPct}%).`
        : `Master games: ${move.san} does not appear among the main master moves here.`,
    );
    const top = masters.moves
      .filter((m) => m.san !== move.san)
      .slice(0, 3)
      .map((m) => `${m.san} (${m.games})`);
    if (top.length) out.push(`Other popular master moves: ${top.join(', ')}`);
  }
  out.push('');
  out.push(
    ctx.userPlaysThisMove
      ? `I play ${label} in my repertoire. Why is it a good move, what is the idea behind it, and what should I remember?`
      : `${label} is my opponent's move in this line. What is its idea, what does it threaten or aim for, and what should I watch for?`,
  );
  return out.join('\n');
}

export const SYSTEM_PROMPT = `You are a chess coach helping a club player memorize an opening repertoire.
Explain moves concretely: threats, plans, pawn structure, piece activity, tactics, and what the move prevents.
Base any judgement of move quality on the engine and master data provided. Do not invent long variations; only cite short concrete lines when they are clearly forced or appear in the data.
If you are unsure, say so briefly. Use standard algebraic notation.
Answer in under 150 words using plain text, optionally with **bold** and short "- " bullet points.`;
