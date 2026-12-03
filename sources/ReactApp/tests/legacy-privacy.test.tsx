// @vitest-environment-options {"url":"https://old.unitedtacticalforces.de/"}
import { resolve } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, vi } from "vitest";
import { currentPreference, preferenceKey, syncPreferences } from "@/app/communityAnalytics";
import { heatmapGeometry } from "@/app/heatmapGeometry";
import { referencePath } from "@/app/heatmapScreens";
import { LegacyPrivacy } from "@/legacy/LegacyPrivacy";
import { legacyReferenceFor, legacyScreenFor } from "@/legacy/screens";
import { legacyRouteTemplates } from "../scripts/legacyRouteTemplates";

beforeEach(() => {
  localStorage.clear();
  syncPreferences();
  history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.getElementById("app")?.remove();
});

it("resolves every Razor route, including aliases, to a data-free legacy dashboard backdrop", () => {
  const routes = legacyRouteTemplates(resolve("../WebApp/Pages"));
  expect(routes.length).toBeGreaterThan(70);
  for (const template of routes) {
    const sample = template.replace(/\{[^}]+\}/g, (parameter) =>
      parameter.endsWith(":guid}")
        ? "a1111111-2222-3333-4444-555555555555"
        : parameter.endsWith(":long}")
          ? "918273"
          : "private-reference",
    );
    const legacy = legacyScreenFor(sample)!;
    expect(legacy.page).not.toContain("not-found");
    expect(legacy.page).not.toMatch(/a1111111|918273|private-reference/);
    const reference = referencePath(legacy);
    expect(reference).toMatch(/^\/__heatmap\/legacy\//);
    expect(legacyReferenceFor(reference)?.screen).toEqual(legacy);
    expect(legacyReferenceFor(reference + "/_surface/editor-1")?.surface).toBe("editor");
  }
  expect(legacyReferenceFor("/__heatmap/legacy/wiki/private-reference")).toBeNull();
  expect(legacyScreenFor("/unpublished/private-reference")?.page).toBe("/legacy/not-found");
  expect(legacyScreenFor("/api/me")).toBeNull();
});

it("offers refusal on a German private deep link, counts only consented templates and honors withdrawal", async () => {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(JSON.stringify({ cache: "fixture" })),
  );
  vi.stubGlobal("fetch", send);
  localStorage.setItem("UtfCulture", "de-DE");
  history.replaceState(null, "", "/command/content/pages/secret/edit?token=hidden#customer");
  const user = userEvent.setup();
  const view = render(<LegacyPrivacy />);
  expect(screen.getByText("Cookies und Datenschutz")).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Alles ablehnen" }));
  expect(currentPreference()?.traffic).toBe(false);
  expect(send).not.toHaveBeenCalled();
  view.unmount();
  render(<LegacyPrivacy />);
  expect(screen.queryByText("Cookies und Datenschutz")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Datenschutzeinstellungen" }));
  await user.click(screen.getByRole("button", { name: "Alles akzeptieren" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(send.mock.calls[0]?.[1].body)).payload).toMatchObject({
    hostname: "old.unitedtacticalforces.de",
    url: "/legacy/command/content/pages/~slug/edit",
  });
  expect(currentPreference()?.replay).toBe(false);
  act(() => history.pushState(null, "", "/members?email=private#extra"));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(send.mock.calls)).not.toMatch(
    /secret|token|hidden|customer|email|private|extra/,
  );
  localStorage.removeItem(preferenceKey);
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: preferenceKey })));
  expect(screen.getByText("Cookies und Datenschutz")).toBeVisible();
  act(() => history.replaceState(null, "", "/authentication/secret"));
  expect(send).toHaveBeenCalledTimes(2);
});

it("discloses Umami on the legal page even when Blazor renders it late", async () => {
  localStorage.setItem("UtfCulture", "en");
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  history.replaceState(null, "", "/gdpr");
  const app = document.createElement("div");
  app.id = "app";
  document.body.append(app);
  render(<LegacyPrivacy />);
  expect(screen.getByRole("button", { name: "Decline all" })).toBeVisible();
  act(() => {
    app.innerHTML = '<main class="utf-gdpr-main"></main>';
  });
  await waitFor(() =>
    expect(app.querySelector("#legacy-analytics")).toHaveTextContent("Session replay is disabled"),
  );
  expect(send).not.toHaveBeenCalled();
});

it("projects legacy UI interactions onto normalized maps without serializing form contents", () => {
  const root = document.createElement("header");
  root.className = "utf-command-topbar";
  root.innerHTML = '<input name="secret" value="sensitive-information">';
  document.body.append(root);
  try {
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 80));
    const input = root.querySelector("input")!;
    const metrics = heatmapGeometry(legacyScreenFor("/command")!);
    const points = metrics.clicks(input, 100, 25);
    expect(points[0]?.url).toBe("/__heatmap/legacy/command");
    expect(JSON.stringify(points)).not.toMatch(/secret|sensitive-information|input/);
  } finally {
    root.remove();
  }
});

it.each([
  ["en", "Accept all", "Decline all", "Allow visits only", "Privacy settings"],
  ["de", "Alles akzeptieren", "Alles ablehnen", "Nur Besuche erlauben", "Datenschutzeinstellungen"],
])(
  "offers one-click full, minimum and granular choices in %s",
  async (language, yes, no, visits, settings) => {
    localStorage.setItem("UtfCulture", language!);
    const send = vi.fn(async () => new Response(JSON.stringify({ cache: "fixture" })));
    vi.stubGlobal("fetch", send);
    const user = userEvent.setup();
    render(<LegacyPrivacy />);
    const accept = screen.getByRole("button", { name: yes });
    const decline = screen.getByRole("button", { name: no });
    expect(decline.parentElement).toBe(accept.parentElement);
    expect(decline.className).toBe(accept.className);
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: visits }));
    expect(currentPreference()).toMatchObject({ traffic: true, heatmaps: false, replay: false });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: settings }));
    expect(screen.getByRole("button", { name: visits })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: yes }));
    expect(currentPreference()).toMatchObject({ traffic: true, heatmaps: true, replay: false });
    await user.click(screen.getByRole("button", { name: settings }));
    const reject = screen.getByRole("button", { name: no });
    reject.focus();
    await user.keyboard("{Enter}");
    expect(currentPreference()).toMatchObject({ traffic: false, heatmaps: false, replay: false });
    expect(screen.getByRole("button", { name: settings })).toHaveFocus();
  },
);
