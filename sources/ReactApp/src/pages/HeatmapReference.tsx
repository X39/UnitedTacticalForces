import { useEffect, useState } from "react";
import de from "@/locales/de.json";
import en from "@/locales/en.json";
import { regions, type Region, type Screen, type Surface } from "@/app/heatmapScreens";
import "./heatmapReference.css";

function title(kind: Screen["layout"] | Surface, t: (key: keyof typeof en) => string) {
  switch (kind) {
    case "overview":
      return t("React_Analytics_ReferenceOverview");
    case "detail":
      return t("React_Analytics_ReferenceDetail");
    case "article":
      return t("React_Analytics_ReferenceArticle");
    case "directory":
    case "table":
      return t("React_Analytics_ReferenceTable");
    case "editor":
      return t("React_Analytics_ReferenceEditor");
    case "authentication":
      return t("React_Analytics_ReferenceSignIn");
    case "not-found":
      return t("React_Analytics_ReferenceNotFound");
    case "navigation":
      return t("React_Analytics_ReferenceNavigation");
    case "dialog":
      return t("React_Analytics_ReferenceDialog");
    case "panel":
      return t("React_Analytics_ReferencePanel");
  }
}

function Outline({ kind }: { kind: Screen["layout"] | Surface }) {
  const count = ["directory", "table", "navigation"].includes(kind)
    ? 9
    : ["not-found", "authentication", "dialog"].includes(kind)
      ? 3
      : 6;
  return (
    <div className={"reference-outline outline-" + kind} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index}>
          <i />
          <i />
          <i />
        </div>
      ))}
    </div>
  );
}

/** All labels and regions are application-owned. This view does not mount any portal provider. */
export function HeatmapReference({
  screen,
  surface,
}: {
  screen: Screen;
  surface?: Surface | undefined;
}) {
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 1180);
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth <= 1180);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const german = navigator.language.toLowerCase().startsWith("de");
  const t = (key: keyof typeof en) => (german ? de[key] : en[key]);
  const layout = regions(screen.command, narrow);
  const label = title(surface ?? screen.layout, t);
  const section = (region: Region, name: string) => {
    const [left, top, width, height] = layout[region];
    return (
      <section
        className={"reference-region reference-" + region}
        style={{
          left: `${left * 100}%`,
          top: `${top * 100}%`,
          width: `${width * 100}%`,
          height: `${height * 100}%`,
        }}
      >
        <span>{name}</span>
        {region === "main" && <Outline kind={screen.layout} />}
      </section>
    );
  };
  return (
    <main
      className="heatmap-reference"
      lang={german ? "de" : "en"}
      aria-label={t("React_Analytics_ReferenceTitle")}
    >
      {surface ? (
        <section className="reference-surface">
          <span>{label}</span>
          <Outline kind={surface} />
        </section>
      ) : (
        <>
          {section("header", t("React_Analytics_ReferenceHeader"))}
          {screen.command &&
            !narrow &&
            section("navigation", t("React_Analytics_ReferenceNavigation"))}
          {section("main", label)}
          {!screen.command && section("footer", t("React_Analytics_ReferenceFooter"))}
        </>
      )}
      <aside>
        {t("React_Analytics_ReferenceTitle")} · {screen.page}
      </aside>
    </main>
  );
}
