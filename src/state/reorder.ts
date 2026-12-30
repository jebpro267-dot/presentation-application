export function moveItemById<T extends { id: string }>(
  list: T[],
  sourceId: string,
  targetId: string,
): T[] {
  if (!sourceId || !targetId || sourceId === targetId) return list;
  const from = list.findIndex((item) => item.id === sourceId);
  const to = list.findIndex((item) => item.id === targetId);
  if (from < 0 || to < 0) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
