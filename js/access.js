// POSIX-style permission checks against the virtual FS nodes.
// action: "r" | "w" | "x"
export function canAccess(node, action, { user, groups = [], isRoot = false } = {}) {
  if (!node) return false;
  if (isRoot) return true;
  if (!action) return false;

  const shift = node.owner === user ? 6 : groups.includes(node.group) ? 3 : 0;
  const need = action === "r" ? 4 : action === "w" ? 2 : 1;
  return ((node.mode >> shift) & need) === need;
}
