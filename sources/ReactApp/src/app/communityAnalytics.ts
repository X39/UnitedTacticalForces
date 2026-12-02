import "./site-analytics.js";

export const productionHost = "unitedtacticalforces.de";
export const preferenceKey = "utf.analytics.v1";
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
    return parsePreference(localStorage.getItem(preferenceKey));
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
  } catch {
    /* The choice applies to this page when storage is disabled. */
  }
  listeners.forEach((listener) => listener());
}

export function publicPage(): "/" | "/unit" | null {
  if (!document.querySelector("[data-utf-guest]")) return null;
  const path = location.pathname;
  if (path === "/" && document.querySelector('[data-utf-page="home"]')) return "/";
  if ((path === "/unit" || path === "/unit/") && document.querySelector('[data-utf-page="unit"]'))
    return "/unit";
  return null;
}
function unitVisible() {
  return publicPage() === "/unit" && !document.querySelector("[data-utf-overlay],dialog[open]");
}
export function unitElement(node: Element) {
  return Boolean(
    node.closest('[data-utf-page="unit"]') &&
    !node.closest("[data-privacy-controls],form,dialog,[contenteditable]"),
  );
}
interface SiteClient {
  refresh(): Promise<void>;
  destroy(): void;
}
declare global {
  interface Window {
    createSiteAnalytics(options: {
      website: string;
      hosts: string[];
      page(): string | null;
      choice(): Choices;
      acceptClick(event: MouseEvent): boolean;
      allowScroll(): boolean;
      allowReplay(): boolean;
      allowReplayBox(element: Element): boolean;
    }): SiteClient;
  }
}
export function startPublicAnalytics() {
  return window.createSiteAnalytics({
    website: "a429d64a-4d28-43c1-a3e4-8f69ecdeba8f",
    hosts: [productionHost],
    page: publicPage,
    choice() {
      const current = currentPreference() ?? declined;
      return {
        traffic: current.traffic,
        heatmaps: current.heatmaps && unitVisible(),
        replay: current.replay && unitVisible(),
      };
    },
    acceptClick: (event) =>
      event.target instanceof Element && unitVisible() && unitElement(event.target),
    allowScroll: unitVisible,
    allowReplay: unitVisible,
    allowReplayBox: unitElement,
  });
}
