import type { ReactNode } from 'react';

/** Solid white icons for the big blue tiles on the staff home screen (48px grid). CUT is the tile color behind them. */
const CUT = '#2150c8';
const line = { fill: 'none', stroke: CUT, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const ICONS = {
  today: <><circle cx="24" cy="24" r="20" /><path d="M24 13v12l8 5" {...line} strokeWidth={3.6} /></>,
  history: (
    <>
      <rect x="5" y="8" width="38" height="35" rx="6" /><rect x="13" y="3" width="4" height="9" rx="2" /><rect x="31" y="3" width="4" height="9" rx="2" />
      <path d="M5 18h38" {...line} strokeWidth={2.5} />
      <path d="M13 24h5v4h-5zM21.500 24h5v4h-5zM30 24h5v4h-5zM13 33h5v4h-5zM21.500 33h5v4h-5z" fill={CUT} />
    </>
  ),
  leave: <path d="M24 4 6 17v27h13V31h10v13h13V17z" />,
  fix: <path d="m42 11-7 7-5-5 7-7a12 12 0 0 0-15 15L5 38a4 4 0 0 0 5 5l17-17a12 12 0 0 0 15-15z" />,
  payslips: <><rect x="3" y="10" width="42" height="28" rx="5" /><path d="M31 24a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM12.200 24a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0zM40.200 24a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0z" fill={CUT} /></>,
  approvals: <><rect x="5" y="5" width="38" height="38" rx="6" /><path d="m14 24 7 7 13-14" {...line} strokeWidth={4.5} /></>,
} satisfies Record<string, ReactNode>;

export function TileIcon({ name }: { name: keyof typeof ICONS }) {
  return <svg width={34} height={34} viewBox="0 0 48 48" fill="#fff" aria-hidden="true">{ICONS[name]}</svg>;
}
