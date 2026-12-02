import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  currentPreference,
  declined,
  preferenceKey,
  productionHost,
  savePreferences,
  startPublicAnalytics,
  subscribePreferences,
  syncPreferences,
  type Choices,
} from "@/app/communityAnalytics";
import { ActionButton } from "@/components/ActionControl";
import { CheckboxField } from "@/components/FormFields";

interface Props {
  pathname: string;
  guest: boolean;
  suspended: boolean;
}

export function AnalyticsPreferences(props: Props) {
  if (location.hostname !== productionHost || window.self !== window.top) return null;
  return <Preferences {...props} />;
}

function Preferences({ pathname, guest, suspended }: Props) {
  const { t } = useTranslation();
  const preference = useSyncExternalStore(subscribePreferences, currentPreference);
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const client = useRef<ReturnType<typeof startPublicAnalytics> | null>(null);
  const eligible = guest && ["/", "/unit", "/unit/"].includes(pathname);
  const open = !suspended && (editing || (eligible && preference === null));

  useLayoutEffect(() => {
    const measured = startPublicAnalytics();
    client.current = measured;
    const stop = subscribePreferences(() => {
      void measured.refresh();
    });
    return () => {
      stop();
      measured.destroy();
      client.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    void client.current?.refresh();
  }, [pathname, guest, suspended, open, preference]);
  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key === preferenceKey) syncPreferences();
    };
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) syncPreferences();
    };
    addEventListener("storage", storage);
    addEventListener("pageshow", restore);
    return () => {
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
        {t("React_Analytics_Settings")}
      </h2>
      <p>
        {t("React_Analytics_Summary")} <Link to="/gdpr">{t("Shared_NavMenu_GDPR")}</Link>
      </p>
      <CheckboxField
        label={t("React_Analytics_Traffic")}
        checked={draft.traffic}
        onChange={(e) => setDraft(e.target.checked ? { ...draft, traffic: true } : declined)}
      />
      <CheckboxField
        label={t("React_Analytics_Heatmaps")}
        checked={draft.heatmaps}
        disabled={!draft.traffic}
        onChange={(e) => setDraft({ ...draft, heatmaps: e.target.checked })}
      />
      <CheckboxField
        label={t("React_Analytics_Replay")}
        checked={draft.replay}
        disabled={!draft.traffic}
        onChange={(e) => setDraft({ ...draft, replay: e.target.checked })}
      />
      <div className="header-actions">
        <ActionButton onClick={() => save(declined)}>{t("React_Analytics_Decline")}</ActionButton>
        <ActionButton onClick={() => save(draft)}>{t("React_Analytics_Save")}</ActionButton>
      </div>
    </section>
  );
}
