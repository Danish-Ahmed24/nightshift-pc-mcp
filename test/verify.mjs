import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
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
    delete env.NIGHTSHIFT_DRY_RUN;
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(projectRoot, "src", "index.js")],
    cwd: projectRoot,
    env,
  });

  const client = new Client({
    name: "nightshift-pc-mcp-verifier",
    version: "1.1.0",
  });

  await client.connect(transport);
  return { client, transport };
}

async function main() {
  const tempReportPath = path.join(os.tmpdir(), `nightshift-test-${Date.now()}.md`);

  // 1. Dry-run verification for all 10 MCP tools
  const dryRun = await createConnectedClient({ NIGHTSHIFT_DRY_RUN: "1" });
  try {
    const listed = await dryRun.client.listTools();
    const toolNames = listed.tools.map((tool) => tool.name);

    const expectedTools = [
      "shutdown_pc",
      "restart_pc",
      "cancel_shutdown",
      "sleep_pc",
      "lock_workstation",
      "keep_awake",
      "pre_flight_check",
      "write_shift_report",
      "ring_alarm",
      "stop_alarm",
    ];
    for (const expected of expectedTools) {
      assert(
        toolNames.includes(expected),
        `Expected ${expected} in tools, got: ${toolNames.join(", ")}`
      );
    }

    // shutdown_pc (default 20s)
    const defaultShutdown = await dryRun.client.callTool({
      name: "shutdown_pc",
      arguments: {},
    });
    assert(!defaultShutdown.isError, "Default shutdown_pc should not error");
    assert(
      getText(defaultShutdown).includes(
        '["/s","/t","20","/f","/c","Scheduled by Nightshift PC MCP"]'
      ),
      `Unexpected default shutdown args: ${getText(defaultShutdown)}`
    );

    // shutdown_pc (custom args)
    const customShutdown = await dryRun.client.callTool({
      name: "shutdown_pc",
      arguments: {
        delaySeconds: 45,
        force: false,
        reason: "Overnight hackathon build complete",
      },
    });
    assert(!customShutdown.isError, "Custom shutdown_pc should not error");
    assert(
      getText(customShutdown).includes(
        '["/s","/t","45","/c","Overnight hackathon build complete"]'
      ),
      `Unexpected custom shutdown args: ${getText(customShutdown)}`
    );

    // restart_pc
    const restart = await dryRun.client.callTool({
      name: "restart_pc",
      arguments: { delaySeconds: 30, reason: "Apply driver updates" },
    });
    assert(!restart.isError, "restart_pc should not error");
    assert(
      getText(restart).includes('["/r","/t","30","/f","/c","Apply driver updates"]'),
      `Unexpected restart args: ${getText(restart)}`
    );

    // cancel_shutdown
    const dryCancel = await dryRun.client.callTool({
      name: "cancel_shutdown",
      arguments: {},
    });
    assert(!dryCancel.isError, "Dry-run cancel_shutdown should not error");
    assert(
      getText(dryCancel).includes('["/a"]'),
      `Unexpected cancel output: ${getText(dryCancel)}`
    );

    // sleep_pc (sleep & hibernate)
    const sleepRes = await dryRun.client.callTool({
      name: "sleep_pc",
      arguments: {},
    });
    assert(!sleepRes.isError, "sleep_pc should not error");
    assert(
      getText(sleepRes).includes('["powrprof.dll,SetSuspendState","0,1,0"]'),
      `Unexpected sleep args: ${getText(sleepRes)}`
    );

    const hibernateRes = await dryRun.client.callTool({
      name: "sleep_pc",
      arguments: { hibernate: true },
    });
    assert(!hibernateRes.isError, "sleep_pc(hibernate=true) should not error");
    assert(
      getText(hibernateRes).includes('["/h"]'),
      `Unexpected hibernate args: ${getText(hibernateRes)}`
    );

    // lock_workstation
    const lockRes = await dryRun.client.callTool({
      name: "lock_workstation",
      arguments: {},
    });
    assert(!lockRes.isError, "lock_workstation should not error");
    assert(
      getText(lockRes).includes('["user32.dll,LockWorkStation"]'),
      `Unexpected lock args: ${getText(lockRes)}`
    );

    // keep_awake (enable & disable)
    const awakeOn = await dryRun.client.callTool({
      name: "keep_awake",
      arguments: { enabled: true, keepDisplayOn: true },
    });
    assert(!awakeOn.isError, "keep_awake(true) should not error");
    assert(
      getText(awakeOn).includes("[DRY RUN] Keep-Awake guard enabled"),
      `Unexpected keep_awake(true) output: ${getText(awakeOn)}`
    );

    const awakeOff = await dryRun.client.callTool({
      name: "keep_awake",
      arguments: { enabled: false },
    });
    assert(!awakeOff.isError, "keep_awake(false) should not error");
    assert(
      getText(awakeOff).includes("[DRY RUN] Keep-Awake guard disabled"),
      `Unexpected keep_awake(false) output: ${getText(awakeOff)}`
    );

    // pre_flight_check
    const preFlight = await dryRun.client.callTool({
      name: "pre_flight_check",
      arguments: { repoPath: projectRoot, watchProcesses: [] },
    });
    assert(!preFlight.isError, "pre_flight_check should not error");
    const preFlightJson = JSON.parse(getText(preFlight));
    assert.equal(preFlightJson.git.isGitRepo, true, "Should detect git repo");
    assert.equal(typeof preFlightJson.safeToShutdown, "boolean");

    // write_shift_report (file + dry-run webhook)
    const reportRes = await dryRun.client.callTool({
      name: "write_shift_report",
      arguments: {
        title: "Hackathon Nightshift Test",
        summary: "Built MVP backend and ran integration tests.",
        completedTasks: ["Scaffolded API", "Verified tests"],
        warnings: ["Check staging env vars"],
        powerAction: "sleep",
        outputPath: tempReportPath,
        webhookUrl: "https://discord.com/api/webhooks/123/abc",
      },
    });
    assert(!reportRes.isError, "write_shift_report should not error");
    const reportJson = JSON.parse(getText(reportRes));
    assert.equal(reportJson.webhookResult.dryRun, true);
    const written = await fs.readFile(tempReportPath, "utf8");
    assert(written.includes("# Hackathon Nightshift Test"));
    assert(written.includes("- [x] Scaffolded API"));

    // ring_alarm & stop_alarm
    const alarmStart = await dryRun.client.callTool({
      name: "ring_alarm",
      arguments: {
        title: "Build Finished!",
        message: "Come back to your PC.",
        tone: "urgent",
        maxDurationSeconds: 120,
      },
    });
    assert(!alarmStart.isError, "ring_alarm should not error");
    assert(
      getText(alarmStart).includes("[DRY RUN] Completion alarm started") &&
        getText(alarmStart).includes("tone=urgent") &&
        getText(alarmStart).includes("auto-stop after 120s"),
      `Unexpected ring_alarm output: ${getText(alarmStart)}`
    );

    const alarmStop = await dryRun.client.callTool({
      name: "stop_alarm",
      arguments: {},
    });
    assert(!alarmStop.isError, "stop_alarm should not error");
    assert(
      getText(alarmStop).includes("[DRY RUN] Completion alarm stopped."),
      `Unexpected stop_alarm output: ${getText(alarmStop)}`
    );
  } finally {
    await dryRun.client.close();
    await fs.rm(tempReportPath, { force: true });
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
    "PASS: All 10 Nightshift PC MCP tool tests (dry-run power, keep_awake, pre_flight_check, write_shift_report, ring_alarm/stop_alarm, and live shutdown.exe /a) passed."
  );
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
