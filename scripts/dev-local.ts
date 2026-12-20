const root = import.meta.dir + "/..";

const procs = [
  Bun.spawn(["bun", "run", "dev"], {
    cwd: `${root}/packages/api`,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, FORCE_COLOR: "1" },
  }),
  Bun.spawn(["bun", "run", "dev"], {
    cwd: `${root}/packages/frontend`,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, FORCE_COLOR: "1" },
  }),
];

console.log("Starting local dev (no AWS required)");
if (process.env.FORTSITE_DEV_AUTH === "1") console.log("  Sign-in:  dev sign-in, no Clerk (offline)");
console.log("  API:      http://localhost:3000");
console.log("  Frontend: http://localhost:5173");
console.log("Press Ctrl+C to stop\n");

function shutdown() {
  for (const proc of procs) proc.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.race(procs.map((proc) => proc.exited));

for (const proc of procs) proc.kill();
process.exit(1);
