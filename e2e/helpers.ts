import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

import { FAKE_PASSWORD, WORKSPACE } from "../test/fake-erp-api/seed";

import { FAKE_URL } from "./urls";

/** Every test starts the fake erp-api's data over. */
export const test = base.extend<{ freshFake: void }>({
  freshFake: [
    async ({ request }, use) => {
      await request.post(`${FAKE_URL}/__reset`);
      await use();
    },
    { auto: true },
  ],
});

export { expect };

export async function signIn(page: Page, email: string, { password = FAKE_PASSWORD, path = "/sign-in" } = {}) {
  await page.goto(path);
  await page.getByLabel("Workspace").fill(WORKSPACE);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** AMI's alert with this text. Next.js adds an empty `role="alert"` of its own, the route announcer. */
export function alert(page: Page, text: string) {
  return page.getByRole("alert").filter({ hasText: text });
}

/** Waits for open and close animations to end, so checks see the page at rest rather than mid-fade. */
export async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
}

/**
 * Waits until dnd-kit's keyboard sensor listens for keys after a pick-up. It announces "Picked up…" first and only then
 * adds its keydown listener on a `setTimeout` (`KeyboardSensor.attach`, `@dnd-kit/core`), so an arrow pressed as soon as
 * the announcement shows can be lost. A timer set now runs after dnd-kit's, since timers with the same delay run in
 * the order they were set: once it has run, the listener is there. Call it after waiting for the "Picked up" text.
 */
export async function keyboardDragReady(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve)));
}

/** WCAG 2.2 AA, the level the spec commits to. */
export async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Reflow: nothing wider than the screen (WCAG 1.4.10). */
export async function expectNoSideScroll(page: Page) {
  const { overflow, culprits } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // The innermost elements reaching past the screen's right edge, to say what to fix.
    // Content of a box that scrolls or clips sideways (the tabs row) can't widen the page.
    const clipped = (element: HTMLElement) => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== "visible") return true;
      }
      return false;
    };
    const past = [...document.body.querySelectorAll<HTMLElement>("*")].filter(
      (element) => element.getBoundingClientRect().right > width + 0.5 && !clipped(element),
    );
    const innermost = past.filter((element) => !past.some((other) => other !== element && element.contains(other)));
    const describe = (element: HTMLElement) =>
      `${element.tagName.toLowerCase()}.${(element.getAttribute("class") ?? "").split(" ").slice(0, 4).join(".")} → ${Math.round(element.getBoundingClientRect().right)}px "${(element.textContent ?? "").trim().slice(0, 40)}"`;
    // Text can spill out of a box that itself fits (a big figure in a narrow tile), which no
    // element's edge shows, so text past the edge is named by the element holding it.
    const spilling: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const holder = node.parentElement;
      if (!holder || !node.textContent?.trim() || past.includes(holder)) continue;
      if (getComputedStyle(holder).overflowX !== "visible" || clipped(holder)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const right = range.getBoundingClientRect().right;
      if (right > width + 0.5) spilling.push(`text in ${describe(holder)}, ends at ${right.toFixed(1)}px`);
    }
    return {
      overflow: document.documentElement.scrollWidth - width,
      culprits: [...innermost.map(describe), ...spilling].slice(0, 8),
    };
  });
  expect(overflow, `Wider than the screen:\n${culprits.join("\n")}`).toBeLessThanOrEqual(0);
}
