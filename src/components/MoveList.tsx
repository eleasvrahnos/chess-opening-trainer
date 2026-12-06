import { useEffect, useRef } from 'react';
import { type LineMove, nagSymbols } from '../lib/study';
import { type PlayerSide, isUserMove } from '../lib/trainer';

interface MoveListProps {
  moves: LineMove[];
  /** How many moves are revealed. */
  shown: number;
  current: number;
  side: PlayerSide;
  onSelect: (ply: number) => void;
}

interface Row {
  number: number;
  cells: [{ move: LineMove; ply: number } | null, { move: LineMove; ply: number } | null];
}

export default function MoveList({ moves, shown, current, side, onSelect }: MoveListProps) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const rows: Row[] = [];
  moves.forEach((move, i) => {
    const col = move.color === 'white' ? 0 : 1;
    let row = rows.at(-1);
    if (!row || row.number !== move.moveNumber || row.cells[col]) {
      row = { number: move.moveNumber, cells: [null, null] };
      rows.push(row);
    }
    row.cells[col] = { move, ply: i + 1 };
  });

  return (
    <div className="move-list" role="list">
      <button className={`move-start${current === 0 ? ' active' : ''}`} onClick={() => onSelect(0)}>
        Start
      </button>
      {rows.map((row) => (
        <div className="move-row" key={`${row.number}-${row.cells[0]?.ply ?? row.cells[1]?.ply}`} role="listitem">
          <span className="move-num">{row.number}.</span>
          {row.cells.map((cell, col) => {
            if (!cell) return <span key={col} className="move-cell empty">{col === 0 ? '…' : ''}</span>;
            const hidden = cell.ply > shown;
            const active = cell.ply === current;
            const mine = isUserMove(side, cell.move);
            return (
              <button
                key={col}
                ref={active ? activeRef : undefined}
                className={`move-cell${active ? ' active' : ''}${hidden ? ' hidden' : ''}${mine ? ' mine' : ''}`}
                disabled={hidden}
                onClick={() => onSelect(cell.ply)}
              >
                {hidden ? '?' : cell.move.san + nagSymbols(cell.move.nags)}
                {!hidden && cell.move.comment && <span className="has-comment" title="Has a study comment" />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
