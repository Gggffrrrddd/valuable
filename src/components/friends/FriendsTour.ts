import type { TourStep } from "@/components/compete/CompeteTour";

/*
 * One-time tour for the Circle (Friends) screen: four steps — adding someone,
 * who the study table seats, how the table looks in each situation, and the
 * friend cards. Targets are tagged with `data-tour="<id>"` in FriendsScreen.
 * Opened automatically once, and again from the "How it works" button.
 */
export const FRIENDS_TOUR_LABEL = "Circle guided tour";

export const FRIENDS_TOUR_STEPS: TourStep[] = [
  {
    id: "friend-code",
    title: "Your friend code",
    body: "Share this 6-character code (or tap copy) so someone can add you. Type a friend's code in the box just below to send a request — once they accept, they join your circle, up to 20 friends.",
    selectors: ['[data-tour="friend-code"]'],
    fallbackSelectors: ['[data-tour="add-friend"]'],
    radius: 18,
  },
  {
    id: "study-table-pick",
    title: "Who sits at your table",
    body: "“Study table n/5” opens the seat picker: tick up to 5 friends and tap Done. You always take the first seat. Until you pick, the table shows your first five friends. Picks are saved on your account, so they follow you to every device. Remove a friend and their seat frees up.",
    selectors: ['[data-tour="study-table-pick"]'],
    radius: 12,
  },
  {
    id: "study-table-how",
    title: "About you and your friends",
    body: "The table shows your circle live — nobody is notified and nothing changes for them. 1) You have a session running: your character sits with the book open. 2) A friend is focusing: they sit with their book open. 3) A session is paused: the character stays, book closed. 4) A friend is online but not studying, or has been away: no character on their chair. Open the table to see it in 3D.",
    selectors: ['[data-tour="open-table"]'],
    radius: 24,
  },
  {
    id: "friend-cards",
    title: "Friends and their streaks",
    body: "Each card is one friend: today's focus, their streak, and a clock if they are in a session right now. Requests you receive appear just above — accept or reject them there. You can keep up to 20 friends.",
    selectors: ['[data-tour="friend-cards"]'],
    radius: 18,
  },
];
