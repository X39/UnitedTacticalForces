import { createRoot } from "react-dom/client";
import { LegacyPrivacy } from "./LegacyPrivacy";

if (location.hostname === "old.unitedtacticalforces.de" && window.self === window.top) {
  const host = document.createElement("div");
  host.id = "utf-legacy-privacy";
  document.body.append(host);
  createRoot(host).render(<LegacyPrivacy />);
}
