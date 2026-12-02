import { useTranslation } from "react-i18next";
import { ActionAnchor } from "@/components/ActionControl";

const controller = {
  postal: "Marco Silipo, Beethovenstraße 90, 46145 Oberhausen",
  email: "marco@silipo.de",
};

export function PortalPrivacyNotice() {
  const { t } = useTranslation();
  return (
    <>
      <section className="legal-note">
        <h2>{t("React_Analytics_Controller")}</h2>
        <address>
          {t("React_Analytics_Address", { postal: controller.postal })}
          <br />
          <a href={`mailto:${controller.email}`}>{controller.email}</a>
        </address>
      </section>
      <section className="cookie-notice">
        <h2>{t("React_Analytics_PortalTitle")}</h2>
        <p>{t("React_Analytics_Hosting")}</p>
        <p>{t("React_Analytics_Accounts")}</p>
        <p>{t("React_Analytics_Community")}</p>
        <p>{t("React_Analytics_Operations")}</p>
        <p>{t("React_Analytics_Providers")}</p>
        <div className="header-actions">
          <ActionAnchor
            variant="ghost"
            href="https://store.steampowered.com/privacy_agreement/"
            rel="noreferrer"
          >
            Steam
          </ActionAnchor>
          <ActionAnchor variant="ghost" href="https://discord.com/privacy" rel="noreferrer">
            Discord
          </ActionAnchor>
          <ActionAnchor variant="ghost" href="https://policies.google.com/privacy" rel="noreferrer">
            {t("React_Analytics_FontPolicy")}
          </ActionAnchor>
        </div>
      </section>
      <section className="cookie-notice" id="analytics">
        <h2>{t("React_Analytics_NoticeTitle")}</h2>
        <p>{t("React_Analytics_NoticeTraffic")}</p>
        <p>{t("React_Analytics_NoticeMap")}</p>
        <p>{t("React_Analytics_NoticeReplay")}</p>
        <p>{t("React_Analytics_NoticeChoice")}</p>
      </section>
      <section className="cookie-notice">
        <h2>{t("React_Analytics_RightsTitle")}</h2>
        <p>{t("React_Analytics_Rights")}</p>
        <ActionAnchor variant="ghost" href="https://www.ldi.nrw.de/" rel="noreferrer">
          {t("React_Analytics_Authority")}
        </ActionAnchor>
      </section>
    </>
  );
}
