import { describe, expect, it } from "vitest";
import { ancestorPath, categoryDepth, categoryLabel, withDescendants, type CategoryNode } from "@/lib/categoryTree";

const nodes: CategoryNode[] = [
  { id: "phone", name: "Phone", parentId: null },
  { id: "new", name: "New", parentId: "phone" },
  { id: "second", name: "Second", parentId: "phone" },
  { id: "iphone", name: "iPhone", parentId: "second" },
  { id: "parts", name: "Spare Parts", parentId: null },
  { id: "lcd", name: "LCD", parentId: "parts" },
];
const byId = new Map(nodes.map((n) => [n.id, n]));

describe("category tree", () => {
  it("names a brand under Phone › Second with the whole path", () => {
    expect(ancestorPath("second", byId)).toBe("Phone › Second");
    expect(categoryLabel("iphone", byId)).toBe("Phone › Second › iPhone");
    expect(categoryLabel("new", byId)).toBe("Phone › New");
    expect(ancestorPath(null, byId)).toBeNull();
  });

  it("lets Second go one level deeper, the same depth New can, and no further", () => {
    expect(categoryDepth("phone", byId)).toBe(1);
    expect(categoryDepth("new", byId)).toBe(2);
    expect(categoryDepth("second", byId)).toBe(2);
    expect(categoryDepth("iphone", byId)).toBe(3);
  });

  it("counts a category together with the categories under it", () => {
    expect(withDescendants(["second"], nodes).sort()).toEqual(["iphone", "second"]);
    expect(withDescendants(["phone"], nodes).sort()).toEqual(["iphone", "new", "phone", "second"]);
    expect(withDescendants(["parts"], nodes).sort()).toEqual(["lcd", "parts"]);
  });
});
