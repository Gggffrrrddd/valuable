import { useEffect, useState } from 'react';
import { Texture, TextureLoader } from 'three';
import type { Group } from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Shared, robust asset loading for every 3D model visual.
 *
 * Guarantees:
 * - NEVER throws: every failure (missing file, network error, malformed data)
 *   is captured into the returned `error` state.
 * - Transient blips are retried automatically (3 attempts, 0.8s + 2s backoff)
 *   so a one-time network hiccup shows a brief shimmer, never a fallback.
 * - Results are cached per URL, so the same model/texture used by several
 *   components (e.g. a model + its reflection) is fetched and parsed once.
 * - Failed loads are evicted from the cache so a retry can succeed later.
 */

export interface AssetState<T> {
  asset: T | null;
  isLoading: boolean;
  error: Error | null;
}

type LoaderKind = 'obj' | 'glb' | 'texture';

interface CacheEntry {
  promise: Promise<unknown>;
  label: string;
}

const assetCache = new Map<string, CacheEntry>();

function kindForUrl(url: string): LoaderKind {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.glb') || path.endsWith('.gltf')) return 'glb';
  if (path.endsWith('.obj')) return 'obj';
  return 'texture';
}

async function loadAssetUncached(url: string, kind: LoaderKind): Promise<unknown> {
  if (kind === 'obj') {
    const root = await new OBJLoader().loadAsync(url);
    if (!root.children.length) throw new Error('model contains no renderable geometry');
    return root;
  }
  if (kind === 'glb') {
    const gltf = await new GLTFLoader().loadAsync(url);
    if (!gltf.scene.children.length) throw new Error('model contains no renderable geometry');
    return gltf.scene;
  }
  return new TextureLoader().loadAsync(url);
}

function loadAssetShared(url: string): { promise: Promise<unknown>; label: string } {
  const cached = assetCache.get(url);
  if (cached) return cached;
  const label = describeAsset(url);
  const entry: CacheEntry = {
    label,
    promise: loadAssetUncached(url, kindForUrl(url)).catch((cause) => {
      // Evict the failure so a later retry is not poisoned by this result.
      assetCache.delete(url);
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`Failed to load ${label}: ${url} — ${message}`);
    }),
  };
  assetCache.set(url, entry);
  return entry;
}

function describeAsset(url: string): string {
  const kind = kindForUrl(url);
  if (kind === 'texture') return 'texture';
  return 'model';
}

/**
 * Imperative, promise-based loader (same shared cache as the hooks).
 * Use inside effects when a component needs both a model and derived data
 * (e.g. surface points) in one async flow. Never throws a bare network error:
 * the rejection message always names the asset kind and URL.
 */
export async function loadModel(url: string): Promise<Group> {
  const { promise } = loadAssetShared(url);
  return promise as Promise<Group>;
}

export async function loadTexture(url: string): Promise<Texture> {
  const { promise } = loadAssetShared(url);
  return promise as Promise<Texture>;
}

/** Warm the shared cache ahead of time (e.g. at module scope or on hover). */
export function preloadAssets(...urls: string[]): void {
  for (const url of urls) {
    loadAssetShared(url).promise.catch(() => undefined);
  }
}

/**
 * Live holders per cached URL. A texture clone shares its original's GPU
 * texture, so nothing may free the shared original while any instance that
 * cloned it is still mounted (that is what made re-keyed scenes flicker).
 * The count is kept per URL and only the last holder frees and evicts.
 */
const holders = new Map<string, number>();

function acquireAsset(url: string): void {
  holders.set(url, (holders.get(url) ?? 0) + 1);
}

function releaseAsset(url: string, asset: unknown): void {
  const left = (holders.get(url) ?? 1) - 1;
  if (left > 0) {
    holders.set(url, left);
    return;
  }
  holders.delete(url);
  assetCache.delete(url);
  // Models are deliberately NOT disposed here: their geometry/materials are
  // only reachable from the clones that own them, and freeing them risks
  // blanking an object a caller still holds. Textures (and only the last
  // holder) release the GPU upload so the next mount is a real fetch instead
  // of a resurrection of a disposed texture.
  const target = asset as { isTexture?: boolean; dispose?: () => void };
  if (target?.isTexture) target.dispose?.();
}

/** Total load attempts per asset (initial + retries). */
const MAX_ATTEMPTS = 3;
/** Backoff before the 2nd and 3rd attempts. */
const RETRY_DELAYS = [800, 2000];

function useSharedAsset<T>(url: string | null | undefined): AssetState<T> {
  const [state, setState] = useState<AssetState<T>>({ asset: null, isLoading: !!url, error: null });

  useEffect(() => {
    if (!url) {
      setState({ asset: null, isLoading: false, error: null });
      return;
    }
    acquireAsset(url);
    // The resolved asset this effect is holding, released on cleanup.
    let held: unknown = null;
    let settled = false;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setState({ asset: null, isLoading: true, error: null });
    // Failures evict themselves from the shared cache, so each attempt is a
    // genuinely fresh fetch — a transient blip resolves within the retries
    // and only a persistently failing URL surfaces as `error`.
    const attempt = (n: number) => {
      loadAssetShared(url)
        .promise.then((asset) => {
          if (cancelled) return;
          settled = true;
          held = asset;
          setState({ asset: asset as T, isLoading: false, error: null });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (n < MAX_ATTEMPTS) {
            timer = setTimeout(() => {
              if (!cancelled) attempt(n + 1);
            }, RETRY_DELAYS[n - 1] ?? 2000);
          } else {
            const wrapped = error instanceof Error ? error : new Error(String(error));
            console.error(wrapped.message);
            setState({ asset: null, isLoading: false, error: wrapped });
          }
        });
    };
    attempt(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      // Cancelled before the asset resolved: release through the shared
      // promise so the holder count still balances. A failed load already
      // evicted itself from the cache and never counted as an asset.
      if (held) {
        releaseAsset(url, held);
        return;
      }
      if (settled) {
        // Resolved, then unmounted before the setState landed: no asset kept.
        holders.set(url, Math.max(0, (holders.get(url) ?? 1) - 1));
        if (!holders.get(url)) holders.delete(url);
        return;
      }
      loadAssetShared(url).promise.then(
        (asset) => releaseAsset(url, asset),
        () => {
          holders.set(url, Math.max(0, (holders.get(url) ?? 1) - 1));
          if (!holders.get(url)) holders.delete(url);
        },
      );
    };
  }, [url]);

  return state;
}

/**
 * Load any `.obj` / `.glb` / `.gltf` model by path.
 * Returns `{ model, isLoading, error }`; consuming visuals must handle all
 * three states explicitly (shimmer while loading, graceful fallback on error).
 */
export function useModelLoader(url: string | null | undefined): {
  model: Group | null;
  isLoading: boolean;
  error: Error | null;
} {
  const { asset, isLoading, error } = useSharedAsset<Group>(url);
  return { model: asset, isLoading, error };
}

/** Load a texture image by path with the same error/loading contract. */
export function useTextureLoader(url: string | null | undefined): {
  texture: Texture | null;
  isLoading: boolean;
  error: Error | null;
} {
  const { asset, isLoading, error } = useSharedAsset<Texture>(url);
  return { texture: asset, isLoading, error };
}
