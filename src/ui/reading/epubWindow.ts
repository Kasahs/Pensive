// Keeps the previous, current and next reflowable EPUB sections laid out on one shared book.
import type { Book, Rendition } from 'epubjs';
import type Section from 'epubjs/types/section';
import type { PageTurn } from './navigation.js';

export type ChapterSurface = {
  host: HTMLDivElement;
  view: Rendition;
  section?: Section;
  scale: number;
  pending?: { section?: Section; done: Promise<void> };
};

export function chapterWindow(book: Book, surfaces: ChapterSurface[], signal: AbortSignal, activate: (view: Rendition) => void) {
  let active = surfaces[0];
  let idle = 0;

  // A rendition has its own epub.js queue and iframe. Reuse its stage across
  // chapters, but never overwrite the only visible document to prepare a jump.
  async function prepare(slot: ChapterSurface, section: Section, last: boolean) {
    const { view, host } = slot;
    const { width, height, spread } = active.view.settings;
    const scale = active.scale;
    const resized = width !== view.settings.width || height !== view.settings.height;
    const reflow = spread !== view.settings.spread || scale !== slot.scale;
    const replacing = section !== slot.section;
    if (replacing || resized || reflow) {
      // Missing archive entries must fail before display(): epub.js 0.3.93 can
      // emit displayerror without settling its queue when the request fails.
      await section.load(book.load.bind(book));
      if (signal.aborted || slot.pending?.section !== section) return;
      const old = slot.section;
      slot.section = undefined;
      view.clear();
      if (old && replacing) old.unload();
      if (reflow) {
        view.spread(spread!, 1);
        view.themes.fontSize(`${Math.round(scale * 112)}%`);
        slot.scale = scale;
      }
      // A resize with a prior location enqueues its own display. Supply the new
      // destination so that an evicted section is never reloaded during resize.
      const redisplay = resized && view.location?.start;
      if (resized) {
        const stage = view as Rendition & { resize(width: number, height: number, target: string): void };
        stage.resize(Number(width), Number(height), section.href);
      }
      if (!redisplay) await view.display(section.href);
      else await view.reportLocation();
      await view.q.enqueue(() => undefined);
      if (signal.aborted) return;
      slot.section = section;
    }

    // The previous chapter opens at its final spread. A cached chapter that
    // was left halfway through must also be reset when it becomes a neighbour.
    const viewport = host.querySelector<HTMLElement>('.epub-container')!;
    const left = last ? (getComputedStyle(viewport).direction === 'rtl' ? -1 : 1) * (viewport.scrollWidth - viewport.clientWidth) : 0;
    const top = last ? viewport.scrollHeight - viewport.clientHeight : 0;
    if (viewport.scrollLeft !== left || viewport.scrollTop !== top) {
      viewport.scrollTo({ left, top, behavior: 'instant' });
      await view.reportLocation();
      // reportLocation publishes its CFI in a frame after leaving the queue.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
  }

  function fill(slot: ChapterSurface, section?: Section, last = false) {
    // Serialize work per stage. Skip obsolete queued resizes and keep a turn
    // aimed at a loading neighbour on that same stage.
    const done = (slot.pending?.done ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (signal.aborted || slot.pending?.done !== done) return;
      if (section) await prepare(slot, section, last);
      else if (slot.section) {
        slot.view.clear();
        slot.section.unload();
        slot.section = undefined;
      }
    });
    slot.pending = { section, done };
    return done;
  }

  function assigned(slot: ChapterSurface) {
    return slot.pending ? slot.pending.section : slot.section;
  }

  function refresh(scale: number) {
    cancelIdleCallback(idle);
    active.scale = scale;
    active.section = book.spine.get(active.view.location.start.index);
    // Let the foreground commit paint before starting speculative archive and
    // layout work. A foreground request can use a slot while its peer is busy.
    idle = requestIdleCallback(() => {
      if (signal.aborted) return;
      const prevItem = active.section!.prev();
      const nextItem = active.section!.next();
      const previous = prevItem && book.spine.get(prevItem.index);
      const next = nextItem && book.spine.get(nextItem.index);
      const spare = surfaces.filter(slot => slot !== active);
      const forward = spare.find(slot => assigned(slot) === next) ?? spare.find(slot => assigned(slot) !== previous) ?? spare[0];
      const back = spare.find(slot => slot !== forward)!;
      // Speculative failures stay local. Explicit navigation retries and reports them.
      void fill(forward, next).catch(() => {});
      void fill(back, previous, true).catch(() => {});
    }, { timeout: 150 });
  }

  async function open(target: string, last = false) {
    const section = book.spine.get(target);
    if (!section) throw new Error('Unknown EPUB section');
    if (section === active.section) return active.view.display(target);
    cancelIdleCallback(idle);
    const spare = surfaces.filter(slot => slot !== active);
    const slot = spare.find(item => assigned(item) === section) ?? spare.find(item => !assigned(item)) ?? spare[0];
    await fill(slot, section, last);
    if (signal.aborted) return;
    if (target !== section.href) {
      await slot.view.display(target);
      await slot.view.q.enqueue(() => undefined);
    }
    if (signal.aborted) return;
    if (slot.view.location?.start.index !== section.index) throw new Error('EPUB section did not finish rendering');
    // Both live documents are positioned before the same paint. No screenshot,
    // opacity animation or frame reparenting is needed for the handoff.
    active.host.inert = true;
    slot.host.inert = false;
    active = slot;
    activate(slot.view);
    refresh(active.scale);
  }

  async function turn(step: PageTurn) {
    const { start, end } = active.view.location;
    const crossing = step < 0 ? start.displayed.page <= 1 : end.displayed.page >= end.displayed.total;
    if (!crossing) return step < 0 ? active.view.prev() : active.view.next();
    const section = step < 0 ? active.section?.prev() : active.section?.next();
    if (section?.href) await open(section.href, step < 0);
  }

  async function stop() {
    cancelIdleCallback(idle);
    await Promise.allSettled(surfaces.map(slot => slot.pending?.done));
  }

  return { open, turn, refresh, stop };
}
