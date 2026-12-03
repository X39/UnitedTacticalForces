// @vitest-environment-options {"url":"https://unitedtacticalforces.de/"}
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, vi } from "vitest";
import { initializeApiClient } from "@/api/client";
import { identityService } from "@/api/services";
import i18n from "@/app/i18n";
import {
  currentPreference,
  declined,
  lifetime,
  parsePreference,
  preferenceKey,
  savePreferences,
  startSiteAnalytics,
  syncPreferences,
} from "@/app/communityAnalytics";
import { AnalyticsPreferences } from "@/components/AnalyticsPreferences";
import { referenceFor, referencePath, regions, screenFor } from "@/app/heatmapScreens";
import { routeManifest } from "@/app/routes";
import { heatmapGeometry, referenceGeometry } from "@/app/heatmapGeometry";
import { HeatmapReference } from "@/pages/HeatmapReference";
import { UnitHeatmapReference } from "@/pages/UnitHeatmapReference";

beforeEach(async () => {
  localStorage.clear();
  syncPreferences();
  await i18n.changeLanguage("en");
  window.history.replaceState({}, "", "/");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("expires invalid permissions and makes maps and playback depend on visit statistics", () => {
  const now = 1000;
  const setting = (expires: number, traffic: unknown) =>
    JSON.stringify({ expires, traffic, heatmaps: true, replay: true });
  expect(parsePreference(setting(now, true), now)).toBeNull();
  expect(parsePreference(setting(now + lifetime + 1, true), now)).toBeNull();
  expect(parsePreference(setting(now + 1, "yes"), now)).toBeNull();
  expect(parsePreference(setting(now + lifetime, false), now)).toEqual({
    ...declined,
    expires: now + lifetime,
  });
});

it("maps every portal route and alias to an existing data-free reference", () => {
  const values: Record<string, string> = {
    guid: "ac705c78-c385-4bde-b5fb-06d4d7ccd390",
    long: "99805",
    text: "personal-secret",
  };
  for (const route of routeManifest.routes) {
    for (const pattern of [route.canonical, ...route.aliases]) {
      const actual = pattern.replace(
        /\{[^}:]+(?::([^}]+))?\}/g,
        (_match, kind: string | undefined) => values[kind ?? "text"]!,
      );
      const screen = screenFor(actual);
      expect(screen?.page).not.toBe("/not-found");
      expect(screen?.page).not.toMatch(/ac705c78|99805|personal-secret/);
      expect(screen && referenceFor(referencePath(screen))?.screen).toEqual(screen);
    }
  }
  expect(screenFor("/command/content/pages/personal-secret/edit")?.page).toBe(
    "/command/content/pages/~slug/edit",
  );
  expect(screenFor("/authentication/secret-signin-action")?.page).toBe("/authentication/~action");
  expect(screenFor("/otherwise-sensitive-location")?.page).toBe("/not-found");
  expect(screenFor("/api/users/me")).toBeNull();
  expect(screenFor("/__heatmap/command")).toBeNull();
  expect(referenceFor("/__heatmap/command/members/secret-user")).toBeNull();
});

it("renders an isolated representative command editor and separate scroll surfaces", () => {
  vi.stubGlobal("innerWidth", 1440);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const screen = screenFor("/command/content/pages/private-title/edit")!;
  const view = render(<HeatmapReference screen={screen} />);
  expect(view.container.querySelector(".reference-navigation")).not.toBeNull();
  expect(view.container.querySelector(".outline-editor")).not.toBeNull();
  expect(view.container.textContent).not.toContain("private-title");
  const surface = referenceFor(referencePath(screen) + "/_surface/dialog-2")!;
  view.rerender(<HeatmapReference {...surface} />);
  expect(view.container.querySelector(".reference-surface .outline-dialog")).not.toBeNull();
  expect(view.container.querySelector("form,input,[data-privacy-controls]")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
it("keeps a dashboard background independent of the portal and network", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { container } = render(<UnitHeatmapReference />);
  expect(container.querySelector("[data-utf-page=unit]")).not.toBeNull();
  expect(
    container.querySelector("[data-utf-guest],form,dialog,[data-privacy-controls]"),
  ).toBeNull();
  expect(container.querySelector("[inert]")).not.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("sends a fixed public path only after opt-in and stops immediately on withdrawal from another tab", async () => {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ cache: "test-only" }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <div data-utf-guest>
        <div data-utf-page="home" />
        <AnalyticsPreferences pathname="/" guest />
      </div>
    </MemoryRouter>,
  );
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Choose individual options" }));
  await user.click(screen.getByRole("switch", { name: /Count visits/ }));
  await user.click(screen.getByRole("switch", { name: /layout-only playback/ }));
  await user.click(screen.getByRole("button", { name: "Save selection" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(parsePreference(localStorage.getItem(preferenceKey))).toMatchObject({
    traffic: true,
    heatmaps: false,
    replay: true,
  });
  const [[url, request]] = fetch.mock.calls as unknown as [[string, RequestInit]];
  expect(url).toBe("https://analytics.x39.dev/api/send");
  expect(request).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
  expect(JSON.parse(String(request.body)).payload.url).toBe("/");
  act(() => {
    localStorage.setItem(
      preferenceKey,
      JSON.stringify({ ...declined, expires: Date.now() + lifetime }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: preferenceKey }));
    window.dispatchEvent(new Event("pagehide"));
  });
  expect((request.signal as AbortSignal).aborted).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Privacy settings" }));
  expect(screen.getByRole("switch", { name: /Count visits/ })).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "Decline all" }));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("distinguishes confirmed guests from empty or missing account responses", async () => {
  initializeApiClient({
    Api: { BaseUrl: "/api/" },
    Urls: { Discord: "", TeamSpeak3: "" },
    Ui: { ReactVariantEnabled: true, ReactBasePath: "/" },
  });
  for (const [status, body, expected] of [
    [401, null, null],
    [404, null, undefined],
    [204, null, undefined],
    [200, "null", undefined],
    [200, null, undefined],
  ] as const) {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(body, { status, headers: { "Content-Type": "application/json" } }),
      ),
    );
    expect(await identityService.me()).toBe(expected);
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 500 })),
  );
  await expect(identityService.me()).rejects.toMatchObject({ status: 500 });
});

it("publishes only unit-page boxes and coordinates to the mocked recorder", async () => {
  const calls: { type: string; payload: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ cache: "test-only" }), { status: 200 });
    }),
  );
  window.history.replaceState({}, "", "/unit?member=should-not-leak#secret-fragment");
  render(
    <div data-utf-guest>
      <header>Private account area</header>
      <main data-utf-page="unit">
        <section>Public sensitive sentinel</section>
      </main>
    </div>,
  );
  const bounds = {
    width: 540,
    height: 190,
    top: 20,
    left: 10,
    x: 10,
    y: 20,
    bottom: 210,
    right: 550,
    toJSON: () => ({}),
  };
  for (const element of document.querySelectorAll("header, main, section")) {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(bounds);
  }
  savePreferences({ traffic: true, heatmaps: true, replay: true });
  const client = startSiteAnalytics(location.pathname)!;
  try {
    await client.refresh();
    window.dispatchEvent(new Event("pagehide"));
    expect(calls.map((c) => c.type)).toEqual(["event", "heatmap", "record"]);
    expect(calls[0]?.payload.url).toBe("/unit");
    const recording = JSON.stringify(calls[2]);
    expect(recording.match(/position:absolute/g)).toHaveLength(2);
    expect(recording).not.toMatch(
      /Private account|sensitive sentinel|should-not-leak|secret-fragment/,
    );
    window.history.replaceState({}, "", "/members");
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pagehide"));
    expect(calls).toHaveLength(3);
  } finally {
    client.destroy();
  }
});

it("asks again on a direct signed-in route and permits heatmaps without replay", async () => {
  const calls: { type: string; payload: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ cache: "test-only" }));
    }),
  );
  localStorage.setItem(
    "utf.analytics.v1",
    JSON.stringify({ traffic: true, heatmaps: true, replay: true, expires: Date.now() + lifetime }),
  );
  syncPreferences();
  const route = "/command/content/pages/private-title/edit";
  history.replaceState({}, "", route + "?search=secret#note");
  const user = userEvent.setup();
  render(<AnalyticsPreferences pathname={route} guest={false} />);
  expect(screen.getByRole("heading", { name: "Cookies and privacy" })).toBeVisible();
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Choose individual options" }));
  await user.click(screen.getByRole("switch", { name: /Count visits/ }));
  await user.click(screen.getByRole("switch", { name: /Measure click positions/ }));
  await user.click(screen.getByRole("button", { name: "Save selection" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  window.dispatchEvent(new Event("pagehide"));
  expect(calls.map((c) => c.type)).toEqual(["event", "heatmap"]);
  expect(calls[0]?.payload.url).toBe("/command/content/pages/~slug/edit");
  expect(JSON.stringify(calls)).not.toMatch(/private-title|secret|#note/);
  expect(localStorage.getItem("utf.analytics.v1")).toBeNull();
  expect(screen.getByRole("button", { name: "Privacy settings" })).toBeVisible();
});
it("maps private inputs by position only, with distinct scroll depths and no privacy-panel events", () => {
  const screen = screenFor("/settings")!;
  const maps = heatmapGeometry(screen);
  const { container } = render(
    <main>
      <form>
        <textarea defaultValue="private message" />
        <textarea defaultValue="private draft" />
      </form>
      <div data-privacy-controls>
        <input defaultValue="private selection" />
      </div>
    </main>,
  );
  const [first, second] = Array.from(container.querySelectorAll("textarea"));
  for (const node of [first!, second!]) {
    Object.defineProperties(node, {
      scrollHeight: { value: 400 },
      clientHeight: { value: 100 },
      scrollTop: { value: 100 },
      scrollWidth: { value: 250 },
    });
  }
  const points = maps.clicks(second!, 40, 20);
  expect(points.map((point) => point.url)).toEqual([
    "/__heatmap/settings",
    "/__heatmap/settings/_surface/editor-2",
  ]);
  expect(maps.scroll(first!)).toMatchObject({
    url: "/__heatmap/settings/_surface/editor-1",
    scrollPct: 50,
  });
  expect(maps.scroll(second!)).toMatchObject({
    url: "/__heatmap/settings/_surface/editor-2",
    scrollPct: 50,
  });
  expect(JSON.stringify(points)).not.toMatch(/private|textarea|draft|message/);
  expect(maps.clicks(container.querySelector("input")!, 10, 10)).toEqual([]);
  expect(maps.scroll(container.querySelector("input")!)).toBeNull();
  expect(regions(true, false).main[0]).toBeGreaterThan(0);
  expect(regions(true, true).main[0]).toBe(0);
});

it("matches native iframe buckets and keeps actual vertical depth independent of the schematic height", () => {
  for (const [width, bucket] of [
    [320, 320],
    [390, 375],
    [1180, 1024],
    [1181, 1440],
    [1232, 1440],
    [1920, 1920],
  ]) {
    expect(referenceGeometry(width!)).toEqual({
      viewportW: bucket,
      pageW: bucket,
      viewportH: 800,
      pageH: 800,
    });
  }
  vi.stubGlobal("innerWidth", 1181);
  vi.stubGlobal("innerHeight", 400);
  const height = vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(1600);
  const { container } = render(
    <div data-utf-heatmap-region="navigation">
      <div style={{ overflowX: "auto" }} />
    </div>,
  );
  const nav = container.firstElementChild!;
  vi.spyOn(nav, "getBoundingClientRect").mockReturnValue({
    top: 0,
    left: 0,
    width: 200,
    height: 400,
  } as DOMRect);
  const horizontal = nav.firstElementChild!;
  Object.defineProperties(horizontal, {
    clientWidth: { value: 40 },
    scrollWidth: { value: 500 },
    clientHeight: { value: 80 },
    scrollHeight: { value: 80 },
  });
  const map = heatmapGeometry(
    { page: "/command", command: true, layout: "overview" },
    "/__heatmap/legacy/command",
  );
  expect(map.clicks(nav, 100, 200)[0]).toMatchObject({
    url: "/__heatmap/legacy/command",
    pageX: 158,
    pageY: 400,
  });
  expect(map.scroll(document)).toMatchObject({ scrollPct: 25, viewportH: 800 });
  expect(map.scroll(horizontal)).toBeNull();
  height.mockRestore();
});

it("honors only a still-valid complete refusal from the old scope and preserves its expiry", () => {
  const expires = Date.now() + 10000;
  for (const [flags, carry] of [
    [declined, true],
    [{ traffic: true, heatmaps: false, replay: false }, false],
    [{ traffic: false, heatmaps: true, replay: false }, false],
  ] as const) {
    localStorage.setItem("utf.analytics.v1", JSON.stringify({ ...flags, expires }));
    syncPreferences();
    expect(currentPreference()).toEqual(carry ? { ...declined, expires } : null);
  }
  localStorage.setItem(
    "utf.analytics.v1",
    JSON.stringify({ ...declined, expires: Date.now() - 1 }),
  );
  syncPreferences();
  expect(currentPreference()).toBeNull();
});

it.each([
  ["en", "Accept all", "Decline all", "Privacy settings", "Choose individual options"],
  ["de", "Alles akzeptieren", "Alles ablehnen", "Datenschutzeinstellungen", "Einzeln auswählen"],
])(
  "offers equal first-layer actions and independent settings in %s",
  async (locale, yes, no, settings, individual) => {
    await i18n.changeLanguage(locale);
    const send = vi.fn(async () => new Response(JSON.stringify({ cache: "fixture" })));
    vi.stubGlobal("fetch", send);
    const user = userEvent.setup();
    const view = render(<AnalyticsPreferences pathname="/" guest={false} />);
    const accept = screen.getByRole("button", { name: yes });
    const decline = screen.getByRole("button", { name: no });
    expect(accept.parentElement).toBe(decline.parentElement);
    expect(accept.className).toEqual(decline.className);
    expect(screen.getByRole("button", { name: individual })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.getByText(/layout-only playback|Layout-Wiedergabe/, { selector: "p" }),
    ).toHaveTextContent(yes!);
    expect(send).not.toHaveBeenCalled();
    await user.click(accept);
    expect(currentPreference()).toMatchObject({ traffic: true, heatmaps: true, replay: true });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: settings }));
    expect(screen.getAllByRole("switch")).toHaveLength(3);
    for (const toggle of screen.getAllByRole("switch")) expect(toggle).toBeChecked();
    const reject = screen.getByRole("button", { name: no });
    reject.focus();
    await user.keyboard("{Enter}");
    expect(currentPreference()).toMatchObject(declined);
    expect(screen.getByRole("button", { name: settings })).toHaveFocus();
    view.unmount();
    render(<AnalyticsPreferences pathname="/" guest={false} />);
    expect(screen.queryByRole("button", { name: yes })).toBeNull();
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(send).toHaveBeenCalledTimes(1);
  },
);
