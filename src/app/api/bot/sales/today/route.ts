import { NextRequest } from "next/server";
import { botRoute } from "../../_handler";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return botRoute(req, "sales/today");
}
