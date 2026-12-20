import { NextRequest } from "next/server";
import { botRoute } from "../_handler";

export const dynamic = "force-dynamic";

/** Create a sale (scope: sale). clientRef or Idempotency-Key required. */
export async function POST(req: NextRequest) {
  return botRoute(req, "sale");
}
