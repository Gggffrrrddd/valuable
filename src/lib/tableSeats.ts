/*
 * Study-table seating. You always sit at seat 0; up to TABLE_SEATS chosen
 * friends take the rest.
 *
 * The choice lives in `public.table_seats` (one row per user). Without a row,
 * or when the read fails, the table falls back to what it always showed: the
 * first TABLE_SEATS accepted friends in the stable UUID order. Stale ids
 * (removed friends) are filtered here, so no database prune is needed.
 */

import { supabase } from '@/lib/supabase';
import { TABLE_SEATS } from '@/lib/friends';

export interface CircleFriend {
  id: string;
  display_name: string;
  avatar_character?: string | null;
}

export interface TableSeatSelection {
  /** Picked friend ids, in the user's order (stale ids possible). */
  friendIds: string[];
}

/** Reads this user's stored selection; null = never chosen (or unreadable). */
export async function fetchTableSeats(
  userId: string,
): Promise<TableSeatSelection | null> {
  try {
    const { data, error } = await supabase
      .from('table_seats')
      .select('friend_ids')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) return null;
    if (!data) return null;
    const ids = (data as { friend_ids?: unknown }).friend_ids;
    if (!Array.isArray(ids)) return null;
    return {
      friendIds: ids.filter((id): id is string => typeof id === 'string'),
    };
  } catch {
    // Table missing (migration not applied yet) or offline: keep the fallback.
    return null;
  }
}

/** Writes the selection (upsert on the user's own row). Throws on failure so
 *  the caller can roll its optimistic state back. */
export async function saveTableSeats(
  userId: string,
  friendIds: string[],
): Promise<void> {
  const { error } = await supabase.from('table_seats').upsert(
    { user_id: userId, friend_ids: friendIds.slice(0, TABLE_SEATS) },
    { onConflict: 'user_id' },
  );
  if (error) throw error;
}

/** Stable fallback order: the first TABLE_SEATS accepted friends by id. */
export function fallbackSeatIds(friends: CircleFriend[]): string[] {
  return friends.slice(0, TABLE_SEATS).map((f) => f.id);
}

/** Friends actually sitting: the picked ones that are still accepted friends,
 *  in the picked order, at most TABLE_SEATS. No auto-fill. */
export function seatedFriendsFor<T extends CircleFriend>(
  friends: T[],
  pickedIds: string[],
): T[] {
  const byId = new Map(friends.map((f) => [f.id, f]));
  const out: T[] = [];
  for (const id of pickedIds) {
    const f = byId.get(id);
    if (f && !out.includes(f)) out.push(f);
    if (out.length >= TABLE_SEATS) break;
  }
  return out;
}
