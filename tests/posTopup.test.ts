import { describe, expect, it } from "vitest";
import { posTopupCards, posTopupGroups } from "@/lib/posTopup";

const billers = [
  { id: "mpt", name: "MPT", type: "TOPUP_CARD", active: true, sellPercent: 2 },
  { id: "atom", name: "Atom", type: "ELOAD", active: true, sellPercent: 1 },
  { id: "off", name: "Ooredoo", type: "TOPUP_CARD", active: false, sellPercent: 0 },
];

describe("top-up cards on the POS sale screen", () => {
  it("lists each face value of a top-up card biller and leaves e-load on the biller page", () => {
    const cards = posTopupCards(billers, [5000, 1000, 1000], {
      mpt: { "1000": 4 },
    });
    expect(cards.map((card) => `${card.billerName} ${card.amount}`)).toEqual(["MPT 1000", "MPT 5000"]);
    expect(cards.find((card) => card.amount === 1000)?.onHand).toBe(4);
    expect(cards.find((card) => card.amount === 5000)?.onHand).toBeNull();
    expect(cards.some((card) => card.billerName === "Atom" || card.billerName === "Ooredoo")).toBe(false);
  });

  it("sells one operator's cards as one top-up sale", () => {
    const groups = posTopupGroups([
      { billerId: "mpt", billerName: "MPT", amount: 1000, quantity: 2, sellPercent: 2 },
      { billerId: "mpt", billerName: "MPT", amount: 5000, quantity: 1, sellPercent: 2 },
      { billerId: "mytel", billerName: "Mytel", amount: 3000, quantity: 1, sellPercent: 0 },
    ]);
    expect(groups).toEqual([
      { billerId: "mpt", billerName: "MPT", face: 7000, commission: 140, cards: { "1000": 2, "5000": 1 } },
      { billerId: "mytel", billerName: "Mytel", face: 3000, commission: 0, cards: { "3000": 1 } },
    ]);
  });
});
