import { describe, expect, it } from "vitest";
import { addBillerTxn, type PeriodRow } from "@/services/reportService";
import { channelSales } from "@/lib/billerChannel";
import {
  canSellOnTill, includeBillerInTopupIncome, isPosLinkedTopup, posSaleNote, posTopupCards, posTopupGroups,
  saleHistoryLines, tillCardPosting, topupSaleName,
} from "@/lib/posTopup";

const blank = (): PeriodRow => ({
  period: "2026-12-04", sales: 0n, salesCost: 0n, service: 0n, topup: 0n, topupMargin: 0n, billProfit: 0n, otherIncome: 0n,
  expense: 0n, salary: 0n, shares: 0n, cashIn: 0n, cashOut: 0n, expSales: 0n, expService: 0n, expTopup: 0n, expGeneral: 0n,
  directSales: 0n, directService: 0n, directTopup: 0n, floatBought: 0n, stockBought: 0n, costOfSales: 0n, topupCost: 0n, taxCollected: 0n,
});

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

describe("till top-up cards in Sale History", () => {
  it("lists the card with the other goods and leaves e-load off the sale", () => {
    expect(canSellOnTill("TOPUP_CARD")).toBe(true);
    expect(canSellOnTill("ELOAD")).toBe(false);
    const shown = saleHistoryLines([
      { kind: "goods", name: "Case" },
      { kind: "topup", name: topupSaleName("MPT", 1000) },
      { kind: "eload", name: "Atom" },
    ]);
    expect(shown.map((line) => line.name)).toEqual(["Case", "MPT 1,000"]);
  });

  it("posts the cash once: on the POS sale, not again as top-up income", () => {
    const cash = 5_000_00n;
    const posting = tillCardPosting(cash);
    expect(posting.walletIn).toBe(cash);
    expect(posting.billerWalletIn).toBe(0n);
    expect(posting.salesIncome + posting.topupIncome).toBe(cash);

    const row = blank();
    row.sales += posting.salesIncome;
    const linked = posSaleNote("sale-1");
    expect(isPosLinkedTopup(linked)).toBe(true);
    if (includeBillerInTopupIncome(linked)) addBillerTxn(row, { kind: "SALE", cashAmount: cash, profit: 0n });
    // An e-load sale made on Top-up Billers still counts as top-up income.
    if (includeBillerInTopupIncome(null)) addBillerTxn(row, { kind: "SALE", cashAmount: 3_000_00n, profit: 0n });
    expect(row.sales).toBe(cash);
    expect(row.topup).toBe(3_000_00n);
    expect(row.sales + row.topup).toBe(cash + 3_000_00n);

    expect(channelSales([
      { kind: "SALE", cashAmount: cash, channel: "TOPUP" },
      { kind: "SALE", cashAmount: 3_000_00n, channel: "ELOAD" },
    ])).toEqual({ eload: 3_000_00n, topup: cash, all: cash + 3_000_00n });
  });
});
