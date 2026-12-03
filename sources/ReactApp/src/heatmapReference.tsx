import { createRoot } from "react-dom/client";
import { legacyReferenceFor } from "@/legacy/screens";
import { referenceFor } from "@/app/heatmapScreens";
import { HeatmapReference } from "@/pages/HeatmapReference";

const root = document.getElementById("reference");
const reference = legacyReferenceFor(location.pathname) ?? referenceFor(location.pathname);
if (root && reference) createRoot(root).render(<HeatmapReference {...reference} />);
