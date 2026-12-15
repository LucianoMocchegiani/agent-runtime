export function reorderConversationIds(
  ids: string[],
  sourceId: string,
  targetId: string,
  position: 'before' | 'after',
): string[] | null {
  const sourceIndex = ids.indexOf(sourceId);
  const targetIndex = ids.indexOf(targetId);
  if (sourceIndex < 0 || targetIndex < 0) return null;
  if (sourceIndex === targetIndex) return ids;
  const reordered = [...ids];
  reordered.splice(sourceIndex, 1);
  const targetIndexAfterRemoval = reordered.indexOf(targetId);
  reordered.splice(targetIndexAfterRemoval + (position === 'after' ? 1 : 0), 0, sourceId);
  return reordered;
}
