// Entry program for the make.fun boost-x daily bounty.
//
// The house reads POSTS.json from the repository itself and scores the
// posts it names; nothing this program writes is scored. Its job is to
// prove the list is well formed and to hand the house a clean copy:
//   - validate POSTS.json (1-4 post addresses, one X account),
//   - write that list into the output directory,
//   - write a zeroed posts.counts.json placeholder beside it,
//     which the house replaces with its own reading of the counts.
// It runs with no network and the Node standard library only, and it
// must finish with exit code 0 writing the same bytes every run.

import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

interface PostRef {
  // The /i/web/status/<id> address form names no account, so the
  // handle is null there and the one-account check skips it.
  handle: string | null;
  id: string;
  url: string;
}

const HOSTS = new Set(["x.com", "twitter.com"]);

// Read one post address the way the house does:
//   https://x.com/<handle>/status/<id>
//   https://twitter.com/<handle>/status/<id>
// with www. or mobile. before the host, or the /i/web/status/<id>
// form, and any query or fragment read past. Returns null for
// anything else.
function parsePostAddress(raw: unknown): PostRef | null {
  if (typeof raw !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^(www|mobile)\./, "");
  if (!HOSTS.has(host)) return null;

  const parts = parsed.pathname.split("/").filter((part) => part !== "");
  let handle: string | null;
  let id: string;
  if (parts.length === 4 && parts[0] === "i" && parts[1] === "web" && parts[2] === "status") {
    handle = null;
    id = parts[3];
  } else if (parts.length === 3 && parts[1] === "status") {
    handle = parts[0];
    id = parts[2];
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
  } else {
    return null;
  }
  if (!/^\d+$/.test(id)) return null;

  return {
    handle,
    id,
    url: handle === null
      ? `https://x.com/i/web/status/${id}`
      : `https://x.com/${handle}/status/${id}`,
  };
}

// The grader starts this program with the repository mounted read-only
// and the working directory elsewhere, so POSTS.json is found beside
// the program itself (MAKEFUN_BOT_DIR when the house sets it), never
// relative to wherever the process happens to start.
function postsFilePath(): string {
  const botDir = process.env.MAKEFUN_BOT_DIR;
  if (botDir) return join(botDir, "POSTS.json");
  return fileURLToPath(new URL("./POSTS.json", import.meta.url));
}

interface PostList {
  text: string;
  posts: PostRef[];
}

function loadPostList(): PostList {
  const raw = readFileSync(postsFilePath(), "utf8");
  // An editor may save the file with a UTF-8 BOM; JSON.parse refuses
  // it, so drop it before parsing and write the cleaned text out.
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("POSTS.json is not valid JSON");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error('POSTS.json must be an object like {"posts": [...]}');
  }
  const list = (data as { posts?: unknown }).posts;
  if (!Array.isArray(list)) {
    throw new Error('POSTS.json must hold a "posts" array of addresses');
  }
  if (list.length < 1 || list.length > 4) {
    throw new Error(`POSTS.json names ${list.length} posts; it must name 1 to 4`);
  }

  const posts: PostRef[] = [];
  for (const item of list) {
    const ref = parsePostAddress(item);
    if (ref === null) {
      throw new Error(`not an X post address: ${JSON.stringify(item)}`);
    }
    posts.push(ref);
  }

  const handles = new Set(
    posts
      .map((post) => post.handle?.toLowerCase())
      .filter((handle): handle is string => handle !== undefined),
  );
  if (handles.size > 1) {
    throw new Error("every post in POSTS.json must be from one X account");
  }

  return { text, posts };
}

// The house overwrites posts.counts.json with its own reading after
// this program runs. Until then the file holds one zeroed row per
// listed post, in the shape the scorer checks: a
// makefun/x-posts-counts/v1 document of 1 to 4 rows.
function countsPlaceholder(posts: PostRef[]): string {
  const rows = posts.map((post) => ({
    id: post.id,
    url: post.url,
    public: true,
    views: 0,
    likes: 0,
    replies: 0,
    reposts: 0,
    quotes: 0,
  }));
  const document = { format: "makefun/x-posts-counts/v1", posts: rows };
  return JSON.stringify(document, null, 2) + "\n";
}

// Write one output file fresh (never a copy of a read-only source,
// whose mode would travel with it) and pin it world-readable, as the
// house reads the output directory as another user.
function writeOutput(dir: string, name: string, content: string): void {
  const path = join(dir, name);
  writeFileSync(path, content, "utf8");
  chmodSync(path, 0o644);
}

function main(): void {
  const { text, posts } = loadPostList();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

  writeOutput(outDir, "POSTS.json", text);
  writeOutput(outDir, "posts.counts.json", countsPlaceholder(posts));

  console.log(`ok: ${posts.length} post(s) validated, output in ${outDir}`);
}

try {
  main();
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
