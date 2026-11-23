import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { Fault } from "./security";
let busy = 0;
export async function render(o: Record<string, unknown>): Promise<Buffer> {
  if (busy >= 2) throw new Fault(429, "RENDER_BUSY", "Повторите позже.");
  busy++;
  try {
    return await new Promise((ok, no) => {
      const p = spawn(
        process.env.PYTHON_BIN ?? "python3",
        [resolve("scripts/render.py")],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      const timer = setTimeout(() => {
        p.kill("SIGKILL");
        no(
          new Fault(
            503,
            "RENDER_TIMEOUT",
            "Превышено время формирования файла.",
          ),
        );
      }, 15000);
      p.stdout.on("data", (b: Buffer) => {
        size += b.length;
        if (size > 24 * 1024 * 1024) p.kill("SIGKILL");
        else chunks.push(b);
      });
      p.stderr.resume();
      p.on("error", () => {
        clearTimeout(timer);
        no(
          new Fault(
            503,
            "RENDER_UNAVAILABLE",
            "Не установлен Python/рендерер.",
          ),
        );
      });
      p.on("close", (code) => {
        clearTimeout(timer);
        code === 0 && size <= 24 * 1024 * 1024
          ? ok(Buffer.concat(chunks))
          : no(
              new Fault(503, "RENDER_FAILED", "Не удалось сформировать файл."),
            );
      });
      p.stdin.on("error", () => {});
      p.stdin.end(JSON.stringify(o));
    });
  } finally {
    busy--;
  }
}
