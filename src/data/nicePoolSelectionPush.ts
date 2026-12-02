/**
 * Whether SanPy should write selection into the NicePool child.
 *
 * Main-GUI origins (catalog / sweep / spike / overlay) push. NicePool-originated
 * App updates must not push, so multi-select from Plotly lasso is not collapsed
 * to the primary id SanPy uses for navigation.
 */
export type NicePoolSelectionOrigin = 'main-gui' | 'nicepool'

/** Return true only for main-GUI → NicePool selection sync. */
export function shouldPushSelectionToNicePool(origin: NicePoolSelectionOrigin): boolean {
  return origin === 'main-gui'
}
