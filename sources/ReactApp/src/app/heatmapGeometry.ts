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
  if (
    node.matches("nav,aside") ||
    node.closest("nav,.command-nav,.utf-command-nav,.utf-community-mobile-menu")
  )
    return "navigation";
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

const headers = ".command-topbar,.site-header,.utf-community-nav,.utf-command-topbar";
const navigation = ".command-nav,.utf-command-nav,.utf-community-mobile-menu";
const footers = ".site-footer,.utf-community-footer";
function documentRegion(target: Element) {
  const area = target.closest(
    [headers, navigation, footers, "main", "[data-utf-heatmap-region]"].join(","),
  );
  if (!area) return null;
  const marker = area.getAttribute("data-utf-heatmap-region");
  if (marker === "header" || marker === "navigation" || marker === "main" || marker === "footer")
    return { area, region: marker as Region };
  const region: Region = area.matches(navigation)
    ? "navigation"
    : area.matches(headers)
      ? "header"
      : area.matches(footers)
        ? "footer"
        : "main";
  return { area, region };
}

// Umami 3.5 rounds the point width to these native buckets and chooses one
// backdrop height across widths. Supply exact reference pixels and preserve the
// actual portal breakpoint when projecting the visitor's screen to the diagram.
export function referenceGeometry(width: number) {
  const buckets = width <= 1180 ? [320, 375, 425, 768, 1024] : [1440, 1920];
  const viewportW = buckets.reduce((nearest, bucket) =>
    Math.abs(bucket - width) < Math.abs(nearest - width) ? bucket : nearest,
  );
  return { viewportW, pageW: viewportW, viewportH: 800, pageH: 800 };
}
/** Collect bounded positions. Never read or transmit field values, text, selectors, titles or link targets. */
export function heatmapGeometry(screen: Screen, pageUrl = referencePath(screen)) {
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
    return pageUrl + "/_surface/" + name;
  }
  function point(url: string, x: number, y: number) {
    const size = referenceGeometry(window.innerWidth);
    const pageX = Math.min(size.pageW - 1, Math.round(clamp(x) * size.pageW));
    const pageY = Math.min(size.pageH - 1, Math.round(clamp(y) * size.pageH));
    return { type: "click", url, ...size, x: pageX, y: pageY, pageX, pageY, timestamp: Date.now() };
  }
  function clicks(target: Element, clientX: number, clientY: number) {
    if (target.closest(blocked)) return [];
    const band = documentRegion(target);
    const body = document.documentElement;
    let x = (clientX + window.scrollX) / Math.max(1, body.scrollWidth, window.innerWidth);
    let y = (clientY + window.scrollY) / Math.max(1, body.scrollHeight, window.innerHeight);
    if (band) {
      const box = band.area.getBoundingClientRect();
      if (box.width && box.height) {
        const [left, top, width, height] = regions(screen.command, window.innerWidth <= 1180)[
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
    const size = referenceGeometry(window.innerWidth);
    const element =
      target instanceof Element && target !== document.documentElement && target !== document.body
        ? target
        : null;
    if (
      element &&
      (element.closest(blocked) ||
        element.scrollHeight <= element.clientHeight ||
        !isSurface(element))
    )
      return null;
    const bottom = element
      ? element.scrollTop + element.clientHeight
      : window.scrollY + window.innerHeight;
    const height = element
      ? Math.max(1, element.scrollHeight)
      : Math.max(1, window.innerHeight, document.documentElement.scrollHeight);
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
