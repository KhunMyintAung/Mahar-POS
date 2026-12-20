import { NextRequest } from "next/server";
import { botIndex } from "./_handler";

export const dynamic = "force-dynamic";

/** Bot API index + token check. See docs/MCP.md (Bot API). */
export async function GET(req: NextRequest) {
  return botIndex(req);
}
