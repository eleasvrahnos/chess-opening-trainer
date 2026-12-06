import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Config } from 'chessground/config';
import type { DrawShape } from 'chessground/draw';
import type { Color, Dests, Key } from 'chessground/types';
import { useEffect, useRef } from 'react';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';

export interface BoardProps {
  fen: string;
  orientation: Color;
  turnColor: Color;
  /** Side allowed to move; undefined makes the board read-only. */
  movableColor?: Color;
  dests?: Map<string, string[]>;
  lastMove?: string[];
  check?: boolean;
  shapes?: DrawShape[];
  highlights?: Map<string, string>;
  showDests?: boolean;
  animationMs?: number;
  onMove?: (from: string, to: string) => void;
}

export default function Board(props: BoardProps) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const onMove = useRef(props.onMove);
  const shownFen = useRef<string | null>(null);
  // True when a drag moved pieces on the board that the app has not (yet) accepted.
  const dirty = useRef(false);

  useEffect(() => {
    onMove.current = props.onMove;
  });

  useEffect(() => {
    api.current = Chessground(el.current!, {
      coordinates: true,
      disableContextMenu: true,
      movable: {
        free: false,
        events: {
          after: (from, to) => {
            dirty.current = true;
            onMove.current?.(from, to);
            // If the move was ignored (no re-render), snap the board back.
            requestAnimationFrame(() => {
              if (dirty.current && shownFen.current) {
                dirty.current = false;
                api.current?.set({ fen: shownFen.current });
              }
            });
          },
        },
      },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: { enabled: true, eraseOnClick: true },
    });
    return () => {
      api.current?.destroy();
      api.current = null;
      shownFen.current = null;
    };
  }, []);

  useEffect(() => {
    const config: Config = {
      orientation: props.orientation,
      turnColor: props.turnColor,
      lastMove: props.lastMove as Key[] | undefined,
      check: props.check ? props.turnColor : false,
      animation: { enabled: (props.animationMs ?? 200) > 0, duration: props.animationMs ?? 200 },
      highlight: { lastMove: true, check: true, custom: props.highlights as Map<Key, string> | undefined },
      movable: {
        color: props.movableColor,
        dests: (props.movableColor ? (props.dests ?? new Map()) : new Map()) as Dests,
        showDests: props.showDests ?? true,
      },
      drawable: { autoShapes: props.shapes ?? [] },
    };
    if (props.fen !== shownFen.current || dirty.current) {
      config.fen = props.fen;
      shownFen.current = props.fen;
      dirty.current = false;
    }
    api.current?.set(config);
  });

  return <div ref={el} className="board" />;
}
