import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { derivePresenceStatus, fetchCirclePresence, type CirclePresenceStatus, type PresenceRow } from '@/lib/presence';
import { readLocalFocusState, type LocalFocusState } from '@/lib/localSession';
import { resolveAvatarCharacter } from '@/lib/character';
import { setImmersiveStage } from '@/lib/systemBars';
import { setImmersiveUiActive } from '@/lib/immersiveUi';
import TableScene3D, { type SeatOccupant } from '@/components/circle-table/TableScene3D';
import {
  DEFAULT_TABLE_TRANSFORM,
  replicateChairs,
  type ObjectTransform,
} from '@/components/circle-table/transformConfig';
import {
  fallbackSeatIds,
  fetchTableSeats,
  seatedFriendsFor,
  type CircleFriend,
} from '@/lib/tableSeats';
import { ArrowLeft } from 'lucide-react';

/** Friend-status poll cadence while this screen is open in the foreground. */
const POLL_MS = 6000;
/** Own seat reads local session state directly — cheap local re-check cadence. */
const OWN_STATE_POLL_MS = 1000;

const OWN_STATUS_BY_STATE: Record<LocalFocusState, CirclePresenceStatus> = {
  idle: 'online-idle',
  focusing: 'focusing',
  paused: 'paused',
};

/** Poll-unchanged guards. A presence poll returns a brand-new object every
 *  tick; keeping the previous one when the values are identical stops the
 *  whole rotated stage (and its 3D scene) from re-rendering for nothing. */
function sameStatuses(
  a: Record<string, CirclePresenceStatus>,
  b: Record<string, CirclePresenceStatus>,
): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const k of aKeys) if (a[k] !== b[k]) return false;
  return true;
}

/** Only the fields the seats actually render decide identity (id, name,
 *  character) — exactly what TableScene3D consumes. */
function sameFriends(a: CircleFriend[] | null, b: CircleFriend[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id) return false;
    if (a[i].display_name !== b[i].display_name) return false;
    if (a[i].avatar_character !== b[i].avatar_character) return false;
  }
  return true;
}

/** Tuned reference for the sitting-character chairs (final hardcoded values). */
const CHARACTER_REFERENCE: ObjectTransform = {
  scale: 0.74,
  positionX: 1.15,
  positionY: 0.5,
  positionZ: 0.94,
  rotationX: 0,
  rotationY: -1.82,
  rotationZ: 0,
};

/** Final hand-tuned girl transform (captured live from the tuner). */
const GIRL_REFERENCE: ObjectTransform = {
  scale: 70,
  positionX: 1.15,
  positionY: 0.49,
  positionZ: 0.94,
  rotationX: 0,
  rotationY: -1.82,
  rotationZ: 0,
};

/** Tuned reference for the empty OBJ chairs (kept hidden, still mounted). */
const CHAIR_REFERENCE: ObjectTransform = {
  scale: 0.74,
  positionX: 1.18,
  positionY: 0.84,
  positionZ: 0.95,
  rotationX: 0,
  rotationY: -1.82,
  rotationZ: 0,
};

const TABLE_CENTER = {
  x: DEFAULT_TABLE_TRANSFORM.positionX,
  z: DEFAULT_TABLE_TRANSFORM.positionZ,
};

/** Six character chairs, six empty chairs, six girl chairs — 60° apart. */
const CHARACTER_CHAIRS = replicateChairs(CHARACTER_REFERENCE, TABLE_CENTER);
const CHAIR_SEATS = replicateChairs(CHAIR_REFERENCE, TABLE_CENTER);
const GIRL_CHAIRS = replicateChairs(GIRL_REFERENCE, TABLE_CENTER);

/**
 * Transform per seat for each character. The scene picks the array that matches
 * the occupant's own saved choice, so a friend's character is never inferred
 * from the viewer's preference or from the seat position.
 */
const SEAT_BOYS = CHARACTER_CHAIRS;
const SEAT_GIRLS = GIRL_CHAIRS;

/** Final hand-tuned books, one per seat (values captured from the live tuner). */
const BOOK_TRANSFORMS: ObjectTransform[] = [
  {
    scale: 0.5,
    positionX: 0.85,
    positionY: 1.09,
    positionZ: 0.8201923788646686,
    rotationX: 1.55,
    rotationY: -3.14,
    rotationZ: -1.81,
  },
  {
    scale: 0.5,
    positionX: 0.53,
    positionY: 1.09,
    positionZ: -0.01980762113533141,
    rotationX: 1.52,
    rotationY: -3.13,
    rotationZ: -0.81,
  },
  {
    scale: 0.5,
    positionX: -0.34999999999999987,
    positionY: 1.09,
    positionZ: -0.17999999999999994,
    rotationX: 1.58,
    rotationY: -3.14,
    rotationZ: 0.31,
  },
  {
    scale: 0.5,
    positionX: -0.9274613391789284,
    positionY: 1.09,
    positionZ: 0.49980762113533117,
    rotationX: 1.55,
    rotationY: -3.14,
    rotationZ: 1.14,
  },
  {
    scale: 0.5,
    positionX: -0.6,
    positionY: 1.09,
    positionZ: 1.38,
    rotationX: 1.55,
    rotationY: -3.14,
    rotationZ: 2.31,
  },
  {
    scale: 0.5,
    positionX: 0.25,
    positionY: 1.09,
    positionZ: 1.5,
    rotationX: 1.55,
    rotationY: -3.14,
    rotationZ: -2.86,
  },
];

/** Final hand-tuned plant on the table (values captured from the live tuner). */
const PLANT_TRANSFORM: ObjectTransform = {
  scale: 0.99,
  positionX: -0.02,
  positionY: 1.15,
  positionZ: 0.65,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
};

/** Stable array identity: a fresh `[PLANT_TRANSFORM]` literal per render
 *  defeats every memo inside the 3D scene. */
const PLANT_TRANSFORMS: ObjectTransform[] = [PLANT_TRANSFORM];

/** Reference pen holder (slot 1); slots 2-6 replicate it 60 degrees apart. */
const PEN_HOLDER_REFERENCE: ObjectTransform = {
  scale: 0.9,
  positionX: 0.67,
  positionY: 1.09,
  positionZ: 0.96,
  rotationX: 0,
  rotationY: 0,
  rotationZ: 0,
};

/** Final hand-tuned pen holders, one per seat (replicas + slot 5 overridden). */
const PEN_HOLDER_TRANSFORMS: ObjectTransform[] = (() => {
  const seats = replicateChairs(PEN_HOLDER_REFERENCE, TABLE_CENTER);
  seats[4] = {
    scale: 0.9,
    positionX: -0.67,
    positionY: 1.08,
    positionZ: 1.17,
    rotationX: 0,
    rotationY: 4.19,
    rotationZ: 0,
  };
  return seats;
})();

/** Final hand-tuned open books, one per seat (Book 5 overridden by hand). */
const OPEN_BOOK_TRANSFORMS: ObjectTransform[] = (() => {
  const seats = replicateChairs(
    { scale: 1.12, positionX: 0.25, positionY: 1.07, positionZ: 1.54, rotationX: -0.03, rotationY: -2.81, rotationZ: 0.03 },
    TABLE_CENTER,
  );
  // The tuned reference lands in slot 6; shift the rest up.
  const ordered = [...seats.slice(1), seats[0]];
  ordered[4] = {
    scale: 1.12,
    positionX: -0.69,
    positionY: 1.07,
    positionZ: 1.36,
    rotationX: -0.03,
    rotationY: 2.43,
    rotationZ: 0.03,
  };
  return ordered;
})();

interface StudyTableScreenProps {
  onBack: () => void;
  /** Top-left back affordance. 'Circle' pill by default; 'Go back' text when returning to a live timer. */
  backLabel?: string;
}

async function fetchCircleFriends(userId: string): Promise<CircleFriend[]> {
  const { data: friendships, error } = await supabase
    .from('friendships')
    .select('user_id, friend_id, status')
    .eq('status', 'accepted')
    .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
  if (error) throw error;

  const ids = Array.from(
    new Set((friendships || []).map((f) => (f.user_id === userId ? f.friend_id : f.user_id)))
  );
  if (ids.length === 0) return [];

  const { data: profiles, error: pErr } = await supabase
    .from('profiles')
    .select('id, display_name, avatar_character')
    .in('id', ids);
  if (pErr) {
    // Migration not applied yet: still show real friends with the default
    // character instead of emptying the whole circle.
    const { data: fallback, error: fErr } = await supabase
      .from('profiles')
      .select('id, display_name')
      .in('id', ids);
    if (fErr) throw fErr;
    return ((fallback || []) as CircleFriend[]).sort((a, b) => a.id.localeCompare(b.id));
  }
  // Deterministic order keeps friends in stable seats across polls/reloads.
  return ((profiles || []) as CircleFriend[]).sort((a, b) => a.id.localeCompare(b.id));
}

export default function StudyTableScreen({ onBack, backLabel = 'Circle' }: StudyTableScreenProps) {
  const { profile, session } = useAuth();
  const userId = session?.user.id;
  const [friends, setFriends] = useState<CircleFriend[] | null>(null);
  // Study-table choice: null = never chosen (fallback order).
  const [seatIds, setSeatIds] = useState<string[] | null>(null);
  const [statuses, setStatuses] = useState<Record<string, CirclePresenceStatus>>({});
  const [ownState, setOwnState] = useState<LocalFocusState>(() => readLocalFocusState(userId));
  const openBookTransforms = OPEN_BOOK_TRANSFORMS;

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    fetchCircleFriends(session.user.id)
      .then((list) => {
        if (!cancelled) setFriends(list);
      })
      .catch((e) => {
        console.error('Circle friends load error:', e);
        if (!cancelled) setFriends([]);
      });
    // The table's own selection; a missing row/failed read keeps the
    // fallback order, so the table never waits on it.
    fetchTableSeats(session.user.id)
      .then((selection) => {
        if (!cancelled && selection) setSeatIds(selection.friendIds);
      })
      .catch(() => {
        /* keep fallback */
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const friendIdsKey = useMemo(() => (friends || []).map((f) => f.id).join(','), [friends]);

  // Pull-based presence: poll every few seconds while foregrounded; skip ticks
  // entirely while hidden and refresh immediately on returning visible.
  useEffect(() => {
    if (!friendIdsKey) return;
    const ids = friendIdsKey.split(',');
    let cancelled = false;
    let requested = 0;
    let applied = 0;
    let lastRows: PresenceRow[] = [];
    const updateStatuses = () => {
      const current = Object.fromEntries(lastRows.map((row) => [row.user_id, derivePresenceStatus(row)]));
      setStatuses((prev) => sameStatuses(prev, current) ? prev : current);
    };
    const tick = async () => {
      if (document.hidden) return;
      updateStatuses();
      const request = ++requested;
      const [result, latestFriends] = await Promise.all([
        fetchCirclePresence(ids),
        userId
          ? fetchCircleFriends(userId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!cancelled && request > applied) {
        if (result !== null) {
          applied = request;
          lastRows = result;
        }
        updateStatuses();
        // Refresh profiles too: a friend may change character while this table
        // is open, and everyone should see the new avatar on the next poll.
        if (latestFriends) {
          setFriends((prev) => (sameFriends(prev, latestFriends) ? prev : latestFriends));
        }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [friendIdsKey, userId]);

  // Own seat mirrors the local session state driving the flip-clock — never polled.
  useEffect(() => {
    const read = () => setOwnState(readLocalFocusState(userId));
    const timer = setInterval(read, OWN_STATE_POLL_MS);
    const onVisibility = () => {
      if (!document.hidden) read();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId]);

  // Stable identity: the 3D scene's memos key off these objects, so a fresh
  // literal on every polling render used to re-render the whole scene graph.
  const self = useMemo<SeatOccupant>(
    () => ({
      id: 'self',
      name: profile?.display_name || 'You',
      status: OWN_STATUS_BY_STATE[ownState],
      avatarCharacter: resolveAvatarCharacter(profile?.avatar_character),
    }),
    [profile?.display_name, profile?.avatar_character, ownState],
  );

  // Immersive table: hide the phone's own system bars while the landscape
  // table shows, same as timer sessions. Fail-soft outside Fullscreen API.
  useEffect(() => {
    let asked = false;
    try {
      const request = document.documentElement.requestFullscreen?.bind(document.documentElement) as
        | (() => Promise<void> | void)
        | undefined;
      const result = request?.();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
      asked = true;
    } catch {
      /* Fullscreen unavailable — rotation sim still applies. */
    }
    return () => {
      if (!asked) return;
      try {
        if (document.fullscreenElement) {
          const result = document.exitFullscreen?.();
          if (result && typeof result.catch === 'function') result.catch(() => undefined);
        }
      } catch {
        /* no-op */
      }
    };
  }, []);

  // Native only: the table stage is rotated (fake-landscape), so cover the
  // whole physical screen while it is open and restore the bars on exit.
  useEffect(() => {
    setImmersiveStage(true);
    // App-level chrome (the offline banner) stays out of the rotated table.
    setImmersiveUiActive(true);
    return () => {
      setImmersiveStage(false);
      setImmersiveUiActive(false);
    };
  }, []);

  // Seat 0 is always you; the friends on the other seats are the user's pick
  // (stale ids dropped), or the old first-five order until they pick.
  const seatFriendIds = seatIds ?? fallbackSeatIds(friends || []);
  // Same reason: stable array identity while the seats/statuses are unchanged,
  // so a presence poll that returns the same state renders nothing new.
  const seatKey = seatFriendIds.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const seatedFriends = useMemo<SeatOccupant[]>(
    () =>
      seatedFriendsFor(friends || [], seatFriendIds).map((f) => ({
        id: f.id,
        name: f.display_name,
        status: statuses[f.id] ?? 'offline',
        avatarCharacter: resolveAvatarCharacter(f.avatar_character),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [friends, seatKey, statuses],
  );

  const counts = useMemo(() => {
    const all = [self.status, ...seatedFriends.map((f) => f.status)];
    return {
      focusing: all.filter((s) => s === 'focusing').length,
      online: all.filter((s) => s === 'online-idle' || s === 'paused').length,
      away: all.filter((s) => s === 'offline').length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [self.status, friendIdsKey, statuses]);

  return (
    <div className="mob-sim fixed inset-0 z-50 overflow-hidden bg-[#090b0a]">
      <div className="absolute inset-0">
        <TableScene3D
          self={self}
          friends={seatedFriends}
          transform={DEFAULT_TABLE_TRANSFORM}
          chairs={CHAIR_SEATS}
          characterTransforms={SEAT_BOYS}
          girlTransforms={SEAT_GIRLS}
          bookTransforms={BOOK_TRANSFORMS}
          openBookTransforms={openBookTransforms}
          plantTransforms={PLANT_TRANSFORMS}
          penHolderTransforms={PEN_HOLDER_TRANSFORMS}
          chairsVisible
          booksVisible
          charactersVisible
          spin
        />
      </div>

      {/* Chrome floats over the full-bleed scene */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 p-4 sm:p-6">
        {backLabel === 'Go back' ? (
          <button
            onClick={onBack}
            className="pointer-events-auto px-1 py-2 text-xs font-semibold tracking-wide text-stone-500 underline decoration-stone-700 underline-offset-4 transition hover:text-stone-200 hover:decoration-stone-400"
            aria-label="Go back to focus timer"
          >
            ← go back
          </button>
        ) : (
          <button
            onClick={onBack}
            className="icon-button pointer-events-auto flex h-10 items-center gap-2 px-3.5 text-xs font-bold"
            aria-label="Back to Circle"
          >
            <ArrowLeft className="h-4 w-4" />
            Circle
          </button>
        )}

        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/[.07] bg-black/30 px-4 py-2 text-[11px] font-bold tracking-wide text-stone-400 backdrop-blur-xl">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime-300 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-lime-300" />
          </span>
          <span className="text-lime-300">{counts.focusing}</span> focusing
          <span className="text-stone-700">·</span>
          <span className="text-stone-200">{counts.online}</span> online
          <span className="text-stone-700">·</span>
          <span>{counts.away}</span> away
        </div>
      </div>

    </div>
  );
}
