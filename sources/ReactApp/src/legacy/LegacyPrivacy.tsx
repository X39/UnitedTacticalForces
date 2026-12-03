import { privacyController } from "@/app/privacyController";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  currentPreference,
  declined,
  preferenceKey,
  savePreferences,
  subscribePreferences,
  syncPreferences,
  utfWebsiteId,
} from "@/app/communityAnalytics";
import { heatmapGeometry } from "@/app/heatmapGeometry";
import { ActionButton, ActionAnchor } from "@/components/ActionControl";
import { Disclosure } from "@/components/Disclosure";
import de from "@/locales/de.json";
import en from "@/locales/en.json";
import legacyDe from "./de.json";
import legacyEn from "./en.json";
import { legacyScreenFor } from "./screens";
import { observeLegacyNavigation } from "./navigation";

function language() {
  let language;
  try {
    language = localStorage.getItem("UtfCulture");
  } catch {
    /* Use browser languages. */
  }
  language ||=
    navigator.languages?.find((value) => /^(?:en|de)(?:-|$)/i.test(value)) ?? navigator.language;
  return /^de(?:-|$)/i.test(language) ? "de" : "en";
}

function usePublishedNotice(pathname: string) {
  const [main, setMain] = useState<Element | null>(null);
  useEffect(() => {
    const app = document.getElementById("app");
    if (pathname.toLowerCase().replace(/\/$/, "") !== "/gdpr" || !app) return;
    // The independently rendered Blazor page can appear after the JavaScript shell.
    // Observe only the legal page, and select only its application-owned article container.
    const locate = () => setMain(app.querySelector(".utf-gdpr-main"));
    locate();
    const observer = new MutationObserver(locate);
    observer.observe(app, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      setMain(null);
    };
  }, [pathname]);
  return main;
}

export function LegacyPrivacy() {
  const pathname = useSyncExternalStore(observeLegacyNavigation, () => location.pathname);
  const preference = useSyncExternalStore(subscribePreferences, currentPreference);
  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const report = usePublishedNotice(pathname);
  const lang = language();
  const dictionary = lang === "de" ? de : en;
  const local = lang === "de" ? legacyDe : legacyEn;
  const t = (key: keyof typeof en) => dictionary[key];
  const open = !preference || editing;

  useLayoutEffect(() => {
    const screen = legacyScreenFor(pathname);
    if (!screen) return;
    const client = window.createSiteAnalytics({
      website: utfWebsiteId,
      hosts: ["old.unitedtacticalforces.de"],
      page: () => (location.pathname === pathname ? screen.page : null),
      choice: () => {
        const saved = currentPreference() ?? declined;
        return { traffic: saved.traffic, heatmaps: saved.heatmaps, replay: false };
      },
      heatmap: heatmapGeometry(screen),
      allowReplay: () => false,
      allowReplayClick: () => false,
      allowReplayBox: () => false,
    });
    const refresh = () => {
      void client.refresh();
    };
    const stop = subscribePreferences(refresh);
    refresh();
    return () => {
      stop();
      client.destroy(location.pathname !== pathname);
    };
  }, [pathname]);

  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === preferenceKey) syncPreferences();
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) syncPreferences();
    };
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (!preference) return;
    let timer: number;
    const check = () => {
      const remaining = preference.expires - Date.now();
      if (remaining <= 0) syncPreferences();
      else timer = window.setTimeout(check, Math.min(remaining, 2147483647));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [preference]);
  useEffect(() => {
    if (editing) panelTitle.current?.focus();
  }, [editing]);

  function save(traffic: boolean, heatmaps: boolean) {
    savePreferences({ traffic, heatmaps, replay: false });
    setEditing(false);
    launcher.current?.focus();
  }
  const measurementDisclosure = (
    <>
      <p>{t("React_Analytics_NoticeTraffic")}</p>
      <p>{t("React_Analytics_NoticeMap")}</p>
      <p>{local.legacy}</p>
      <p>{t("React_Analytics_NoticeChoice")}</p>
    </>
  );
  return (
    <div className="utf-legacy-preferences" lang={lang} data-privacy-controls>
      <ActionButton
        className="utf-legacy-launch"
        type="button"
        ref={launcher}
        aria-expanded={open}
        aria-controls={open ? "legacy-preferences" : undefined}
        onClick={() => setEditing(true)}
      >
        {t("React_Analytics_Settings")}
      </ActionButton>
      {open && (
        <section
          id="legacy-preferences"
          aria-labelledby="legacy-preferences-title"
          className="utf-legacy-panel"
        >
          <h2 id="legacy-preferences-title" ref={panelTitle} tabIndex={-1}>
            {t("React_Analytics_Banner")}
          </h2>
          <p>{local.summary}</p>
          <div className="utf-legacy-actions">
            <ActionButton
              type="button"
              aria-pressed={!!preference?.heatmaps}
              onClick={() => save(true, true)}
            >
              {t("React_Analytics_Accept")}
            </ActionButton>
            <ActionButton
              type="button"
              aria-pressed={preference ? !preference.traffic : false}
              onClick={() => save(false, false)}
            >
              {t("React_Analytics_Decline")}
            </ActionButton>
            <ActionButton
              type="button"
              aria-pressed={!!preference?.traffic && !preference.heatmaps}
              onClick={() => save(true, false)}
            >
              {local.visits}
            </ActionButton>
          </div>
          <Disclosure title={local.details} open={details} onOpenChange={setDetails}>
            {measurementDisclosure}
          </Disclosure>
          <p>
            <ActionAnchor href="/gdpr#legacy-analytics">
              {t("React_Analytics_PrivacyNotice")}
            </ActionAnchor>
          </p>
        </section>
      )}
      {report &&
        createPortal(
          <section
            lang={lang}
            id="legacy-analytics"
            className="utf-gdpr-section"
            data-privacy-controls
          >
            <h2>{t("React_Analytics_NoticeTitle")}</h2>
            {measurementDisclosure}
            <p>
              {t("React_Analytics_Controller")} · {privacyController.postal} ·{" "}
              <ActionAnchor href={`mailto:${privacyController.email}`}>
                {privacyController.email}
              </ActionAnchor>
            </p>
            <p>{t("React_Analytics_Rights")}</p>
            <ActionButton
              type="button"
              className="utf-button utf-button--ghost"
              onClick={() => setEditing(true)}
            >
              {t("React_Analytics_Settings")}
            </ActionButton>
          </section>,
          report,
        )}
    </div>
  );
}
