// First-party Umami publisher. UTF supplies sanitized route keys and normalized
// heatmap coordinates. Only the public unit introduction can publish a replay.
(() => {
  const origin = "https://analytics.x39.dev";
  const excluded =
    '[data-privacy-controls],form,input,textarea,select,[contenteditable]:not([contenteditable="false"])';

  function geometry() {
    const root = document.documentElement;
    return {
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      pageW: Math.max(root.scrollWidth, window.innerWidth),
      pageH: Math.max(root.scrollHeight, window.innerHeight),
    };
  }

  // rrweb's serialized document format. Construct a new drawing exclusively
  // from bounding boxes. Never serialize the visitor's DOM, attributes or text.
  function outline(path, now, allowBox) {
    const { viewportW, viewportH, pageW, pageH } = geometry();
    let id = 6;
    const boxes = [];
    for (const node of document.querySelectorAll(
      "header,nav,main,section,article,h1,h2,h3,figure,footer",
    )) {
      if (node.closest(excluded) || (allowBox && !allowBox(node))) continue;
      const { left, top, width, height } = node.getBoundingClientRect();
      if (!width || !height || boxes.length >= 100) continue;
      const rect = [left + window.scrollX, top + window.scrollY, width, height].map(Math.round);
      const style =
        "position:absolute;box-sizing:border-box;border:1px solid #8795a5;background:rgba(122,151,177,.10);" +
        "left:" +
        rect[0] +
        "px;top:" +
        rect[1] +
        "px;width:" +
        rect[2] +
        "px;height:" +
        rect[3] +
        "px";
      boxes.push({ type: 2, id: id++, tagName: "div", attributes: { style }, childNodes: [] });
    }
    return [
      {
        type: 4,
        timestamp: now,
        data: { href: location.origin + path, width: viewportW, height: viewportH },
      },
      {
        type: 2,
        timestamp: now,
        data: {
          node: {
            type: 0,
            id: 1,
            childNodes: [
              { type: 1, id: 2, name: "html", publicId: "", systemId: "" },
              {
                type: 2,
                id: 3,
                tagName: "html",
                attributes: {},
                childNodes: [
                  { type: 2, id: 4, tagName: "head", attributes: {}, childNodes: [] },
                  {
                    type: 2,
                    id: 5,
                    tagName: "body",
                    attributes: {
                      style:
                        "margin:0;position:relative;width:" + pageW + "px;height:" + pageH + "px",
                    },
                    childNodes: boxes,
                  },
                ],
              },
            ],
          },
          initialOffset: { left: window.scrollX, top: window.scrollY },
        },
      },
    ];
  }

  window.createSiteAnalytics = function createSiteAnalytics(options) {
    let path,
      cache,
      controller,
      heatmap = false,
      replay = false,
      destroyed = false;
    let points = [],
      frames = [],
      timer,
      started,
      lastReplayScroll = 0,
      chunk = 0;
    const maximumDepth = new Map();
    const endpoint = options.endpoint || origin;
    const currentPage = () => {
      if (
        destroyed ||
        window.self !== window.top ||
        !options.hosts.includes(location.hostname) ||
        !options.choice()?.traffic
      )
        return null;
      const value = options.page();
      return typeof value === "string" &&
        /^\/(?:[a-zA-Z0-9._~%/-]*)$/.test(value) &&
        !value.startsWith("//")
        ? value
        : null;
    };
    const mayMap = () => !!path && path === currentPage() && !!options.choice().heatmaps;
    const mayReplay = () =>
      !!path && path === currentPage() && !!options.choice().replay && !!options.allowReplay?.();

    async function send(api, type, fields, keepalive = false) {
      if (!path || currentPage() !== path || !controller) return;
      const headers = { "Content-Type": "application/json" };
      if (cache) headers["x-umami-cache"] = cache;
      try {
        const response = await fetch(endpoint + "/api/" + api, {
          method: "POST",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          keepalive,
          headers,
          signal: controller.signal,
          body: JSON.stringify({ type, payload: { website: options.website, ...fields } }),
        });
        if (response.ok && api === "send") return await response.json();
      } catch {
        /* Optional measurement must never interfere with a visit. */
      }
    }
    function eventFields() {
      const tags = options.campaignQuery?.() || "";
      let referrer = "";
      try {
        const source = new URL(document.referrer);
        if (["https:", "http:"].includes(source.protocol)) referrer = source.origin;
      } catch {
        /* No referring site. */
      }
      return {
        hostname: location.hostname,
        url: path + (tags ? "?" + tags : ""),
        referrer,
        screen: window.screen.width + "x" + window.screen.height,
        language: navigator.language,
      };
    }
    function flush(keepalive = false) {
      clearTimeout(timer);
      timer = undefined;
      if (!cache) return;
      if (mayMap() && points.length)
        void send("record", "heatmap", { events: points.splice(0) }, keepalive);
      if (mayReplay() && frames.length) {
        chunk = Math.max(chunk + 1, Math.floor(Date.now() / 1000));
        void send("record", "record", { events: frames.splice(0), timestamp: chunk }, keepalive);
      }
    }
    function schedule() {
      if (points.length >= 30 || frames.length >= 40) flush();
      else if (!timer) timer = setTimeout(flush, 1500);
    }
    function capture(type, e) {
      if (!cache || !path || path !== currentPage()) return;
      const now = Date.now();
      const map = mayMap();
      const play = mayReplay() && now - started < 180000;
      if (!map && !play) return;
      if (type === "click") {
        if (
          !e.isTrusted ||
          e.button !== 0 ||
          !e.target?.closest ||
          e.target.closest("[data-privacy-controls]")
        )
          return;
        if (map) {
          const box = e.detail === 0 ? e.target.getBoundingClientRect() : null;
          points.push(
            ...options.heatmap.clicks(
              e.target,
              box ? box.left + box.width / 2 : e.clientX,
              box ? box.top + box.height / 2 : e.clientY,
            ),
          );
        }
        if (play && !e.target.closest(excluded) && options.allowReplayClick(e)) {
          frames.push({
            type: 3,
            timestamp: now,
            data: { source: 2, type: 2, id: 5, x: Math.round(e.clientX), y: Math.round(e.clientY) },
          });
        }
      } else {
        const target = e?.target;
        if (map) {
          const point = options.heatmap.scroll(target);
          if (point && point.scrollPct > (maximumDepth.get(point.url) ?? -1)) {
            maximumDepth.set(point.url, point.scrollPct);
            points.push(point);
          }
        }
        if (
          play &&
          (!target ||
            target === document ||
            target === document.documentElement ||
            target === document.body ||
            target === window) &&
          now - lastReplayScroll >= 160
        ) {
          lastReplayScroll = now;
          frames.push({
            type: 3,
            timestamp: now,
            data: { source: 3, id: 1, x: window.scrollX, y: window.scrollY },
          });
        }
      }
      // Capture navigation clicks before an SPA swaps routes or a document unloads.
      if (type === "click") flush(true);
      else schedule();
    }
    function updateFeatures() {
      const nextMap = mayMap(),
        nextReplay = mayReplay();
      if (nextMap !== heatmap) {
        points = [];
        maximumDepth.clear();
        lastReplayScroll = 0;
      }
      if (nextReplay !== replay) {
        started = Date.now();
        frames = nextReplay ? outline(path, started, options.allowReplayBox) : [];
      }
      heatmap = nextMap;
      replay = nextReplay;
      if (heatmap || replay) {
        capture("scroll");
        schedule();
      }
    }
    async function refresh() {
      const next = currentPage();
      if (path === next && controller) {
        if (cache) updateFeatures();
        return;
      }
      if (!options.choice()?.traffic || destroyed) controller?.abort();
      clearTimeout(timer);
      timer = undefined;
      points = [];
      frames = [];
      heatmap = replay = false;
      cache = null;
      path = next;
      controller = next ? new AbortController() : null;
      if (!next) return;
      const request = controller;
      const result = await send("send", "event", eventFields());
      if (controller !== request || currentPage() !== next) return;
      cache = result?.cache;
      if (cache) updateFeatures();
    }
    const click = (e) => capture("click", e);
    const scroll = (e) => capture("scroll", e);
    const hide = () => flush(true);
    const visibility = () => {
      if (document.visibilityState === "hidden") hide();
    };
    document.addEventListener("click", click, true);
    window.addEventListener("scroll", scroll, { passive: true, capture: true });
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    return {
      refresh,
      event(name, data) {
        if (path && path === currentPage())
          return send("send", "event", { ...eventFields(), name, data }, true);
      },
      destroy(navigated = false) {
        destroyed = true;
        // A trusted link click may have just sent a keepalive report for the old
        // route. Let that request finish across navigation; withdrawal still aborts it.
        if (!navigated || !options.choice()?.traffic) controller?.abort();
        clearTimeout(timer);
        controller = null;
        cache = null;
        path = null;
        points = [];
        frames = [];
        document.removeEventListener("click", click, true);
        window.removeEventListener("scroll", scroll, true);
        window.removeEventListener("pagehide", hide);
        document.removeEventListener("visibilitychange", visibility);
      },
    };
  };
})();
