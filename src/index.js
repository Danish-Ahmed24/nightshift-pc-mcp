import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const SHUTDOWN_EXE = path.join(
  process.env.SystemRoot || "C:\\Windows",
  "System32",
  "shutdown.exe"
);

const DEFAULT_DELAY_SECONDS = 20;
const MAX_DELAY_SECONDS = 315360000;
const DEFAULT_REASON = "Scheduled shutdown by Antigravity MCP";

/**
 * Builds validated CLI arguments for Windows shutdown.exe.
 */
function buildShutdownArgs({
  delaySeconds = DEFAULT_DELAY_SECONDS,
  force = true,
  reason = DEFAULT_REASON,
} = {}) {
  const args = ["/s", "/t", String(delaySeconds)];
  if (force) {
    args.push("/f");
  }

  const cleanedReason = String(reason ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 512);

  if (cleanedReason.length > 0) {
    args.push("/c", cleanedReason);
  }

  return args;
}

/**
 * Executes shutdown.exe (or simulates execution when WINDOWS_SHUTDOWN_DRY_RUN=1).
 */
async function runShutdownCommand(args) {
  if (process.platform !== "win32") {
    throw new Error("This MCP server only runs on Windows.");
  }

  if (process.env.WINDOWS_SHUTDOWN_DRY_RUN === "1") {
    return {
      dryRun: true,
      executable: SHUTDOWN_EXE,
      args,
    };
  }

  const { stdout, stderr } = await execFileAsync(SHUTDOWN_EXE, args, {
    windowsHide: true,
  });

  return {
    dryRun: false,
    executable: SHUTDOWN_EXE,
    args,
    stdout,
    stderr,
  };
}

/**
 * Formats child_process execFile errors into a readable MCP tool error message.
 */
function formatExecError(actionLabel, error) {
  const code = error?.code !== undefined ? ` (exit code ${error.code})` : "";
  const details = [error?.stderr, error?.stdout, error?.message]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" | ");

  return `${actionLabel} failed${code}: ${details || "Unknown error"}`;
}

const server = new McpServer({
  name: "windows-shutdown-mcp",
  version: "1.0.0",
});

server.registerTool(
  "shutdown_pc",
  {
    title: "Shut Down Windows PC",
    description:
      "Schedules a Windows PC shutdown after a delay (defaults to 20 seconds). Use cancel_shutdown or 'shutdown /a' to abort before the timer expires.",
    inputSchema: {
      delaySeconds: z
        .number()
        .int()
        .min(0)
        .max(MAX_DELAY_SECONDS)
        .default(DEFAULT_DELAY_SECONDS)
        .describe("Seconds to wait before shutting down (default: 20)."),
      force: z
        .boolean()
        .default(true)
        .describe(
          "Force running applications to close without warning (/f). Default: true."
        ),
      reason: z
        .string()
        .max(512)
        .default(DEFAULT_REASON)
        .describe(
          "Optional shutdown reason shown in the Windows notification (/c)."
        ),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({
    delaySeconds = DEFAULT_DELAY_SECONDS,
    force = true,
    reason = DEFAULT_REASON,
  }) => {
    const args = buildShutdownArgs({ delaySeconds, force, reason });

    try {
      const result = await runShutdownCommand(args);

      if (result.dryRun) {
        return {
          content: [
            {
              type: "text",
              text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: `Windows shutdown scheduled in ${delaySeconds} seconds (force=${force}). Run cancel_shutdown or 'shutdown /a' before the timer expires to abort.`,
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: formatExecError("Scheduling Windows shutdown", error),
          },
        ],
      };
    }
  }
);

server.registerTool(
  "cancel_shutdown",
  {
    title: "Cancel Pending Windows Shutdown",
    description: "Aborts a pending Windows PC shutdown using 'shutdown.exe /a'.",
    inputSchema: {},
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    const args = ["/a"];

    try {
      const result = await runShutdownCommand(args);

      if (result.dryRun) {
        return {
          content: [
            {
              type: "text",
              text: `[DRY RUN] Would execute ${result.executable} with args ${JSON.stringify(result.args)}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: "Pending Windows shutdown has been cancelled.",
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: formatExecError("Cancelling Windows shutdown", error),
          },
        ],
      };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Failed to start windows-shutdown-mcp server:", err);
  process.exit(1);
});
