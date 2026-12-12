import { CATEGORY_SEP } from "@/lib/productCsv";

/** Item categories are a short tree: Phone, then New / Second, then a brand
 *  under either of those. Three levels is as deep as the Items screen offers. */

export interface CategoryNode {
  id: string;
  name: string;
  parentId: string | null;
}

export const MAX_CATEGORY_DEPTH = 3;

/** "Phone › Second" for the parent of a brand filed under Second. Null for a root. */
export function ancestorPath(parentId: string | null | undefined, byId: Map<string, CategoryNode>): string | null {
  const names: string[] = [];
  const seen = new Set<string>();
  let id = parentId ?? null;
  while (id && !seen.has(id)) {
    seen.add(id);
    const node = byId.get(id);
    if (!node) break;
    names.push(node.name);
    id = node.parentId;
  }
  return names.length ? names.reverse().join(CATEGORY_SEP) : null;
}

/** "Phone › Second › iPhone", or the category's own name when it is a root. */
export function categoryLabel(id: string, byId: Map<string, CategoryNode>): string {
  const node = byId.get(id);
  if (!node) return "";
  const parent = ancestorPath(node.parentId, byId);
  return parent ? `${parent}${CATEGORY_SEP}${node.name}` : node.name;
}

/** 1 for Phone, 2 for Second, 3 for a brand under Second. */
export function categoryDepth(id: string, byId: Map<string, CategoryNode>): number {
  let depth = 0;
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    depth += 1;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return depth;
}

/** The given categories plus every category under them. */
export function withDescendants(rootIds: Iterable<string>, nodes: { id: string; parentId: string | null }[]): string[] {
  const ids = [...rootIds];
  const have = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of nodes) {
      if (node.parentId && have.has(node.parentId) && !have.has(node.id)) {
        have.add(node.id);
        ids.push(node.id);
        grew = true;
      }
    }
  }
  return ids;
}
