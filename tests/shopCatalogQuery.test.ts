import { describe, expect, it } from "vitest";
import { parseShopCatalogQuery, SHOP_PAGE_SIZE } from "../src/lib/onlineShop";

describe("storefront catalogue query", () => {
  it("defaults to the first page of 24", () => {
    expect(parseShopCatalogQuery(new URLSearchParams())).toEqual({
      page: 1, pageSize: SHOP_PAGE_SIZE, category: "", search: "", sort: "default",
    });
  });

  it("clamps a hand-made URL so it cannot pull the whole catalogue", () => {
    const q = parseShopCatalogQuery(new URLSearchParams("page=-3&pageSize=100000&sort=evil"));
    expect(q.page).toBe(1);
    expect(q.pageSize).toBe(48);
    expect(q.sort).toBe("default");
  });

  it("keeps category, search and a known sort", () => {
    const q = parseShopCatalogQuery(new URLSearchParams("page=2&category=LCD&search=oppo%20a52&sort=price-asc"));
    expect(q).toMatchObject({ page: 2, category: "LCD", search: "oppo a52", sort: "price-asc" });
  });
});
