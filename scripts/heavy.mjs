/**
 * Runs one heavy job at a time on this computer, across terminals and sessions:
 *
 *   node scripts/heavy.mjs "npx tsc --noEmit"
 *
 * Waits for its turn, then runs the command and passes on its exit code. The
 * turn of a process that is gone is taken over.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const command = process.argv.slice(2).join(" ");
if (!command) throw new Error('Usage: node scripts/heavy.mjs "<command>"');
const lock = path.join(tmpdir(), "meetingos-heavy.lock");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
let told = "";
for (;;) {
  try {
    mkdirSync(lock);
    writeFileSync(path.join(lock, "owner"), `${process.pid}\n${command}`);
    break;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const [pid, what = ""] = (() => {
      try {
        return readFileSync(path.join(lock, "owner"), "utf8").split("\n");
      } catch {
        return [];
      }
    })();
    if (pid && !alive(Number(pid))) rmSync(lock, { recursive: true, force: true });
    else {
      if (what !== told) console.log(`waiting for: ${(told = what) || "another job"}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
const free = () => rmSync(lock, { recursive: true, force: true });
process.on("exit", free);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
const child = spawn(command, { shell: true, stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));
