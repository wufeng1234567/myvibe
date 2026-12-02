/**
 * 出口红灯安检（check_outbound_security）MCP 工具注册：用于对外分享打包或推送外部 Git 前的安全稽核。
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { checkOutboundRedLight } from "@myvibe/core";
import { z } from "zod";
import { errText, okJson } from "../utils/response.js";

export function registerSecurityTools(server: McpServer, root: string): void {
  server.registerTool(
    "check_outbound_security",
    {
      title: "Check Outbound Red-Light Security",
      description:
        "Run the Outbound Red-Light audit before exporting share bundles or pushing to external Git repositories.",
      inputSchema: {
        includeVaultCompanionNotes: z
          .boolean()
          .optional()
          .default(false)
          .describe("Also scan vault companion notes if they will be included in an outward share")
      }
    },
    async ({ includeVaultCompanionNotes }) => {
      try {
        return okJson(checkOutboundRedLight(root, { includeVaultCompanionNotes }));
      } catch (err) {
        return errText(err);
      }
    }
  );
}
