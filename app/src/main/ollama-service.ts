import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import type { ServiceStatus } from "../shared/types";

const ollamaUrl = "http://127.0.0.1:11434";
const execFileAsync = promisify(execFile);
const stoppingProcesses = new WeakSet<ChildProcess>();
let ollamaProcess: ChildProcess | undefined;
let startInFlight: Promise<ServiceStatus> | undefined;
let lastFailure: string | undefined;

function isManagedProcess(): boolean {
  return Boolean(
    ollamaProcess &&
    !ollamaProcess.killed &&
    ollamaProcess.exitCode === null &&
    ollamaProcess.pid,
  );
}

async function isHealthy(): Promise<boolean> {
  try {
    const response = await fetch(`${ollamaUrl}/api/tags`, {
      signal: AbortSignal.timeout(1_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    if (await isHealthy()) {
      return true;
    }
    if (ollamaProcess !== child || !isManagedProcess()) {
      return isHealthy();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  return false;
}

async function waitForStop(): Promise<boolean> {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    if (!(await isHealthy())) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return false;
}

function getExecutable(): { command: string; shell: boolean } {
  const candidates = [
    process.env.OLLAMA_EXECUTABLE,
    process.env.ProgramFiles ? join(process.env.ProgramFiles, "Ollama", "ollama.exe") : undefined,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe") : undefined,
  ].filter((candidate): candidate is string => Boolean(candidate));
  const executable = candidates.find((candidate) => existsSync(candidate));

  return executable
    ? { command: executable, shell: false }
    : { command: "ollama", shell: process.platform === "win32" };
}

async function terminateProcess(child: ChildProcess): Promise<void> {
  if (process.platform === "win32") {
    if (!child.pid) {
      return;
    }
    await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      windowsHide: true,
    });
    return;
  }

  if (!child.killed) {
    child.kill();
  }
}

export async function getOllamaStatus(): Promise<ServiceStatus> {
  if (await isHealthy()) {
    return { state: "available", managed: isManagedProcess() };
  }

  if (isManagedProcess()) {
    return { state: "starting", managed: true };
  }

  if (lastFailure) {
    return { state: "unavailable", detail: lastFailure };
  }

  return { state: "stopped" };
}

async function runStartOllama(): Promise<ServiceStatus> {
  if (await isHealthy()) {
    return { state: "available", managed: isManagedProcess() };
  }

  if (isManagedProcess()) {
    return getOllamaStatus();
  }

  lastFailure = undefined;
  const executable = getExecutable();
  const child = spawn(executable.command, ["serve"], {
    shell: executable.shell,
    windowsHide: true,
    stdio: "ignore",
  });
  ollamaProcess = child;

  child.once("error", (error) => {
    if (ollamaProcess === child) {
      lastFailure = `Could not start Ollama: ${error.message}`;
      ollamaProcess = undefined;
    }
  });

  child.once("exit", (code) => {
    if (ollamaProcess === child) {
      if (!stoppingProcesses.has(child) && code !== 0) {
        lastFailure = "Ollama stopped unexpectedly.";
      }
      ollamaProcess = undefined;
    }
  });

  if (await waitForHealth(child)) {
    return { state: "available", managed: isManagedProcess() };
  }

  if (ollamaProcess === child) {
    stoppingProcesses.add(child);
    ollamaProcess = undefined;
    try {
      await terminateProcess(child);
    } catch {
    }
  }

  lastFailure ??= "Ollama did not become available. Install Ollama or set OLLAMA_EXECUTABLE.";
  return { state: "unavailable", detail: lastFailure };
}

export async function startOllama(): Promise<ServiceStatus> {
  if (startInFlight) {
    return startInFlight;
  }

  startInFlight = runStartOllama().finally(() => {
    startInFlight = undefined;
  });
  return startInFlight;
}

export async function stopOllama(): Promise<ServiceStatus> {
  if (!isManagedProcess() || !ollamaProcess) {
    if (await isHealthy()) {
      return {
        state: "available",
        managed: false,
        detail: "Ollama was started outside this app.",
      };
    }

    lastFailure = undefined;
    return { state: "stopped" };
  }

  const child = ollamaProcess;
  stoppingProcesses.add(child);
  ollamaProcess = undefined;
  lastFailure = undefined;
  let stopError: unknown;

  try {
    await terminateProcess(child);
  } catch (error) {
    stopError = error;
  }

  if (await waitForStop()) {
    return { state: "stopped" };
  }

  if (stopError instanceof Error) {
    lastFailure = `Could not stop Ollama: ${stopError.message}`;
  } else {
    lastFailure = "Ollama did not stop.";
  }
  return { state: "unavailable", detail: lastFailure };
}

export function stopManagedOllama(): void {
  if (!isManagedProcess() || !ollamaProcess) {
    return;
  }

  const child = ollamaProcess;
  stoppingProcesses.add(child);
  ollamaProcess = undefined;

  if (process.platform === "win32" && child.pid) {
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
    }
    return;
  }

  child.kill();
}
