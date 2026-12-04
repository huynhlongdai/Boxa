// Đoạn mã trên landing: SDK thật (sdk/python, sdk/typescript) và lệnh MCP thật (lib/snippets.ts). Code giữ tiếng Anh.
export const GW_URL = "https://gw.boxs.tech";

export type SnippetId = "python" | "ts" | "mcp";

export const SNIPPETS: Record<SnippetId, { label: string; lang: "py" | "ts" | "sh"; code: string }> = {
  python: {
    label: "Python",
    lang: "py",
    code: `from boxmes import Boxmes

# env: BOXMES_URL=${GW_URL}
#      BOXMES_API_KEY=bx_…
bx = Boxmes()
box = bx.create_box("python", "task", ttl_seconds=1800)

r = bx.exec(box["id"], "python3 -c 'print(42)'")
print(r["stdout_tail"])   # 42
bx.down(box["id"])`,
  },
  ts: {
    label: "TypeScript",
    lang: "ts",
    code: `import { Boxmes } from "@boxmes/sdk";

// env: BOXMES_URL=${GW_URL}
//      BOXMES_API_KEY=bx_…
const bx = new Boxmes();
const box = await bx.createBox({ template: "python", lifecycle: "task", ttl_seconds: 1800 });

const r = await bx.exec(box.id, "python3 -c 'print(42)'");
console.log(r.stdout_tail);   // 42
await bx.down(box.id);`,
  },
  mcp: {
    label: "MCP",
    lang: "sh",
    code: `# Claude Code: remote MCP over HTTP
claude mcp add --transport http boxmes ${GW_URL}/mcp \\
  --header "Authorization: Bearer $BOXMES_API_KEY"

# then ask your agent:
# "Create a python box and run pytest -q"`,
  },
};

const KEYWORDS: Record<"py" | "ts" | "sh", string[]> = {
  py: ["from", "import", "print"],
  ts: ["import", "from", "const", "new", "await"],
  sh: ["claude"],
};

export type Tok = { t: string; k?: "kw" | "str" | "com" };

/** Tô màu tối giản: chú thích, chuỗi, từ khoá. Đủ cho 3 đoạn cố định ở trên. */
export function tokenize(code: string, lang: "py" | "ts" | "sh"): Tok[][] {
  const com = lang === "ts" ? "//" : "#";
  const kw = new Set(KEYWORDS[lang]);
  return code.split("\n").map((line) => {
    const out: Tok[] = [];
    let i = 0;
    let buf = "";
    const flush = () => {
      if (!buf) return;
      for (const part of buf.split(/(\b[A-Za-z_]+\b)/)) {
        if (!part) continue;
        out.push(kw.has(part) ? { t: part, k: "kw" } : { t: part });
      }
      buf = "";
    };
    while (i < line.length) {
      const c = line[i];
      if (line.startsWith(com, i)) {
        flush();
        out.push({ t: line.slice(i), k: "com" });
        return out;
      }
      if (c === '"') {
        const end = line.indexOf('"', i + 1);
        const j = end === -1 ? line.length : end + 1;
        flush();
        out.push({ t: line.slice(i, j), k: "str" });
        i = j;
        continue;
      }
      buf += c;
      i++;
    }
    flush();
    return out;
  });
}
