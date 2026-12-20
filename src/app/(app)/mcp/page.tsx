"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Bot } from "lucide-react";
import { Card, CardTitle } from "@/components/ui";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/components/AppShell";
import { isDeviceShop } from "@/lib/device";

const McpTokensCard = dynamic(() => import("@/components/McpTokensCard").then((m) => m.McpTokensCard));

/** MCP Server: AI agents (Claude, ChatGPT, Cursor, Grok, bots) connect here.
 *  Its own sidebar page under Settings, instead of a card buried in Account. */
export default function McpPage() {
  const { hasPerm } = useAuth();
  const deviceShop = isDeviceShop();
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <PageHeader title={<>MCP Server</>} />
      {deviceShop ? (
        <Card>
          <CardTitle icon={Bot} title="MCP Server" />
          <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300">
            MCP needs the server, so it is not available for a shop kept on this device only.
          </p>
        </Card>
      ) : !hasPerm("settings.manage") ? (
        <Card>
          <CardTitle icon={Bot} title="MCP Server" />
          <p className="mt-2 text-sm text-gray-600 dark:text-zinc-300">
            Only users who can manage settings can create MCP tokens.
          </p>
        </Card>
      ) : (
        <>
          <p className="text-sm text-gray-600 dark:text-zinc-300">
            Connect AI agents to this shop. Create a token here, or add the connector URL in
            Claude / ChatGPT and approve the login.{" "}
            <Link href="/settings#connect" className="font-medium text-brand-600 hover:underline dark:text-brand-300">
              Settings
            </Link>
          </p>
          <McpTokensCard />
        </>
      )}
    </div>
  );
}
