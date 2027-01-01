// filepath: extension/entrypoints/popup/board-canvas.ts
/**
 * BOARD CANVAS: the chalkboard. The level, its name and the bar are chalk on a
 * canvas. When the user reaches a level, the bar fills, an eraser rubs the chalk
 * away where it passes, and a piece of chalk writes the new level.
 */
import { formatMilestoneCount } from '../../src/history/download-stats';
import { boardInfo } from './board-info';
import { isRtl, say } from './words';

const W = 316;
const H = 156;
const WHITE = '#f7f9f3';
const YELLOW = '#ffdf76';
const PLAIN_FONT = '"Chalkboard SE", "Segoe Print", "Comic Sans MS", system-ui, sans-serif';
/** One text, one font: a word that mixes two looks broken. The chalk font has these letters only. */
const fontFor = (text: string): string => (/^[\u0020-\u00ff‘’“”–—…•]*$/.test(text) ? `"Cabin Sketch", ${PLAIN_FONT}` : PLAIN_FONT);
const BAR = { x: 14, y: 101, w: 288, h: 15 };
const RING = { x: 58, y: 50 };
const TURN = Math.PI * 2;

type Ctx = CanvasRenderingContext2D;
type Point = [x: number, y: number];
interface Dust { x: number; y: number; vx: number; vy: number; r: number; a: number; color: string }
/** One part of the drawing, and how a hand draws it. */
interface Part { canvas: HTMLCanvasElement; ms: number; kind: 'ring' | 'text' | 'edge' | 'hatch'; x: number; y: number; w: number; h: number }

const random = (max: number, min = 0): number => min + Math.random() * (max - min);

const line = (x0: number, y0: number, x1: number, y1: number, steps = 26): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps + Math.sin(i * 0.9) * 0.5]);

/** The way of the hand with the eraser: long strokes, then a second pass over what is left. */
const STROKES: readonly Point[] = [
  [-50, 26], [352, 20], [372, 62], [-30, 66], [-46, 104], [352, 98], [366, 138], [-20, 142], [60, 120], [290, 34], [318, 70], [120, 124], [-70, 60],
];
const LENGTHS = STROKES.slice(1).map(([x, y], i) => Math.hypot(x - STROKES[i]![0], y - STROKES[i]![1]));
const WAY = LENGTHS.reduce((sum, length) => sum + length, 0);

function eraserAt(part: number): Point {
  let left = part * WAY;
  let i = 0;
  while (i < LENGTHS.length - 1 && left > LENGTHS[i]!) left -= LENGTHS[i++]!;
  const u = Math.min(left / LENGTHS[i]!, 1);
  const eased = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) ** 2;
  const [[ax, ay], [bx, by]] = [STROKES[i]!, STROKES[i + 1]!];
  return [ax + (bx - ax) * eased, ay + (by - ay) * eased + Math.sin(part * 70) * 1.6];
}

export interface BoardTools {
  canvas: HTMLCanvasElement;
  eraser: HTMLElement;
  stick: HTMLElement;
}

export class Board {
  private readonly scale = Math.max(2, window.devicePixelRatio || 1);
  /** For Arabic and Hebrew the drawing is a mirror image, and only the letters are not. */
  private readonly isMirrored = isRtl();
  private readonly view: Ctx;
  private readonly ink: Ctx;
  private readonly smear: Ctx;
  private readonly haze: HTMLCanvasElement;
  private readonly grain: HTMLCanvasElement;
  private dust: Dust[] = [];
  /** A new job stops the one before it. */
  private job = 0;

  /** Null: this browser gives no canvas. The text for screen readers still says all. */
  static create(tools: BoardTools): Board | null {
    return tools.canvas.getContext('2d') ? new Board(tools) : null;
  }

  private constructor(private readonly tools: BoardTools) {
    tools.canvas.width = W * this.scale;
    tools.canvas.height = H * this.scale;
    this.view = tools.canvas.getContext('2d')!;
    this.ink = this.layer();
    this.smear = this.layer();
    this.grain = this.makeGrain();
    this.haze = this.makeHaze();
  }

  /** Draw it at once. */
  show(count: number): void {
    this.job += 1;
    this.hideTools();
    this.dust = [];
    clear(this.ink);
    clear(this.smear);
    for (const { canvas } of this.draw(count)) stamp(this.ink, canvas);
    this.paint();
  }

  /** From the end of the level before `count` to `count`. Resolves when it is written. */
  async levelUp(before: number, count: number): Promise<void> {
    this.show(before);
    const job = this.job;
    const bar = this.draw(before, true).find(({ kind }) => kind === 'hatch')!;
    const isMine = (await this.fillBar(bar, boardInfo(before).part, job)) && (await this.rubAll(job)) && (await this.write(count, job));
    if (isMine) this.show(count);
  }

  stop(): void {
    this.job += 1;
  }

  private hideTools(): void {
    this.tools.eraser.style.visibility = 'hidden';
    this.tools.stick.style.visibility = 'hidden';
  }

  private layer(): Ctx {
    const canvas = document.createElement('canvas');
    canvas.width = W * this.scale;
    canvas.height = H * this.scale;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(this.scale, this.scale);
    return ctx;
  }

  /** Holes in the chalk, where the board shows through. */
  private makeGrain(): HTMLCanvasElement {
    const { canvas } = this.layer();
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 3; i < image.data.length; i += 4) {
      const r = Math.random();
      image.data[i] = r < 0.2 ? 255 : r < 0.5 ? 95 : r < 0.75 ? 25 : 0;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /** The dust that stays on every wiped board. */
  private makeHaze(): HTMLCanvasElement {
    const ctx = this.layer();
    for (let i = 0; i < 7; i += 1) {
      ctx.save();
      ctx.translate(random(W), random(H));
      ctx.rotate(random(0.5, -0.5));
      const fade = ctx.createLinearGradient(-90, 0, 90, 0);
      fade.addColorStop(0, 'rgba(255,255,255,0)');
      fade.addColorStop(0.5, 'rgba(255,255,255,0.06)');
      fade.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(-90, -20, 180, 40);
      ctx.restore();
    }
    return ctx.canvas;
  }

  private chalky(ctx: Ctx): HTMLCanvasElement {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(this.grain, 0, 0);
    ctx.restore();
    return ctx.canvas;
  }

  private draw(count: number, isFull = false): Part[] {
    const info = boardInfo(count);
    const parts: Part[] = [];
    const add = (part: Omit<Part, 'canvas'>, paint: (ctx: Ctx) => void): void => {
      const ctx = this.layer();
      paint(ctx);
      parts.push({ ...part, canvas: this.chalky(ctx) });
    };
    add({ kind: 'ring', ms: 420, x: 0, y: 0, w: 110, h: 98 }, (ctx) => {
      const circle: Point[] = [];
      for (let a = -1.7; a < 4.85; a += 0.12) circle.push([RING.x + (42 + Math.sin(a * 3) * 0.8 + (a + 1.7) * 0.35) * Math.cos(a), RING.y + (39.5 + Math.cos(a * 2) * 0.7 + (a + 1.7) * 0.3) * Math.sin(a)]);
      stroke(ctx, circle, 2.6, WHITE);
    });
    add({ kind: 'text', ms: 430, x: 24, y: 16, w: 70, h: 68 }, (ctx) => {
      const text = String(info.level);
      ctx.textAlign = 'center';
      const size = fit(ctx, text, text.length > 1 ? 52 : 64, 66);
      ctx.fillStyle = WHITE;
      this.letter(ctx, text, RING.x, RING.y + (size.actualBoundingBoxAscent - size.actualBoundingBoxDescent) / 2);
    });
    add({ kind: 'text', ms: 240, x: 112, y: 14, w: 110, h: 50 }, (ctx) => {
      ctx.fillStyle = WHITE;
      fit(ctx, say('level'), info.name ? 19 : 34, 190);
      this.letter(ctx, say('level'), 114, info.name ? 35 : 61);
    });
    if (info.name) {
      add({ kind: 'text', ms: 150 + info.name.length * 42, x: 112, y: 36, w: 196, h: 42 }, (ctx) => {
        ctx.fillStyle = YELLOW;
        fit(ctx, info.name, 30, 190);
        this.letter(ctx, info.name, 114, 68);
      });
    }
    const { x, y, w, h } = BAR;
    add({ kind: 'edge', ms: 360, x: x - 4, y: y - 5, w: w + 8, h: h + 10 }, (ctx) =>
      stroke(ctx, [...line(x, y, x + w, y - 1), ...line(x + w, y - 1, x + w - 1, y + h, 4), ...line(x + w - 1, y + h, x + 1, y + h + 0.6), ...line(x + 1, y + h + 0.6, x, y, 4)], 2.2, WHITE),
    );
    const part = isFull ? 1 : info.part;
    if (part > 0) {
      const width = Math.max((w - 4) * part, 6);
      add({ kind: 'hatch', ms: 180 + 520 * part, x: x + 2, y, w: width, h }, (ctx) => {
        ctx.beginPath();
        ctx.rect(x + 2, y + 2, width, h - 3);
        ctx.clip();
        ctx.strokeStyle = YELLOW;
        ctx.lineWidth = 2.3;
        for (let i = -10; i < w; i += 5.2) {
          ctx.beginPath();
          ctx.moveTo(x + i + random(1), y + h);
          ctx.lineTo(x + i + 9 + random(1), y);
          ctx.stroke();
        }
      });
    }
    add({ kind: 'text', ms: 420, x: 10, y: 120, w: 296, h: 24 }, (ctx) => {
      ctx.fillStyle = WHITE;
      ctx.textAlign = 'center';
      fit(ctx, info.line, 16, info.to === null ? 280 : 186);
      this.letter(ctx, info.line, W / 2, 137);
      if (info.to === null) return;
      ctx.font = `700 14px ${fontFor('')}`;
      ctx.textAlign = 'left';
      this.letter(ctx, formatMilestoneCount(info.from), x, 137);
      ctx.textAlign = 'right';
      this.letter(ctx, formatMilestoneCount(info.to), x + w, 137);
    });
    return parts;
  }

  /** Writes at a place of the drawing. In a mirror image the letters turn back. */
  private letter(ctx: Ctx, text: string, x: number, y: number): void {
    ctx.save();
    ctx.direction = this.isMirrored ? 'rtl' : 'ltr';
    if (this.isMirrored) {
      ctx.translate(2 * x, 0);
      ctx.scale(-1, 1);
      if (ctx.textAlign !== 'center') ctx.textAlign = ctx.textAlign === 'right' ? 'left' : 'right';
    }
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /** Puts the eraser or the chalk where the drawing needs it. */
  private place(tool: HTMLElement, x: number, y: number, turn: number): void {
    const side = this.isMirrored ? -1 : 1;
    tool.style.transform = `translate(${this.isMirrored ? W - x : x}px, ${y}px) rotate(${side * turn}rad)`;
  }

  private paint(): void {
    const ctx = this.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (this.isMirrored) ctx.setTransform(-1, 0, 0, 1, ctx.canvas.width, 0);
    for (const layer of [this.haze, this.smear.canvas, this.ink.canvas]) ctx.drawImage(layer, 0, 0);
    ctx.scale(this.scale, this.scale);
    for (const { x, y, r, a, color } of this.dust) {
      ctx.globalAlpha = Math.max(a, 0);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TURN);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private puff(x: number, y: number, count: number, color = WHITE, speed = 1): void {
    for (let i = 0; i < count; i += 1) {
      this.dust.push({ x: x + random(5, -5), y: y + random(4, -4), vx: random(0.5, -0.5) * speed, vy: random(0.5, -0.35) * speed, r: random(1.15, 0.3), a: random(0.75, 0.25), color });
    }
  }

  private fall(ms: number): void {
    for (const dust of this.dust) {
      dust.vy += 0.0022 * ms;
      dust.x += dust.vx * ms * 0.06;
      dust.y += dust.vy * ms * 0.06;
      dust.a -= 0.00075 * ms;
    }
    this.dust = this.dust.filter(({ a, y }) => a > 0 && y < H + 4);
  }

  /** Runs `step` on every frame for `ms`. False: another job took over. */
  private frames(ms: number, job: number, step: (part: number, elapsed: number) => void): Promise<boolean> {
    return new Promise((resolve) => {
      let start: number | null = null;
      let last = 0;
      const tick = (now: number): void => {
        if (job !== this.job) {
          resolve(false);
          return;
        }
        start ??= last = now;
        const elapsed = Math.min(now - last, 40);
        last = now;
        const part = Math.min((now - start) / ms, 1);
        step(part, elapsed);
        this.fall(elapsed);
        this.paint();
        if (part < 1) requestAnimationFrame(tick);
        else resolve(true);
      };
      requestAnimationFrame(tick);
    });
  }

  private async fillBar(bar: Part, from: number, job: number): Promise<boolean> {
    const { x, y, w, h } = BAR;
    const isMine = await this.frames(620, job, (part) => {
      const end = x + w * (from + (1 - from) * (1 - (1 - part) ** 3));
      this.ink.save();
      this.ink.beginPath();
      this.ink.rect(0, y - 2, end, h + 4);
      this.ink.clip();
      this.ink.clearRect(x + 3, y + 3, w - 6, h - 5);
      stamp(this.ink, bar.canvas);
      this.ink.restore();
      if (part < 0.9) this.puff(end, y + 8, 1, YELLOW, 0.7);
    });
    this.puff(x + w, y + 8, 26, YELLOW, 2.4);
    return isMine && this.frames(260, job, () => undefined);
  }

  private async rubAll(job: number): Promise<boolean> {
    const { eraser } = this.tools;
    const ms = 2300;
    let [x, y] = STROKES[0]!;
    let tilt = 0;
    eraser.style.visibility = 'visible';
    const isMine = await this.frames(ms, job, (part, elapsed) => {
      const before = Math.max(part - elapsed / ms, 0);
      for (let i = 1; i <= 8; i += 1) {
        const at = before + ((part - before) * i) / 8;
        const [nx, ny] = eraserAt(at);
        const [dx, dy] = [nx - x, ny - y];
        tilt += (Math.max(-0.2, Math.min(0.2, dy * 0.05 + dx * 0.012)) - tilt) * 0.16;
        this.rub(nx, ny, dx, dy, tilt, at > 0.62);
        [x, y] = [nx, ny];
      }
      if (part < 0.7 && Math.random() < 0.8) this.puff(x + random(34, -34), y + 20, 2, WHITE, 0.7);
      this.place(eraser, x, y, tilt);
    });
    eraser.style.visibility = 'hidden';
    return isMine;
  }

  /** The felt takes chalk away where it is, and pulls a little of it along. */
  private rub(x: number, y: number, dx: number, dy: number, tilt: number, isSecondPass: boolean): void {
    const [w, h] = [84, 40];
    const [left, top] = [Math.max(0, x - w / 2), Math.max(0, y - h / 2)];
    const [width, height] = [Math.min(W, x + w / 2) - left, Math.min(H, y + h / 2) - top];
    if (width > 1 && height > 1 && Math.hypot(dx, dy) > 0.4) {
      const s = this.scale;
      this.smear.save();
      this.smear.globalAlpha = isSecondPass ? 0.02 : 0.075;
      this.smear.drawImage(this.ink.canvas, left * s, top * s, width * s, height * s, left + dx * 1.6, top + dy * 1.6, width, height);
      this.smear.restore();
    }
    const passes: Array<[Ctx, number]> = [[this.ink, isSecondPass ? 0.6 : 0.34], [this.smear, isSecondPass ? 0.16 : 0.02]];
    for (const [ctx, strength] of passes) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(tilt);
      ctx.globalCompositeOperation = 'destination-out';
      // Each rib of the felt presses on the board in another way.
      for (let i = 0; i < 14; i += 1) {
        ctx.globalAlpha = strength * (0.45 + 0.55 * Math.abs(Math.sin(i * 2.4 + 1)));
        ctx.fillRect(-w / 2 + i * 6, -h / 2 + Math.abs(Math.sin(i * 5)) * 2, 6.2, h - Math.abs(Math.cos(i * 3)) * 3);
      }
      ctx.restore();
    }
  }

  private async write(count: number, job: number): Promise<boolean> {
    const { stick } = this.tools;
    clear(this.ink);
    stick.style.visibility = 'visible';
    for (const part of this.draw(count)) {
      const isMine = await this.frames(part.ms, job, (done) => {
        const [x, y] = this.reveal(part, done);
        this.smear.save();
        this.smear.globalCompositeOperation = 'destination-out';
        this.smear.globalAlpha = 0.03;
        this.smear.fillRect(0, 0, W, H);
        this.smear.restore();
        this.place(stick, x, y, ((-24 + Math.sin(done * 20) * 4) * Math.PI) / 180);
        if (Math.random() < 0.5) this.puff(x, y + 2, 1, part.kind === 'hatch' ? YELLOW : WHITE, 0.5);
      });
      if (!isMine) return false;
    }
    stick.style.visibility = 'hidden';
    return this.rays(job);
  }

  /** Shows the part as far as the chalk is. Gives the tip of the chalk. */
  private reveal({ kind, canvas, x, y, w, h, ms }: Part, done: number): Point {
    const ctx = this.ink;
    ctx.save();
    ctx.beginPath();
    let tip: Point;
    if (kind === 'ring') {
      const angle = -1.7 + 6.5 * done;
      ctx.moveTo(RING.x, RING.y);
      ctx.arc(RING.x, RING.y, 60, -1.75, Math.min(angle, 4.55));
      if (done === 1) ctx.rect(x, y, w, h);
      tip = [RING.x + 43 * Math.cos(angle), RING.y + 41 * Math.sin(angle)];
    } else {
      const end = x + w * done;
      ctx.moveTo(x - 2, y - 4);
      // The edge of what is written is not straight.
      for (let i = 0; i <= 8; i += 1) ctx.lineTo(end + (done < 1 ? Math.sin(i * 2 + done * 40) * 3 : 4), y - 4 + ((h + 8) * i) / 8);
      ctx.lineTo(x - 2, y + h + 4);
      tip = [end, kind === 'edge' ? y + 5 : y + h * (0.5 + 0.36 * Math.sin((done * ms) / 26))];
    }
    ctx.closePath();
    ctx.clip();
    stamp(ctx, canvas);
    ctx.restore();
    return tip;
  }

  /** Short rays around the new number, that fade. */
  private rays(job: number): Promise<boolean> {
    const rays = this.layer();
    for (let i = 0; i < 12; i += 1) {
      const [c, s] = [Math.cos((i / 12) * TURN), Math.sin((i / 12) * TURN)];
      // Not over the name of the level.
      if (c <= 0.75) stroke(rays, line(RING.x + 48 * c, RING.y + 46 * s, RING.x + 58 * c, RING.y + 56 * s, 4), 2.4, YELLOW);
    }
    this.chalky(rays);
    const written = this.layer();
    stamp(written, this.ink.canvas);
    this.puff(RING.x, RING.y, 40, YELLOW, 4);
    return this.frames(1100, job, (part) => {
      clear(this.ink);
      stamp(this.ink, written.canvas);
      stamp(this.ink, rays.canvas, part < 0.15 ? part / 0.15 : 1 - (part - 0.15) / 0.85);
    });
  }
}

function clear(ctx: Ctx): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

function stamp(ctx: Ctx, canvas: HTMLCanvasElement, alpha = 1): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}

/** Two strokes that do not lie exactly on each other. */
function stroke(ctx: Ctx, points: readonly Point[], width: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const [alpha, thick] of [[1, width], [0.6, width * 0.55]] as const) {
    ctx.lineWidth = thick;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x + random(0.7, -0.7), y + random(0.7, -0.7));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Sets the largest font up to `size` in which the text is not wider than `max`. */
function fit(ctx: Ctx, text: string, size: number, max: number): TextMetrics {
  for (let px = size; ; px -= 1) {
    ctx.font = `700 ${px}px ${fontFor(text)}`;
    const metrics = ctx.measureText(text);
    if (metrics.width <= max || px <= 9) return metrics;
  }
}
