import type { ReactNode } from "react";

/**
 * A small drawing for each thing the site makes. At rest each one is finished;
 * the classes that start with "sc-" move it (see motion.css).
 */
const Frame = ({ wide = 320, children }: { wide?: number; children: ReactNode }) => (
  <svg viewBox={`0 0 ${wide} 132`} className="block h-32 w-full" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const ACCENT = "var(--accent)";
const HOT = "var(--mascot-spark)";
const FAINT = "var(--line)";
const INK = "var(--ink-muted)";

const CURVE = "M96 96C150 96 158 26 214 26s70 70 124 70 66-52 130-52";

export const VIDEO = (
  <Frame wide={560}>
    <path d="M96 14v90h380" stroke={INK} strokeWidth="2" opacity=".6" />
    <path className="sc-draw" pathLength="1" d={CURVE} stroke={ACCENT} strokeWidth="5" />
    <path className="sc-draw sc-later" pathLength="1" d="M176 26h76" stroke={HOT} strokeWidth="3" />
    <circle className="sc-ride" r="7.5" fill={HOT} style={{ offsetPath: `path("${CURVE}")`, offsetDistance: "100%" }} />
    <path d="M96 124h380" stroke={FAINT} strokeWidth="4" />
    <path className="sc-draw sc-even" pathLength="1" d="M96 124h380" stroke={ACCENT} strokeWidth="4" />
  </Frame>
);

/** Heights of the bars, by speaker. Two people take turns. */
const TALK = [18, 34, 52, 30, 64, 44, 24, 40, 22, 16, 36, 58, 42, 70, 48, 28, 52, 34, 20];
export const PODCAST = (
  <Frame>
    {TALK.map((h, i) => (
      <path key={i} className="sc-bar" d={`M${32 + i * 14.2} ${66 - h / 2}v${h}`} stroke={i < 9 ? ACCENT : HOT} strokeWidth="6" style={{ animationDelay: `${i * 55 + (i < 9 ? 0 : 260)}ms` }} />
    ))}
  </Frame>
);

export const QUIZ = (
  <Frame>
    {[0, 1, 2].map((i) => (
      <g key={i} transform={`translate(36 ${12 + i * 38})`}>
        <rect width="248" height="30" rx="15" stroke={FAINT} strokeWidth="2" />
        <circle cx="16" cy="15" r="6" stroke={INK} strokeWidth="2" />
        <path d={`M36 15h${[120, 164, 92][i]}`} stroke={INK} strokeWidth="5" opacity=".4" />
      </g>
    ))}
    <g transform="translate(36 50)">
      <rect className="sc-fade sc-pick" width="248" height="30" rx="15" stroke={ACCENT} strokeWidth="2.5" />
      <circle className="sc-pop sc-pick" cx="16" cy="15" r="9" fill={ACCENT} />
      <path className="sc-draw sc-later" pathLength="1" d="M12 15.5l3 3 5.5-6.5" stroke="var(--on-accent)" strokeWidth="2.6" />
    </g>
  </Frame>
);

export const LAB = (
  <Frame>
    <path d="M36 86h248" stroke={INK} strokeWidth="2" opacity=".6" />
    <g className="sc-arc">
      <path d="M52 86C112 -18 194 -18 254 86" stroke={ACCENT} strokeWidth="4.5" vectorEffect="non-scaling-stroke" />
    </g>
    <circle cx="52" cy="86" r="7" fill={HOT} />
    <path d="M84 116h152" stroke={FAINT} strokeWidth="5" />
    <circle className="sc-knob" cx="192" cy="116" r="9" fill={ACCENT} />
  </Frame>
);

export const PAPER = (
  <Frame>
    <rect x="34" y="8" width="94" height="116" rx="8" stroke={INK} strokeWidth="2" opacity=".6" />
    <path d="M48 28h50M48 44h66M48 60h58M48 94h66M48 108h40" stroke={INK} strokeWidth="4" opacity=".4" />
    <path className="sc-draw" pathLength="1" d="M50 77h62" stroke={HOT} strokeWidth="9" />
    <path className="sc-draw sc-later" pathLength="1" d="M124 77C152 77 146 66 172 66" stroke={HOT} strokeWidth="2.5" />
    <g className="sc-pop sc-last">
      <rect x="180" y="32" width="112" height="66" rx="10" stroke={ACCENT} strokeWidth="3" />
      <path d="M198 66h62" stroke={HOT} strokeWidth="6" />
      <path d="M198 52h40M198 80h28" stroke={INK} strokeWidth="4" opacity=".5" />
      <circle cx="288" cy="34" r="11" fill={ACCENT} />
      <path d="M283 34.5l3.6 3.6 6.4-7.4" stroke="var(--on-accent)" strokeWidth="2.6" />
    </g>
  </Frame>
);

export const DOCUMENT = (
  <Frame wide={560}>
    <rect x="96" y="8" width="150" height="116" rx="8" stroke={INK} strokeWidth="2" opacity=".6" />
    <path d="M114 26h80M114 100h112M114 112h70" stroke={INK} strokeWidth="4" opacity=".4" />
    <rect className="sc-fade sc-pick" x="112" y="40" width="118" height="46" rx="6" stroke={ACCENT} strokeWidth="2.5" />
    <path d="M124 74c12 0 14-22 28-22s16 22 28 22 14-14 34-14" stroke={HOT} strokeWidth="3.5" />
    <g className="sc-pop sc-last">
      <path d="M276 40h178a10 10 0 0 1 10 10v36a10 10 0 0 1-10 10H290l-18 12V50" stroke={ACCENT} strokeWidth="2.5" />
      <path d="M294 60h140M294 76h96" stroke={INK} strokeWidth="5" opacity=".5" />
    </g>
  </Frame>
);
