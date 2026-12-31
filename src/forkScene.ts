import { latitude, miniMap, type Ground } from './dotMap';
import { mercator, tileSize, type Camera, type Coordinate, type Point } from './mapProjection';

export type Rect = [left: number, top: number, right: number, bottom: number];

// The home page's opening scene: the cafe that is full and the two cafes its visitors split up for.
// One drawing unit is about 1.1px on a 360px-wide phone, where the labels take the most room.
export const sceneBox = { w: 300, h: 164 };
// A name card with its distance, the start's label, and the gap each keeps from its mark.
const card = { w: 102, h: 43, gap: 9 };
const tag = { w: 102, h: 43, gap: 9 };
// "대림창고가 만석이라면": the scene supposes the cafe is full and does not report its seats.
export const ifFull = (name: string) => {
  const last = name.charCodeAt(name.length - 1) - 0xac00;
  return [name + (last >= 0 && last < 11172 && last % 28 ? '이' : '가'), '만석이라면'];
};
const markRadius = 8;
const side = 53;

const tenth = (value: number) => Math.round(value * 10) / 10 || 0;
const overlap = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const around = ([x, y]: Point, r: number): Rect => [x - r, y - r, x + r, y + r];
// How far a leaning card's near edge stays past its mark. 22px on the screen.
const reach = 20;
export type Lean = -1 | 0 | 1;
// A card sits centred on its mark, or leans west or east of it to clear a dotted line.
function label([x, y]: Point, { w, h, gap }: typeof card, below: boolean, lean: Lean = 0, shift = 0): Rect {
  const top = below ? y + gap : y - gap - h;
  const left = (lean < 0 ? x + reach - w : lean > 0 ? x - reach : x - w / 2) + shift;
  return [left, top, left + w, top + h];
}
const onLine = ([l, t, r, b]: Rect, from: Point, to: Point) => {
  // Clip the segment to the card's bounds, with room for the line's 2.4-unit stroke.
  const stroke = 1.2;
  let entry = 0;
  let exit = 1;
  for (const [axis, low, high] of [[0, l - stroke, r + stroke], [1, t - stroke, b + stroke]] as const) {
    const delta = to[axis] - from[axis];
    if (!delta) {
      if (from[axis] <= low || from[axis] >= high) return false;
      continue;
    }
    const a = (low - from[axis]) / delta;
    const b = (high - from[axis]) / delta;
    entry = Math.max(entry, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
    if (entry >= exit) return false;
  }
  return true;
};

type Placement = { below: boolean; lean: Lean; shift: number; rect: Rect };

function arrange(at: Point[], preferred: boolean[]) {
  const marks = at.map((point) => around(point, markRadius));
  const lines = at.slice(1);
  const candidates = at.map((point, i) => {
    const size = i ? card : tag;
    const leans: Lean[] = i ? [0, -1, 1] : [0];
    return [0, -8, 8, -16, 16, -24, 24, -32, 32].flatMap((shift) =>
      leans.flatMap((lean) => [preferred[i], !preferred[i]].flatMap((below): Placement[] => {
        const rect = label(point, size, below, lean, shift);
        // Leave room along the card's edge for its pointer to stay aligned to the mark.
        if (point[0] - rect[0] < 9 || rect[2] - point[0] < 9 ||
          rect[0] < 0 || rect[2] > sceneBox.w || rect[1] < 0 || rect[3] > sceneBox.h ||
          marks.some((mark, j) => i !== j && overlap(rect, mark))) return [];
        return [{ below, lean, shift, rect }];
      })),
    );
  });
  const clear = candidates.map((choices) => choices.filter(({ rect }) => !lines.some((stop) => onLine(rect, at[0], stop))));

  // A card's first good position can block a later card. Try the whole layout before settling any label.
  const layout = (choices: Placement[][], placed: Placement[] = []): Placement[] | undefined => {
    if (placed.length === choices.length) return placed;
    for (const candidate of choices[placed.length]) {
      if (placed.some(({ rect }) => overlap(rect, candidate.rect))) continue;
      const settled = layout(choices, [...placed, candidate]);
      if (settled) return settled;
    }
  };

  return layout(clear.map((choices) => choices.filter(({ shift }) => shift === 0))) ||
    layout(clear) || layout(candidates) ||
    candidates.map((choices, i) => choices[0] ?? {
      below: preferred[i], lean: 0 as const, shift: 0, rect: label(at[i], i ? card : tag, preferred[i]),
    });
}

export function forkScene(start: Coordinate, stops: Coordinate[]) {
  const spots = [start, ...stops];
  // A label goes above its cafe, and the start's under it. The frame keeps room for whichever falls at its edge.
  const north = Math.max(...spots.map((spot) => spot.lat));
  const south = Math.min(...spots.map((spot) => spot.lat));
  const above = start.lat === north && stops.length > 0 ? tag : card;
  const under = start.lat === south ? tag : card;
  const room = { top: above.h + above.gap + 1, bottom: under.h + under.gap + 1 };
  const inner = { w: sceneBox.w - 2 * side, h: sceneBox.h - room.top - room.bottom, pad: 0 };
  const map = miniMap(spots, inner);
  const project = (spot: Coordinate): Point => {
    const [x, y] = map.project(spot);
    return [tenth(x + side), tenth(y + room.top)];
  };
  const at = spots.map(project);

  const placement = arrange(at, [start.lat !== north || stops.length === 0,
    ...stops.map((stop) => stop.lat === south && start.lat !== south)]);

  // The ground under the whole frame, the labels' room included.
  const perLon = inner.w / (map.bounds.east - map.bounds.west);
  const west = map.bounds.west - side / perLon;
  const east = map.bounds.east + side / perLon;
  const y = (lat: number) => mercator({ lat, lon: 0 })[1];
  const perUnit = (y(map.bounds.south) - y(map.bounds.north)) / inner.h;
  const top = y(map.bounds.north) - room.top * perUnit;
  const bottom = y(map.bounds.south) + room.bottom * perUnit;
  const bounds: Ground = { north: latitude(top), south: latitude(bottom), west, east };

  return {
    at,
    startBelow: placement[0].below,
    below: placement.slice(1).map(({ below }) => below),
    lean: placement.slice(1).map(({ lean }) => lean),
    labelShift: placement.map(({ shift }) => shift),
    project,
    inside: ([px, py]: Point) => px >= 0 && px <= sceneBox.w && py >= 0 && py <= sceneBox.h,
    perMetre: map.perMetre,
    bounds,
    // The camera that lays the street drawing under a frame `width` pixels wide.
    camera(width: number): Camera {
      const [left] = mercator({ lat: 0, lon: west });
      const [right] = mercator({ lat: 0, lon: east });
      return { center: [(left + right) / 2, (top + bottom) / 2], zoom: Math.log2(width / (right - left) / tileSize) };
    },
  };
}

// Where the marks and the labels lie, in drawing units. The start comes first in both lists.
export function sceneRects({ at, startBelow, below, lean, labelShift }: Pick<ReturnType<typeof forkScene>, 'at' | 'startBelow' | 'below' | 'lean' | 'labelShift'>) {
  return {
    marks: at.map((point) => around(point, markRadius)),
    labels: at.map((point, i) => i
      ? label(point, card, below[i - 1], lean[i - 1], labelShift[i])
      : label(point, tag, startBelow, 0, labelShift[0])),
  };
}
