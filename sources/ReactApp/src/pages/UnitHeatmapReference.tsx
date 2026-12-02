import { MemoryRouter } from "react-router";
import { useTranslation } from "react-i18next";
import { Component as UnitPage } from "@/pages/UnitPage";

/** The dashboard may frame the public unit introduction. Keep its header height
 * and static page content without mounting the live portal or loading account data. */
export function UnitHeatmapReference() {
  const { t } = useTranslation();
  return (
    <MemoryRouter initialEntries={["/unit"]}>
      <div className="site-shell" inert>
        <header className="site-header" aria-hidden="true">
          <img src="/Insignia-48px.png" width="44" height="44" alt="" />
        </header>
        <main>
          <UnitPage />
        </main>
        <footer className="site-footer">
          <p>{t("React_UI_FooterTagline")}</p>
        </footer>
      </div>
    </MemoryRouter>
  );
}
