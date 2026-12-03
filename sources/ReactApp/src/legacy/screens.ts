import { screenFor, type Screen, type Surface } from "@/app/heatmapScreens";
import { routePatternToRegExp } from "@/app/routes";

declare const __UTF_LEGACY_ROUTES__: string[];
const prefix = "/legacy";
const referencePrefix = "/__heatmap" + prefix;
const detail = /\{([^}:]+)(?::([^}]+))?\}/g;
const fallback: Screen = { page: prefix + "/not-found", command: false, layout: "not-found" };
const definitions = __UTF_LEGACY_ROUTES__
  .map((template) => {
    const example = template.replace(detail, (_match, _name, type) =>
      type === "guid" ? "00000000-0000-0000-0000-000000000000" : type === "long" ? "0" : "item",
    );
    const shell = screenFor(example) ?? fallback;
    const page =
      template === "/"
        ? "/home"
        : template.replace(detail, (_match, name: string) => "~" + name.toLowerCase());
    return {
      parameters: (template.match(/\{/g) ?? []).length,
      matcher: routePatternToRegExp(template),
      screen: { ...shell, page: prefix + page },
    };
  })
  .sort((left, right) => left.parameters - right.parameters);
const screens = new Map([
  ...definitions.map(({ screen }) => [screen.page, screen] as const),
  [fallback.page, fallback] as const,
]);

export function legacyScreenFor(pathname: string): Screen | null {
  if (
    /^\/(?:__heatmap|_content|_framework|api|assets|canary|css|fonts|js|media-assets|next)(?:\/|$)/i.test(
      pathname,
    )
  )
    return null;
  return definitions.find(({ matcher }) => matcher.test(pathname))?.screen ?? fallback;
}
export function legacyReferenceFor(pathname: string) {
  if (!pathname.startsWith(referencePrefix + "/")) return null;
  const [page, area, ...extra] = pathname.slice("/__heatmap".length).split("/_surface/");
  const screen = screens.get(page || "");
  if (
    !screen ||
    extra.length ||
    (area !== undefined && !/^(?:dialog|navigation|panel|editor|table)-[1-9]\d*$/.test(area))
  )
    return null;
  return { screen, surface: area?.split("-")[0] as Surface | undefined };
}
