import {
  referencePath,
  regions,
  type Region,
  type Screen,
  type Surface,
} from "@/app/heatmapScreens";

const blocked = "[data-privacy-controls]";
const clamp = (fraction: number) => Math.max(0, Math.min(1, fraction));
const surfaceCandidates =
  "aside,nav,main,div,section,article,form,dialog,ul,ol,table,pre,textarea,[contenteditable],[role=dialog],[role=grid]";

function surfaceKind(node: Element): Surface {
  if (node.matches("textarea,[contenteditable]:not([contenteditable=false])")) return "editor";
  if (node.matches("dialog,[role=dialog]")) return "dialog";
  if (node.matches("nav,aside") || node.closest("nav,.command-nav")) return "navigation";
  if (
    node.matches("table,[role=grid]") ||
    node.querySelector(":scope > table, :scope > [role=grid]")
  )
    return "table";
  return "panel";
}
function isSurface(node: Element) {
  if (node === document.documentElement || node === document.body || node.closest(blocked))
    return false;
  if (
    node.matches(
      "dialog[open],[role=dialog],textarea,[contenteditable]:not([contenteditable=false])",
    )
  )
    return true;
  const { overflowY, overflowX } = getComputedStyle(node);
  return (
    (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight) ||
    (/auto|scroll/.test(overflowX) && node.scrollWidth > node.clientWidth)
  );
}
function containingSurface(node: Element) {
  for (
    let ancestor: Element | null = node;
    ancestor && ancestor !== document.body;
    ancestor = ancestor.parentElement
  ) {
    if (isSurface(ancestor)) return ancestor;
  }
  return null;
}

function documentRegion(target: Element) {
  const area = target.closest(".command-nav,.command-topbar,.site-header,.site-footer,main");
  if (!area) return null;
  const region: Region = area.matches(".command-nav")
    ? "navigation"
    : area.matches(".command-topbar,.site-header")
      ? "header"
      : area.matches(".site-footer")
        ? "footer"
        : "main";
  return { area, region };
}

/** Collect bounded positions. Never read or transmit field values, text, selectors, titles or link targets. */
export function heatmapGeometry(screen: Screen) {
  const names = new WeakMap<Element, string>();
  const assigned = new Set<string>();
  function surfaceUrl(element: Element) {
    let name = names.get(element);
    if (!name) {
      const kind = surfaceKind(element);
      let index = 1;
      for (const other of document.querySelectorAll(surfaceCandidates)) {
        if (other === element) break;
        if (surfaceKind(other) === kind && isSurface(other)) index++;
      }
      while (assigned.has(kind + "-" + index)) index++;
      name = kind + "-" + index;
      assigned.add(name);
      names.set(element, name);
    }
    return referencePath(screen) + "/_surface/" + name;
  }
  const pageUrl = referencePath(screen);
  function geometry() {
    // These are reference-frame pixels. A percentage of a private document or panel
    // maps to the same percentage of its read-only schematic, irrespective of content length.
    const viewportW = Math.max(1, window.innerWidth),
      viewportH = Math.max(1, window.innerHeight);
    return { viewportW, viewportH, pageW: viewportW, pageH: viewportH };
  }
  function point(url: string, x: number, y: number) {
    const size = geometry();
    const pageX = Math.min(size.pageW - 1, Math.round(clamp(x) * size.pageW));
    const pageY = Math.min(size.pageH - 1, Math.round(clamp(y) * size.pageH));
    return { type: "click", url, ...size, x: pageX, y: pageY, pageX, pageY, timestamp: Date.now() };
  }
  function clicks(target: Element, clientX: number, clientY: number) {
    if (target.closest(blocked)) return [];
    const size = geometry();
    const band = documentRegion(target);
    const body = document.documentElement;
    let x = (clientX + window.scrollX) / Math.max(1, body.scrollWidth, size.viewportW);
    let y = (clientY + window.scrollY) / Math.max(1, body.scrollHeight, size.viewportH);
    if (band) {
      const box = band.area.getBoundingClientRect();
      if (box.width && box.height) {
        const [left, top, width, height] = regions(screen.command, size.viewportW <= 1180)[
          band.region
        ];
        x = left + width * clamp((clientX - box.left) / box.width);
        y = top + height * clamp((clientY - box.top) / box.height);
      }
    }
    const result = [point(pageUrl, x, y)];
    const surface = containingSurface(target);
    if (surface) {
      const box = surface.getBoundingClientRect();
      result.push(
        point(
          surfaceUrl(surface),
          (clientX - box.left + surface.scrollLeft) / Math.max(1, surface.scrollWidth, box.width),
          (clientY - box.top + surface.scrollTop) / Math.max(1, surface.scrollHeight, box.height),
        ),
      );
    }
    return result;
  }
  function scroll(target: EventTarget | null) {
    const size = geometry();
    const element =
      target instanceof Element && target !== document.documentElement && target !== document.body
        ? target
        : null;
    if (element && (element.closest(blocked) || !isSurface(element))) return null;
    const bottom = element
      ? element.scrollTop + element.clientHeight
      : window.scrollY + size.viewportH;
    const height = element
      ? Math.max(1, element.scrollHeight)
      : Math.max(size.viewportH, document.documentElement.scrollHeight);
    return {
      type: "scroll",
      url: element ? surfaceUrl(element) : pageUrl,
      ...size,
      scrollPct: Math.round(100 * clamp(bottom / height)),
      timestamp: Date.now(),
    };
  }
  return { clicks, scroll };
}
