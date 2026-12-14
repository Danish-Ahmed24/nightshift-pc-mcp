import { spawn } from "node:child_process";
import { POWERSHELL_EXE, assertWindows, isDryRun } from "./power.js";

export const DEFAULT_ALARM_TITLE = "Nightshift Task Complete!";
export const DEFAULT_ALARM_MESSAGE =
  "Your AI agent has finished its work. Press Space, Enter, or Esc to stop the alarm.";
export const DEFAULT_ALARM_TONE = "chime";
export const DEFAULT_MAX_DURATION_SECONDS = 300;
export const MAX_ALARM_DURATION_SECONDS = 3600;

const VALID_TONES = new Set(["chime", "urgent", "gentle"]);

// Static PowerShell script (user-provided strings are passed strictly via env vars).
const ALARM_PS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$csharp = @"
using System;
using System.IO;
using System.Text;

public static class NightshiftAlarmAudio
{
    public static byte[] CreateWav(string tone)
    {
        const int sampleRate = 22050;
        double totalSeconds = (tone == "urgent") ? 1.4 : (tone == "gentle" ? 2.4 : 2.0);
        int totalSamples = (int)(sampleRate * totalSeconds);
        short[] pcm = new short[totalSamples];

        double[][] notes;
        if (tone == "urgent")
        {
            notes = new double[][] {
                new double[] { 0.00, 0.18, 880.0, 0.85 },
                new double[] { 0.22, 0.18, 1174.66, 0.90 },
                new double[] { 0.48, 0.18, 880.0, 0.85 },
                new double[] { 0.70, 0.22, 1174.66, 0.90 }
            };
        }
        else if (tone == "gentle")
        {
            notes = new double[][] {
                new double[] { 0.00, 0.55, 523.25, 0.55 },
                new double[] { 0.45, 0.75, 659.25, 0.55 }
            };
        }
        else
        {
            notes = new double[][] {
                new double[] { 0.00, 0.22, 523.25, 0.70 },
                new double[] { 0.18, 0.22, 659.25, 0.75 },
                new double[] { 0.36, 0.24, 783.99, 0.80 },
                new double[] { 0.56, 0.55, 1046.50, 0.85 }
            };
        }

        double[] mix = new double[totalSamples];
        for (int n = 0; n < notes.Length; n++)
        {
            double startSec = notes[n][0];
            double durSec = notes[n][1];
            double freq = notes[n][2];
            double vol = notes[n][3];
            int startIdx = (int)(startSec * sampleRate);
            int count = (int)(durSec * sampleRate);

            for (int i = 0; i < count && (startIdx + i) < totalSamples; i++)
            {
                double localTime = (double)i / sampleRate;
                double progress = (double)i / count;
                double attack = Math.Min(1.0, localTime / 0.012);
                double release = (tone == "urgent")
                    ? Math.Min(1.0, (durSec - localTime) / 0.02)
                    : Math.Exp(-3.2 * progress);
                double env = attack * Math.Max(0.0, release);
                double wave = Math.Sin(2.0 * Math.PI * freq * localTime);
                if (tone != "urgent")
                {
                    wave += 0.22 * Math.Sin(4.0 * Math.PI * freq * localTime);
                }
                mix[startIdx + i] += wave * env * vol;
            }
        }

        for (int i = 0; i < totalSamples; i++)
        {
            double clamped = Math.Max(-1.0, Math.Min(1.0, mix[i]));
            pcm[i] = (short)(clamped * 32767.0);
        }

        int dataSize = totalSamples * 2;
        using (var ms = new MemoryStream(44 + dataSize))
        using (var bw = new BinaryWriter(ms, Encoding.ASCII))
        {
            bw.Write(Encoding.ASCII.GetBytes("RIFF"));
            bw.Write(36 + dataSize);
            bw.Write(Encoding.ASCII.GetBytes("WAVE"));
            bw.Write(Encoding.ASCII.GetBytes("fmt "));
            bw.Write(16);
            bw.Write((short)1);
            bw.Write((short)1);
            bw.Write(sampleRate);
            bw.Write(sampleRate * 2);
            bw.Write((short)2);
            bw.Write((short)16);
            bw.Write(Encoding.ASCII.GetBytes("data"));
            bw.Write(dataSize);
            for (int i = 0; i < totalSamples; i++)
            {
                bw.Write(pcm[i]);
            }
            bw.Flush();
            return ms.ToArray();
        }
    }
}
"@

Add-Type -TypeDefinition $csharp -Language CSharp

$title = if ($env:NIGHTSHIFT_ALARM_TITLE) { $env:NIGHTSHIFT_ALARM_TITLE } else { 'Nightshift Task Complete!' }
$message = if ($env:NIGHTSHIFT_ALARM_MESSAGE) { $env:NIGHTSHIFT_ALARM_MESSAGE } else { 'Your AI agent has finished its work. Press Space, Enter, or Esc to stop.' }
$tone = if ($env:NIGHTSHIFT_ALARM_TONE) { $env:NIGHTSHIFT_ALARM_TONE } else { 'chime' }
$maxSeconds = 0
[void][int]::TryParse($env:NIGHTSHIFT_ALARM_MAX_SECONDS, [ref]$maxSeconds)

$wavBytes = [NightshiftAlarmAudio]::CreateWav($tone)
$stream = New-Object System.IO.MemoryStream(,$wavBytes)
$player = New-Object System.Media.SoundPlayer($stream)

$form = New-Object System.Windows.Forms.Form
$form.Text = "Nightshift Alarm"
$form.Size = New-Object System.Drawing.Size(480, 260)
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$form.TopMost = $true
$form.KeyPreview = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(17, 24, 39)
$form.ForeColor = [System.Drawing.Color]::FromArgb(249, 250, 251)

$titleLabel = New-Object System.Windows.Forms.Label
$titleLabel.Text = $title
$titleLabel.Font = New-Object System.Drawing.Font('Segoe UI', 15, [System.Drawing.FontStyle]::Bold)
$titleLabel.ForeColor = [System.Drawing.Color]::FromArgb(249, 250, 251)
$titleLabel.Location = New-Object System.Drawing.Point(24, 20)
$titleLabel.Size = New-Object System.Drawing.Size(416, 36)
$form.Controls.Add($titleLabel)

$msgLabel = New-Object System.Windows.Forms.Label
$msgLabel.Text = $message
$msgLabel.Font = New-Object System.Drawing.Font('Segoe UI', 10.5)
$msgLabel.ForeColor = [System.Drawing.Color]::FromArgb(209, 213, 219)
$msgLabel.Location = New-Object System.Drawing.Point(24, 62)
$msgLabel.Size = New-Object System.Drawing.Size(416, 56)
$form.Controls.Add($msgLabel)

$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.Text = "Ringing... 00:00"
$statusLabel.Font = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
$statusLabel.ForeColor = [System.Drawing.Color]::FromArgb(250, 204, 21)
$statusLabel.Location = New-Object System.Drawing.Point(24, 124)
$statusLabel.Size = New-Object System.Drawing.Size(416, 24)
$form.Controls.Add($statusLabel)

$stopBtn = New-Object System.Windows.Forms.Button
$stopBtn.Text = "STOP ALARM   (Space / Enter / Esc)"
$stopBtn.Font = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
$stopBtn.BackColor = [System.Drawing.Color]::FromArgb(239, 68, 68)
$stopBtn.ForeColor = [System.Drawing.Color]::White
$stopBtn.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$stopBtn.FlatAppearance.BorderSize = 0
$stopBtn.Location = New-Object System.Drawing.Point(24, 158)
$stopBtn.Size = New-Object System.Drawing.Size(416, 48)
$stopBtn.Add_Click({ $form.Close() })
$form.Controls.Add($stopBtn)

$form.AcceptButton = $stopBtn
$form.CancelButton = $stopBtn

$form.Add_KeyDown({
    param($sender, $e)
    if (
        $e.KeyCode -eq [System.Windows.Forms.Keys]::Space -or
        $e.KeyCode -eq [System.Windows.Forms.Keys]::Enter -or
        $e.KeyCode -eq [System.Windows.Forms.Keys]::Escape
    ) {
        $e.Handled = $true
        $e.SuppressKeyPress = $true
        $form.Close()
    }
})

$startedAt = [DateTime]::UtcNow
$script:pulse = $false
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({
    $elapsed = [int]([DateTime]::UtcNow - $startedAt).TotalSeconds
    $mins = [int][Math]::Floor($elapsed / 60)
    $secs = $elapsed % 60
    $script:pulse = -not $script:pulse
    $dot = if ($script:pulse) { "[*]" } else { "[ ]" }
    $statusLabel.Text = ("{0} Ringing... {1:D2}:{2:D2}" -f $dot, $mins, $secs)
    if ($maxSeconds -gt 0 -and $elapsed -ge $maxSeconds) {
        $form.Close()
    }
})

$form.Add_Shown({
    $form.Activate()
    $stopBtn.Focus()
    $player.PlayLooping()
    $timer.Start()
})

$form.Add_FormClosed({
    $timer.Stop()
    $timer.Dispose()
    try { $player.Stop() } catch {}
    $player.Dispose()
    $stream.Dispose()
})

[void]$form.ShowDialog()
`;

const ENCODED_ALARM_SCRIPT = Buffer.from(ALARM_PS_SCRIPT, "utf16le").toString("base64");

let alarmChild = null;
let alarmState = {
  ringing: false,
  title: null,
  message: null,
  tone: null,
  maxDurationSeconds: null,
  startedAt: null,
};

/**
 * Starts a looping Windows completion alarm with an always-on-top stop popup
 * (dismissible via Spacebar, Enter, Escape, or clicking the Stop button).
 */
export function startFinishAlarm({
  title = DEFAULT_ALARM_TITLE,
  message = DEFAULT_ALARM_MESSAGE,
  tone = DEFAULT_ALARM_TONE,
  maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS,
} = {}) {
  assertWindows();

  const normalizedTone = VALID_TONES.has(tone) ? tone : DEFAULT_ALARM_TONE;
  const cleanedTitle = String(title ?? DEFAULT_ALARM_TITLE).trim().slice(0, 120) || DEFAULT_ALARM_TITLE;
  const cleanedMessage = String(message ?? DEFAULT_ALARM_MESSAGE).trim().slice(0, 300) || DEFAULT_ALARM_MESSAGE;

  // Replace any currently ringing alarm so we don't stack overlapping sounds
  if (alarmChild && !alarmChild.killed) {
    alarmChild.kill();
    alarmChild = null;
  }

  const startedAt = new Date().toISOString();
  alarmState = {
    ringing: true,
    title: cleanedTitle,
    message: cleanedMessage,
    tone: normalizedTone,
    maxDurationSeconds,
    startedAt,
  };

  if (isDryRun()) {
    return {
      dryRun: true,
      ...alarmState,
    };
  }

  alarmChild = spawn(
    POWERSHELL_EXE,
    [
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      ENCODED_ALARM_SCRIPT,
    ],
    {
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        NIGHTSHIFT_ALARM_TITLE: cleanedTitle,
        NIGHTSHIFT_ALARM_MESSAGE: cleanedMessage,
        NIGHTSHIFT_ALARM_TONE: normalizedTone,
        NIGHTSHIFT_ALARM_MAX_SECONDS: String(maxDurationSeconds),
      },
    }
  );

  const pid = alarmChild.pid;

  alarmChild.on("exit", () => {
    alarmChild = null;
    alarmState.ringing = false;
  });

  return {
    dryRun: false,
    pid,
    ...alarmState,
  };
}

/**
 * Stops any currently ringing completion alarm.
 */
export function stopFinishAlarm() {
  assertWindows();

  const wasRinging = alarmState.ringing || Boolean(alarmChild && !alarmChild.killed);
  if (alarmChild && !alarmChild.killed) {
    alarmChild.kill();
  }
  alarmChild = null;
  alarmState = {
    ringing: false,
    title: null,
    message: null,
    tone: null,
    maxDurationSeconds: null,
    startedAt: null,
  };

  return {
    dryRun: isDryRun(),
    stopped: true,
    wasRinging,
  };
}

/**
 * Releases any active alarm process (called on server shutdown).
 */
export function cleanupAlarm() {
  if (alarmChild && !alarmChild.killed) {
    alarmChild.kill();
  }
  alarmChild = null;
  alarmState.ringing = false;
}
