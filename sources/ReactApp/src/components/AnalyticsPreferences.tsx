import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import {
  currentPreference,
  declined,
  preferenceKey,
  previousPreferenceKey,
  productionHost,
  savePreferences,
  startSiteAnalytics,
  subscribePreferences,
  syncPreferences,
  type Choices,
} from "@/app/communityAnalytics";
import { screenFor } from "@/app/heatmapScreens";
import { ActionButton } from "@/components/ActionControl";
import { SwitchField } from "@/components/FormFields";
import { Disclosure } from "@/components/Disclosure";
import "@/components/shellLayout.css";

interface Props {
  pathname: string;
  guest: boolean;
}

export function openAnalyticsPreferences() {
  window.dispatchEvent(new Event("utf-privacy-settings"));
}

export function AnalyticsPreferences(props: Props) {
  if (
    location.hostname !== productionHost ||
    window.self !== window.top ||
    !screenFor(props.pathname)
  )
    return null;
  return <Preferences {...props} />;
}

function Preferences({ pathname, guest }: Props) {
  const { t } = useTranslation();
  const preference = useSyncExternalStore(subscribePreferences, currentPreference);
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const client = useRef<ReturnType<typeof startSiteAnalytics>>(null);
  const open = editing || preference === null;

  useLayoutEffect(() => {
    const measured = startSiteAnalytics(pathname);
    if (!measured) return;
    client.current = measured;
    const stop = subscribePreferences(() => {
      void measured.refresh();
    });
    return () => {
      stop();
      measured.destroy(location.pathname !== pathname);
      client.current = null;
    };
  }, [pathname]);
  useLayoutEffect(() => {
    void client.current?.refresh();
  }, [pathname, guest, open, preference]);
  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === preferenceKey || e.key === previousPreferenceKey) syncPreferences();
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) syncPreferences();
    };
    const edit = () => setEditing(true);
    addEventListener("utf-privacy-settings", edit);
    addEventListener("storage", storage);
    addEventListener("pageshow", restore);
    return () => {
      removeEventListener("utf-privacy-settings", edit);
      removeEventListener("storage", storage);
      removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (!preference) return;
    let timer: number;
    const check = () => {
      const remaining = preference.expires - Date.now();
      if (remaining <= 0) {
        syncPreferences();
        return;
      }
      timer = window.setTimeout(check, Math.min(remaining, 2147483647));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [preference]);

  function save(choice: Choices) {
    savePreferences(choice);
    setEditing(false);
    if (editing) opener.current?.focus();
  }
  return (
    <>
      <ActionButton
        ref={opener}
        className="portal-privacy-launcher"
        data-privacy-controls
        variant="ghost"
        size="compact"
        aria-expanded={open}
        aria-controls={open ? "analytics-preferences" : undefined}
        onClick={() => setEditing(true)}
      >
        {t("React_Analytics_Settings")}
      </ActionButton>
      {open && (
        <PreferencePanel
          key={preference?.expires ?? "first"}
          choice={preference ?? declined}
          save={save}
          focus={editing}
        />
      )}
    </>
  );
}

function PreferencePanel({
  choice,
  save,
  focus,
}: {
  choice: Choices;
  save(choice: Choices): void;
  focus: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Choices>(choice);
  const [individual, setIndividual] = useState(focus);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) title.current?.focus();
  }, [focus]);
  return (
    <section
      className="analytics-preferences"
      id="analytics-preferences"
      aria-labelledby="analytics-heading"
      data-privacy-controls
      data-utf-overlay
    >
      <h2 id="analytics-heading" ref={title} tabIndex={-1}>
        {t("React_Analytics_Banner")}
      </h2>
      <p>{t("React_Analytics_Summary")}</p>
      <div className="analytics-bulk-actions">
        <ActionButton onClick={() => save({ traffic: true, heatmaps: true, replay: true })}>
          {t("React_Analytics_Accept")}
        </ActionButton>
        <ActionButton onClick={() => save(declined)}>{t("React_Analytics_Decline")}</ActionButton>
      </div>
      <Disclosure
        title={t("React_Analytics_Individual")}
        open={individual}
        onOpenChange={setIndividual}
      >
        <div className="analytics-options">
          <p>{t("React_Analytics_Dependency")}</p>
          <SwitchField
            onLabel={t("React_Analytics_On")}
            offLabel={t("React_Analytics_Off")}
            label={t("React_Analytics_Traffic")}
            checked={draft.traffic}
            onChange={(e) => setDraft(e.target.checked ? { ...draft, traffic: true } : declined)}
          />
          <SwitchField
            onLabel={t("React_Analytics_On")}
            offLabel={t("React_Analytics_Off")}
            label={t("React_Analytics_Heatmaps")}
            checked={draft.heatmaps}
            disabled={!draft.traffic}
            onChange={(e) => setDraft({ ...draft, heatmaps: e.target.checked })}
          />
          <SwitchField
            onLabel={t("React_Analytics_On")}
            offLabel={t("React_Analytics_Off")}
            label={t("React_Analytics_Replay")}
            checked={draft.replay}
            disabled={!draft.traffic}
            onChange={(e) => setDraft({ ...draft, replay: e.target.checked })}
          />
          <ActionButton onClick={() => save(draft)}>{t("React_Analytics_Save")}</ActionButton>
        </div>
      </Disclosure>
      <a href="/gdpr#analytics">{t("React_Analytics_PrivacyNotice")}</a>
    </section>
  );
}
