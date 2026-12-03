import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { deflate } from "node:zlib";
import { promisify } from "node:util";
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_FILES = 20_000;
const LINKABLE_DIRS = ["node_modules", ".venv"];
const EXCLUDED_DIRS = new Set([".git", "node_modules", ".venv", "__pycache__", "dist", "dist-electron", "release"]);
const compress = promisify(deflate);

const isExcludedPath = (relative: string): boolean => relative.split("/").some((part) =>
  EXCLUDED_DIRS.has(part) || /^\.env(?:\.|$)/i.test(part) || /\.(?:pem|key|p12|pfx)$/i.test(part));

type TreeEntry = { oid: string; mode: string };

export type SwarmFileChange = {
  path: string;
  operation: "added" | "modified" | "deleted";
};

export type SwarmMergeResult =
  | { merged: true; mergedTree: string; changedFiles: SwarmFileChange[] }
  | { merged: false; conflicts: string[] };

export class SwarmWorkspaceManager {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly storageDir: string) {}

  private async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(fn);
    this.queues.set(key, current);
    try { return await current; }
    finally { if (this.queues.get(key) === current) this.queues.delete(key); }
  }

  private repoDir(repoRoot: string): string {
    return path.join(this.storageDir, createHash("sha256").update(repoRoot).digest("hex"), "repository.git");
  }

  private git(
    repoRoot: string,
    args: string[],
    options: { input?: Buffer; cwd?: string; useRepoDir?: boolean; allowExit1?: boolean; signal?: AbortSignal } = {},
  ): Promise<{ stdout: Buffer; code: number }> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("GIT_")));
    const useRepoDir = options.useRepoDir ?? true;
    const baseArgs = ["-c", "core.longpaths=true", "-c", "core.hooksPath=", "-c", "core.fsmonitor=false", "-c", "core.autocrlf=false", "-c", "core.quotePath=false"];
    const finalArgs = useRepoDir ? [...baseArgs, "--git-dir", ".", ...args] : [...baseArgs, ...args];
    const cwd = options.cwd ?? (useRepoDir ? this.repoDir(repoRoot) : repoRoot);

    return new Promise((resolve, reject) => {
      const child = spawn("git", finalArgs, {
        cwd,
        windowsHide: true,
        signal: options.signal,
        env: {
          ...env,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
        },
      });
      const chunks: Buffer[] = [];
      let failure: Error | undefined;
      const timer = setTimeout(() => { failure = new Error("swarm_git_timeout"); child.kill(); }, 30_000);
      child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.stderr.resume();
      child.on("error", (err) => { clearTimeout(timer); reject(err); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (failure) return reject(failure);
        const exitCode = code ?? 1;
        if (exitCode === 0 || (options.allowExit1 && exitCode === 1)) {
          resolve({ stdout: Buffer.concat(chunks), code: exitCode });
        } else {
          reject(new Error(`swarm_git_failed:${exitCode}`));
        }
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.input);
    });
  }

  private async ensureRepo(repoRoot: string): Promise<void> {
    const dir = this.repoDir(repoRoot);
    await mkdir(path.dirname(dir), { recursive: true });
    try { await lstat(path.join(dir, "HEAD")); }
    catch {
      await this.git(repoRoot, ["init", "--bare", "--object-format=sha1", "--template=", dir], { useRepoDir: false, cwd: repoRoot });
    }
  }

  private async writeBlob(repoRoot: string, bytes: Buffer): Promise<string> {
    const content = Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]);
    const oid = createHash("sha1").update(content).digest("hex");
    const objectFile = path.join(this.repoDir(repoRoot), "objects", oid.slice(0, 2), oid.slice(2));
    try { await lstat(objectFile); return oid; }
    catch { /* write new object */ }
    await mkdir(path.dirname(objectFile), { recursive: true });
    const tmp = path.join(this.repoDir(repoRoot), "objects", `tmp_${randomUUID()}`);
    await writeFile(tmp, await compress(content), { flag: "wx", mode: 0o600 });
    await rename(tmp, objectFile);
    return oid;
  }

  private async listWorkspaceFiles(dir: string): Promise<string[]> {
    try {
      const { stdout } = await this.git(dir, ["-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { useRepoDir: false, cwd: dir });
      return [...new Set(stdout.toString("utf8").split("\0").filter(Boolean))].sort();
    } catch {
      const files: string[] = [];
      const walk = async (current: string, prefix: string): Promise<void> => {
        const entries = await readdir(current, { withFileTypes: true });
        for (const entry of entries) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (isExcludedPath(rel) || entry.isSymbolicLink()) continue;
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) await walk(full, rel);
          else if (entry.isFile()) files.push(rel);
        }
      };
      await walk(dir, "");
      return files.sort();
    }
  }

  private async captureTreeUnlocked(root: string, targetDir: string): Promise<string> {
    await this.ensureRepo(root);
    const files = await this.listWorkspaceFiles(targetDir);
    if (files.length > MAX_FILES) throw new Error("swarm_file_limit");
    const rows: string[] = [];
    let total = 0;
    for (const rel of files) {
      if (isExcludedPath(rel)) continue;
      const abs = path.join(targetDir, rel);
      let info;
      try { info = await lstat(abs); }
      catch { continue; }
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_FILE_BYTES) continue;
      total += info.size;
      if (total > MAX_TOTAL_BYTES) throw new Error("swarm_size_limit");
      const bytes = await readFile(abs);
      const mode = process.platform !== "win32" && (info.mode & 0o111) ? "100755" : "100644";
      rows.push(`${mode} ${await this.writeBlob(root, bytes)}\t${rel}\0`);
    }
    await this.git(root, ["read-tree", "--empty"]);
    if (rows.length) {
      await this.git(root, ["update-index", "-z", "--index-info"], { input: Buffer.from(rows.join("")) });
    }
    const { stdout } = await this.git(root, ["write-tree"]);
    return stdout.toString("utf8").trim();
  }

  async captureTree(workspaceDir: string, repoRootInput?: string): Promise<string> {
    const root = await realpath(repoRootInput ?? workspaceDir);
    const targetDir = await realpath(workspaceDir);
    return this.serial(root, () => this.captureTreeUnlocked(root, targetDir));
  }

  private async treeEntries(repoRoot: string, tree: string): Promise<Map<string, TreeEntry>> {
    const { stdout } = await this.git(repoRoot, ["ls-tree", "-r", "-z", tree]);
    const rows = stdout.toString("utf8").split("\0").filter(Boolean);
    return new Map(rows.map((row) => {
      const tab = row.indexOf("\t");
      const [mode, , oid] = row.slice(0, tab).split(" ");
      return [row.slice(tab + 1), { mode, oid }];
    }));
  }

  private computeChanges(before: Map<string, TreeEntry>, after: Map<string, TreeEntry>): SwarmFileChange[] {
    return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((file) => {
      const a = before.get(file);
      const b = after.get(file);
      if (a?.oid === b?.oid && a?.mode === b?.mode) return [];
      return [{ path: file, operation: !a ? "added" : !b ? "deleted" : "modified" }];
    });
  }

  async diffTrees(repoRootInput: string, baseTree: string, afterTree: string): Promise<SwarmFileChange[]> {
    const root = await realpath(repoRootInput);
    const [before, after] = await Promise.all([this.treeEntries(root, baseTree), this.treeEntries(root, afterTree)]);
    return this.computeChanges(before, after);
  }

  async fileDiff(repoRootInput: string, baseTree: string, afterTree: string, file: string): Promise<{ path: string; original: string; modified: string }> {
    const root = await realpath(repoRootInput);
    const [beforeMap, afterMap] = await Promise.all([this.treeEntries(root, baseTree), this.treeEntries(root, afterTree)]);
    const readEntry = async (entry?: TreeEntry) => entry ? (await this.git(root, ["cat-file", "blob", entry.oid])).stdout : Buffer.alloc(0);
    const [original, modified] = await Promise.all([readEntry(beforeMap.get(file)), readEntry(afterMap.get(file))]);
    return { path: file, original: original.toString("utf8"), modified: modified.toString("utf8") };
  }

  async createSandbox(repoRootInput: string, baseTree: string, sandboxDir: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const root = await realpath(repoRootInput);
    await this.removeSandbox(sandboxDir);
    await mkdir(sandboxDir, { recursive: true });
    const entries = await this.treeEntries(root, baseTree);
    signal?.throwIfAborted();
    const { stdout: blobs } = await this.git(root, ["cat-file", "--batch"], {
      input: Buffer.from([...entries.values()].map((entry) => entry.oid).join("\n") + "\n"),
      signal,
    });
    let cursor = 0;
    for (const [rel, entry] of entries) {
      signal?.throwIfAborted();
      const headerEnd = blobs.indexOf(10, cursor);
      const [oid, kind, sizeText] = blobs.subarray(cursor, headerEnd).toString("ascii").split(" ");
      const size = Number(sizeText);
      if (headerEnd < 0 || oid !== entry.oid || kind !== "blob" || !Number.isSafeInteger(size) || size < 0 || headerEnd + size + 1 >= blobs.length) {
        throw new Error("swarm_invalid_blob_batch");
      }
      const bytes = blobs.subarray(headerEnd + 1, headerEnd + 1 + size);
      cursor = headerEnd + size + 2;
      const dest = path.join(sandboxDir, ...rel.split("/"));
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, bytes, { signal });
      if (process.platform !== "win32") await chmod(dest, entry.mode === "100755" ? 0o755 : 0o644);
    }
    for (const dep of LINKABLE_DIRS) {
      const source = path.join(root, dep);
      const target = path.join(sandboxDir, dep);
      try {
        if ((await lstat(source)).isDirectory()) {
          await symlink(source, target, process.platform === "win32" ? "junction" : "dir");
        }
      } catch { /* dependency dir does not exist in main workspace */ }
    }
    return sandboxDir;
  }

  async removeSandbox(sandboxDir: string): Promise<void> {
    for (const dep of LINKABLE_DIRS) {
      const target = path.join(sandboxDir, dep);
      try {
        if ((await lstat(target)).isSymbolicLink()) await unlink(target);
      } catch { /* ignore */ }
    }
    await rm(sandboxDir, { recursive: true, force: true });
  }

  private async applyTreeDelta(repoRoot: string, fromTree: string, toTree: string): Promise<SwarmFileChange[]> {
    const [fromMap, toMap] = await Promise.all([this.treeEntries(repoRoot, fromTree), this.treeEntries(repoRoot, toTree)]);
    const changes = this.computeChanges(fromMap, toMap);
    for (const change of changes) {
      const dest = path.join(repoRoot, ...change.path.split("/"));
      if (change.operation === "deleted") {
        await unlink(dest).catch(() => undefined);
      } else {
        const entry = toMap.get(change.path)!;
        const { stdout } = await this.git(repoRoot, ["cat-file", "blob", entry.oid]);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, stdout);
        if (process.platform !== "win32") await chmod(dest, entry.mode === "100755" ? 0o755 : 0o644);
      }
    }
    return changes;
  }

  async mergeToMain(repoRootInput: string, baseTree: string, afterTree: string): Promise<SwarmMergeResult> {
    const root = await realpath(repoRootInput);
    return this.serial(root, async () => {
      const currentMainTree = await this.captureTreeUnlocked(root, root);
      const { stdout, code } = await this.git(
        root,
        ["merge-tree", "--write-tree", "--name-only", `--merge-base=${baseTree}`, currentMainTree, afterTree],
        { allowExit1: true },
      );
      const lines = stdout.toString("utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (code === 1) {
        const conflicts = [...new Set(lines.slice(1).filter((line) => !line.startsWith("CONFLICT ") && !line.startsWith("Auto-merging ")))];
        return { merged: false, conflicts };
      }
      const mergedTree = lines[0];
      const changedFiles = await this.applyTreeDelta(root, currentMainTree, mergedTree);
      return { merged: true, mergedTree, changedFiles };
    });
  }

  async rollbackToTree(repoRootInput: string, targetTree: string): Promise<SwarmFileChange[]> {
    const root = await realpath(repoRootInput);
    return this.serial(root, async () => {
      const currentMainTree = await this.captureTreeUnlocked(root, root);
      return this.applyTreeDelta(root, currentMainTree, targetTree);
    });
  }
}
