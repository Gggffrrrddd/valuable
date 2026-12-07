/** Circle size. The database enforces the same number (see the
 *  `*_friend_limit*.sql` migrations) — change both together. */
export const MAX_FRIENDS = 20;
/** Friends who can sit at YOUR study table (seat 0 is always you). */
export const TABLE_SEATS = 5;

export const CIRCLE_FULL_MESSAGE = `Your circle is full (${MAX_FRIENDS} friends). Remove a friend to add a new one.`;
export const OTHER_CIRCLE_FULL_MESSAGE = "This person's circle is full.";
