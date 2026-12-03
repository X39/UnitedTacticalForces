import { routeManifest, routePatternToRegExp } from "@/app/routes";

export const referencePrefix = "/__heatmap";
export type Surface = "navigation" | "dialog" | "editor" | "table" | "panel";
export type Region = "header" | "navigation" | "main" | "footer";
export type Layout =
  "article" | "directory" | "editor" | "detail" | "overview" | "authentication" | "not-found";
export interface Screen {
  page: string;
  command: boolean;
  layout: Layout;
}

function screenLayout(id: string): Layout {
  if (id === "authentication-action") return "authentication";
  if (/create|edit|settings/.test(id) || id === "join") return "editor";
  if (["home", "command", "command-content", "command-hosting-finance", "verein"].includes(id))
    return "overview";
  if (["field-report", "gdpr", "unit", "verein-statutes", "verein-minute", "wiki"].includes(id))
    return "article";
  if (
    [
      "configuration-profile",
      "event-detail",
      "command-member",
      "command-role",
      "command-content-page",
      "command-hosting-finance-account",
      "command-verein-document",
      "mod-pack",
      "terrain",
      "server",
    ].includes(id)
  )
    return "detail";
  return "directory";
}

const notFound: Screen = { page: "/not-found", command: false, layout: "not-found" };
const patterns = routeManifest.routes.flatMap((route) =>
  [route.canonical, ...route.aliases].map((pattern) => {
    // When the alias adds parameters (for example a wiki article or mod-pack tab),
    // keep the distinct screen. Other aliases point to the canonical template.
    const extraParameter =
      (pattern.match(/{/g)?.length ?? 0) > (route.canonical.match(/{/g)?.length ?? 0);
    const template = extraParameter ? pattern : route.canonical;
    return {
      matcher: routePatternToRegExp(pattern),
      screen: {
        page: template.replace(
          /\{([^}:]+)(?::[^}]+)?\}/g,
          (_, name: string) => "~" + name.toLowerCase(),
        ),
        command: route.shell === "command",
        layout: screenLayout(route.id),
      } satisfies Screen,
    };
  }),
);
const screens = new Map([
  ...patterns.map(({ screen }) => [screen.page, screen] as const),
  [notFound.page, notFound] as const,
]);
export function screenFor(pathname: string): Screen | null {
  if (/^\/(?:__heatmap|api|assets|media-assets|next|_framework)(?:\/|$)/i.test(pathname))
    return null;
  return patterns.find(({ matcher }) => matcher.test(pathname))?.screen ?? notFound;
}
export function referencePath(screen: Screen) {
  return referencePrefix + (screen.page === "/" ? "/home" : screen.page);
}
export function referenceFor(pathname: string) {
  if (!pathname.startsWith(referencePrefix + "/")) return null;
  const [page, surface, ...trailing] = pathname.slice(referencePrefix.length).split("/_surface/");
  const screen = screens.get(page === "/home" ? "/" : page || "");
  if (
    !screen ||
    trailing.length ||
    (surface !== undefined && !/^(?:navigation|dialog|editor|table|panel)-[1-9]\d*$/.test(surface))
  )
    return null;
  return { screen, surface: surface?.split("-")[0] as Surface | undefined };
}

/** Fractions of the anonymized dashboard frame. The collector and its backdrop share this layout. */
export function regions(
  command: boolean,
  narrow: boolean,
): Record<Region, readonly [number, number, number, number]> {
  const sidebar = command && !narrow ? 0.22 : 0;
  return {
    header: [sidebar, 0, 1 - sidebar, 0.12],
    navigation: sidebar ? [0, 0, sidebar, 1] : [0, 0, 1, 0.12],
    main: [sidebar, 0.12, 1 - sidebar, command ? 0.88 : 0.78],
    footer: [0, 0.9, 1, 0.1],
  };
}
