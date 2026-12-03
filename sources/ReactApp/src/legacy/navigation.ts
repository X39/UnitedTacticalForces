/** Blazor uses the browser history API for client-side navigation. Keep query and fragment out of metrics. */
export function observeLegacyNavigation(changed: () => void) {
  const originals = { pushState: history.pushState, replaceState: history.replaceState };
  for (const name of ["pushState", "replaceState"] as const) {
    history[name] = function (...args: Parameters<History["pushState"]>) {
      originals[name].apply(this, args);
      changed();
    };
  }
  window.addEventListener("popstate", changed);
  return () => {
    for (const name of ["pushState", "replaceState"] as const) history[name] = originals[name];
    window.removeEventListener("popstate", changed);
  };
}
