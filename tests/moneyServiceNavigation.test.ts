import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  features: {} as Record<string, boolean>,
  section: "CUSTOMERS",
  api: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => initial === "CUSTOMERS"
      ? [state.section, (next: string) => { state.section = next; }]
      : actual.useState(initial),
  };
});
vi.mock("@/components/AppShell", () => ({
  useAuth: () => ({
    hasPerm: (perm: string) => state.permissions.includes(perm),
    featureEnabled: (feature: string) => Boolean(state.features[feature]),
  }),
  useCurrency: () => "THB",
}));
vi.mock("@/lib/client", () => ({ api: state.api }));
vi.mock("@/lib/useNewModal", () => ({ useNewModal: () => [false, vi.fn()] }));
vi.mock("../src/app/(app)/withdraw/page", () => ({
  default: () => createElement("div", { "data-section": "withdraw" }, "Withdrawal records"),
}));
vi.mock("@/components/ui", () => {
  const passthrough = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Button: ({ children, variant: _variant, ...props }: { children?: ReactNode; variant?: string }) => createElement("button", props, children),
    Card: passthrough,
    Input: passthrough,
    Select: passthrough,
    Modal: passthrough,
    Spinner: () => createElement("div", { "data-section": "customers" }, "Customer service loading"),
    Table: passthrough,
    Empty: passthrough,
    cn: (...parts: string[]) => parts.join(" "),
    useToast: () => ({ push: vi.fn() }),
  };
});

import MoneyServicePage from "../src/app/(app)/money-service/page";

function render(permissions: string[], features: Record<string, boolean>, section = "CUSTOMERS") {
  state.permissions = permissions;
  state.features = features;
  state.section = section;
  return renderToStaticMarkup(createElement(MoneyServicePage));
}

beforeEach(() => state.api.mockClear());

describe("Money Service section access", () => {
  it("offers both operations together without making withdrawal a separate route link", () => {
    const html = render(["wallet.transfer", "wallet.withdraw"], { transfers: true, withdraw: true });
    // Distinct names: customers' KBZPay/Wave cash-out is not the owner taking money out.
    expect(html).toContain("Customer transfer &amp; cash-out");
    expect(html).toContain("Owner withdrawal");
    expect(html).toContain('data-section="customers"');
    expect(html).not.toContain('href="/withdraw"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
  });

  it("renders the existing withdrawal component when the withdrawal section is selected", () => {
    const html = render(["wallet.transfer", "wallet.withdraw"], { transfers: true, withdraw: true }, "WITHDRAW");
    expect(html).toContain('data-section="withdraw"');
    expect(html).not.toContain('data-section="customers"');
  });

  it("lets withdrawal-only staff use the shared page even with transfers disabled", () => {
    const html = render(["wallet.withdraw"], { transfers: false, withdraw: true });
    expect(html).toContain('data-section="withdraw"');
    expect(html).not.toContain('data-section="customers"');
    expect(state.api).not.toHaveBeenCalled();
  });

  it("does not expose owner withdrawal to transfer-only staff", () => {
    const html = render(["wallet.transfer"], { transfers: true, withdraw: true });
    expect(html).toContain('data-section="customers"');
    expect(html).not.toContain("Owner withdrawal");
    expect(html).not.toContain('data-section="withdraw"');
  });

  it("falls back safely when a selected section's module is turned off", () => {
    const html = render(["wallet.transfer", "wallet.withdraw"], { transfers: true, withdraw: false }, "WITHDRAW");
    expect(html).toContain('data-section="customers"');
    expect(html).not.toContain("Owner withdrawal");
  });

  it.each([
    [[], { transfers: true, withdraw: true }],
    [["wallet.transfer"], { transfers: false, withdraw: true }],
    [["wallet.withdraw"], { transfers: true, withdraw: false }],
    [["wallet.transfer", "wallet.withdraw"], { transfers: false, withdraw: false }],
  ] as [string[], Record<string, boolean>][])('renders neither service without a matching permission/module pair (%j, %j)', (permissions, features) => {
    expect(render(permissions, features)).toBe("");
    expect(state.api).not.toHaveBeenCalled();
  });
});
