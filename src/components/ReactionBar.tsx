import React, { useRef, useState } from 'react';
import type { ReactionCounts, ReactionTargetType, UserVoteState } from '../../shared/types';

interface ReactionBarProps {
  targetType: ReactionTargetType;
  targetId: string;
  counts?: ReactionCounts;
  userVoted?: UserVoteState;
  singleVote?: boolean;
  onReact: (targetType: ReactionTargetType, targetId: string, kind: 'heart' | 'thumbsUp') => void;
  compact?: boolean;
}

interface FloatingParticle {
  id: number;
  kind: 'heart' | 'thumbsUp';
  emoji: string;
  leftPct: number;
  driftX: number;
  rot: number;
}

const HEART_EMOJIS = ['❤️', '💖', '💗', '💕', '💜', '✨'];
const THUMB_EMOJIS = ['👍', '🌟', '💙', '🎉', '💛', '✨'];

export function ReactionBar({
  targetType,
  targetId,
  counts,
  userVoted,
  singleVote = false,
  onReact,
  compact = false,
}: ReactionBarProps) {
  const [particles, setParticles] = useState<FloatingParticle[]>([]);
  const [heartBounceKey, setHeartBounceKey] = useState(0);
  const [thumbBounceKey, setThumbBounceKey] = useState(0);
  const nextIdRef = useRef(1);

  const hearts = counts?.hearts ?? 0;
  const thumbsUp = counts?.thumbsUp ?? 0;
  const heartLocked = Boolean(singleVote && userVoted?.heart);
  const thumbLocked = Boolean(singleVote && userVoted?.thumbsUp);

  function triggerTap(e: React.MouseEvent, kind: 'heart' | 'thumbsUp') {
    e.stopPropagation();
    e.preventDefault();

    if (singleVote && userVoted?.[kind]) {
      return;
    }

    onReact(targetType, targetId, kind);

    if (kind === 'heart') {
      setHeartBounceKey((k) => k + 1);
    } else {
      setThumbBounceKey((k) => k + 1);
    }

    const pool = kind === 'heart' ? HEART_EMOJIS : THUMB_EMOJIS;
    const primaryEmoji = pool[0];
    const accentEmoji = pool[1 + Math.floor(Math.random() * (pool.length - 1))];

    const spawned: FloatingParticle[] = [
      {
        id: nextIdRef.current++,
        kind,
        emoji: primaryEmoji,
        leftPct: 45 + (Math.random() * 20 - 10),
        driftX: Math.round(Math.random() * 34 - 17),
        rot: Math.round(Math.random() * 28 - 14),
      },
      {
        id: nextIdRef.current++,
        kind,
        emoji: accentEmoji,
        leftPct: 50 + (Math.random() * 28 - 14),
        driftX: Math.round(Math.random() * 44 - 22),
        rot: Math.round(Math.random() * 36 - 18),
      },
    ];

    setParticles((prev) => [...prev.slice(-28), ...spawned]);

    const idsToRemove = new Set(spawned.map((p) => p.id));
    window.setTimeout(() => {
      setParticles((prev) => prev.filter((p) => !idsToRemove.has(p.id)));
    }, 980);
  }

  return (
    <div
      className="inline-flex items-center gap-1.5 select-none"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Heart Reaction */}
      <div className="relative inline-flex">
        {particles
          .filter((p) => p.kind === 'heart')
          .map((p) => (
            <span
              key={p.id}
              aria-hidden="true"
              style={
                {
                  left: `${p.leftPct}%`,
                  '--drift-x': `${p.driftX}px`,
                  '--rot': `${p.rot}deg`,
                } as React.CSSProperties
              }
              className="pointer-events-none absolute -top-2 z-30 text-base sm:text-lg animate-float-emoji drop-shadow-[0_2px_6px_rgba(244,63,94,0.55)]"
            >
              {p.emoji}
            </span>
          ))}

        <button
          type="button"
          onClick={(e) => triggerTap(e, 'heart')}
          aria-pressed={heartLocked}
          title={heartLocked ? 'Already reacted (1 per person)' : 'Send Heart'}
          className={`rx-heart inline-flex items-center gap-1 rounded-full border transition shadow-2xs ${
            heartLocked
              ? 'border-rose-400 bg-rose-100 text-rose-700 ring-1 ring-rose-300 cursor-default'
              : 'border-rose-200 bg-gradient-to-r from-rose-50 to-pink-50 text-rose-600 hover:from-rose-100 hover:to-pink-100 hover:border-rose-300 active:scale-90 cursor-pointer'
          } ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}
        >
          <span
            key={heartBounceKey}
            className={heartBounceKey > 0 ? 'inline-block animate-tap-bounce' : 'inline-block'}
          >
            ❤️
          </span>
          <span className="font-bold font-mono-num text-rose-700">{hearts}</span>
        </button>
      </div>

      {/* Thumbs Up Reaction */}
      <div className="relative inline-flex">
        {particles
          .filter((p) => p.kind === 'thumbsUp')
          .map((p) => (
            <span
              key={p.id}
              aria-hidden="true"
              style={
                {
                  left: `${p.leftPct}%`,
                  '--drift-x': `${p.driftX}px`,
                  '--rot': `${p.rot}deg`,
                } as React.CSSProperties
              }
              className="pointer-events-none absolute -top-2 z-30 text-base sm:text-lg animate-float-emoji drop-shadow-[0_2px_6px_rgba(37,99,235,0.45)]"
            >
              {p.emoji}
            </span>
          ))}

        <button
          type="button"
          onClick={(e) => triggerTap(e, 'thumbsUp')}
          aria-pressed={thumbLocked}
          title={thumbLocked ? 'Already reacted (1 per person)' : 'Send Thumbs Up'}
          className={`rx-thumb inline-flex items-center gap-1 rounded-full border transition shadow-2xs ${
            thumbLocked
              ? 'border-sky-400 bg-sky-100 text-sky-800 ring-1 ring-sky-300 cursor-default'
              : 'border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 text-sky-700 hover:from-sky-100 hover:to-indigo-100 hover:border-sky-300 active:scale-90 cursor-pointer'
          } ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}
        >
          <span
            key={thumbBounceKey}
            className={thumbBounceKey > 0 ? 'inline-block animate-tap-bounce' : 'inline-block'}
          >
            👍
          </span>
          <span className="font-bold font-mono-num text-sky-800">{thumbsUp}</span>
        </button>
      </div>
    </div>
  );
}
