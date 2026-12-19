import { inflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import { partnerExportSchema, partnerShopSheets } from "../src/lib/partnerShopExport";
import { buildXlsx } from "../src/lib/xlsx";

function worksheetXml(file: Buffer, sheet: number) {
  let offset = 0;
  while (file.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = file.readUInt32LE(offset + 18);
    const nameLength = file.readUInt16LE(offset + 26);
    const extraLength = file.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const start = nameStart + nameLength + extraLength;
    if (file.toString("utf8", nameStart, nameStart + nameLength) === `xl/worksheets/sheet${sheet}.xml`) {
      return inflateRawSync(file.subarray(start, start + compressedSize)).toString("utf8");
    }
    offset = start + compressedSize;
  }
  throw new Error("Worksheet not found");
}

it("exports a filterable Partner register with Excel dates, numeric money and a matching settlement", () => {
  const data = partnerExportSchema.parse({
    partner: "Partner example", currency: "MMK",
    jobs: [{
      received: "2026-12-10", delivered: "2026-12-14", no: "PR-0098", owner: "နမူနာ",
      model: "iPhone 11", work: "Display လဲ", status: "ပြင်ပြီး", fee: "7600050",
      technician: "Service Tech", paymentStatus: "ရှင်းပြီး", notes: "=1+1", returnOf: "",
      receipt: "PS-0001", settled: "2026-12-17", receivedAmount: "7600050",
    }],
    settlements: [{
      paidAt: "2026-12-17", no: "PS-0001", vouchers: "PR-0098", wallet: "Cash", amount: "7600050",
    }],
  });
  const file = buildXlsx(partnerShopSheets(data));
  const register = worksheetXml(file, 1);
  const settlement = worksheetXml(file, 2);
  expect(register).toContain('<autoFilter ref="A1:Q2"/>');
  expect(register).toContain('<c r="A2" s="5"><v>46366</v></c>');
  expect(register).toContain('<c r="G2" s="3"><v>76000.5</v></c>');
  expect(register).toContain('<c r="P2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>');
  expect(settlement).toContain("PS-0001");
  expect(settlement).toContain('<c r="E2" s="3"><v>76000.5</v></c>');
});
