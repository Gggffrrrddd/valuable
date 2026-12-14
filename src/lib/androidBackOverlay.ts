/** Route Android Back to the same close action the overlay exposes in the UI. */
export function closeAndroidBackOverlay(): boolean {
  const actions = Array.from(document.querySelectorAll<HTMLElement>("[data-android-back-close]"));
  let top: HTMLElement | undefined;
  let topLayers: number[] = [];
  for (const action of actions) {
    const anchor = action.hidden ? action.parentElement : action;
    if (!anchor?.getClientRects().length) continue;
    const layers: number[] = [];
    for (let node: HTMLElement | null = anchor; node; node = node.parentElement) {
      const zIndex = Number.parseInt(getComputedStyle(node).zIndex, 10);
      if (Number.isFinite(zIndex)) layers.unshift(zIndex);
    }
    // Compare outer layers first, then inner layers. Later DOM order wins ties.
    let order = 0;
    for (let index = 0; index < Math.max(layers.length, topLayers.length); index += 1) {
      order = (layers[index] ?? 0) - (topLayers[index] ?? 0);
      if (order !== 0) break;
    }
    if (!top || order >= 0) {
      top = action;
      topLayers = layers;
    }
  }
  if (!top) return false;
  top.click();
  // A disabled close control still consumes Back while its operation runs.
  return true;
}
