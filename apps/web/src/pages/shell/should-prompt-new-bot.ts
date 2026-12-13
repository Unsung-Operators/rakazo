/**
 * Whether the empty roster offers to make a first bot. Not while the shell is leaving: a roster
 * with nothing anywhere is on its way to onboarding, and a reopened group chat is on its way to
 * that group.
 */
export function shouldPromptNewBot(
  [loaded, firstBotDue, groupChatOpen]: readonly [boolean, boolean, boolean],
  [bots, groups, archivedBots, archivedGroups]: readonly [number, number, number, number],
  spaces: readonly { hasContent: boolean }[],
): boolean {
  return (
    loaded &&
    bots === 0 &&
    !groupChatOpen &&
    (groups > 0 ||
      archivedBots > 0 ||
      archivedGroups > 0 ||
      spaces.some((space) => space.hasContent) ||
      // Someone who has chatted before, in a new organization: nothing is on its way to them.
      !firstBotDue)
  );
}
