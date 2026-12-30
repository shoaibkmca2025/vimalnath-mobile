import { calculateBars } from '@/lib/bar-optimizer';
import { formatFeetRoundedUp, formatInches } from '@/lib/format';

/**
 * `note` carries extra detail shown under the label, e.g. the cut pieces behind a bar count. `productId` is the
 * Shop product it is, so the list can show its photo.
 */
export type MaterialItem = { label: string; value: string; note?: string; productId?: string };

export type GlassPlanResult = {
  openingWidth: number;
  openingHeight: number;
  cuttingWidth: number;
  cuttingHeight: number;
  glassWidth: number;
  glassHeight: number;
  glassQuantity: number;
  materials: MaterialItem[];
  /** Shown on screen and in the PDF when the sizes need checking before anything is cut. */
  warning?: string;
  /** An installation reminder shown with the results and in the PDF, e.g. about the wall pocket. */
  notice?: string;
  /** The door length entered, for a layout sized from the full opening and its door's length (Fix + Door). */
  doorLength?: number;
  /**
   * Each panel's sizes when the panels differ, in the layout's order, e.g. the fix and the door of Fix + Door. The
   * single cutting and glass sizes above are then the door's.
   */
  panels?: PanelSize[];
};

export type PanelSize = { name: string; cuttingWidth: number; cuttingHeight: number; glassWidth: number; glassHeight: number; quantity: number };

export type SizeRange = { minWidth: number; maxWidth: number; minHeight: number; maxHeight: number };

// Placeholder shop-floor defaults for systems without a confirmed formula below.
const CUTTING_ALLOWANCE_MM = 20;
/** The widest panel printed for the telescopic kits (systemSpecs in src/data/shop/systems.ts). */
const MAX_PANEL_WIDTH_MM = 950;

/** "2+1 Sliding System" → 3 panels. Falls back to 1 if the name doesn't carry a count. */
export function parsePanelCount(name: string): number {
  const matches = name.match(/\d+/g);
  if (!matches) return 1;
  const total = matches.reduce((sum, value) => sum + Number(value), 0);
  return total > 0 ? total : 1;
}

/** The Shower Enclosure's layouts: Door, Double Door, Fix + Door, Fix + Door + Fix, L Type: …, T Type: … */
const SHOWER_LAYOUT = /^(door|double door|fix \+ door|fix \+ door \+ fix|[lt] type: .+)$/i;

/** The name for a title or a PDF: a shower layout such as "Door" says it is the shower enclosure's. */
export function planTitle(name: string): string {
  return systemKey(name).startsWith('shower:') ? `16 × 35 Shower Enclosure · ${name}` : name;
}

/**
 * "1+0 Sliding System" → "1+0", "2+0 Synchro Sliding System" → "synchro:2+0", "2 Door Sliding Folding
 * System" → "folding:2", "Door" → "shower:door". Used to look up the confirmed per-system formulas below;
 * synchro, folding and shower systems get their own keys so a telescopic formula never applies to another
 * system with the same count.
 */
function systemKey(name: string): string {
  // The Shower Enclosure's layouts carry no system in their names, so they are known by name.
  if (SHOWER_LAYOUT.test(name.trim())) return `shower:${name.trim().toLowerCase()}`;
  const doors = /folding/i.test(name) ? name.match(/(\d+)\s*Door/i) : null;
  if (doors) return `folding:${doors[1]}`;
  const match = name.match(/\d+\s*\+\s*\d+/);
  if (!match) return '';
  const key = match[0].replace(/\s+/g, '');
  return /synchro/i.test(name) ? `synchro:${key}` : key;
}

type CuttingSizeFormula = {
  width: (openingWidth: number, openingHeight: number) => number;
  height: (openingWidth: number, openingHeight: number) => number;
};

/**
 * A material list keyed to the finished cutting size (not the opening size). Brackets are checked
 * in order; the first whose cutting-width and cutting-height range the result satisfies wins.
 */
type MaterialBracket = {
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
  materials: (cuttingWidth: number, cuttingHeight: number, openingWidth: number, openingHeight: number) => MaterialItem[];
};

type SystemFormula = {
  range: SizeRange;
  cuttingSize: CuttingSizeFormula;
  glassQuantity: number;
  materialBrackets: MaterialBracket[];
  notice?: (cuttingWidth: number) => string;
  /** The glass from the cutting size; without it the glass is 21 mm smaller each way. */
  glassSize?: (cuttingWidth: number, cuttingHeight: number) => { width: number; height: number };
  /** The widest panel before a warning; without it, the telescopic kits' printed limit. `null`: no limit. */
  maxPanelWidth?: number | null;
};

/** Extra track beyond the opening and one parked shutter, for systems whose shutters all slide into the wall. */
const TRACK_PARKING_EXTRA_MM = 200;

/**
 * 1+0, as specified by Vimalnath: length 600–1200 mm, height 1800–3000 mm; cutting length = length + 16,
 * cutting height = height − 93; one glass. The list is for openings up to 2400 mm high; taller openings
 * get 3 m vertical profiles.
 */
const ONE_PLUS_ZERO: SystemFormula = {
  range: { minWidth: 600, maxWidth: 1200, minHeight: 1800, maxHeight: 3000 },
  cuttingSize: {
    width: (openingWidth) => openingWidth + 16,
    height: (_openingWidth, openingHeight) => openingHeight - 93,
  },
  glassQuantity: 1,
  materialBrackets: [
    {
      // Every cutting size the opening range produces.
      minWidth: 600 + 16,
      maxWidth: 1200 + 16,
      minHeight: 1800 - 93,
      maxHeight: 3000 - 93,
      materials: (_cuttingWidth, _cuttingHeight, _openingWidth, openingHeight) => [
        { label: 'Vertical Profile', value: openingHeight <= 2400 ? '2 nos (2.5 m)' : '2 nos (3 m)' },
        { label: 'Horizontal Profile', value: '1 nos (2.5 m)' },
        { label: 'Sliding Top Track', value: '1 nos (2.5 m)' },
        { label: 'Track Cap', value: '2 nos (2.5 m)' },
        { label: 'Sliding Handle / Latch Handle', value: '1+1' },
        { label: '1+0 Telescopic Sliding Kit', value: '1 nos' },
        { label: 'Gasket', value: '3 nos (8mm)' },
        { label: 'Connector', value: '4 nos' },
        { label: 'Middle Vertical', value: 'According to design' },
        { label: 'Georgian Bar', value: 'According to design' },
        { label: 'Middle Connector', value: 'According to design' },
      ],
    },
  ],
};

type Stock = { mm: number; name: string }[];

/** Vimalnath's full-length vertical and horizontal profile bars: 96″ and 118″. */
const PROFILE_STOCK: Stock = [
  { mm: 96 * 25.4, name: '96″' },
  { mm: 118 * 25.4, name: '118″' },
];

/** Top track and track cap lengths in stock: 8, 10, 12, 14 and 16 ft. */
const TRACK_STOCK: Stock = [8, 10, 12, 14, 16].map((feet) => ({ mm: feet * 304.8, name: `${feet} ft` }));

/**
 * A row worked out by the bar optimizer: `pieces` cuts of `length` mm from the stock lengths (least
 * total length, then fewest bars), e.g. "2 nos (96″)", with the cut size underneath. Also returns the
 * number of bars.
 */
function optimizedRow(label: string, pieces: number, length: number, stock: Stock, what: string, sameLength = false): { item: MaterialItem; bars: number } {
  const lengths = stock.map((entry) => entry.mm);
  // Tracks are only joined when no stock bar is long enough for one piece.
  const longEnough = lengths.filter((bar) => bar >= length);
  const candidates = longEnough.length ? longEnough : lengths;
  const bars = sameLength ? bestOf(candidates.map((single) => joinAndPack(pieces, length, [single]))) : joinAndPack(pieces, length, lengths);
  const counts = new Map<number, number>();
  for (const bar of bars) counts.set(bar, (counts.get(bar) ?? 0) + 1);
  const value = stock
    .filter((entry) => counts.has(entry.mm))
    .map((entry) => `${counts.get(entry.mm)} nos (${entry.name})`)
    .join(' + ');
  const joined = length > Math.max(...bars) ? ' · longer than one bar, so each is joined' : '';
  return { item: { label, value, note: `Cut ${pieces} pcs × ${length} mm (${formatInches(length)}) · ${what}${joined}` }, bars: bars.length };
}

/**
 * The stock bars (their lengths) for `pieces` cuts of `length` mm. A piece longer than the longest bar is
 * joined: it takes whole bars of that length plus a remainder, and the remainders are packed by the bar
 * optimizer (least total length, then fewest bars).
 */
function joinAndPack(pieces: number, length: number, stockLengths: number[]): number[] {
  const longest = Math.max(...stockLengths);
  const whole = length > longest ? Math.floor(length / longest) : 0;
  const rest = length - whole * longest;
  const bars: number[] = Array.from({ length: whole * pieces }, () => longest);
  if (rest > 0.5) {
    const packed = calculateBars([{ length: rest, qty: pieces }], stockLengths.map((bar) => ({ length: bar })), 0);
    bars.push(...packed.map((bar) => bar.length));
  }
  return bars;
}

/** The plan with the least total length, then the fewest bars. */
function bestOf(plans: number[][]): number[] {
  // Totals are compared to the nearest mm: feet and inch stock lengths aren't exact in mm, and a rounding
  // difference mustn't beat a plan with fewer bars.
  const total = (plan: number[]) => Math.round(plan.reduce((sum, bar) => sum + bar, 0));
  return [...plans].sort((a, b) => total(a) - total(b) || a.length - b.length)[0] ?? [];
}

const optimizedHorizontalProfile = (pieces: number, length: number) =>
  optimizedRow('Horizontal Profile', pieces, length, PROFILE_STOCK, 'top and bottom of each glass');

type TrackSpec =
  /** Fixed 2.5 m lengths. */
  | { fixed: number }
  /** `pieces` tracks of `length` mm each, cut from TRACK_STOCK by the bar optimizer. */
  | {
      pieces: number;
      length: (openingWidth: number, cuttingWidth: number) => number;
      what: string;
      /** Every track bar the same stock length (no 8 ft + 12 ft mixes). */
      sameLength?: boolean;
      /** A fixed number of track caps, in the top track's stock length; without it the caps match the track. */
      caps?: number;
    };

type SystemSpec = {
  system: string;
  /** The kit's name in the list; defaults to "<system> Telescopic Sliding Kit". */
  kit?: string;
  minWidth: number;
  maxWidth: number;
  /** Added to the opening length before it's shared between the glasses (16 mm per overlap). */
  overlap: number;
  verticals: number;
  track: TrackSpec;
  handle: string;
  connectors: number;
  notice?: (cuttingWidth: number) => string;
};

/**
 * The telescopic systems as specified by Vimalnath (1+1, 2+0, 2+1): height 1800–3000 mm; cutting length =
 * (length + overlap) ÷ glasses, cutting height = height − 93. Vertical profiles are 2.5 m up to a 2400 mm
 * cutting height and 3 m above it; horizontals (top and bottom of each glass) come from the bar optimizer;
 * the gasket count is the vertical plus horizontal profile count; the track cap matches the top track.
 */
function vimalnathSystem(spec: SystemSpec): SystemFormula {
  const [sliding, fixed] = spec.system.split('+').map(Number);
  const glasses = sliding + fixed;
  const cuttingWidth = (openingWidth: number) => (openingWidth + spec.overlap) / glasses;
  return {
    range: { minWidth: spec.minWidth, maxWidth: spec.maxWidth, minHeight: 1800, maxHeight: 3000 },
    cuttingSize: {
      width: cuttingWidth,
      height: (_openingWidth, openingHeight) => openingHeight - 93,
    },
    glassQuantity: glasses,
    notice: spec.notice,
    materialBrackets: [
      {
        // Every cutting size the opening range produces.
        minWidth: cuttingWidth(spec.minWidth),
        maxWidth: cuttingWidth(spec.maxWidth),
        minHeight: 1800 - 93,
        maxHeight: 3000 - 93,
        materials: (finishedWidth, cuttingHeight, openingWidth) => {
          const horizontal = optimizedHorizontalProfile(2 * glasses, finishedWidth);
          let track: MaterialItem;
          let cap: MaterialItem;
          if ('fixed' in spec.track) {
            track = { label: 'Top Track', value: `${spec.track.fixed} nos (2.5 m)` };
            cap = { label: 'Track Cap', value: `${spec.track.fixed} nos (2.5 m)` };
          } else {
            const length = spec.track.length(openingWidth, finishedWidth);
            track = optimizedRow('Top Track', spec.track.pieces, length, TRACK_STOCK, spec.track.what, spec.track.sameLength).item;
            cap =
              spec.track.caps !== undefined
                ? // One stock length (sameLength), so only the count changes: "3 nos (10 ft)" → "2 nos (10 ft)".
                  { label: 'Track Cap', value: track.value.replace(/^\d+ nos/, `${spec.track.caps} nos`), note: 'Same length as the top track bars' }
                : { ...track, label: 'Track Cap', note: `${track.note?.split(' · ')[0]} · same as the top track` };
          }
          return [
            { label: 'Vertical Profile', value: `${spec.verticals} nos (${cuttingHeight <= 2400 ? '2.5 m' : '3 m'})` },
            horizontal.item,
            track,
            cap,
            { label: 'Sliding Handle / Latch Handle', value: spec.handle },
            { label: spec.kit ?? `${spec.system} Telescopic Sliding Kit`, value: '1 nos' },
            {
              label: 'Gasket',
              value: `${spec.verticals + horizontal.bars} nos (8mm)`,
              note: `${spec.verticals} vertical + ${horizontal.bars} horizontal profiles`,
            },
            { label: 'Connector', value: `${spec.connectors} nos` },
            { label: 'Middle', value: 'According to design' },
            { label: 'Georgian Bar', value: 'According to design' },
            { label: 'Middle Connector', value: 'According to design' },
          ];
        },
      },
    ],
  };
}

const ONE_PLUS_ONE = vimalnathSystem({
  system: '1+1',
  minWidth: 1200,
  maxWidth: 2400,
  overlap: 16,
  verticals: 4,
  track: { fixed: 2 },
  handle: '1+1',
  connectors: 8,
});

// Both shutters slide into the wall, so 2+0 reminds the user to check the wall pocket.
const TWO_PLUS_ZERO = vimalnathSystem({
  system: '2+0',
  minWidth: 1200,
  maxWidth: 2400,
  overlap: 32,
  verticals: 4,
  track: { pieces: 2, length: (openingWidth, cuttingWidth) => openingWidth + cuttingWidth + TRACK_PARKING_EXTRA_MM, what: 'opening + one shutter + 200 mm' },
  handle: '2+0',
  connectors: 8,
  notice: (cuttingWidth) => `Check the hiding space in the wall: it must be at least the shutter size, ${cuttingWidth} mm (${formatInches(cuttingWidth)}).`,
});

const TWO_PLUS_ONE = vimalnathSystem({
  system: '2+1',
  minWidth: 1800,
  maxWidth: 3600,
  overlap: 32,
  verticals: 6,
  track: { pieces: 3, length: (openingWidth) => openingWidth, what: 'one per panel, as long as the opening', sameLength: true, caps: 2 },
  handle: '1+1',
  connectors: 12,
});

// The larger systems follow the same structure as 2+0 and 2+1: 600–1200 mm of opening per glass, 16 mm of
// overlap per sliding panel, 2 vertical profiles and 4 connectors per glass. "+0" systems slide fully into
// the wall (wall-pocket reminder, tracks of opening + one shutter + 200 mm, handle named after the system);
// "+1" systems keep a fixed panel (tracks as long as the opening, one stock length, 2 track caps, 1+1 handle).
const allIntoWall = (system: string, glasses: number): SystemSpec => ({
  system,
  minWidth: 600 * glasses,
  maxWidth: 1200 * glasses,
  overlap: 16 * glasses,
  verticals: 2 * glasses,
  track: { pieces: glasses, length: (openingWidth, cuttingWidth) => openingWidth + cuttingWidth + TRACK_PARKING_EXTRA_MM, what: 'opening + one shutter + 200 mm' },
  handle: system,
  connectors: 4 * glasses,
  notice: (cuttingWidth) => `Check the hiding space in the wall: it must be at least the shutter size, ${cuttingWidth} mm (${formatInches(cuttingWidth)}).`,
});

const withFixedPanel = (system: string, glasses: number): SystemSpec => ({
  system,
  minWidth: 600 * glasses,
  maxWidth: 1200 * glasses,
  overlap: 16 * (glasses - 1),
  verticals: 2 * glasses,
  track: { pieces: glasses, length: (openingWidth) => openingWidth, what: 'one per panel, as long as the opening', sameLength: true, caps: 2 },
  handle: '1+1',
  connectors: 4 * glasses,
});

/**
 * Synchro systems, following Vimalnath's 2+0 and 2+2: 600–1200 mm of opening per glass and 16 mm of overlap
 * per sliding panel; 2 vertical profiles per glass; the connector count Vimalnath gives each system; two top tracks
 * (one stock length) and two track caps. With no fixed panels ("+0") the shutters part into the walls, so
 * each track is twice the opening and the results remind the user to check the wall pockets; with fixed
 * panels at the ends ("+2") each track spans the opening.
 */
/** `track` replaces the usual top track rule when Vimalnath gives a system its own. */
function synchro(system: string, connectors: number, track?: TrackSpec): SystemSpec {
  const [sliding, fixed] = system.split('+').map(Number);
  const glasses = sliding + fixed;
  const intoWall = fixed === 0;
  return {
    system,
    kit: `${system} Synchro Sliding Kit`,
    minWidth: 600 * glasses,
    maxWidth: 1200 * glasses,
    overlap: 16 * sliding,
    verticals: 2 * glasses,
    track:
      track ??
      (intoWall
        ? { pieces: 2, length: (openingWidth) => 2 * openingWidth, what: 'twice the opening', sameLength: true, caps: 2 }
        : { pieces: 2, length: (openingWidth) => openingWidth, what: 'as long as the opening', sameLength: true, caps: 2 }),
    handle: '1+1',
    connectors,
    notice: intoWall
      ? (cuttingWidth) => `Check the hiding space in the wall: it must be at least the shutter size, ${cuttingWidth} mm (${formatInches(cuttingWidth)}).`
      : undefined,
  };
}

type FoldingSpec = {
  doors: number;
  /** Taken off the opening length before it's shared between the doors. */
  deduction: number;
  minWidth: number;
  maxWidth: number;
  /** The fixed counts Vimalnath gives for this number of doors. */
  verticals: number;
  endCaps: number;
  magnetPairs: number;
  wheels: number;
  hingePairs: number;
  /** The lock and rod as Vimalnath writes it: "1+1", or a count such as "2 nos". */
  lockAndRod?: string;
  /** One top track as long as the opening, in whole feet (rounded up); otherwise one 2.5 m track. */
  trackFromOpening?: boolean;
  /** Lists the outer vertical gaskets (small and big), in metres. */
  outerGasket?: boolean;
};

/**
 * 12 × 45 Sliding Folding Systems, as specified by Vimalnath: height 1000–3000 mm; cutting length =
 * (length − deduction) ÷ doors, cutting height = height − 60; glass = cutting length − 3 by cutting height − 54;
 * one glass per door. The material list is the same up to a 2400 mm and a 2950 mm cutting height, except
 * that above 2400 mm the vertical profiles are 3 m: a 2.5 m profile is shorter than the panel. The fixed
 * counts are the ones Vimalnath gave; the horizontals (top and bottom of each glass) come from the bar optimizer.
 */
function slidingFolding(spec: FoldingSpec): SystemFormula {
  const cuttingWidth = (openingWidth: number) => (openingWidth - spec.deduction) / spec.doors;
  return {
    range: { minWidth: spec.minWidth, maxWidth: spec.maxWidth, minHeight: 1000, maxHeight: 3000 },
    cuttingSize: {
      width: cuttingWidth,
      height: (_openingWidth, openingHeight) => openingHeight - 60,
    },
    glassSize: (finishedWidth, cuttingHeight) => ({ width: finishedWidth - 3, height: cuttingHeight - 54 }),
    glassQuantity: spec.doors,
    materialBrackets: [2400, 2950].map((maxHeight, index, all) => ({
      // Every cutting size the opening range produces.
      minWidth: cuttingWidth(spec.minWidth),
      maxWidth: cuttingWidth(spec.maxWidth),
      minHeight: index === 0 ? 1000 - 60 : all[index - 1]! + 1,
      maxHeight,
      materials: (finishedWidth: number, cuttingHeight: number, openingWidth: number) => {
        const { verticals } = spec;
        const verticalMetres = cuttingHeight <= 2400 ? 2.5 : 3;
        const horizontal = optimizedRow('Horizontal Profile', 2 * spec.doors, finishedWidth, PROFILE_STOCK, 'top and bottom of each glass');
        // Each item is a Taiton framed sliding folding part (Master catalogue page 30), shown with its photo.
        const items: MaterialItem[] = [
          { label: 'Vertical Profile', value: `${verticals} nos (${verticalMetres} m)`, productId: 'folding-tav-sfs-v' },
          { ...horizontal.item, productId: 'folding-tav-sfs-h' },
          spec.trackFromOpening
            ? // As long as the opening, shown in whole feet: 1800 mm (5′ 11″) → 6 ft.
              { label: 'Top Track', value: `1 nos (${formatFeetRoundedUp(openingWidth)})`, note: `As long as the opening, ${openingWidth} mm (${formatInches(openingWidth)})`, productId: 'folding-tav-sfs-tt' }
            : { label: 'Top Track', value: '1 nos (2.5 m)', productId: 'folding-tav-sfs-tt' },
          { label: 'Starting Panel Top and Bottom Pivot', value: '1 set', productId: 'folding-tav-sfs-pivot' },
          { label: 'Lock and Rod', value: spec.lockAndRod ?? '1+1', productId: 'folding-tav-sfs-ld' },
          { label: 'Profile Corner End Cap', value: `${spec.endCaps} nos`, productId: 'folding-tav-sfs-ec' },
          { label: 'Anti-Collision Magnet', value: `${spec.magnetPairs} pair`, productId: 'folding-tav-sfs-magnet' },
          { label: 'Hanging Wheel with Bracket', value: `${spec.wheels} nos`, productId: 'folding-tav-sfs-wb' },
          {
            label: 'Gasket',
            value: `${verticals + horizontal.bars} nos (8mm)`,
            note: `${verticals} vertical + ${horizontal.bars} horizontal profiles`,
            productId: 'folding-tav-sfs-pvc',
          },
        ];
        if (spec.outerGasket) {
          // As long as the vertical profiles together, e.g. 6 × 2.5 m = 15 m of each, small and big.
          items.push({
            label: 'Outer Vertical Gasket (Small and Big)',
            value: `${verticals * verticalMetres} m each`,
            note: `${verticals} vertical profiles × ${verticalMetres} m`,
            productId: 'folding-tav-sfs-v-strip2',
          });
        }
        items.push(
          { label: 'Top and Bottom Hinge', value: `${spec.hingePairs} pair`, note: 'Left or right, according to the design', productId: 'folding-tav-sfs-hinge' },
          { label: 'Middle', value: 'According to design', productId: 'folding-tav-sfs-mp' },
          { label: 'Georgian Bar', value: 'According to design', productId: 'folding-tav-sfs-db' },
          { label: 'Middle Connector', value: 'According to design', productId: 'folding-tav-sfs-mp-cntr' },
        );
        return items;
      },
    })),
  };
}

/**
 * 5 to 10 doors, following the pattern of Vimalnath's 2, 3 and 4 doors: 300–900 mm of opening per door; the deduction
 * grows by 29 mm a door (63, 92, 121 → 29 × doors + 5); 2 vertical profiles, 4 end caps, a hinge pair and 4 magnet
 * pairs for each fold between doors; a hanging wheel for each 2 doors and a lock and rod for each 2 started; and, as for
 * 3 and 4 doors, one top track as long as the opening and the outer vertical gaskets.
 */
const moreDoors = (doors: number): FoldingSpec => ({
  doors,
  deduction: 29 * doors + 5,
  minWidth: 300 * doors,
  maxWidth: 900 * doors,
  verticals: 2 * doors,
  endCaps: 4 * doors,
  magnetPairs: 4 * (doors - 1),
  wheels: Math.floor(doors / 2),
  hingePairs: 2 * (doors - 1),
  lockAndRod: `${Math.ceil(doors / 2)} nos`,
  trackFromOpening: true,
  outerGasket: true,
});

const INCH = 25.4;

/** Shower enclosure profile bars of these lengths in inches, each named with its length in metres too. */
const showerStock = (...inches: number[]): Stock => inches.map((bar) => ({ mm: bar * INCH, name: `${bar}″ · ${((bar * INCH) / 1000).toFixed(2)} m` }));

/**
 * A row worked out by the bar optimizer for cuts of different lengths from the same profile, e.g. the two heights
 * and two lengths of a door frame: "1 nos (96″ · 2.44 m) + 1 nos (138″ · 3.51 m)", with the cuts underneath.
 * Also returns the bars' lengths.
 */
function packedRow(label: string, cuts: { pieces: number; length: number }[], stock: Stock, what: string): { item: MaterialItem; bars: number[] } {
  const bars = calculateBars(
    cuts.map((cut) => ({ length: cut.length, qty: cut.pieces })),
    stock.map((entry) => ({ length: entry.mm })),
    0,
  ).map((bar) => bar.length);
  const value = stock
    .map((entry) => ({ entry, count: bars.filter((bar) => bar === entry.mm).length }))
    .filter(({ count }) => count > 0)
    .map(({ entry, count }) => `${count} nos (${entry.name})`)
    .join(' + ');
  const cutList = cuts.map((cut) => `${cut.pieces} pcs × ${cut.length} mm (${formatInches(cut.length)})`).join(' + ');
  return { item: { label, value, note: `Cut ${cutList} · ${what}` }, bars };
}

/**
 * Shower Enclosure, Door, as specified by Vimalnath (8 Dec 2026): length 500–1000 mm, height 1800–3000 mm;
 * cutting length = length − 41.525, cutting height = height − 28; glass 21 mm smaller each way; one glass.
 * The door's frame (vertical profile, the same for its two heights and two lengths) and the ODR around it (two
 * heights and one length of the opening, as entered) come from the bar optimizer: the vertical from 96″, 118″ and
 * 138″ bars; the ODR from 96″ and 118″ bars for a cutting height up to 96″, and from all three above it. The gasket
 * matches the vertical bars, and the bubble and inner gasket run as long as the ODR bars, in feet.
 */
const SHOWER_DOOR: SystemFormula = {
  range: { minWidth: 500, maxWidth: 1000, minHeight: 1800, maxHeight: 3000 },
  cuttingSize: {
    width: (openingWidth) => openingWidth - 41.525,
    height: (_openingWidth, openingHeight) => openingHeight - 28,
  },
  glassQuantity: 1,
  // A shower door isn't a telescopic panel: the telescopic kits' printed width doesn't apply.
  maxPanelWidth: null,
  materialBrackets: [96 * INCH, 118 * INCH].map((maxHeight, index, all) => ({
    // Every cutting size the opening range produces.
    minWidth: Math.floor(500 - 41.525),
    maxWidth: Math.ceil(1000 - 41.525),
    minHeight: index === 0 ? 1800 - 28 : Math.floor(all[index - 1]!) + 1,
    maxHeight,
    materials: (cuttingWidth: number, cuttingHeight: number, openingWidth: number, openingHeight: number) => {
      const vertical = packedRow(
        'Vertical',
        [
          { pieces: 2, length: cuttingHeight },
          { pieces: 2, length: cuttingWidth },
        ],
        showerStock(96, 118, 138),
        'two heights and two lengths of the door',
      );
      const odr = packedRow(
        'ODR',
        [
          { pieces: 2, length: openingHeight },
          { pieces: 1, length: openingWidth },
        ],
        index === 0 ? showerStock(96, 118) : showerStock(96, 118, 138),
        'two heights and one length of the opening',
      );
      const odrLength = odr.bars.reduce((sum, bar) => sum + bar, 0);
      return [
        vertical.item,
        odr.item,
        { label: 'Shutter Connector', value: '4 nos' },
        { label: 'ODR Connector', value: '2 nos' },
        { label: 'Aluminium Hinges', value: '4 nos' },
        { label: 'Gasket', value: `${vertical.bars.length} nos (8mm)`, note: 'One for each vertical bar' },
        {
          label: 'Bubble + Inner Gasket',
          value: formatFeetRoundedUp(odrLength),
          note: `As long as the ODR bars, ${formatInches(odrLength)} in all`,
        },
        { label: 'Towel Bar with Handle', value: '1 set' },
      ];
    },
  })),
};

type Size = { width: number; height: number };
type PlanOutcome = { result: GlassPlanResult } | { error: string };

/**
 * A layout sized from the full opening and the length of the door in it (Fix + Door), and for Fix + Door + Fix the
 * length of one of its fixes too; the last fix takes the rest. `range` is the door's length and the height allowed.
 */
type DoorLengthFormula = {
  range: SizeRange;
  /** Asks for one fix's length as well (Fix + Door + Fix: the left or the right one). */
  asksFixLength?: boolean;
  plan: (full: Size, doorLength: number, fixLength?: number) => PlanOutcome;
};

/** "500 mm (19 11/16″)": the shower's size messages give both, whichever unit was typed. */
const mmAndInches = (mm: number) => `${mm} mm (${formatInches(mm)})`;

/** The door's length and the height, as the shop gave them; the height stops at 118″ (see showerFixesAndDoor). */
const SHOWER_DOOR_LENGTH_RANGE: SizeRange = { minWidth: 500, maxWidth: 1000, minHeight: 1800, maxHeight: Math.floor(118 * INCH) };
const LONGEST_VERTICAL = 138 * INCH;

function doorAndHeightError(full: Size, doorLength: number): string | null {
  const range = SHOWER_DOOR_LENGTH_RANGE;
  return doorLength < range.minWidth || doorLength > range.maxWidth || full.height < range.minHeight || full.height > range.maxHeight
    ? `Door length must be ${mmAndInches(range.minWidth)} – ${mmAndInches(range.maxWidth)} and height ${mmAndInches(range.minHeight)} – ${mmAndInches(range.maxHeight)}.`
    : null;
}

/** The same lengths cut together: "2 pcs × 2100" and "2 pcs × 2100" become "4 pcs × 2100". */
function mergedCuts(cuts: { pieces: number; length: number }[]) {
  const merged: { pieces: number; length: number }[] = [];
  for (const cut of cuts) {
    const same = merged.find((other) => other.length === cut.length);
    if (same) same.pieces += cut.pieces;
    else merged.push({ ...cut });
  }
  return merged;
}

/**
 * Shower Enclosure, a hinged door with fixes beside it, every fix as tall as the enclosure, as specified by Vimalnath
 * (8 Dec 2026) for Fix + Door and Fix + Door + Fix: fix cutting size = its length × full height, glass 23 mm smaller
 * each way; door cutting size = door length − 57.525 × full height − 44, glass 21 mm smaller each way. The shop's two
 * cases (height up to 96″, and up to 118″) have the same material list: Vertical, the same profile for the door's frame
 * and each fix's (two heights and two lengths of each), from 96″, 118″ and 138″ bars; ODR (two full heights and the
 * door's length, as entered) from 96″ and 118″ bars; both by the bar optimizer; 4 shutter connectors for each frame
 * (8 for Fix + Door, 12 for Fix + Door + Fix), 2 ODR connectors, 4 aluminium hinges, a towel bar with handle. The shop
 * gave heights up to 3000 mm, but the ODR's height doesn't fit a 118″ bar above 118″ (2997 mm), so that's the limit.
 * Not given by the shop, so taken as: each fix's glass above zero and each fix no longer than a 138″ bar; and, as for
 * Door, one gasket per vertical bar and the bubble and inner gasket as long as the ODR bars, in feet.
 */
function showerFixesAndDoor(
  full: Size,
  doorLength: number,
  fixes: { name: string; length: number }[],
  /**
   * The vertical profile's bar lengths in inches; what comes off the door's length for its cutting length (57.525 mm
   * unless the layout says otherwise); whether the bubble and the inner gasket are shown as two lengths; and any items
   * the layout adds to the list.
   */
  options: { verticalBars?: number[]; doorDeduction?: number; fixGlassDeduction?: number; bubbleAndInnerApart?: boolean; extras?: MaterialItem[] } = {},
): PlanOutcome {
  const doorCutting = { cuttingWidth: Math.round(doorLength - (options.doorDeduction ?? 57.525)), cuttingHeight: full.height - 44 };
  const door: PanelSize = { name: 'Door', ...doorCutting, glassWidth: doorCutting.cuttingWidth - 21, glassHeight: doorCutting.cuttingHeight - 21, quantity: 1 };
  const fixPanels: PanelSize[] = fixes.map((fix) => ({
    name: fix.name,
    cuttingWidth: fix.length,
    cuttingHeight: full.height,
    glassWidth: fix.length - (options.fixGlassDeduction ?? 23),
    glassHeight: full.height - (options.fixGlassDeduction ?? 23),
    quantity: 1,
  }));
  const panels = [...fixPanels, door];

  const vertical = packedRow(
    'Vertical',
    mergedCuts([
      { pieces: 2, length: door.cuttingHeight },
      { pieces: 2, length: door.cuttingWidth },
      ...fixPanels.flatMap((fix) => [
        { pieces: 2, length: fix.cuttingHeight },
        { pieces: 2, length: fix.cuttingWidth },
      ]),
    ]),
    showerStock(...(options.verticalBars ?? [96, 118, 138])),
    `two heights and two lengths of the door, then of ${fixes.length === 1 ? 'the fix' : 'each fix'}`,
  );
  const odr = packedRow(
    'ODR',
    [
      { pieces: 2, length: full.height },
      { pieces: 1, length: doorLength },
    ],
    showerStock(96, 118),
    'two full heights and one door length, as entered',
  );
  const odrLength = odr.bars.reduce((sum, bar) => sum + bar, 0);
  return {
    result: {
      openingWidth: full.width,
      openingHeight: full.height,
      doorLength,
      cuttingWidth: door.cuttingWidth,
      cuttingHeight: door.cuttingHeight,
      glassWidth: door.glassWidth,
      glassHeight: door.glassHeight,
      glassQuantity: panels.length,
      panels,
      materials: [
        vertical.item,
        odr.item,
        { label: 'Shutter Connector', value: `${4 * panels.length} nos` },
        { label: 'ODR Connector', value: '2 nos' },
        { label: 'Aluminium Hinges', value: '4 nos' },
        { label: 'Gasket', value: `${vertical.bars.length} nos (8mm)`, note: 'One for each vertical bar' },
        options.bubbleAndInnerApart
          ? {
              label: 'Bubble + Inner Gasket',
              value: `${formatFeetRoundedUp(odrLength)} + ${formatFeetRoundedUp(odrLength)}`,
              note: `Bubble ${formatFeetRoundedUp(odrLength)} + inner gasket ${formatFeetRoundedUp(odrLength)}, each as long as the ODR bars, ${formatInches(odrLength)}`,
            }
          : { label: 'Bubble + Inner Gasket', value: formatFeetRoundedUp(odrLength), note: `As long as the ODR bars, ${formatInches(odrLength)} in all` },
        { label: 'Towel Bar with Handle', value: '1 set' },
        ...(options.extras ?? []),
      ],
    },
  };
}

/** Fix + Door: the fix takes the full length less the door's. */
const SHOWER_FIX_DOOR: DoorLengthFormula = {
  range: SHOWER_DOOR_LENGTH_RANGE,
  plan: (full, doorLength) => {
    const error = doorAndHeightError(full, doorLength);
    if (error) return { error };
    const fixLength = full.width - doorLength;
    if (fixLength <= 23) return { error: 'Full length must be more than the door’s length + 23 mm, to leave room for the fix glass.' };
    if (fixLength > LONGEST_VERTICAL) {
      return { error: `The fix (full length − door length) can be at most ${mmAndInches(Math.floor(LONGEST_VERTICAL))}, the longest vertical bar.` };
    }
    return showerFixesAndDoor(full, doorLength, [{ name: 'Fix', length: fixLength }]);
  },
};

/** Fix + Door + Fix: each fix's glass is this much smaller than its cutting size, each way. */
const FIX_GLASS_OFF = 22;

/**
 * Fix + Door + Fix, as specified by Vimalnath (8 Dec 2026): full length 900–3700 mm; the customer gives one fix's length
 * (the left or the right one), Fix 1; Fix 2 is the full length less the door and Fix 1. One material list up to 118″:
 * Vertical from 118″ bars only, and a door magnet set besides Fix + Door's items. So each fix, like the height, can be
 * at most one 118″ bar (2997 mm) long. Unlike Fix + Door, the door's cutting length is its length − 41.525 mm (as for
 * Door), each fix's glass is 22 mm smaller than its cutting size (not 23), and the bubble and the inner gasket are
 * given as two lengths, each as long as the ODR bars.
 */
const SHOWER_FIX_DOOR_FIX: DoorLengthFormula = {
  range: SHOWER_DOOR_LENGTH_RANGE,
  asksFixLength: true,
  plan: (full, doorLength, fixLength) => {
    const error = doorAndHeightError(full, doorLength);
    if (error) return { error };
    if (full.width < 900 || full.width > 3700) return { error: `Full length must be ${mmAndInches(900)} – ${mmAndInches(3700)}.` };
    if (!fixLength) return { error: 'Enter one fix’s length, the left or the right one, as well.' };
    if (fixLength <= FIX_GLASS_OFF) return { error: `Fix 1 must be more than ${FIX_GLASS_OFF} mm, to leave room for its glass.` };
    const otherFix = full.width - doorLength - fixLength;
    if (otherFix <= FIX_GLASS_OFF) {
      return {
        error: `Fix 2 (full length − door length − fix 1) comes to ${otherFix} mm; it must be more than ${FIX_GLASS_OFF} mm. Make fix 1 or the door shorter, or the full length longer.`,
      };
    }
    // Each fix's top and bottom are cut from one 118″ vertical bar.
    const longestFix = Math.floor(118 * INCH);
    if (fixLength > longestFix) return { error: `Fix 1 can be at most ${mmAndInches(longestFix)}, one vertical bar.` };
    if (otherFix > longestFix) {
      return { error: `Fix 2 (full length − door length − fix 1) comes to ${otherFix} mm; it can be at most ${mmAndInches(longestFix)}, one vertical bar. Make fix 1 longer.` };
    }
    return showerFixesAndDoor(
      full,
      doorLength,
      [
        { name: 'Fix 1', length: fixLength },
        { name: 'Fix 2', length: otherFix },
      ],
      { verticalBars: [118], doorDeduction: 41.525, fixGlassDeduction: FIX_GLASS_OFF, bubbleAndInnerApart: true, extras: [{ label: 'Door Magnet', value: '1 set' }] },
    );
  },
};

/** Layouts that ask for the door's length as well as the full size, keyed as SYSTEM_FORMULAS below. */
const DOOR_LENGTH_FORMULAS: Record<string, DoorLengthFormula> = {
  'shower:fix + door': SHOWER_FIX_DOOR,
  'shower:fix + door + fix': SHOWER_FIX_DOOR_FIX,
};

/** Whether the layout asks for its door's length as well as the full length and height (Fix + Door, Fix + Door + Fix). */
export function asksDoorLength(systemName: string): boolean {
  return systemKey(systemName) in DOOR_LENGTH_FORMULAS;
}

/** Whether the layout also asks for one fix's length, the left or the right one (Fix + Door + Fix). */
export function asksFixLength(systemName: string): boolean {
  return DOOR_LENGTH_FORMULAS[systemKey(systemName)]?.asksFixLength === true;
}

// Formulas keyed by system ("1+0", "2+0", …), with the widest opening each allows. Any system not
// listed here falls back to the CUTTING_ALLOWANCE_MM placeholder below until its formula is confirmed.
const SYSTEM_FORMULAS: Record<string, SystemFormula> = {
  '1+0': ONE_PLUS_ZERO,
  '1+1': ONE_PLUS_ONE,
  '2+0': TWO_PLUS_ZERO,
  '2+1': TWO_PLUS_ONE,
  '3+0': vimalnathSystem(allIntoWall('3+0', 3)),
  '3+1': vimalnathSystem(withFixedPanel('3+1', 4)),
  '4+0': vimalnathSystem(allIntoWall('4+0', 4)),
  '4+1': vimalnathSystem(withFixedPanel('4+1', 5)),
  'synchro:2+0': vimalnathSystem(synchro('2+0', 8)),
  'synchro:2+2': vimalnathSystem(synchro('2+2', 16)),
  // 4+0: two shutters stack on each side, so each track is the opening + one shutter per side + 5″.
  'synchro:4+0': vimalnathSystem(
    synchro('4+0', 16, {
      pieces: 2,
      length: (openingWidth, cuttingWidth) => openingWidth + 2 * cuttingWidth + 5 * 25.4,
      what: 'opening + 2 shutters + 5″',
      sameLength: true,
      caps: 2,
    }),
  ),
  // 4+2: three top tracks, each as long as the opening.
  'synchro:4+2': vimalnathSystem(
    synchro('4+2', 24, { pieces: 3, length: (openingWidth) => openingWidth, what: 'as long as the opening', sameLength: true, caps: 2 }),
  ),
  'synchro:6+0': vimalnathSystem(synchro('6+0', 24)),
  'synchro:6+2': vimalnathSystem(synchro('6+2', 32)),
  'folding:2': slidingFolding({
    doors: 2,
    deduction: 63,
    minWidth: 600,
    maxWidth: 1800,
    verticals: 4,
    endCaps: 8,
    magnetPairs: 4,
    wheels: 1,
    hingePairs: 2,
    lockAndRod: '1 nos',
    outerGasket: true,
  }),
  'folding:3': slidingFolding({
    doors: 3,
    deduction: 92,
    minWidth: 900,
    maxWidth: 2700,
    verticals: 6,
    endCaps: 12,
    magnetPairs: 8,
    wheels: 1,
    hingePairs: 4,
    lockAndRod: '2 nos',
    trackFromOpening: true,
    outerGasket: true,
  }),
  'folding:4': slidingFolding({
    doors: 4,
    deduction: 121,
    minWidth: 1200,
    maxWidth: 3600,
    verticals: 8,
    endCaps: 16,
    magnetPairs: 12,
    wheels: 2,
    hingePairs: 6,
    lockAndRod: '2 nos',
    trackFromOpening: true,
    outerGasket: true,
  }),
  ...Object.fromEntries([5, 6, 7, 8, 9, 10].map((doors) => [`folding:${doors}`, slidingFolding(moreDoors(doors))])),
  'shower:door': SHOWER_DOOR,
};

/** The opening's allowed size; for a layout that asks for its door's length too (asksDoorLength), the door's length and the height. */
export function getSystemRange(systemName: string): SizeRange | null {
  const key = systemKey(systemName);
  return SYSTEM_FORMULAS[key]?.range ?? DOOR_LENGTH_FORMULAS[key]?.range ?? null;
}

function fallbackPlan(width: number, height: number, panelCount: number): GlassPlanResult {
  const cuttingWidth = Math.round(Math.max(0, width - CUTTING_ALLOWANCE_MM) / panelCount);
  const cuttingHeight = Math.max(0, height - CUTTING_ALLOWANCE_MM);
  const aluminiumProfileM = ((cuttingWidth + cuttingHeight) * 2 * panelCount) / 1000;
  return {
    openingWidth: width,
    openingHeight: height,
    cuttingWidth,
    cuttingHeight,
    glassWidth: cuttingWidth,
    glassHeight: cuttingHeight,
    glassQuantity: panelCount,
    warning: 'No confirmed formula for this system yet. Check these sizes before cutting.',
    materials: [
      { label: 'Toughened Glass (10 mm)', value: `${panelCount} pc${panelCount > 1 ? 's' : ''}` },
      { label: 'Aluminium Profile', value: `${aluminiumProfileM.toFixed(1)} m` },
      { label: 'Gasket / Sealant', value: '1 set' },
      { label: 'Accessories (Handle, etc.)', value: '1 set' },
    ],
  };
}

/**
 * `doorLength` is the door's length, for a layout that asks for it (asksDoorLength); width and height are then the full
 * size. `fixLength` is one fix's length, for a layout that asks for that too (asksFixLength).
 */
export function computeGlassPlan(systemName: string, width: number, height: number, panelCount: number, doorLength?: number, fixLength?: number): PlanOutcome {
  const key = systemKey(systemName);
  const doorSized = DOOR_LENGTH_FORMULAS[key];
  if (doorSized) return doorLength ? doorSized.plan({ width, height }, doorLength, fixLength) : { error: 'Enter the door’s length as well as the full length and height.' };
  const formula = SYSTEM_FORMULAS[key];
  if (!formula) return { result: fallbackPlan(width, height, panelCount) };

  const { range } = formula;
  if (width < range.minWidth || width > range.maxWidth || height < range.minHeight || height > range.maxHeight) {
    return {
      error: `Length must be ${range.minWidth}–${range.maxWidth} mm and height ${range.minHeight}–${range.maxHeight} mm for this system.`,
    };
  }

  const cuttingWidth = Math.round(formula.cuttingSize.width(width, height));
  const cuttingHeight = Math.round(formula.cuttingSize.height(width, height));
  const glass = formula.glassSize?.(cuttingWidth, cuttingHeight) ?? { width: cuttingWidth - 21, height: cuttingHeight - 21 };
  const glassWidth = glass.width;
  const glassHeight = glass.height;

  // Match on the finished cutting size; if it falls just outside every bracket's width range,
  // still pick the bracket for the right height rather than showing no material list at all.
  const bracket =
    formula.materialBrackets.find(
      (candidate) => cuttingWidth >= candidate.minWidth && cuttingWidth <= candidate.maxWidth && cuttingHeight >= candidate.minHeight && cuttingHeight <= candidate.maxHeight,
    ) ??
    formula.materialBrackets.find((candidate) => cuttingHeight <= candidate.maxHeight) ??
    formula.materialBrackets[formula.materialBrackets.length - 1];

  const maxPanelWidth = formula.maxPanelWidth === undefined ? MAX_PANEL_WIDTH_MM : formula.maxPanelWidth;
  return {
    result: {
      openingWidth: width,
      openingHeight: height,
      cuttingWidth,
      cuttingHeight,
      glassWidth,
      glassHeight,
      glassQuantity: formula.glassQuantity,
      materials: bracket.materials(cuttingWidth, cuttingHeight, width, height),
      notice: formula.notice?.(cuttingWidth),
      warning:
        maxPanelWidth !== null && cuttingWidth > maxPanelWidth
          ? `Panel length (L) ${cuttingWidth} mm is over the ${maxPanelWidth} mm printed for this system. Check with Vimalnath before ordering.`
          : undefined,
    },
  };
}
