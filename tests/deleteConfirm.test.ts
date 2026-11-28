import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("delete this business", () => {
  it("does not prefill the confirmation field with the business name", () => {
    const src = readFileSync(new URL("../src/app/(app)/settings/page.tsx", import.meta.url), "utf8");
    expect(src).toContain('const [deleteConfirm, setDeleteConfirm] = useState("");');
    expect(src).not.toContain("placeholder={data.business.name}");
    expect(src).not.toContain("value={data.business.name}");
    expect(src).toContain('value={deleteConfirm}');
  });
});
