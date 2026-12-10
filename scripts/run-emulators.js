// Cross-session wrapper that ensures Java (Temurin JDK 21 / JAVA_HOME) is on PATH
// and loopback addresses bypass any HTTP/HTTPS proxy before invoking `firebase`.
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

function findJavaBinDir() {
  try {
    execFileSync("java", ["-version"], { stdio: "ignore" });
    return null; // already on PATH
  } catch {
    // search JAVA_HOME and common Windows JDK install directories
  }

  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, "bin"));
  }

  const roots = [
    "C:\\Program Files\\Eclipse Adoptium",
    "C:\\Program Files\\Java",
    "C:\\Program Files\\Microsoft"
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidates.push(path.join(root, entry.name, "bin"));
      }
    }
  }

  for (const dir of candidates) {
    const exe = path.join(dir, process.platform === "win32" ? "java.exe" : "java");
    if (fs.existsSync(exe)) return dir;
  }
  return null;
}

const env = { ...process.env };
const javaBin = findJavaBinDir();
if (javaBin) {
  env.PATH = `${javaBin}${path.delimiter}${env.PATH || ""}`;
  if (!env.JAVA_HOME) {
    env.JAVA_HOME = path.dirname(javaBin);
  }
}

const existingNoProxy = env.NO_PROXY || env.no_proxy || "";
const bypassParts = new Set(
  existingNoProxy
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);
bypassParts.add("127.0.0.1");
bypassParts.add("localhost");
const noProxy = Array.from(bypassParts).join(",");
env.NO_PROXY = noProxy;
env.no_proxy = noProxy;

const args = process.argv.slice(2);
const firebaseCmd = process.platform === "win32" ? "firebase.cmd" : "firebase";

let child;
if (process.platform === "win32") {
  const quoteWin = (s) => (/[\s"&|<>^()]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
  const cmdLine = [firebaseCmd, ...args.map(quoteWin)].join(" ");
  child = spawn(cmdLine, { stdio: "inherit", env, shell: true });
} else {
  child = spawn(firebaseCmd, args, { stdio: "inherit", env });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
