/** Minimal monochrome geometric SVG glyphs for each futures asset class. */
export default function SectorIcon({ sector, className = 'h-3.5 w-3.5' }: { sector: string; className?: string }) {
  const props = {
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true,
  };

  switch (sector) {
    case 'Equities':
      // Index trajectory + baseline tick
      return (
        <svg {...props}>
          <path d="M2 13h12" strokeOpacity="0.4" />
          <path d="M2.5 10.5 6 7l2.5 2.2L13.5 3.5" />
          <path d="M10.5 3.5h3v3" />
        </svg>
      );
    case 'Rates':
      // Yield curve on axes
      return (
        <svg {...props}>
          <path d="M2.5 2.5v11h11" strokeOpacity="0.45" />
          <path d="M4.5 11C6.5 10.5 8 7.5 13 4" />
          <circle cx="4.5" cy="11" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="13" cy="4" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'FX':
      // Opposing currency exchange vectors
      return (
        <svg {...props}>
          <path d="M2.5 5.5h11M11 3l2.5 2.5L11 8" />
          <path d="M13.5 10.5h-11M5 8l-2.5 2.5L5 13" />
        </svg>
      );
    case 'Energy':
      // Precision hydrocarbon / power bolt
      return (
        <svg {...props}>
          <path d="M9 1.8 3.8 8.5H8L7 14.2l5.2-6.7H8L9 1.8Z" />
        </svg>
      );
    case 'Metals':
      // Faceted hexagonal bullion / crystal
      return (
        <svg {...props}>
          <path d="M8 1.8 13.2 4.8v6.4L8 14.2l-5.2-3V4.8L8 1.8Z" />
          <path d="M2.8 4.8 8 7.8l5.2-3M8 7.8v6.4" strokeOpacity="0.55" />
        </svg>
      );
    case 'Grains':
      // Geometric wheat stalk
      return (
        <svg {...props}>
          <path d="M8 14V2.5" />
          <path d="M8 5.2 5.2 3.2M8 5.2l2.8-2" />
          <path d="M8 8.4 4.8 6.2M8 8.4l3.2-2.2" />
          <path d="M8 11.6 5.2 9.5M8 11.6l2.8-2.1" />
        </svg>
      );
    case 'Softs':
      // Minimal agricultural leaf / droplet
      return (
        <svg {...props}>
          <path d="M8 2C11.4 5 12.4 8.5 10.6 11.4 9.4 13.3 6.6 13.3 5.4 11.4 3.6 8.5 4.6 5 8 2Z" />
          <path d="M8 5.5v7" strokeOpacity="0.5" />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <rect x="3" y="3" width="10" height="10" rx="1.5" />
        </svg>
      );
  }
}

export const SECTOR_CODE: Record<string, string> = {
  Equities: 'EQ',
  Rates: 'FI',
  FX: 'FX',
  Energy: 'EN',
  Metals: 'MT',
  Grains: 'GR',
  Softs: 'SF',
};
