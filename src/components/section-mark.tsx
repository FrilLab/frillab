type Mark = 'news' | 'ecosystem' | 'copc' | 'tools' | 'products' | 'engineering';

/** Local vector illustrations. Decorative only; no external assets or runtime dependencies. */
export function SectionMark({ kind }: { kind: Mark }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 144 88"
      className="section-mark"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round">
      {kind === 'news' && (
        <g data-mark-motion>
          <rect x="30" y="12" width="84" height="64" rx="3" />
          <path d="M42 26h60" className="mark-accent" strokeWidth="3" />
          <path d="M42 40h26v24H42zM78 40h24M78 52h24M78 64h16" />
        </g>
      )}
      {kind === 'ecosystem' && (
        <g data-mark-motion>
          <path d="M24 44H64L106 18M64 44l42 26M24 44l40-26v52z" />
          <circle cx="24" cy="44" r="5" fill="currentColor" />
          <circle
            cx="64"
            cy="44"
            r="7"
            className="mark-accent"
            fill="currentColor"
          />
          <circle cx="106" cy="18" r="5" />
          <circle cx="106" cy="70" r="5" />
          <circle cx="64" cy="18" r="4" />
          <circle cx="64" cy="70" r="4" />
        </g>
      )}
      {kind === 'copc' && (
        <g data-mark-motion stroke="none">
          {Array.from({ length: 56 }, (_, i) => {
            const row = Math.floor(i / 8),
              col = i % 8;
            const x = 20 + col * 13 + row * 3;
            const y = 16 + row * 9 + Math.sin(col * 0.9 + row * 0.7) * 8;
            return (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={i % 5 === 0 ? 2.4 : 1.5}
                fill="currentColor"
                opacity={i % 5 === 0 ? 1 : 0.48}
                className={i % 5 === 0 ? 'mark-accent' : undefined}
              />
            );
          })}
        </g>
      )}
      {kind === 'tools' && (
        <g data-mark-motion>
          <path
            d="m38 21-23 23 23 23m68-46 23 23-23 23M83 16 61 72"
            strokeWidth="3"
          />
          <path d="M44 78h56" className="mark-accent" strokeWidth="2" />
        </g>
      )}
      {kind === 'products' && (
        <g data-mark-motion>
          <rect x="19" y="14" width="84" height="52" rx="3" />
          <path d="M19 27h84" />
          <rect
            x="43"
            y="28"
            width="84"
            height="49"
            rx="3"
            fill="var(--background)"
          />
          <path d="M43 40h84" />
          <path
            d="M54 51h31m-31 9h55"
            className="mark-accent"
            strokeWidth="2"
          />
        </g>
      )}
      {kind === 'engineering' && (
        <g data-mark-motion className="gear-mark">
          <path
            d="M72 7l7 10 11-6 4 12 13-1-1 13 12 4-6 11 6 11-12 4 1 13-13-1-4 12-11-6-7 10-7-10-11 6-4-12-13 1 1-13-12-4 6-11-6-11 12-4-1-13 13 1 4-12 11 6z"
            transform="translate(9 -3) scale(.88)"
            fill="currentColor"
            fillOpacity=".09"
          />
          <circle cx="72.36" cy="41" r="22" />
          <circle
            cx="72.36"
            cy="41"
            r="9"
            className="mark-accent"
            strokeWidth="3"
          />
          <path d="M72.36 19v13m0 18v13M50.36 41h13m18 0h13" />
        </g>
      )}
    </svg>
  );
}
