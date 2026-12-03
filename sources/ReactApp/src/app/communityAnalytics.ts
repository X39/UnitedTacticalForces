import "./site-analytics.js";
import { screenFor } from "@/app/heatmapScreens";
import { heatmapGeometry } from "@/app/heatmapGeometry";

export const utfWebsiteId = "a429d64a-4d28-43c1-a3e4-8f69ecdeba8f";
export const productionHost = "unitedtacticalforces.de";
export const preferenceKey = "utf.analytics.v2";
export const previousPreferenceKey = "utf.analytics.v1";
export const lifetime = 180 * 24 * 60 * 60 * 1000;

export interface Choices {
  traffic: boolean;
  heatmaps: boolean;
  replay: boolean;
}
interface Preference extends Choices {
  expires: number;
}
export const declined: Choices = { traffic: false, heatmaps: false, replay: false };

export function parsePreference(raw: string | null, now = Date.now()): Preference | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (
      !value ||
      !Number.isSafeInteger(value.expires) ||
      value.expires <= now ||
      value.expires > now + lifetime ||
      typeof value.traffic !== "boolean" ||
      typeof value.heatmaps !== "boolean" ||
      typeof value.replay !== "boolean"
    )
      return null;
    return {
      expires: value.expires,
      traffic: value.traffic,
      heatmaps: value.traffic && value.heatmaps,
      replay: value.traffic && value.replay,
    };
  } catch {
    return null;
  }
}

function readStored(): Preference | null {
  try {
    const current = localStorage.getItem(preferenceKey);
    if (current !== null) return parsePreference(current);
    // A previous refusal still covers the expanded purposes. Only an explicit
    // all-off choice carries forward, with the original absolute expiry.
    const raw = localStorage.getItem(previousPreferenceKey);
    const previous = parsePreference(raw);
    if (previous && raw) {
      const flags = JSON.parse(raw);
      if (flags.traffic === false && flags.heatmaps === false && flags.replay === false)
        return previous;
    }
    return null;
  } catch {
    return null;
  }
}
let preference: Preference | null | undefined;
const listeners = new Set<() => void>();
export function currentPreference() {
  if (preference === undefined) preference = readStored();
  if (preference && preference.expires <= Date.now()) preference = null;
  return preference;
}
export function subscribePreferences(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function syncPreferences() {
  preference = readStored();
  listeners.forEach((listener) => listener());
}
export function savePreferences(choice: Choices) {
  preference = {
    ...choice,
    heatmaps: choice.traffic && choice.heatmaps,
    replay: choice.traffic && choice.replay,
    expires: Date.now() + lifetime,
  };
  try {
    localStorage.setItem(preferenceKey, JSON.stringify(preference));
    localStorage.removeItem(previousPreferenceKey);
  } catch {
    /* The choice applies to this page when storage is disabled. */
  }
  listeners.forEach((listener) => listener());
}

function unitVisible() {
  return (
    ["/unit", "/unit/"].includes(location.pathname) &&
    Boolean(document.querySelector('[data-utf-guest] [data-utf-page="unit"]')) &&
    !document.querySelector("[data-utf-overlay],dialog[open]")
  );
}
export function unitElement(node: Element) {
  return Boolean(
    node.closest('[data-utf-page="unit"]') &&
    !node.closest("[data-privacy-controls],form,dialog,[contenteditable]"),
  );
}
interface SiteClient {
  refresh(): Promise<void>;
  destroy(navigated?: boolean): void;
}
declare global {
  interface Window {
    createSiteAnalytics(options: {
      website: string;
      hosts: string[];
      page(): string | null;
      choice(): Choices;
      heatmap: ReturnType<typeof heatmapGeometry>;
      allowReplayClick(event: MouseEvent): boolean;
      allowReplay(): boolean;
      allowReplayBox(element: Element): boolean;
    }): SiteClient;
  }
}
export function startSiteAnalytics(pathname: string) {
  const screen = screenFor(pathname);
  if (!screen) return null;
  return window.createSiteAnalytics({
    website: utfWebsiteId,
    hosts: [productionHost],
    // The router may still be loading the next screen. Never attribute a click
    // on a different document to this visit, even if it shares a route template.
    page: () => (location.pathname === pathname ? screen.page : null),
    choice: () => currentPreference() ?? declined,
    heatmap: heatmapGeometry(screen),
    allowReplayClick: (event) => event.target instanceof Element && unitElement(event.target),
    allowReplay: unitVisible,
    allowReplayBox: unitElement,
  });
}
