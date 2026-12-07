import type { TourStep } from "@/components/compete/CompeteTour";

/*
 * One-time tour for the Circle (Friends) screen: four steps — adding someone,
 * the study table picker, what the table shows in each situation, and the
 * friend cards. Targets are tagged with `data-tour="<id>"` in FriendsScreen.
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
    title: "Choose who sits with you",
    body: "“Study table n/5” opens the seat picker: tick up to 5 friends and tap Done. You always take the first seat. Until you pick, the table just shows your first five friends. Picks are saved on your account, so they follow you to every device.",
    selectors: ['[data-tour="study-table-pick"]'],
    radius: 12,
  },
  {
    id: "study-table-what",
    title: "What the table shows",
    body: "Sitting is only a view — nobody is notified and nothing changes for your friends. Your own seat shows Focusing while a session runs, Paused if you paused, otherwise Online. A chosen friend's chair shows their live state: Focusing, Online (opens the app), or Offline when they have not used it for a while. If a chair always shows Offline, change the seats.",
    selectors: ['[data-tour="friend-cards"]'],
    radius: 18,
  },
  {
    id: "friend-cards",
    title: "Friends and their streaks",
    body: "Each card is one friend: today's focus, their streak, and a clock if they are in a session right now. Requests you receive appear just above — accept or reject them there. On the table screen you see the same circle live, in 3D.",
    selectors: ['[data-tour="friend-cards"]'],
    radius: 18,
  },
];
