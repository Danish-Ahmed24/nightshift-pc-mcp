import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function getText(result) {
  return (result.content ?? [])
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
}

async function createConnectedClient(extraEnv = {}, { stripDryRun = false } = {}) {
  const env = { ...process.env, ...extraEnv };
  if (stripDryRun) {
    delete env.WINDOWS_SHUTDOWN_DRY_RUN;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(projectRoot, "src", "index.js")],
    cwd: projectRoot,
    env,
  });

  const client = new Client({
    name: "windows-shutdown-mcp-verifier",
    version: "1.0.0",
  });

  await client.connect(transport);
  return { client, transport };
}

async function main() {
  // 1. Dry-run verification for tool discovery, default 20s shutdown, custom shutdown, and cancel
  const dryRun = await createConnectedClient({ WINDOWS_SHUTDOWN_DRY_RUN: "1" });
  try {
    const listed = await dryRun.client.listTools();
    const toolNames = listed.tools.map((tool) => tool.name);
    assert(
      toolNames.includes("shutdown_pc"),
      `Expected shutdown_pc in tools, got: ${toolNames.join(", ")}`
    );
    assert(
      toolNames.includes("cancel_shutdown"),
      `Expected cancel_shutdown in tools, got: ${toolNames.join(", ")}`
    );

    const defaultShutdown = await dryRun.client.callTool({
      name: "shutdown_pc",
      arguments: {},
    });
    assert(!defaultShutdown.isError, "Default shutdown_pc should not return an error");
    const defaultText = getText(defaultShutdown);
    assert(
      defaultText.includes(
        '["/s","/t","20","/f","/c","Scheduled shutdown by Antigravity MCP"]'
      ),
      `Unexpected default shutdown args output: ${defaultText}`
    );

    const customShutdown = await dryRun.client.callTool({
      name: "shutdown_pc",
      arguments: {
        delaySeconds: 45,
        force: false,
        reason: "Overnight job complete",
      },
    });
    assert(!customShutdown.isError, "Custom shutdown_pc should not return an error");
    const customText = getText(customShutdown);
    assert(
      customText.includes('["/s","/t","45","/c","Overnight job complete"]'),
      `Unexpected custom shutdown args output: ${customText}`
    );

    const dryCancel = await dryRun.client.callTool({
      name: "cancel_shutdown",
      arguments: {},
    });
    assert(!dryCancel.isError, "Dry-run cancel_shutdown should not return an error");
    const dryCancelText = getText(dryCancel);
    assert(
      dryCancelText.includes('["/a"]'),
      `Unexpected dry-run cancel output: ${dryCancelText}`
    );
  } finally {
    await dryRun.client.close();
  }

  // 2. Live binary verification for cancel_shutdown (safe: shutdown.exe /a only)
  const live = await createConnectedClient({}, { stripDryRun: true });
  try {
    const liveCancel = await live.client.callTool({
      name: "cancel_shutdown",
      arguments: {},
    });
    const liveText = getText(liveCancel);
    assert(
      !liveText.includes("ENOENT"),
      `shutdown.exe executable not found: ${liveText}`
    );

    if (liveCancel.isError) {
      assert(
        /1116|no shutdown|not in progress|unable to abort/i.test(liveText),
        `Unexpected live cancel_shutdown error: ${liveText}`
      );
    }
  } finally {
    await live.client.close();
  }

  console.log(
    "PASS: All dry-run MCP protocol tests (default 20s shutdown, custom args, cancel) and live shutdown.exe /a check passed."
  );
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
