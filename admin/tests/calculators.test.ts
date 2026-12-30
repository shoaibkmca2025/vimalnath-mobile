import assert from 'node:assert/strict';
import test from 'node:test';

import { customerKey } from '../src/data/orders.ts';
import { planBars } from '../src/generated/app-lib/bar-optimizer.ts';
import { asksDoorLength, asksFixLength, computeGlassPlan, getSystemRange, planTitle } from '../src/generated/app-lib/glass-calculator.ts';

/** The result for a size that must work; the app's own calculator, copied in by the seed. */
function plan(system: string, width: number, height: number, panels = 1) {
  const outcome = computeGlassPlan(system, width, height, panels);
  assert.ok('result' in outcome, `${system} ${width}×${height} should work`);
  return outcome.result;
}

/** A bar plan that must work. */
function bars(request: Parameters<typeof planBars>[0]) {
  const outcome = planBars(request);
  assert.ok('plan' in outcome, 'the plan should work');
  return outcome.plan;
}

test('telescopic sizes match the confirmed rule', () => {
  const known: [string, number, number, number, number][] = [
    ['1+0', 900, 916, 895, 1],
    ['1+1', 1820, 918, 897, 2],
    ['2+0', 1820, 926, 905, 2],
    ['2+1', 2730, 921, 900, 3],
    ['3+0', 2730, 926, 905, 3],
    ['3+1', 3640, 922, 901, 4],
    ['4+0', 3640, 926, 905, 4],
    ['4+1', 4550, 923, 902, 5],
  ];
  for (const [system, width, cutting, glass, quantity] of known) {
    const result = plan(`${system} Sliding System`, width, 2400);
    assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [cutting, 2307, glass, 2286, quantity], system);
  }
});

test('the 2+1 material list follows its rules', () => {
  const materials = Object.fromEntries(plan('2+1 Sliding System', 2730, 2400).materials.map((item) => [item.label, item.value]));
  assert.equal(materials['Vertical Profile'], '6 nos (2.5 m)');
  assert.equal(materials['Horizontal Profile'], '2 nos (118″)');
  assert.equal(materials['Top Track'], '3 nos (10 ft)');
  assert.equal(materials['Gasket'], '8 nos (8mm)');
  assert.equal(materials['Connector'], '12 nos');
});

test('an opening outside the allowed size is refused', () => {
  assert.ok('error' in computeGlassPlan('2+1 Sliding System', 1000, 2400, 3));
  assert.ok('error' in computeGlassPlan('2+1 Sliding System', 2730, 3100, 3));
  // 1+1 takes openings from 1200 to 2400 mm wide.
  assert.ok('error' in computeGlassPlan('1+1 Sliding System', 2438, 2400, 2));
});

test('a panel over the printed 950 mm limit warns, and one within it does not', () => {
  assert.equal(plan('1+1 Sliding System', 1880, 2400).warning, undefined);
  assert.match(plan('1+1 Sliding System', 2000, 2400).warning ?? '', /over the 950 mm/);
});

test('synchro sizes follow their confirmed formula', () => {
  const result = plan('2+2 Synchro Sliding System', 2400, 2400, 4);
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [608, 2307, 587, 2286, 4]);
  assert.equal(result.warning, undefined);
});

test('2 door sliding folding: (length − 63) ÷ 2 by height − 60, glass 3 and 54 mm smaller, within 600–1800 × 1000–3000', () => {
  const name = '2 Door Sliding Folding System';
  const result = plan(name, 1200, 2100, 2);
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [569, 2040, 566, 1986, 2]);
  const row = (label: string, from = result) => from.materials.find((item) => item.label.startsWith(label))?.value;
  assert.deepEqual([row('Vertical Profile'), row('Horizontal Profile'), row('Top Track'), row('Gasket'), row('Top and Bottom Hinge')], ['4 nos (2.5 m)', '1 nos (96″)', '1 nos (2.5 m)', '5 nos (8mm)', '2 pair']);
  // Over a 2400 mm cutting height the vertical profiles are 3 m.
  const tall = plan(name, 1800, 3000, 2);
  assert.deepEqual([tall.cuttingWidth, tall.cuttingHeight, row('Vertical Profile', tall), row('Horizontal Profile', tall)], [869, 2940, '4 nos (3 m)', '2 nos (96″)']);
  for (const [width, height] of [[599, 2000], [1801, 2000], [1200, 999], [1200, 3001]] as const) assert.ok('error' in computeGlassPlan(name, width, height, 2));
});

test('3 door sliding folding: (length − 92) ÷ 3 by height − 60, within 900–2700 × 1000–3000, with the outer vertical gaskets', () => {
  const name = '3 Door Sliding Folding System';
  const result = plan(name, 1800, 2100, 3);
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [569, 2040, 566, 1986, 3]);
  const row = (label: string, from = result) => from.materials.find((item) => item.label.startsWith(label))?.value;
  assert.deepEqual(
    ['Vertical Profile', 'Horizontal Profile', 'Top Track', 'Profile Corner End Cap', 'Anti-Collision Magnet', 'Hanging Wheel', 'Gasket', 'Outer Vertical Gasket', 'Top and Bottom Hinge'].map((label) => row(label)),
    ['6 nos (2.5 m)', '2 nos (96″)', '1 nos (6 ft)', '12 nos', '8 pair', '1 nos', '8 nos (8mm)', '15 m each', '4 pair'],
  );
  const tall = plan(name, 2700, 3000, 3);
  assert.deepEqual([tall.cuttingWidth, tall.cuttingHeight, row('Vertical Profile', tall), row('Outer Vertical Gasket', tall)], [869, 2940, '6 nos (3 m)', '18 m each']);
  for (const [width, height] of [[899, 2000], [2701, 2000], [1800, 999], [1800, 3001]] as const) assert.ok('error' in computeGlassPlan(name, width, height, 3));
  assert.equal(row('Lock and Rod'), '2 nos');
  // 2 doors keeps its own counts and a 2.5 m top track.
  const two = plan('2 Door Sliding Folding System', 1200, 2100, 2);
  assert.deepEqual(
    ['Vertical Profile', 'Top Track', 'Lock and Rod', 'Anti-Collision Magnet', 'Hanging Wheel', 'Outer Vertical Gasket'].map((label) => row(label, two)),
    ['4 nos (2.5 m)', '1 nos (2.5 m)', '1 nos', '4 pair', '1 nos', '10 m each'],
  );
});

test('4 door sliding folding: (length − 121) ÷ 4 by height − 60, within 1200–3600 × 1000–3000', () => {
  const name = '4 Door Sliding Folding System';
  const result = plan(name, 2400, 2100, 4);
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [570, 2040, 567, 1986, 4]);
  const row = (label: string, from = result) => from.materials.find((item) => item.label.startsWith(label))?.value;
  assert.deepEqual(
    ['Vertical Profile', 'Top Track', 'Lock and Rod', 'Profile Corner End Cap', 'Anti-Collision Magnet', 'Hanging Wheel', 'Outer Vertical Gasket', 'Top and Bottom Hinge'].map((label) => row(label)),
    ['8 nos (2.5 m)', '1 nos (8 ft)', '2 nos', '16 nos', '12 pair', '2 nos', '20 m each', '6 pair'],
  );
  const tall = plan(name, 3600, 3000, 4);
  assert.deepEqual([tall.cuttingWidth, tall.cuttingHeight, row('Vertical Profile', tall), row('Top Track', tall), row('Outer Vertical Gasket', tall)], [870, 2940, '8 nos (3 m)', '1 nos (12 ft)', '24 m each']);
  for (const [width, height] of [[1199, 2000], [3601, 2000], [2400, 999], [2400, 3001]] as const) assert.ok('error' in computeGlassPlan(name, width, height, 4));
});

test('5 to 10 door sliding folding follow the 2–4 door pattern', () => {
  const row = (result: ReturnType<typeof plan>, label: string) => result.materials.find((item) => item.label.startsWith(label))?.value;
  const five = plan('5 Door Sliding Folding System', 3000, 2100, 5);
  assert.deepEqual([five.cuttingWidth, five.cuttingHeight, five.glassWidth, five.glassHeight, five.glassQuantity], [570, 2040, 567, 1986, 5]);
  assert.deepEqual(
    ['Vertical Profile', 'Top Track', 'Lock and Rod', 'Profile Corner End Cap', 'Anti-Collision Magnet', 'Hanging Wheel', 'Outer Vertical Gasket', 'Top and Bottom Hinge'].map((label) => row(five, label)),
    ['10 nos (2.5 m)', '1 nos (10 ft)', '3 nos', '20 nos', '16 pair', '2 nos', '25 m each', '8 pair'],
  );
  const ten = plan('10 Door Sliding Folding System', 6000, 2100, 10);
  assert.deepEqual([ten.cuttingWidth, ten.glassQuantity, row(ten, 'Vertical Profile'), row(ten, 'Anti-Collision Magnet'), row(ten, 'Hanging Wheel')], [571, 10, '20 nos (2.5 m)', '36 pair', '5 nos']);
  for (const [name, doors, min, max] of [['5 Door Sliding Folding System', 5, 1500, 4500], ['10 Door Sliding Folding System', 10, 3000, 9000]] as const) {
    assert.ok('error' in computeGlassPlan(name, min - 1, 2000, doors));
    assert.ok('error' in computeGlassPlan(name, max + 1, 2000, doors));
  }
});

test('a system without a confirmed formula gives per-panel sizes and a warning', () => {
  const result = plan('Custom Sliding System', 2400, 2400, 5);
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [476, 2380, 476, 2380, 5]);
  assert.match(result.warning ?? '', /No confirmed formula/);
});

test('every piece ends up in a bar, and no bar is overfilled', () => {
  const pieces = [
    { length: 1950, qty: 4 },
    { length: 1016, qty: 6 },
    { length: 780, qty: 2 },
  ];
  const kerf = 3;
  const result = bars({ pieces, stock: [{ length: 6000 }], kerf });
  assert.deepEqual(
    result.bars.flatMap((bar) => bar.pieces).sort((a, b) => a - b),
    pieces.flatMap((piece) => Array.from({ length: piece.qty }, () => piece.length)).sort((a, b) => a - b),
  );
  for (const bar of result.bars) assert.ok(bar.pieces.reduce((sum, piece) => sum + piece, 0) + kerf * (bar.pieces.length - 1) <= bar.length);
});

test('cutting loss is counted between pieces', () => {
  assert.equal(bars({ pieces: [{ length: 2000, qty: 3 }], stock: [{ length: 6000 }], kerf: 0 }).bars.length, 1);
  assert.equal(bars({ pieces: [{ length: 2000, qty: 3 }], stock: [{ length: 6000 }], kerf: 3 }).bars.length, 2);
});

test('inch plans work in sixteenths, and running out of stock names no unit', () => {
  assert.equal(bars({ pieces: [{ length: 512, qty: 3 }], stock: [{ length: 1536 }], kerf: 0, unit: 'in' }).bars.length, 1);
  const outcome = planBars({ pieces: [{ length: 760, qty: 3 }], stock: [{ length: 1536, qty: 1 }], kerf: 0, unit: 'in' });
  assert.ok('error' in outcome);
  assert.doesNotMatch(outcome.error, /mm/);
});

test('a mistyped quantity is refused instead of freezing the app', () => {
  const outcome = planBars({ pieces: [{ length: 1000, qty: 200000 }], stock: [{ length: 6000 }], kerf: 0 });
  assert.ok('error' in outcome);
  assert.match(outcome.error, /up to 10000 pieces/);
});

test('customer links work for names in any language', () => {
  assert.equal(customerKey('Patel Glass & Hardware'), 'patel-glass-and-hardware');
  assert.ok(customerKey('शर्मा ग्लास'));
  assert.notEqual(customerKey('शर्मा ग्लास'), customerKey('वर्मा ग्लास'));
});

test('shower enclosure door: sizes, range and material list as Vimalnath gave them', () => {
  const result = plan('Door', 900, 2100);
  // Cutting length = length − 41.525, cutting height = height − 28; glass 21 mm smaller each way.
  assert.deepEqual([result.cuttingWidth, result.cuttingHeight, result.glassWidth, result.glassHeight, result.glassQuantity], [858, 2072, 837, 2051, 1]);
  assert.equal(result.warning, undefined);
  const list = (outcome: typeof result) => Object.fromEntries(outcome.materials.map((item) => [item.label, item.value]));
  assert.deepEqual(list(result), {
    // 2072 + 858 mm in each 118″ bar.
    Vertical: '2 nos (118″ · 3.00 m)',
    // Up to a 96″ cutting height the ODR comes from 96″ and 118″ bars only: 2100 + 900 mm is over 118″, so three 96″.
    ODR: '3 nos (96″ · 2.44 m)',
    'Shutter Connector': '4 nos',
    'ODR Connector': '2 nos',
    'Aluminium Hinges': '4 nos',
    Gasket: '2 nos (8mm)',
    // 3 × 96″ = 24 ft.
    'Bubble + Inner Gasket': '24 ft',
    'Towel Bar with Handle': '1 set',
  });

  // The tallest door: 2972 mm heights need 118″ bars and the ODR's 3000 mm heights 138″ ones.
  const tall = list(plan('Door', 1000, 3000));
  assert.equal(tall.Vertical, '1 nos (96″ · 2.44 m) + 2 nos (118″ · 3.00 m)');
  assert.equal(tall.ODR, '1 nos (96″ · 2.44 m) + 2 nos (138″ · 3.51 m)');
  assert.equal(tall.Gasket, '3 nos (8mm)');
  assert.equal(tall['Bubble + Inner Gasket'], '31 ft');
  // The smallest fits 96″ bars.
  assert.equal(list(plan('Door', 500, 1800)).Vertical, '2 nos (96″ · 2.44 m)');
  // A 2438 mm cutting height is up to 96″: no 138″ ODR bars. One more mm and 138″ ones may be used.
  assert.equal(list(plan('Door', 750, 2466)).ODR, '1 nos (96″ · 2.44 m) + 2 nos (118″ · 3.00 m)');
  assert.equal(list(plan('Door', 750, 2467)).ODR, '1 nos (118″ · 3.00 m) + 1 nos (138″ · 3.51 m)');

  for (const [width, height] of [[499, 2000], [1001, 2000], [800, 1799], [800, 3001]] as const) assert.ok('error' in computeGlassPlan('Door', width, height, 1));
  assert.equal(planTitle('Door'), '16 × 35 Shower Enclosure · Door');
  // The other shower layouts' formulas are still to come, and a folding system with "Door" in its name is unaffected.
  assert.equal(getSystemRange('T Type: Fix + Door + Door + Fix + Back Fix'), null);
  assert.deepEqual(getSystemRange('2 Door Sliding Folding System'), { minWidth: 600, maxWidth: 1800, minHeight: 1000, maxHeight: 3000 });
});

test('shower enclosure fix + door: the full size and the door length give the fix and the door, as Vimalnath gave them', () => {
  const fixDoor = (full: [number, number], doorLength: number) => computeGlassPlan('Fix + Door', full[0], full[1], 2, doorLength);
  const plan = (full: [number, number], doorLength: number) => {
    const outcome = fixDoor(full, doorLength);
    assert.ok('result' in outcome, `${full} with a ${doorLength} mm door should work`);
    return outcome.result;
  };
  const sizes = (result: ReturnType<typeof plan>) =>
    result.panels!.map((panel) => [panel.name, panel.cuttingWidth, panel.cuttingHeight, panel.glassWidth, panel.glassHeight, panel.quantity]);
  const list = (result: ReturnType<typeof plan>) => Object.fromEntries(result.materials.map((item) => [item.label, item.value]));
  assert.equal(asksDoorLength('Fix + Door'), true);
  assert.equal(asksDoorLength('Door'), false);
  // The door's length and the height; the height stops at 118″, the longest ODR bar.
  assert.deepEqual(getSystemRange('Fix + Door'), { minWidth: 500, maxWidth: 1000, minHeight: 1800, maxHeight: 2997 });
  assert.equal(planTitle('Fix + Door'), '16 × 35 Shower Enclosure · Fix + Door');

  const result = plan([1500, 2100], 800);
  // Fix: full length − door length × full height, glass 23 mm smaller. Door: length − 57.525 × full height − 44, glass
  // 21 mm smaller.
  assert.deepEqual(sizes(result), [
    ['Fix', 700, 2100, 677, 2077, 1],
    ['Door', 742, 2056, 721, 2035, 1],
  ]);
  assert.equal(result.doorLength, 800);
  assert.deepEqual([result.openingWidth, result.openingHeight, result.glassQuantity], [1500, 2100, 2]);
  assert.deepEqual(list(result), {
    // 2 × 2056 + 2 × 742 (the door) and 2 × 2100 + 2 × 700 (the fix), all one profile.
    Vertical: '2 nos (96″ · 2.44 m) + 2 nos (138″ · 3.51 m)',
    // 2 × 2100 full heights + the 800 door length, from 96″ and 118″ bars.
    ODR: '1 nos (96″ · 2.44 m) + 1 nos (118″ · 3.00 m)',
    'Shutter Connector': '8 nos',
    'ODR Connector': '2 nos',
    'Aluminium Hinges': '4 nos',
    Gasket: '4 nos (8mm)',
    // 96″ + 118″ = 17.8 ft.
    'Bubble + Inner Gasket': '18 ft',
    'Towel Bar with Handle': '1 set',
  });

  // The tallest: 118″ (2997 mm), still only 96″ and 118″ ODR bars.
  const tall = plan([2400, 2997], 1000);
  assert.deepEqual(sizes(tall), [
    ['Fix', 1400, 2997, 1377, 2974, 1],
    ['Door', 942, 2953, 921, 2932, 1],
  ]);
  assert.deepEqual(list(tall).Vertical, '2 nos (96″ · 2.44 m) + 4 nos (118″ · 3.00 m)');
  assert.deepEqual(list(tall).ODR, '1 nos (96″ · 2.44 m) + 2 nos (118″ · 3.00 m)');
  assert.deepEqual(list(tall)['Bubble + Inner Gasket'], '28 ft');
  // The smallest door with the narrowest fix it allows: 24 mm, so 1 mm of fix glass.
  assert.deepEqual(sizes(plan([524, 1800], 500))[0], ['Fix', 24, 1800, 1, 1777, 1]);
  // The longest fix fits a 138″ bar.
  assert.equal(list(plan([4505, 2400], 1000)).Vertical, '2 nos (96″ · 2.44 m) + 4 nos (138″ · 3.51 m)');

  // Out of range: the door's length; the height under 1800 mm or over 118″; no room for the fix glass; a fix longer
  // than a 138″ bar; and no door length at all.
  for (const [full, doorLength] of [
    [[1500, 2100], 499],
    [[1500, 2100], 1001],
    [[1500, 1799], 800],
    [[1500, 2998], 800],
    [[823, 2100], 800],
    [[4506, 2400], 1000],
  ] as [[number, number], number][]) {
    assert.ok('error' in fixDoor(full, doorLength), `${full} with a ${doorLength} mm door should be refused`);
  }
  assert.ok('error' in computeGlassPlan('Fix + Door', 1500, 2100, 2));
});

test('shower enclosure fix + door + fix: one fix entered, the other takes the rest, as Vimalnath gave them', () => {
  const fixDoorFix = (full: [number, number], doorLength: number, fixLength?: number) =>
    computeGlassPlan('Fix + Door + Fix', full[0], full[1], 3, doorLength, fixLength);
  const plan = (full: [number, number], doorLength: number, fixLength: number) => {
    const outcome = fixDoorFix(full, doorLength, fixLength);
    assert.ok('result' in outcome, `${full} with a ${doorLength} mm door and a ${fixLength} mm fix should work`);
    return outcome.result;
  };
  const sizes = (result: ReturnType<typeof plan>) =>
    result.panels!.map((panel) => [panel.name, panel.cuttingWidth, panel.cuttingHeight, panel.glassWidth, panel.glassHeight, panel.quantity]);
  const list = (result: ReturnType<typeof plan>) => Object.fromEntries(result.materials.map((item) => [item.label, item.value]));
  assert.equal(asksDoorLength('Fix + Door + Fix'), true);
  assert.equal(asksFixLength('Fix + Door + Fix'), true);
  assert.equal(asksFixLength('Fix + Door'), false);
  assert.deepEqual(getSystemRange('Fix + Door + Fix'), { minWidth: 500, maxWidth: 1000, minHeight: 1800, maxHeight: 2997 });

  const result = plan([1900, 2100], 800, 400);
  // Fix 1 as entered; Fix 2 = full length − door − fix 1; both as tall as the enclosure, glass 22 mm smaller. The door:
  // length − 41.525 × height − 44, glass 21 mm smaller.
  assert.deepEqual(sizes(result), [
    ['Fix 1', 400, 2100, 378, 2078, 1],
    ['Fix 2', 700, 2100, 678, 2078, 1],
    ['Door', 758, 2056, 737, 2035, 1],
  ]);
  assert.equal(result.glassQuantity, 3);
  assert.deepEqual(list(result), {
    // 2 × 2056 + 2 × 758 (the door), 2 × 2100 + 2 × 400 (fix 1) and 2 × 2100 + 2 × 700 (fix 2), from 118″ bars only.
    Vertical: '6 nos (118″ · 3.00 m)',
    ODR: '1 nos (96″ · 2.44 m) + 1 nos (118″ · 3.00 m)',
    'Shutter Connector': '12 nos',
    'ODR Connector': '2 nos',
    'Aluminium Hinges': '4 nos',
    Gasket: '6 nos (8mm)',
    // Bubble and inner gasket, each as long as the ODR bars.
    'Bubble + Inner Gasket': '18 ft + 18 ft',
    'Towel Bar with Handle': '1 set',
    'Door Magnet': '1 set',
  });

  // The largest: 3000 mm long, 118″ high.
  const largest = plan([3000, 2997], 1000, 1000);
  assert.deepEqual(sizes(largest), [
    ['Fix 1', 1000, 2997, 978, 2975, 1],
    ['Fix 2', 1000, 2997, 978, 2975, 1],
    ['Door', 958, 2953, 937, 2932, 1],
  ]);
  assert.equal(list(largest).Vertical, '8 nos (118″ · 3.00 m)');
  assert.equal(list(largest).ODR, '1 nos (96″ · 2.44 m) + 2 nos (118″ · 3.00 m)');
  // Up to 3700 mm long; each fix still fits one 118″ vertical bar (2997 mm).
  assert.deepEqual(sizes(plan([3700, 2400], 1000, 1350)).map((panel) => panel[1]), [1350, 1350, 958]);
  assert.equal(list(plan([3700, 2400], 1000, 1350)).Vertical, '9 nos (118″ · 3.00 m)');
  assert.deepEqual(sizes(plan([3700, 2400], 500, 2997)).map((panel) => panel[1]), [2997, 203, 458]);
  // The narrowest fix 2 the glass allows: 23 mm.
  assert.deepEqual(sizes(plan([1900, 2100], 800, 1077))[1], ['Fix 2', 23, 2100, 1, 2078, 1]);
  // Fix + Door is unchanged: one fix, 8 shutter connectors, the door − 57.525, one bubble length.
  const single = computeGlassPlan('Fix + Door', 1500, 2100, 2, 800);
  assert.ok('result' in single);
  assert.equal(single.result.materials.find((item) => item.label === 'Shutter Connector')?.value, '8 nos');
  assert.equal(single.result.materials.find((item) => item.label === 'Door Magnet'), undefined);
  assert.equal(single.result.materials[0]!.value, '2 nos (96″ · 2.44 m) + 2 nos (138″ · 3.51 m)');
  assert.equal(single.result.panels!.at(-1)!.cuttingWidth, 742);
  assert.equal(single.result.materials.find((item) => item.label === 'Bubble + Inner Gasket')?.value, '18 ft');

  // Out of range: the full length outside 900–3700 mm; the door; the height; no fix entered; either fix without glass or
  // longer than a 118″ bar.
  for (const [full, doorLength, fixLength] of [
    [[899, 2100], 600, 100],
    [[3701, 2100], 800, 400],
    [[3700, 2400], 500, 2998],
    [[3700, 2400], 500, 202],
    [[1900, 2100], 499, 400],
    [[1900, 2100], 1001, 400],
    [[1900, 1799], 800, 400],
    [[1900, 2998], 800, 400],
    [[1900, 2100], 800, undefined],
    [[1900, 2100], 800, 22],
    [[1900, 2100], 800, 1078],
  ] as [[number, number], number, number | undefined][]) {
    assert.ok('error' in fixDoorFix(full, doorLength, fixLength), `${full}, door ${doorLength}, fix ${fixLength} should be refused`);
  }
});
