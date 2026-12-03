import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Only ship the route declarations from the published Razor pages, never their source markup. */
export function legacyRouteTemplates(
  directory = fileURLToPath(new URL("../../WebApp/Pages/", import.meta.url)),
) {
  const routes = new Set<string>();
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith(".razor")) {
        for (const [, pattern] of readFileSync(file, "utf8").matchAll(/^\s*@page\s+"([^"]+)"/gm)) {
          if (pattern) routes.add(pattern);
        }
      }
    }
  };
  visit(directory);
  if (!routes.has("/") || !routes.has("/gdpr"))
    throw new Error("Missing legacy route declarations");
  return [...routes].sort();
}
