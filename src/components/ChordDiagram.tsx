import type { Voicing } from '../music/theory';

interface Props {
  voicing: Voicing;
  width?: number;
}

const FRETS_SHOWN = 5;

export function ChordDiagram({ voicing, width = 130 }: Props) {
  const height = width * 1.2;
  const left = width * 0.2;
  const right = width * 0.08;
  const top = height * 0.2;
  const bottom = height * 0.06;
  const stringGap = (width - left - right) / 5;
  const fretGap = (height - top - bottom) / FRETS_SHOWN;

  const fretted = voicing.filter((f) => f > 0);
  const maxFret = fretted.length ? Math.max(...fretted) : 0;
  const baseFret = maxFret <= 4 ? 1 : Math.min(...fretted);
  const x = (s: number) => left + s * stringGap;
  const y = (fret: number) => top + (fret - baseFret + 0.5) * fretGap;

  const minFret = fretted.length ? Math.min(...fretted) : 0;
  const barreStrings = voicing.map((f, i) => (f === minFret ? i : -1)).filter((i) => i >= 0);
  const first = barreStrings[0];
  const last = barreStrings[barreStrings.length - 1];
  const hasBarre =
    minFret > 0 &&
    barreStrings.length >= 3 &&
    voicing.slice(first, last + 1).every((f) => f >= minFret);

  return (
    <svg className="chord-diagram" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img">
      {baseFret > 1 && (
        <text x={left - 8} y={y(baseFret) + 4} textAnchor="end" className="cd-label">
          {baseFret}fr
        </text>
      )}
      <line
        x1={x(0)} x2={x(5)} y1={top} y2={top}
        className={baseFret === 1 ? 'cd-nut' : 'cd-fret'}
      />
      {Array.from({ length: FRETS_SHOWN }, (_, i) => (
        <line key={i} x1={x(0)} x2={x(5)} y1={top + (i + 1) * fretGap} y2={top + (i + 1) * fretGap} className="cd-fret" />
      ))}
      {voicing.map((_, s) => (
        <line key={s} x1={x(s)} x2={x(s)} y1={top} y2={height - bottom} className="cd-string" />
      ))}
      {voicing.map((f, s) =>
        f <= 0 ? (
          <text key={s} x={x(s)} y={top - 7} textAnchor="middle" className="cd-marker">
            {f < 0 ? '×' : '○'}
          </text>
        ) : null,
      )}
      {hasBarre && (
        <rect
          x={x(first) - stringGap * 0.3}
          y={y(minFret) - fretGap * 0.28}
          width={x(last) - x(first) + stringGap * 0.6}
          height={fretGap * 0.56}
          rx={fretGap * 0.28}
          className="cd-dot"
        />
      )}
      {voicing.map((f, s) =>
        f > 0 && !(hasBarre && f === minFret) ? (
          <circle key={s} cx={x(s)} cy={y(f)} r={stringGap * 0.32} className="cd-dot" />
        ) : null,
      )}
    </svg>
  );
}
