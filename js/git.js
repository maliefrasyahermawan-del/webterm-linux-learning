// Minimal but functional git implementation on top of the virtual FS.
import { color } from "./ansi.js";

const GREEN = 32;
const RED = 31;
const CYAN = 36;
const YELLOW = 33;
const DIM = 90;
const BOLD = 1;

function c(code, text) {
  return color(code, text);
}

function findRepo(sh) {
  let path = sh.cwd;
  for (let i = 0; i < 64; i++) {
    const res = sh.fs.stat(path + "/.git");
    if (res && res.node.type === "dir" && res.node.__git) {
      return { root: path, gitNode: res.node, state: res.node.__git };
    }
    if (path === "/") break;
    path = sh.fs.parent(path);
  }
  return null;
}

function relPath(root, abs) {
  if (abs === root) return "";
  return abs.startsWith(root + "/") ? abs.slice(root.length + 1) : abs;
}

function walkRepo(sh, root) {
  const out = {};
  const rootNode = sh.fs.get(root);
  if (!rootNode) return out;
  const walk = (node, base) => {
    if (node.type === "dir") {
      for (const [name, child] of node.children) {
        if (name === ".git") continue;
        const rel = base ? `${base}/${name}` : name;
        walk(child, rel);
      }
    } else if (node.type === "file") {
      out[base] = node.content ?? "";
    }
  };
  walk(rootNode, "");
  return out;
}

function headCommit(state) {
  const hash = state.branches[state.current];
  if (!hash) return null;
  return state.commits.find((cm) => cm.hash === hash) || null;
}

function headTree(state) {
  const head = headCommit(state);
  return head ? head.tree : {};
}

function commitByHash(state, hash) {
  return state.commits.find((cm) => cm.hash === hash) || null;
}

function genHash(state) {
  let hash;
  do {
    hash = Math.random().toString(16).slice(2, 9).padEnd(7, "0");
  } while (state.commits.some((cm) => cm.hash === hash));
  return hash;
}

function formatDate(d) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = String(d.getDate()).padStart(2, " ");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${days[d.getDay()]} ${months[d.getMonth()]} ${day} ${hh}:${mm}:00 ${d.getFullYear()} +0000`;
}

function lcsDiff(oldLines, newLines) {
  const n = oldLines.length;
  const m = newLines.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ t: " ", line: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ t: "-", line: oldLines[i] });
      i++;
    } else {
      ops.push({ t: "+", line: newLines[j] });
      j++;
    }
  }
  while (i < n) ops.push({ t: "-", line: oldLines[i++] });
  while (j < m) ops.push({ t: "+", line: newLines[j++] });
  return ops;
}

function diffForFile(rel, oldContent, newContent) {
  const a = oldContent == null ? [] : oldContent.split("\n");
  const b = newContent == null ? [] : newContent.split("\n");
  const ops = lcsDiff(a, b);
  const changed = ops.some((op) => op.t !== " ");
  if (!changed) return "";
  const out = [];
  out.push(c(DIM, `diff --git a/${rel} b/${rel}`));
  out.push(c(DIM, `--- a/${rel}`));
  out.push(c(DIM, `+++ b/${rel}`));
  out.push(c(CYAN, `@@ -1,${a.length} +1,${b.length} @@`));
  for (const op of ops) {
    if (op.t === "+") out.push(c(GREEN, `+${op.line}`));
    else if (op.t === "-") out.push(c(RED, `-${op.line}`));
    else out.push(` ${op.line}`);
  }
  return out.join("\n");
}

function requireRepo(sh) {
  const repo = findRepo(sh);
  if (!repo) {
    return { error: `${c(RED, "fatal:")} not a git repository (or any of the parent directories): .git` };
  }
  return repo;
}

function addPaths(sh, repo, targets, state) {
  const list = [];
  const expand = (absPath) => {
    if (absPath !== repo.root && !absPath.startsWith(repo.root + "/")) return false;
    const res = sh.fs.stat(absPath);
    if (!res) return false;
    if (!sh.canAccessPath(absPath, "r")) return false;
    if (res.node.type === "dir") {
      for (const entry of sh.fs.list(absPath) || []) expand(entry.path);
    } else {
      list.push(absPath);
    }
    return true;
  };
  if (targets.length === 0) {
    return { error: "Nothing specified, nothing added." };
  }
  for (const target of targets) {
    if (target === "." || target === "-A" || target === "--all") {
      state.index = {};
      const working = walkRepo(sh, repo.root);
      for (const [rel, content] of Object.entries(working)) state.index[rel] = content;
      continue;
    }
    const abs = sh.fs.resolve(target, sh.cwd);
    if (!expand(abs)) {
      return { error: `fatal: pathspec '${target}' did not match any files` };
    }
  }
  for (const abs of list) {
    const rel = relPath(repo.root, abs);
    const node = sh.fs.get(abs);
    if (node && node.type === "file") state.index[rel] = node.content ?? "";
  }
  return { ok: true, count: list.length };
}

export function gitCommand(sh, args) {
  const sub = args[0];
  const rest = args.slice(1);

  if (!sub || sub === "--help" || sub === "help") {
    return {
      out: [
        "usage: git <command> [<args>]",
        "",
        "Common commands:",
        "   init       Create an empty Git repository",
        "   status     Show the working tree status",
        "   add        Add file contents to the index",
        "   commit     Record changes to the repository",
        "   log        Show commit logs",
        "   branch     List, create, or delete branches",
        "   checkout   Switch branches",
        "   diff       Show changes between commits and the working tree",
        "   restore    Restore working tree files",
        "   reset      Reset current HEAD",
        "   show       Show commit details",
        "   reflog     Show the reference log",
      ].join("\n"),
    };
  }

  if (sub === "init") {
    const target = rest.find((a) => !a.startsWith("-")) || ".";
    const abs = sh.fs.resolve(target, sh.cwd);
    if (!sh.fs.exists(abs)) {
      if (!sh.canAccessPath(sh.fs.parent(abs), "w")) {
        return { err: `fatal: cannot create work tree dir '${target}': Permission denied` };
      }
      sh.fs.mkdir(abs, "/", { parents: true });
    } else if (!sh.canAccessPath(abs, "x") || !sh.canAccessPath(abs, "w")) {
      return { err: `fatal: cannot create work tree dir '${target}': Permission denied` };
    }
    const gitPath = abs === "/" ? "/.git" : abs + "/.git";
    if (sh.fs.exists(gitPath)) {
      return { out: `Reinitialized existing Git repository in ${gitPath}/` };
    }
    const res = sh.fs.mkdir(gitPath, "/");
    if (!res.ok) return { err: `fatal: could not create work tree dir '${target}': ${res.error}` };
    const node = sh.fs.get(gitPath);
    node.__git = {
      initialized: true,
      current: "main",
      branches: { main: null },
      commits: [],
      index: {},
      reflog: [],
    };
    return { out: `Initialized empty Git repository in ${gitPath}/` };
  }

  const repo = requireRepo(sh);
  if (repo.error) return { err: repo.error };
  const state = repo.state;

  if (sub === "status") {
    const head = headTree(state);
    const working = walkRepo(sh, repo.root);
    const staged = [];
    for (const [path, content] of Object.entries(state.index)) {
      const old = head[path];
      if (old === undefined) staged.push({ path, kind: "new file", content });
      else if (old !== content) staged.push({ path, kind: "modified", content });
    }
    const modified = [];
    const tracked = new Set([...Object.keys(head), ...Object.keys(state.index)]);
    for (const path of tracked) {
      if (!(path in working)) continue;
      const base = path in state.index ? state.index[path] : head[path];
      if (base !== working[path] && !staged.some((s) => s.path === path)) {
        modified.push(path);
      }
    }
    const untracked = Object.keys(working).filter((p) => !(p in head) && !(p in state.index));

    const lines = [];
    lines.push(`On branch ${c(BOLD, state.current)}`);
    if (state.commits.length === 0) {
      lines.push("");
      lines.push("No commits yet");
    }
    if (staged.length) {
      lines.push("");
      lines.push("Changes to be committed:");
      lines.push(c(DIM, '  (use "git restore --staged <file>..." to unstage)'));
      for (const s of staged) lines.push(`\t${c(GREEN, s.kind.padEnd(11))}${s.path}`);
    }
    if (modified.length) {
      lines.push("");
      lines.push("Changes not staged for commit:");
      lines.push(c(DIM, '  (use "git add <file>..." to update what will be committed)'));
      for (const path of modified) lines.push(`\t${c(RED, "modified".padEnd(11))}${path}`);
    }
    if (untracked.length) {
      lines.push("");
      lines.push("Untracked files:");
      lines.push(c(DIM, '  (use "git add <file>..." to include in what will be committed)'));
      for (const path of untracked) lines.push(`\t${c(RED, path)}`);
    }
    if (!staged.length && !modified.length && !untracked.length) {
      lines.push("");
      lines.push("nothing to commit, working tree clean");
    }
    return { out: lines.join("\n") };
  }

  if (sub === "add") {
    const res = addPaths(sh, repo, rest, state);
    if (res.error) return { err: res.error };
    return { out: "" };
  }

  if (sub === "rm") {
    const targets = rest.filter((a) => !a.startsWith("-"));
    const cached = rest.includes("--cached");
    for (const t of targets) {
      const abs = sh.fs.resolve(t, sh.cwd);
      const rel = relPath(repo.root, abs);
      delete state.index[rel];
      if (!cached) sh.fs.remove(abs, "/");
    }
    return { out: targets.map((t) => `rm '${t}'`).join("\n") };
  }

  if (sub === "commit") {
    const msgIdx = rest.findIndex((a) => a === "-m" || a === "-am" || a === "-ma");
    let message = null;
    if (msgIdx >= 0) message = rest[msgIdx + 1];
    const addAll = rest.includes("-a") || rest.some((a) => /^-[a-z]*a/.test(a) && a !== "-am");
    if (rest.some((a) => /^-[a-z]*a/.test(a))) {
      const working = walkRepo(sh, repo.root);
      const head = headTree(state);
      for (const path of Object.keys(head)) {
        if (path in working) state.index[path] = working[path];
      }
    }
    if (!message) {
      return { err: c(RED, "error:") + " no commit message supplied. Use: git commit -m \"message\"" };
    }
    const head = headCommit(state);
    const tree = { ...headTree(state), ...state.index };
    const changed = Object.keys(state.index).filter((p) => (head ? head.tree[p] !== state.index[p] : true));
    if (changed.length === 0 && head) {
      return { out: "nothing to commit, working tree clean" };
    }
    const hash = genHash(state);
    const commit = {
      hash,
      message,
      parent: head ? head.hash : null,
      tree,
      branch: state.current,
      time: new Date(),
    };
    state.commits.push(commit);
    const first = !head;
    state.branches[state.current] = hash;
    state.index = {};
    state.reflog.unshift({ hash, message, time: commit.time, action: "commit" });
    return {
      out: `[${state.current}${first ? " (root-commit)" : ""} ${hash}] ${message}\n ${changed.length} file(s) changed`,
    };
  }

  if (sub === "log") {
    const oneline = rest.includes("--oneline");
    let head = headCommit(state);
    if (!head) {
      return { err: `fatal: your current branch '${state.current}' does not have any commits yet` };
    }
    const lines = [];
    let cur = head;
    while (cur) {
      const isHead = cur === head;
      if (oneline) {
        const ref = isHead ? c(CYAN + `;1`, ` (HEAD -> ${state.current})`) : "";
        lines.push(c(YELLOW, cur.hash) + ref + ` ${cur.message}`);
      } else {
        lines.push(c(YELLOW, `commit ${cur.hash}${isHead ? ` (HEAD -> ${state.current})` : ""}`));
        lines.push(`Author: user <user@webterm>`);
        lines.push(`Date:   ${formatDate(cur.time)}`);
        lines.push("");
        lines.push(`    ${cur.message}`);
        lines.push("");
      }
      cur = cur.parent ? commitByHash(state, cur.parent) : null;
    }
    return { out: lines.join("\n") };
  }

  if (sub === "branch") {
    const deleteIdx = rest.findIndex((a) => a === "-d" || a === "-D");
    if (deleteIdx >= 0) {
      const name = rest[deleteIdx + 1];
      if (!name || name === state.current) {
        return { err: `error: cannot delete branch '${name ?? ""}'` };
      }
      delete state.branches[name];
      return { out: `Deleted branch ${name}` };
    }
    const name = rest.find((a) => !a.startsWith("-"));
    if (name) {
      state.branches[name] = state.branches[state.current] ?? null;
      return { out: "" };
    }
    const lines = Object.keys(state.branches)
      .sort()
      .map((b) => (b === state.current ? c(GREEN, `* ${b}`) : `  ${b}`));
    return { out: lines.join("\n") };
  }

  if (sub === "checkout" || sub === "switch") {
    const bIdx = rest.findIndex((a) => a === "-b" || a === "-c");
    if (bIdx >= 0) {
      const name = rest[bIdx + 1];
      if (!name) return { err: "error: missing branch name" };
      state.branches[name] = state.branches[state.current] ?? null;
      state.current = name;
      return { out: `Switched to a new branch '${name}'` };
    }
    const name = rest.find((a) => !a.startsWith("-"));
    if (!name) return { err: "error: you must specify a branch" };
    if (!(name in state.branches)) {
      return { err: `error: pathspec '${name}' did not match any file(s) known to git` };
    }
    state.current = name;
    return { out: `Switched to branch '${name}'` };
  }

  if (sub === "diff" || sub === "show") {
    const head = headTree(state);
    const working = walkRepo(sh, repo.root);
    const cached = rest.includes("--cached") || rest.includes("--staged");
    const base = sub === "show" || cached ? head : head;
    const compare = sub === "show" || cached ? state.index : working;
    const paths = new Set([...Object.keys(base), ...Object.keys(cached ? state.index : working)]);
    const out = [];
    for (const path of [...paths].sort()) {
      const oldContent = path in base ? base[path] : null;
      const newContent = path in compare ? compare[path] : null;
      if (oldContent === newContent) continue;
      const chunk = diffForFile(path, oldContent, newContent);
      if (chunk) out.push(chunk);
    }
    return { out: out.join("\n") };
  }

  if (sub === "reset") {
    const hard = rest.includes("--hard");
    const head = headCommit(state);
    state.index = {};
    if (hard && head) {
      const rootNode = sh.fs.get(repo.root);
      if (rootNode) {
        for (const [name, child] of [...rootNode.children]) {
          if (name !== ".git") rootNode.children.delete(name);
        }
        for (const [path, content] of Object.entries(head.tree)) {
          const abs = repo.root === "/" ? "/" + path : `${repo.root}/${path}`;
          const parentAbs = sh.fs.parent(abs);
          sh.fs.mkdir(parentAbs, "/", { parents: true });
          sh.fs.writeFile(abs, content, "/");
        }
      }
      return { out: "HEAD is now at " + head.hash + " " + head.message };
    }
    return { out: "" };
  }

  if (sub === "restore") {
    const head = headTree(state);
    const staged = rest.includes("--staged");
    const targets = rest.filter((a) => !a.startsWith("-"));
    for (const t of targets) {
      const abs = sh.fs.resolve(t, sh.cwd);
      const rel = relPath(repo.root, abs);
      if (staged) {
        if (rel in head) state.index[rel] = head[rel];
        else delete state.index[rel];
      } else if (rel in head) {
        sh.fs.writeFile(abs, head[rel], "/");
      }
    }
    return { out: "" };
  }

  if (sub === "reflog") {
    if (!state.reflog.length) return { out: "" };
    return {
      out: state.reflog.map((r, i) => `${r.hash} HEAD@{${i}}: ${r.action}: ${r.message}`).join("\n"),
    };
  }

  if (sub === "stash") {
    if (rest[0] === "list") return { out: "" };
    return { out: "No local changes to save" };
  }

  return { err: `git: '${sub}' is not a git command. See 'git --help'.` };
}
