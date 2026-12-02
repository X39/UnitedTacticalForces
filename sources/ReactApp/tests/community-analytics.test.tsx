// @vitest-environment-options {"url":"https://unitedtacticalforces.de/"}
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, vi } from "vitest";
import { initializeApiClient } from "@/api/client";
import { identityService } from "@/api/services";
import i18n from "@/app/i18n";
import {
  declined,
  lifetime,
  parsePreference,
  preferenceKey,
  publicPage,
  savePreferences,
  startPublicAnalytics,
  syncPreferences,
  unitElement,
} from "@/app/communityAnalytics";
import { AnalyticsPreferences } from "@/components/AnalyticsPreferences";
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

it("requires both a signed-out shell and its matching public page and refuses member or gameplay URLs", () => {
  const { container } = render(
    <div data-utf-guest>
      <div data-utf-page="unit">
        <h2>Public heading</h2>
        <form>
          <span>Private</span>
        </form>
      </div>
      <aside>Out of scope</aside>
    </div>,
  );
  window.history.replaceState({}, "", "/unit");
  expect(publicPage()).toBe("/unit");
  expect(unitElement(screen.getByText("Public heading"))).toBe(true);
  expect(unitElement(screen.getByText("Private"))).toBe(false);
  expect(unitElement(screen.getByText("Out of scope"))).toBe(false);
  for (const path of [
    "/",
    "/join",
    "/events/upcoming",
    "/members",
    "/authentication/return",
    "/unit/kassenbuch",
    "/command",
    "/gdpr",
  ]) {
    window.history.replaceState({}, "", path);
    expect(publicPage()).toBeNull();
  }
  window.history.replaceState({}, "", "/unit");
  container.firstElementChild?.removeAttribute("data-utf-guest");
  expect(publicPage()).toBeNull();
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
        <AnalyticsPreferences pathname="/" guest suspended={false} />
      </div>
    </MemoryRouter>,
  );
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox", { name: /Count signed-out visits/ }));
  await user.click(screen.getByRole("checkbox", { name: /layout-only playback/ }));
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
  await user.click(screen.getByRole("button", { name: "Analytics settings" }));
  expect(screen.getByRole("checkbox", { name: /Count signed-out visits/ })).not.toBeChecked();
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
  const client = startPublicAnalytics();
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
