import { createRoot } from "react-dom/client";
import { referenceFor } from "@/app/heatmapScreens";
import { HeatmapReference } from "@/pages/HeatmapReference";

const root = document.getElementById("reference");
const reference = referenceFor(location.pathname);
if (root && reference) createRoot(root).render(<HeatmapReference {...reference} />);
