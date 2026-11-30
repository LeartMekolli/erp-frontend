"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { cn } from "cn";

import { useMediaQuery } from "@/lib/use-media-query";

/**
 * The row of area names under the role panel's header (brief § 3, Roles mock shot 3): a click scrolls the
 * checklist to that area, the area in view is black, and the row scrolls sideways to keep it in sight when
 * the names run out of room. From 768px only; a phone folds the areas instead.
 */
export function AreaJump({ areas, current, onPick }: { areas: { key: string; name: string }[]; current: string | null; onPick: (key: string) => void }) {
  const row = useRef<HTMLDivElement>(null);

  // Keep the marked area in sight. `scrollLeft` alone, so nothing else on the page moves.
  useEffect(() => {
    const box = row.current;
    const marked = box?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!box || !marked) return;
    // The row is `relative`, so it's the button's offset parent.
    const left = marked.offsetLeft;
    const right = left + marked.offsetWidth;
    if (left < box.scrollLeft) box.scrollLeft = Math.max(0, left - 20);
    else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth + 20;
  }, [current]);

  return (
    <nav aria-label="Jump to an area" className="shrink-0 border-b border-line">
      <div ref={row} className="relative flex gap-1.5 overflow-x-auto px-5 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {areas.map((area) => {
          const on = area.key === current;
          return (
            <button
              key={area.key}
              type="button"
              aria-current={on ? "true" : undefined}
              onClick={() => onPick(area.key)}
              className={cn(
                "inline-flex h-8 shrink-0 cursor-pointer items-center rounded-[9px] px-2.5 text-caption font-medium whitespace-nowrap outline-none",
                "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-violet pointer-coarse:h-11",
                on ? "bg-ink text-white" : "bg-ground text-ink-2 hover:text-ink",
              )}
            >
              {area.name}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * Which area of the checklist inside `container` is in view, and a way to go to one. Each area is an element
 * with `data-area`; the first one showing, in the order given, is the area in view (an `IntersectionObserver`
 * watches them). An area picked stays marked until it has been seen and scrolled away again, so an area near
 * the end, whose heading can't reach the top, stays marked after the jump. Before anything is seen, the
 * first area.
 */
export function useAreaInView(container: RefObject<HTMLElement | null>, keys: readonly string[]) {
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const visible = useRef(new Set<string>());
  const pin = useRef<{ key: string; seen: boolean } | null>(null);
  const [inView, setInView] = useState<string | null>(null);
  const order = keys.join("\n");

  useEffect(() => {
    const box = container.current;
    if (!box || typeof IntersectionObserver === "undefined") return;
    const shown = visible.current;
    const areas = order.split("\n");
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.area;
        if (!key) continue;
        if (entry.isIntersecting) shown.add(key);
        else shown.delete(key);
      }
      const picked = pin.current;
      if (picked && shown.has(picked.key)) picked.seen = true;
      else if (picked?.seen) pin.current = null;
      setInView(pin.current?.key ?? areas.find((key) => shown.has(key)) ?? null);
    });
    for (const element of box.querySelectorAll<HTMLElement>("[data-area]")) observer.observe(element);
    return () => {
      observer.disconnect();
      shown.clear();
    };
  }, [container, order]);

  function pick(key: string) {
    pin.current = { key, seen: visible.current.has(key) };
    setInView(key);
    const area = [...(container.current?.querySelectorAll<HTMLElement>("[data-area]") ?? [])].find((element) => element.dataset.area === key);
    area?.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
  }

  return { current: inView ?? keys[0] ?? null, pick };
}
