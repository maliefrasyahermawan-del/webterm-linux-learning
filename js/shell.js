// A small bash-like shell that executes commands against the virtual FS.
import { color } from "./ansi.js";
import { gitCommand } from "./git.js";
import { VirtualFS } from "./vfs.js";
import { canAccess } from "./access.js";

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
};

const col = (code, text) => color(code, text);

/* ----------------------------- tokenizer ----------------------------- */

export function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === " " || ch === "\t") { i++; continue; }
    if (ch === "#") break;

    const two = src.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === ">>" || two === "2>" || two === "&>") {
      tokens.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("|&;<>".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i++;
      continue;
    }

    let val = "";
    while (i < src.length) {
      const c = src[i];
      if (c === "\\") { val += src[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') {
        i++;
        while (i < src.length && src[i] !== '"') {
          if (src[i] === "\\") { val += src[i + 1] ?? ""; i += 2; }
          else { val += src[i]; i++; }
        }
        i++;
        continue;
      }
      if (c === "'") {
        i++;
        while (i < src.length && src[i] !== "'") { val += src[i]; i++; }
        i++;
        continue;
      }
      if (c === " " || c === "\t") break;
      if ("|&;<>".includes(c)) break;
      val += c;
      i++;
    }
    tokens.push({ t: "word", v: val });
  }
  return tokens;
}

function parseSegments(tokens) {
  const segments = [];
  let connector = ";";
  let stages = [];
  let cur = { argv: [], redir: {} };
  let pending = null;

  const flushStage = () => {
    if (cur.argv.length || cur.redir.in) {
      stages.push(cur);
      cur = { argv: [], redir: {} };
    }
  };
  const flushSeg = () => {
    flushStage();
    if (stages.length) segments.push({ connector, pipeline: stages });
    stages = [];
    connector = ";";
  };

  for (const tok of tokens) {
    if (tok.t === "word") {
      if (pending) { cur.redir[pending] = tok.v; pending = null; }
      else cur.argv.push(tok.v);
      continue;
    }
    const op = tok.v;
    if (op === "|") { flushStage(); }
    else if (op === "&&" || op === "||" || op === ";") {
      flushSeg();
      connector = op;
    } else if (op === ">" || op === ">>" || op === "<" || op === "2>" || op === "2>>" || op === "&>") {
      pending = op === ">" || op === "2>" || op === "&>" ? "out" : op === ">>" || op === "2>>" ? "append" : "in";
    }
  }
  flushSeg();
  return segments;
}

/* ----------------------------- helpers ----------------------------- */

function flags(args) {
  const f = new Set();
  const rest = [];
  for (const a of args) {
    if (a.startsWith("-") && a !== "-" && a.length > 1) {
      for (const ch of a.slice(1)) f.add(ch);
    } else rest.push(a);
  }
  return { f, rest };
}

function permString(node) {
  const type = node.type === "dir" ? "d" : node.type === "symlink" ? "l" : "-";
  const m = node.mode ?? 0o644;
  const bits = (shift) => `${(m >> (shift + 2)) & 1 ? "r" : "-"}${(m >> (shift + 1)) & 1 ? "w" : "-"}${(m >> shift) & 1 ? "x" : "-"}`;
  let owner = bits(6);
  let group = bits(3);
  let other = bits(0);
  if (m & 0o4000) owner = owner.slice(0, 2) + (owner[2] === "x" ? "s" : "S");
  if (m & 0o2000) group = group.slice(0, 2) + (group[2] === "x" ? "s" : "S");
  if (m & 0o1000) other = other.slice(0, 2) + (other[2] === "x" ? "t" : "T");
  return type + owner + group + other;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function lsDate(d) {
  const dt = d || new Date();
  const nowY = new Date();
  const time = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  const day = String(dt.getDate()).padStart(2, " ");
  if (dt.getFullYear() === nowY.getFullYear()) return `${MONTHS[dt.getMonth()]} ${day} ${time}`;
  return `${MONTHS[dt.getMonth()]} ${day}  ${dt.getFullYear()}`;
}

function humanSize(bytes) {
  if (bytes < 1024) return String(bytes);
  const units = ["K", "M", "G", "T"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)}${units[i]}`;
}

function colorName(node, name, long = false) {
  if (node.type === "dir") return `\x1b[1;34m${name}\x1b[0m`;
  if (node.type === "symlink") {
    const target = long ? ` -> ${col(C.cyan, node.target)}` : "";
    return `\x1b[36m${name}\x1b[0m${target}`;
  }
  if (node.type === "file" && (node.mode & 0o111)) return `\x1b[1;32m${name}\x1b[0m`;
  return name;
}

function globToRegex(glob) {
  let out = "^";
  for (const ch of glob) {
    if (ch === "*") out += ".*";
    else if (ch === "?") out += ".";
    else if ("\\^$.|+()[]{}".includes(ch)) out += "\\" + ch;
    else out += ch;
  }
  return new RegExp(out + "$");
}

function modeMatchesPerm(mode, spec) {
  if (!spec) return false;
  let kind = "exact";
  let body = spec;
  if (spec.startsWith("-")) {
    kind = "all";
    body = spec.slice(1);
  } else if (spec.startsWith("/")) {
    kind = "any";
    body = spec.slice(1);
  }

  let mask;
  if (/^[0-7]{3,4}$/.test(body)) {
    mask = parseInt(body, 8);
  } else {
    const m = body.match(/^([ugoa]*)([+=-])([rwx]+)$/);
    if (!m) return false;
    const who = m[1] || "a";
    const perms = m[3];
    let bits = 0;
    for (const p of perms) {
      if (p === "r") bits |= 4;
      if (p === "w") bits |= 2;
      if (p === "x") bits |= 1;
    }
    mask = 0;
    const targets = who === "a" ? ["u", "g", "o"] : who.split("");
    for (const w of targets) {
      const shift = w === "u" ? 6 : w === "g" ? 3 : 0;
      mask |= bits << shift;
    }
    if (kind === "exact") kind = "all";
  }

  if (kind === "exact") return (mode & 0o7777) === mask;
  if (kind === "all") return (mode & mask) === mask;
  return (mode & mask) !== 0;
}

function evalExpr(expr, fields, whole, lineNo) {
  const e = expr.trim();
  if (e === "$0") return whole;
  if (e.startsWith("$") && /^\$\d+$/.test(e)) return fields[parseInt(e.slice(1), 10) - 1] ?? "";
  if (e === "NR") return String(lineNo);
  if (e === "NF") return String(fields.length);
  if (e.startsWith('"') && e.endsWith('"')) return e.slice(1, -1);
  if (/^\d+$/.test(e)) return e;
  return e;
}

function readInputFiles(sh, files, stdin) {
  if (files.length === 0) return { ok: true, parts: [{ name: null, content: stdin }] };
  const parts = [];
  let ok = true;
  for (const f of files) {
    const abs = sh.fs.resolve(f, sh.cwd);
    if (!sh.canAccessPath(abs, "r")) {
      ok = false;
      parts.push({ name: f, error: "Permission denied" });
      continue;
    }
    const res = sh.fs.readFile(f, sh.cwd);
    if (!res.ok) { ok = false; parts.push({ name: f, error: res.error }); }
    else parts.push({ name: f, content: res.content });
  }
  return { ok, parts };
}

function linesOf(text) {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/* ----------------------------- commands ----------------------------- */

const COMMANDS = {
  true() { return { out: "", code: 0 }; },
  false() { return { out: "", code: 1 }; },
  ":"() { return { out: "", code: 0 }; },

  pwd(sh) { return { out: sh.env.PWD || sh.cwd }; },

  cd(sh, args) {
    const target = args[0] ?? sh.env.HOME;
    if (target === "-") {
      if (!sh.env.OLDPWD) return { err: "bash: cd: OLDPWD not set", code: 1 };
      const dest = sh.env.OLDPWD;
      if (!sh.canAccessPath(dest, "x")) return { err: `bash: cd: ${dest}: Permission denied`, code: 1 };
      const res = sh.fs.stat(dest, "/");
      if (!res || res.node.type !== "dir") return { err: `bash: cd: ${dest}: Not a directory`, code: 1 };
      sh.env.OLDPWD = sh.cwd;
      sh.cwd = dest;
      sh.env.PWD = dest;
      return { out: dest };
    }
    const abs = sh.fs.resolve(target, sh.cwd);
    if (!sh.fs.exists(abs)) return { err: `bash: cd: ${target}: No such file or directory`, code: 1 };
    if (!sh.canAccessPath(abs, "x")) return { err: `bash: cd: ${target}: Permission denied`, code: 1 };
    const res = sh.fs.stat(abs, "/");
    if (!res) return { err: `bash: cd: ${target}: No such file or directory`, code: 1 };
    if (res.node.type !== "dir") return { err: `bash: cd: ${target}: Not a directory`, code: 1 };
    sh.env.OLDPWD = sh.cwd;
    sh.cwd = res.path;
    sh.env.PWD = res.path;
    return { out: "" };
  },

  ls(sh, args) {
    const { f, rest } = flags(args);
    const long = f.has("l");
    const all = f.has("a");
    const human = f.has("h");
    const recursive = f.has("R");
    const dirOnly = f.has("d");
    const one = f.has("1");
    const targets = rest.length ? rest : ["."];

    const blocks = [];
    let totalBytes = 0;

    const entriesFor = (abs, path) => {
      const raw = sh.fs.lstat(abs);
      const res = sh.fs.lookup(abs);
      const isLink = raw && raw.node.type === "symlink";
      if (!res) {
        if (isLink) return [{ name: raw.node.name, node: raw.node, path: abs, special: true }];
        return null;
      }
      if (res.node.type !== "dir" || dirOnly || (long && isLink)) {
        return [{
          name: isLink ? raw.node.name : sh.fs.basename(abs) || path,
          node: isLink ? raw.node : res.node,
          path: abs,
          special: true,
        }];
      }
      const entries = [];
      if (all) {
        entries.push({ name: ".", node: res.node, path: abs });
        const parentAbs = sh.fs.parent(abs);
        const parent = sh.fs.lookup(parentAbs);
        if (parent) entries.push({ name: "..", node: parent.node, path: parentAbs });
      }
      for (const [name, node] of res.node.children) {
        if (!all && name.startsWith(".")) continue;
        entries.push({ name, node, path: abs === "/" ? "/" + name : abs + "/" + name });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      return entries;
    };

    for (const target of targets) {
      const abs = sh.fs.resolve(target, sh.cwd);
      const res = sh.fs.lookup(abs);
      if (!res) {
        blocks.push(`${col(C.red, "ls:")} cannot access '${target}': No such file or directory`);
        continue;
      }
      if (res.node.type === "dir" && !sh.canAccessPath(abs, "r")) {
        blocks.push(`${col(C.red, "ls:")} cannot open directory '${target}': Permission denied`);
        continue;
      }
      if (res.node.type !== "dir" && !sh.canTraversePath(abs)) {
        blocks.push(`${col(C.red, "ls:")} cannot access '${target}': Permission denied`);
        continue;
      }
      const entries = entriesFor(abs, target);
      if (!entries) continue;

      if (long && res.node.type === "dir" && !dirOnly && !(entries.length === 1 && entries[0].special)) {
        blocks.push(`total ${Math.max(4, Math.ceil((entries.reduce((acc, e) => acc + (e.node.type === "dir" ? 4096 : sh.fs.sizeOf(e.node)), 0)) / 1024))}`);
      }
      if (recursive && entries !== null && res.node.type === "dir" && !dirOnly) {
        if (targets.length > 1 || blocks.length) blocks.push("");
        blocks.push(`${col("1", abs + ":")}`);
      }
      if (long) {
        for (const e of entries) {
          const size = e.node.type === "dir" ? 4096 : sh.fs.sizeOf(e.node);
          const sizeStr = human ? humanSize(size) : String(size);
          blocks.push(`${permString(e.node)} ${String(1).padStart(2)} ${(e.node.owner || "user").padEnd(8)} ${(e.node.group || "user").padEnd(8)} ${sizeStr.padStart(6)} ${lsDate(e.node.mtime)} ${colorName(e.node, e.name, true)}`);
        }
      } else if (entries.length) {
        if (one) {
          for (const e of entries) blocks.push(colorName(e.node, e.name));
        } else {
          const names = entries.map((e) => ({ text: colorName(e.node, e.name), len: e.name.length }));
          const maxLen = Math.max(...names.map((n) => n.len));
          const width = 80;
          const cols = Math.max(1, Math.floor(width / (maxLen + 3)));
          const rows = Math.ceil(names.length / cols);
          for (let r = 0; r < rows; r++) {
            let row = "";
            for (let cIdx = 0; cIdx < cols; cIdx++) {
              const idx = r + cIdx * rows;
              if (idx >= names.length) continue;
              const item = names[idx];
              const isLast = cIdx === cols - 1 || idx + rows >= names.length;
              row += item.text + (isLast ? "" : " ".repeat(maxLen - item.len + 3));
            }
            blocks.push(row.replace(/\s+$/, ""));
          }
        }
      }
      if (recursive && res.node.type === "dir" && !dirOnly) {
        const subs = entries.filter((e) => e.name !== "." && e.name !== ".." && e.node.type === "dir");
        for (const sub of subs) {
          blocks.push("");
          const subEntries = entriesFor(sub.path, sub.path);
          blocks.push(`${col("1", sub.path + ":")}`);
          for (const e of subEntries.filter((x) => x.name !== "." && x.name !== "..")) {
            blocks.push(`${permString(e.node)} ${String(1).padStart(2)} ${(e.node.owner || "user").padEnd(8)} ${(e.node.group || "user").padEnd(8)} ${String(e.node.type === "dir" ? 4096 : sh.fs.sizeOf(e.node)).padStart(6)} ${lsDate(e.node.mtime)} ${colorName(e.node, e.name, true)}`);
          }
        }
      }
    }
    return { out: blocks.join("\n") };
  },

  tree(sh, args) {
    const { f, rest } = flags(args);
    const all = f.has("a");
    const depthIdx = args.indexOf("-L");
    let maxDepth = depthIdx >= 0 ? parseInt(args[depthIdx + 1], 10) || Infinity : Infinity;
    if (!isFinite(maxDepth)) maxDepth = Infinity;
    const start = rest.find((a) => !/^\d+$/.test(a)) ?? ".";
    const abs = sh.fs.resolve(start, sh.cwd);
    const res = sh.fs.lookup(abs);
    if (!res) return { err: `tree: ${start}: No such file or directory`, code: 1 };
    if (res.node.type !== "dir") return { out: start };
    const out = [col("1;34", start === "." ? "." : start)];
    let dirs = 0;
    let files = 0;
    const walk = (node, prefix, depth) => {
      if (depth > maxDepth) return;
      const entries = [];
      for (const [name, child] of node.children) {
        if (!all && name.startsWith(".")) continue;
        entries.push({ name, child });
      }
      entries.sort((a, b) => (a.child.type === "dir") !== (b.child.type === "dir") ? (a.child.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name));
      entries.forEach((e, idx) => {
        const last = idx === entries.length - 1;
        const branch = last ? "└── " : "├── ";
        if (e.child.type === "dir") {
          dirs++;
          out.push(`${prefix}${branch}${col("1;34", e.name)}`);
          walk(e.child, prefix + (last ? "    " : "│   "), depth + 1);
        } else {
          files++;
          out.push(`${prefix}${branch}${e.child.type === "symlink" ? col(C.cyan, e.name + " -> " + e.child.target) : e.name}`);
        }
      });
    };
    walk(res.node, "", 1);
    out.push("");
    out.push(`${dirs} director${dirs === 1 ? "y" : "ies"}, ${files} file${files === 1 ? "" : "s"}`);
    return { out: out.join("\n") };
  },

  mkdir(sh, args) {
    const { f, rest } = flags(args);
    if (!rest.length) return { err: "mkdir: missing operand", code: 1 };
    const lines = [];
    let code = 0;
    for (const p of rest) {
      const r = sh.fs.mkdir(p, sh.cwd, { parents: f.has("p") });
      if (r.ok && r.node) r.node.mode = 0o777 & ~sh.umask;
      if (!r.ok) {
        code = 1;
        if (r.error) lines.push(`${col(C.red, "mkdir:")} cannot create directory '${p}': ${r.error}`);
      }
    }
    return { out: lines.join("\n"), code };
  },

  rmdir(sh, args) {
    if (!args.length) return { err: "rmdir: missing operand", code: 1 };
    const out = [];
    let code = 0;
    for (const p of args) {
      const abs = sh.fs.resolve(p, sh.cwd);
      const res = sh.fs.stat(abs, "/");
      if (!res) { out.push(`${col(C.red, "rmdir:")} failed to remove '${p}': No such file or directory`); code = 1; continue; }
      if (res.node.type !== "dir") { out.push(`${col(C.red, "rmdir:")} failed to remove '${p}': Not a directory`); code = 1; continue; }
      if (res.node.children.size > 0) { out.push(`${col(C.red, "rmdir:")} failed to remove '${p}': Directory not empty`); code = 1; continue; }
      sh.fs.remove(abs, "/");
    }
    return { out: out.join("\n"), code };
  },

  touch(sh, args) {
    if (!args.length) return { err: "touch: missing file operand", code: 1 };
    let code = 0;
    const out = [];
    for (const p of args) {
      const abs = sh.fs.resolve(p, sh.cwd);
      const res = sh.fs.stat(abs, "/");
      if (res) { res.node.mtime = new Date(); continue; }
      const r = sh.fs.writeFile(abs, "", "/");
      if (r.ok && r.created) r.node.mode = 0o666 & ~sh.umask;
      if (!r.ok) { out.push(`${col(C.red, "touch:")} cannot touch '${p}': ${r.error}`); code = 1; }
    }
    return { out: out.join("\n"), code };
  },

  rm(sh, args) {
    const { f, rest } = flags(args);
    const recursive = f.has("r") || f.has("R");
    const force = f.has("f");
    if (!rest.length) {
      return force ? { out: "" } : { err: "rm: missing operand", code: 1 };
    }
    for (const p of rest) {
      const abs = sh.fs.resolve(p, sh.cwd);
      if (abs === "/" && recursive) return { action: { type: "bluescreen" } };
      if (abs === sh.cwd) return { err: `rm: refusing to remove '.' or '..' directory: skipping '${p}'`, code: 1 };
    }
    const out = [];
    let code = 0;
    for (const p of rest) {
      const abs = sh.fs.resolve(p, sh.cwd);
      const res = sh.fs.lookup(abs);
      if (!res) {
        if (!force) { out.push(`${col(C.red, "rm:")} cannot remove '${p}': No such file or directory`); code = 1; }
        continue;
      }
      if (res.node.type === "dir" && !recursive) {
        out.push(`${col(C.red, "rm:")} cannot remove '${p}': Is a directory`); code = 1; continue;
      }
      sh.fs.remove(abs, "/", { recursive });
    }
    return { out: out.join("\n"), code };
  },

  cp(sh, args) {
    const { f, rest } = flags(args);
    if (rest.length < 2) return { err: "cp: missing destination file operand", code: 1 };
    const recursive = f.has("r") || f.has("R");
    const dest = rest[rest.length - 1];
    const sources = rest.slice(0, -1);
    const out = [];
    let code = 0;
    for (const src of sources) {
      const srcAbs = sh.fs.resolve(src, sh.cwd);
      if (!sh.fs.exists(srcAbs)) {
        code = 1;
        out.push(`${col(C.red, "cp:")} cannot copy '${src}' to '${dest}': No such file or directory`);
        continue;
      }
      if (!sh.canAccessPath(srcAbs, "r")) {
        code = 1;
        out.push(`${col(C.red, "cp:")} cannot open '${src}' for reading: Permission denied`);
        continue;
      }
      const destAbs = sh.fs.resolve(dest, sh.cwd);
      const destNode = sh.fs.get(destAbs);
      const finalTarget = destNode && destNode.type === "dir"
        ? destAbs + "/" + sh.fs.basename(srcAbs)
        : destAbs;
      const targetExists = sh.fs.exists(finalTarget);
      const writable = targetExists
        ? sh.canAccessPath(finalTarget, "w")
        : sh.canAccessPath(sh.fs.parent(finalTarget), "w");
      if (!writable) {
        code = 1;
        out.push(`${col(C.red, "cp:")} cannot create '${dest}': Permission denied`);
        continue;
      }
      const r = sh.fs.copy(src, dest, sh.cwd, { recursive });
      if (!r.ok) {
        code = 1;
        out.push(`${col(C.red, "cp:")} cannot copy '${src}' to '${dest}': ${r.error}`);
        continue;
      }
      if (!sh.isRoot && r.node) {
        const scrub = (node) => {
          node.owner = sh.user;
          node.group = sh.user;
          node.mode &= 0o777;
          if (node.type === "dir") for (const child of node.children.values()) scrub(child);
        };
        scrub(r.node);
      }
    }
    return { out: out.join("\n"), code };
  },

  mv(sh, args) {
    const { rest } = flags(args);
    if (rest.length < 2) return { err: "mv: missing destination file operand", code: 1 };
    const dest = rest[rest.length - 1];
    const sources = rest.slice(0, -1);
    const out = [];
    let code = 0;
    for (const src of sources) {
      const srcAbs = sh.fs.resolve(src, sh.cwd);
      if (!sh.fs.exists(srcAbs)) {
        code = 1;
        out.push(`${col(C.red, "mv:")} cannot move '${src}': No such file or directory`);
        continue;
      }
      if (!sh.canAccessPath(srcAbs, "r") || !sh.canAccessPath(sh.fs.parent(srcAbs), "w")) {
        code = 1;
        out.push(`${col(C.red, "mv:")} cannot move '${src}': Permission denied`);
        continue;
      }
      const r = sh.fs.rename(src, dest, sh.cwd);
      if (!r.ok) {
        code = 1;
        out.push(`${col(C.red, "mv:")} cannot move '${src}' to '${dest}': ${r.error}`);
      }
    }
    return { out: out.join("\n"), code };
  },

  ln(sh, args) {
    const { f, rest } = flags(args);
    if (rest.length < 1) return { err: "ln: missing file operand", code: 1 };
    const target = rest[0];
    const linkName = rest[1] ?? sh.fs.basename(target);
    if (f.has("s")) {
      const r = sh.fs.symlink(target, linkName, sh.cwd);
      if (!r.ok) return { err: `${col(C.red, "ln:")} failed to create symbolic link '${linkName}': ${r.error}`, code: 1 };
      return { out: "" };
    }
    const abs = sh.fs.resolve(target, sh.cwd);
    const src = sh.fs.get(abs);
    if (!src) return { err: `ln: failed to access '${target}': No such file or directory`, code: 1 };
    if (!sh.canAccessPath(abs, "r")) return { err: `ln: failed to access '${target}': Permission denied`, code: 1 };
    const destAbs = sh.fs.resolve(linkName, sh.cwd);
    const r = sh.fs.writeFile(destAbs, src.content ?? "", "/");
    if (!r.ok) return { err: `ln: ${r.error}`, code: 1 };
    r.node.mode = src.mode & 0o777;
    if (!sh.isRoot) {
      r.node.owner = sh.user;
      r.node.group = sh.user;
    }
    return { out: "" };
  },

  cat(sh, args) {
    const { f, rest } = flags(args);
    const number = f.has("n");
    const input = readInputFiles(sh, rest, sh.stdin ?? "");
    if (!input.ok && rest.length) {
      const err = input.parts.filter((p) => p.error).map((p) => `${col(C.red, "cat:")} ${p.name}: ${p.error}`).join("\n");
      if (err) return { err, code: 1 };
    }
    let out = "";
    let n = 0;
    for (const part of input.parts) {
      if (part.error) continue;
      const lines = part.content.split("\n");
      const lastEmpty = lines[lines.length - 1] === "";
      if (lastEmpty) lines.pop();
      for (const line of lines) {
        n++;
        out += (number ? String(n).padStart(6) + "\t" : "") + line + "\n";
      }
      if (!lastEmpty) out += "\n";
    }
    return { out };
  },

  head(sh, args) {
    const { rest } = flags(args);
    let n = 10;
    let files = rest;
    const nIdx = args.findIndex((a) => a === "-n" || a === "--lines");
    if (nIdx >= 0) { n = parseInt(args[nIdx + 1], 10) || 10; files = args.filter((a, i) => i !== nIdx && i !== nIdx + 1 && !a.startsWith("-")); }
    const input = readInputFiles(sh, files, sh.stdin ?? "");
    const out = [];
    for (const part of input.parts) {
      if (part.error) { out.push(`${col(C.red, "head:")} ${part.name}: ${part.error}`); continue; }
      const lines = part.content.split("\n");
      if (lines[lines.length - 1] === "") lines.pop();
      if (input.parts.length > 1) out.push(`==> ${part.name} <==`);
      out.push(...lines.slice(0, n));
    }
    return { out: out.join("\n"), code: input.ok ? 0 : 1 };
  },

  tail(sh, args) {
    const { rest } = flags(args);
    let n = 10;
    let files = rest;
    const nIdx = args.findIndex((a) => a === "-n" || a === "--lines");
    if (nIdx >= 0) { n = parseInt(args[nIdx + 1], 10) || 10; files = args.filter((a, i) => i !== nIdx && i !== nIdx + 1 && !a.startsWith("-")); }
    const input = readInputFiles(sh, files, sh.stdin ?? "");
    const out = [];
    for (const part of input.parts) {
      if (part.error) { out.push(`${col(C.red, "tail:")} ${part.name}: ${part.error}`); continue; }
      const lines = part.content.split("\n");
      if (lines[lines.length - 1] === "") lines.pop();
      if (input.parts.length > 1) out.push(`==> ${part.name} <==`);
      out.push(...lines.slice(-n));
    }
    return { out: out.join("\n"), code: input.ok ? 0 : 1 };
  },

  tac(sh, args) {
    const input = readInputFiles(sh, args, sh.stdin ?? "");
    return { out: input.parts.filter((p) => !p.error).map((p) => linesOf(p.content).reverse().join("\n")).join("\n") };
  },

  rev(sh, args) {
    const input = readInputFiles(sh, args, sh.stdin ?? "");
    return { out: input.parts.filter((p) => !p.error).map((p) => linesOf(p.content).map((l) => [...l].reverse().join("")).join("\n")).join("\n") };
  },

  nl(sh, args) {
    const input = readInputFiles(sh, args, sh.stdin ?? "");
    const out = [];
    let n = 1;
    for (const part of input.parts) {
      if (part.error) continue;
      for (const line of linesOf(part.content)) {
        out.push(line === "" ? "" : `${String(n).padStart(6)}\t${line}`);
        if (line !== "") n++;
      }
    }
    return { out: out.join("\n") };
  },

  echo(sh, args) {
    let newline = true;
    let interpret = false;
    const words = [];
    for (const a of args) {
      if (a === "-n") newline = false;
      else if (a === "-e") interpret = true;
      else if (a === "-E") interpret = false;
      else words.push(a);
    }
    let text = words.join(" ");
    if (interpret) {
      text = text.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\r/g, "\r").replace(/\\\\/g, "\\").replace(/\\e/g, "\x1b");
    }
    return { out: text + (newline ? "\n" : "") };
  },

  printf(sh, args) {
    if (!args.length) return { out: "" };
    const fmt = args[0];
    const rest = args.slice(1);
    let idx = 0;
    const out = fmt.replace(/%[sdif%]/g, (m) => {
      if (m === "%%") return "%";
      const v = rest[idx++];
      if (v === undefined) return "";
      if (m === "%d" || m === "%i") return String(parseInt(v, 10) || 0);
      if (m === "%f") return String(parseFloat(v) || 0);
      return v;
    }).replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\\\/g, "\\");
    return { out };
  },

  wc(sh, args) {
    const { f, rest } = flags(args);
    const any = f.has("l") || f.has("w") || f.has("c") || f.has("m");
    const showL = f.has("l") || !any;
    const showW = f.has("w") || !any;
    const showC = f.has("c") || f.has("m") || !any;
    const input = readInputFiles(sh, rest, sh.stdin ?? "");
    const out = [];
    let tl = 0, tw = 0, tc = 0;
    for (const part of input.parts) {
      if (part.error) { out.push(`${col(C.red, "wc:")} ${part.name}: ${part.error}`); continue; }
      const lines = linesOf(part.content);
      const l = lines.length;
      const w = part.content.split(/\s+/).filter(Boolean).length;
      const c = part.content.length;
      tl += l; tw += w; tc += c;
      const parts = [];
      if (showL) parts.push(String(l).padStart(7));
      if (showW) parts.push(String(w).padStart(7));
      if (showC) parts.push(String(c).padStart(7));
      out.push(parts.join(" ") + (part.name ? " " + part.name : ""));
    }
    if (input.parts.length > 1) {
      const parts = [];
      if (showL) parts.push(String(tl).padStart(7));
      if (showW) parts.push(String(tw).padStart(7));
      if (showC) parts.push(String(tc).padStart(7));
      out.push(parts.join(" ") + " total");
    }
    return { out: out.join("\n") };
  },

  grep(sh, args) {
    const { f, rest } = flags(args);
    if (!rest.length) return { err: "usage: grep [OPTION]... PATTERNS [FILE]...", code: 2 };
    const pattern = rest[0];
    const files = rest.slice(1);
    let re;
    try { re = new RegExp(pattern, f.has("i") ? "gi" : "g"); }
    catch { return { err: `grep: invalid regular expression '${pattern}'`, code: 2 }; }
    const out = [];
    const recursive = f.has("r") || f.has("R");
    const invert = f.has("v");
    const count = f.has("c");
    const onlyNames = f.has("l");
    const lineNumber = f.has("n");
    let matchedAny = false;

    const processText = (content, label) => {
      let localCount = 0;
      linesOf(content).forEach((line, i) => {
        const opts = f.has("i") ? "gi" : "g";
        re.lastIndex = 0;
        const m = re.test(line);
        const hit = invert ? !m : m;
        if (hit) {
          matchedAny = true;
          localCount++;
          if (!count && !onlyNames) {
            const prefix = (label ? label + ":" : "") + (lineNumber ? `${i + 1}:` : "");
            out.push(prefix + line);
          }
        }
      });
      if (onlyNames && localCount) out.push(label);
      if (count) out.push((label ? label + ":" : "") + localCount);
    };

    const collect = (abs, label) => {
      const res = sh.fs.lookup(abs);
      if (!res) { out.push(`${col(C.red, "grep:")} ${label}: No such file or directory`); return; }
      if (res.node.type === "dir") {
        if (!recursive) { out.push(`${col(C.red, "grep:")} ${label}: Is a directory`); return; }
        if (!sh.canAccessPath(abs, "r")) { out.push(`${col(C.red, "grep:")} ${label}: Permission denied`); return; }
        for (const entry of sh.fs.list(abs) || []) {
          const childLabel = label.endsWith("/") ? label + entry.name : label + "/" + entry.name;
          collect(entry.path, childLabel);
        }
      } else {
        if (!sh.canAccessPath(abs, "r")) { out.push(`${col(C.red, "grep:")} ${label}: Permission denied`); return; }
        processText(res.node.content ?? "", label);
      }
    };

    if (files.length === 0) {
      processText(sh.stdin ?? "", "");
    } else {
      for (const file of files) {
        const abs = sh.fs.resolve(file, sh.cwd);
        collect(abs, file);
      }
    }
    return { out: out.join("\n"), code: matchedAny ? 0 : 1 };
  },

  sort(sh, args) {
    const { f, rest } = flags(args);
    const input = readInputFiles(sh, rest, sh.stdin ?? "");
    const err = input.parts.filter((p) => p.error).map((p) => `${col(C.red, "sort:")} ${p.name}: ${p.error}`).join("\n");
    let lines = [];
    for (const p of input.parts) if (!p.error) lines.push(...linesOf(p.content));
    if (f.has("n")) {
      lines.sort((a, b) => (parseFloat(a) || 0) - (parseFloat(b) || 0));
    } else if (f.has("k")) {
      lines.sort((a, b) => a.localeCompare(b));
    } else {
      lines.sort((a, b) => a.localeCompare(b));
    }
    if (f.has("r")) lines.reverse();
    if (f.has("u")) lines = [...new Set(lines)];
    return { out: lines.join("\n"), err, code: err ? 1 : 0 };
  },

  uniq(sh, args) {
    const { f, rest } = flags(args);
    const input = readInputFiles(sh, rest, sh.stdin ?? "");
    const err = input.parts.filter((p) => p.error).map((p) => `${col(C.red, "uniq:")} ${p.name}: ${p.error}`).join("\n");
    let lines = [];
    for (const p of input.parts) if (!p.error) lines.push(...linesOf(p.content));
    const out = [];
    let i = 0;
    while (i < lines.length) {
      let j = i + 1;
      while (j < lines.length && lines[j] === lines[i]) j++;
      const count = j - i;
      if (f.has("d") && count < 2) { i = j; continue; }
      if (f.has("u") && count > 1) { i = j; continue; }
      out.push((f.has("c") ? String(count).padStart(7) + " " : "") + lines[i]);
      i = j;
    }
    return { out: out.join("\n"), err, code: err ? 1 : 0 };
  },

  cut(sh, args) {
    let delim = "\t";
    let fields = null;
    let chars = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-d") { delim = args[++i] ?? "\t"; }
      else if (a.startsWith("-d") && a.length > 2) { delim = a.slice(2); }
      else if (a === "-f") { fields = (args[++i] ?? "").split(",").map((x) => parseInt(x, 10)); }
      else if (a.startsWith("-f") && a.length > 2) { fields = a.slice(2).split(",").map((x) => parseInt(x, 10)); }
      else if (a === "-c") {
        const spec = args[++i] ?? "";
        const [from, to] = spec.split("-").map((x) => parseInt(x, 10));
        chars = [from || 1, to || from || 1];
      } else if (a.startsWith("-c") && a.length > 2) {
        const spec = a.slice(2);
        const [from, to] = spec.split("-").map((x) => parseInt(x, 10));
        chars = [from || 1, to || from || 1];
      } else if (!a.startsWith("-")) {
        files.push(a);
      }
    }
    const input = readInputFiles(sh, files, sh.stdin ?? "");
    const out = [];
    for (const part of input.parts) {
      if (part.error) continue;
      for (const line of linesOf(part.content)) {
        if (fields) {
          const pieces = line.split(delim);
          out.push(fields.filter((x) => !isNaN(x)).map((x) => pieces[x - 1] ?? "").join(delim));
        } else if (chars) {
          out.push(line.slice(chars[0] - 1, chars[1]));
        } else {
          out.push(line);
        }
      }
    }
    return { out: out.join("\n") };
  },

  tr(sh, args) {
    const deleteMode = args.includes("-d");
    const squeeze = args.includes("-s");
    const sets = args.filter((a) => !a.startsWith("-"));
    if (!sets.length) return { err: "tr: missing operand", code: 1 };
    const expand = (set) => {
      let out = "";
      for (let i = 0; i < set.length; i++) {
        if (set[i + 1] === "-" && set[i + 2]) {
          const from = set.charCodeAt(i);
          const to = set.charCodeAt(i + 2);
          for (let c = from; c <= to; c++) out += String.fromCharCode(c);
          i += 2;
        } else out += set[i];
      }
      return out;
    };
    const set1 = expand(sets[0]);
    const set2 = sets[1] ? expand(sets[1]) : "";
    let text = sh.stdin ?? "";
    if (deleteMode) {
      text = [...text].filter((c) => !set1.includes(c)).join("");
    } else {
      text = [...text].map((c) => {
        const i = set1.indexOf(c);
        return i >= 0 && set2 ? set2[i] ?? set2[set2.length - 1] : c;
      }).join("");
    }
    if (squeeze && set2 === "") {
      text = text.replace(/(.)\1+/g, "$1");
    }
    return { out: text.endsWith("\n") ? text.slice(0, -1) : text };
  },

  sed(sh, args) {
    const { f, rest } = flags(args);
    const inPlace = f.has("i");
    if (!rest.length) return { err: "sed: missing script", code: 1 };
    const script = rest[0];
    const files = rest.slice(1);
    const m = script.match(/^s(.)(.*?)\1(.*?)\1([gi]*)$/);
    if (!m) return { err: `sed: -e expression #1, char ${script.length}: unknown command`, code: 1 };
    const [, , pattern, replacement, mods] = m;
    let re;
    try { re = new RegExp(pattern, mods.includes("g") ? "g" : ""); }
    catch { return { err: `sed: invalid regex: ${pattern}`, code: 1 }; }
    const repl = replacement.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
    const apply = (text) => linesOf(text).map((line) => line.replace(re, repl)).join("\n") + "\n";
    if (inPlace && files.length) {
      for (const file of files) {
        const fileAbs = sh.fs.resolve(file, sh.cwd);
        if (!sh.canAccessPath(fileAbs, "r") || !sh.canAccessPath(fileAbs, "w")) {
          return { err: `sed: can't read ${file}: Permission denied`, code: 2 };
        }
        const res = sh.fs.readFile(file, sh.cwd);
        if (!res.ok) return { err: `sed: can't read ${file}: ${res.error}`, code: 2 };
        sh.fs.writeFile(res.path, apply(res.content), "/");
      }
      return { out: "" };
    }
    const input = readInputFiles(sh, files, sh.stdin ?? "");
    return { out: input.parts.filter((p) => !p.error).map((p) => apply(p.content)).join("").replace(/\n$/, "") };
  },

  awk(sh, args) {
    const fsIdx = args.indexOf("-F");
    const delim = fsIdx >= 0 ? args[fsIdx + 1] : null;
    const progParts = [];
    let i = 0;
    while (i < args.length) {
      if (args[i] === "-F") { i += 2; continue; }
      if (args[i].startsWith("-")) { i++; continue; }
      progParts.push(args[i]);
      i++;
    }
    if (!progParts.length) return { err: "usage: awk [-F fs] 'program' [file ...]", code: 2 };
    const program = progParts[0];
    const files = progParts.slice(1);
    const body = program.match(/\{([\s\S]*)\}/);
    const expr = body ? body[1] : "print $0";
    const input = readInputFiles(sh, files, sh.stdin ?? "");
    const out = [];
    let lineNo = 0;
    for (const part of input.parts) {
      if (part.error) continue;
      for (const line of linesOf(part.content)) {
        lineNo++;
        const fields = delim ? line.split(delim) : line.trim().split(/\s+/);
        for (const stmt of expr.split(";")) {
          const printMatch = stmt.match(/print\s+(.*)$/);
          if (!printMatch) continue;
          const values = printMatch[1].split(",").map((e) => evalExpr(e, fields, line, lineNo));
          out.push(values.join(" "));
        }
      }
    }
    return { out: out.join("\n") };
  },

  diff(sh, args) {
    const { rest } = flags(args);
    if (rest.length < 2) return { err: "diff: missing operand", code: 2 };
    for (const f of rest) {
      if (!sh.canAccessPath(sh.fs.resolve(f, sh.cwd), "r")) {
        return { err: `diff: ${f}: Permission denied`, code: 2 };
      }
    }
    const a = sh.fs.readFile(rest[0], sh.cwd);
    const b = sh.fs.readFile(rest[1], sh.cwd);
    if (!a.ok) return { err: `diff: ${rest[0]}: No such file or directory`, code: 2 };
    if (!b.ok) return { err: `diff: ${rest[1]}: No such file or directory`, code: 2 };
    if (a.content === b.content) return { out: "" };
    const al = linesOf(a.content);
    const bl = linesOf(b.content);
    const out = [`${col(C.red, "---")} ${rest[0]}`, `${col(C.green, "+++")} ${rest[1]}`];
    const n = Math.max(al.length, bl.length);
    for (let i = 0; i < n; i++) {
      if (al[i] !== bl[i]) {
        if (al[i] !== undefined) out.push(col(C.red, `< ${al[i]}`));
        if (bl[i] !== undefined) out.push(col(C.green, `> ${bl[i]}`));
      }
    }
    return { out: out.join("\n"), code: 1 };
  },

  find(sh, args) {
    let start = ".";
    let i = 0;
    if (args[0] && !args[0].startsWith("-")) { start = args[0]; i = 1; }
    const tests = [];
    let maxDepth = Infinity;
    while (i < args.length) {
      const a = args[i];
      if (a === "-name" || a === "-iname") tests.push({ type: a, value: args[++i] });
      else if (a === "-type") tests.push({ type: a, value: args[++i] });
      else if (a === "-maxdepth") maxDepth = parseInt(args[++i], 10) || Infinity;
      else if (a === "-path") tests.push({ type: a, value: args[++i] });
      else if (a === "-perm") tests.push({ type: a, value: args[++i] });
      else if (a === "-user") tests.push({ type: a, value: args[++i] });
      else if (a === "-group") tests.push({ type: a, value: args[++i] });
      else if (a === "-readable" || a === "-writable" || a === "-executable") tests.push({ type: a });
      else if (a === "-not" || a === "!") tests.push({ type: "not" });
      else i++;
    }
    const abs = sh.fs.resolve(start, sh.cwd);
    const rootRes = sh.fs.lookup(abs);
    if (!rootRes) return { err: `find: '${start}': No such file or directory`, code: 1 };
    if (!sh.canAccessPath(abs, "x")) return { err: `find: '${start}': Permission denied`, code: 1 };
    const out = [];
    const match = (absPath, node) => {
      const name = sh.fs.basename(absPath);
      let negate = false;
      let ok = true;
      for (const t of tests) {
        if (t.type === "not") { negate = true; continue; }
        let r = true;
        if (t.type === "-name") r = globToRegex(t.value).test(name);
        else if (t.type === "-iname") r = globToRegex(t.value.toLowerCase()).test(name.toLowerCase());
        else if (t.type === "-type") r = (t.value === "f" && node.type === "file") || (t.value === "d" && node.type === "dir") || (t.value === "l" && node.type === "symlink");
        else if (t.type === "-path") r = globToRegex(t.value).test(absPath);
        else if (t.type === "-perm") r = modeMatchesPerm(node.mode, t.value);
        else if (t.type === "-user") r = node.owner === t.value;
        else if (t.type === "-group") r = node.group === t.value;
        else if (t.type === "-readable") r = sh.canAccess(node, "r");
        else if (t.type === "-writable") r = sh.canAccess(node, "w");
        else if (t.type === "-executable") r = sh.canAccess(node, "x");
        if (negate) { r = !r; negate = false; }
        ok = ok && r;
      }
      return ok;
    };
    const walk = (absPath, node, depth) => {
      if (depth > maxDepth) return;
      const display = start === "." ? "." + absPath.slice(abs.length) || "." : absPath;
      if (match(absPath, node)) out.push(display === "" ? "." : display);
      if (node.type === "dir") {
        if (depth > 0 && (!sh.canAccess(node, "x") || !sh.canAccess(node, "r"))) return;
        for (const entry of sh.fs.list(absPath) || []) walk(entry.path, entry.node, depth + 1);
      }
    };
    walk(abs, rootRes.node, 0);
    return { out: out.join("\n") };
  },

  basename(sh, args) {
    if (!args.length) return { err: "basename: missing operand", code: 1 };
    let name = sh.fs.basename(args[0]);
    if (args[1] && name.endsWith(args[1])) name = name.slice(0, -args[1].length);
    return { out: name };
  },

  dirname(sh, args) {
    if (!args.length) return { err: "dirname: missing operand", code: 1 };
    return { out: sh.fs.parent(sh.fs.resolve(args[0], sh.cwd)) };
  },

  realpath(sh, args) {
    if (!args.length) return { err: "realpath: missing operand", code: 1 };
    return { out: args.map((p) => sh.fs.resolve(p, sh.cwd)).join("\n") };
  },

  readlink(sh, args) {
    if (!args.length) return { err: "readlink: missing operand", code: 1 };
    const res = sh.fs.lstat(args[0], sh.cwd);
    if (!res || res.node.type !== "symlink") return { out: "", code: 1 };
    return { out: res.node.target };
  },

  file(sh, args) {
    if (!args.length) return { err: "file: missing operand", code: 1 };
    const out = [];
    for (const p of args) {
      const res = sh.fs.stat(p, sh.cwd);
      if (!res) { out.push(`${p}: cannot open (No such file or directory)`); continue; }
      const n = res.node;
      let desc = "ASCII text";
      if (n.type === "dir") desc = "directory";
      else if (n.type === "symlink") desc = `symbolic link to ${n.target}`;
      else if (n.mode & 0o111) desc = "Bourne-Again shell script, ASCII text executable";
      else if (/\.(json)$/i.test(n.name)) desc = "JSON text data";
      else if (/\.(js)$/i.test(n.name)) desc = "JavaScript source, ASCII text";
      else if (/\.(md|txt|conf|cfg)$/i.test(n.name)) desc = "ASCII text";
      out.push(`${p}: ${desc}`);
    }
    return { out: out.join("\n") };
  },

  less(sh, args) { return COMMANDS.cat(sh, args); },
  more(sh, args) { return COMMANDS.cat(sh, args); },

  printenv(sh, args) {
    if (!args.length) return { out: Object.entries(sh.env).map(([k, v]) => `${k}=${v}`).join("\n") };
    return { out: args.map((a) => sh.env[a] ?? "").filter(Boolean).join("\n"), code: args.every((a) => sh.env[a] !== undefined) ? 0 : 1 };
  },

  groups(sh) { return { out: `user : ${sh.groups.join(" ")}` }; },

  arch() { return { out: "x86_64" }; },
  nproc() { return { out: "4" }; },

  lscpu() {
    return {
      out: [
        "Architecture:            x86_64",
        "  CPU op-mode(s):        32-bit, 64-bit",
        "  Byte Order:            Little Endian",
        "CPU(s):                  4",
        "  On-line CPU(s) list:   0-3",
        "Vendor ID:               GenuineIntel",
        "  Model name:            WebTerm Virtual CPU",
        "    CPU MHz:             2400.000",
        "    Hypervisor vendor:   WebTerm",
        "Virtualization features:",
        "  Virtualization:        Virtual Sandbox",
      ].join("\n"),
    };
  },

  cal(sh, args) {
    const now = new Date();
    let month = now.getMonth();
    let year = now.getFullYear();
    if (args.length >= 2) { month = Math.max(0, Math.min(11, parseInt(args[0], 10) - 1)); year = parseInt(args[1], 10); }
    else if (args.length === 1 && parseInt(args[0], 10) > 12) { year = parseInt(args[0], 10); }
    const first = new Date(year, month, 1);
    const days = new Date(year, month + 1, 0).getDate();
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const title = `${names[month]} ${year}`;
    const lines = [title.padStart(Math.floor((21 + title.length) / 2)).padEnd(21), "Su Mo Tu We Th Fr Sa"];
    let week = "   ".repeat(first.getDay());
    for (let d = 1; d <= days; d++) {
      week += String(d).padStart(2, " ") + " ";
      if ((first.getDay() + d) % 7 === 0) { lines.push(week.replace(/\s+$/, "")); week = ""; }
    }
    if (week.trim()) lines.push(week.replace(/\s+$/, ""));
    return { out: lines.join("\n") };
  },

  xxd(sh, args) {
    const input = readInputFiles(sh, args.filter((a) => !a.startsWith("-")), sh.stdin ?? "");
    const data = input.parts.map((p) => p.content ?? "").join("");
    const lines = [];
    for (let offset = 0; offset < data.length; offset += 16) {
      const chunk = data.slice(offset, offset + 16);
      const hex = [...chunk].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join(" ");
      const ascii = [...chunk].map((ch) => (ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) < 127 ? ch : ".")).join("");
      lines.push(`${offset.toString(16).padStart(8, "0")}: ${hex.padEnd(47)}  ${ascii}`);
    }
    return { out: lines.join("\n") };
  },

  ping(sh, args) {
    let count = 4;
    const cIdx = args.indexOf("-c");
    if (cIdx >= 0) count = Math.max(1, parseInt(args[cIdx + 1], 10) || 4);
    const host = args.find((a, i) => !a.startsWith("-") && !(cIdx >= 0 && i === cIdx + 1));
    if (!host) return { err: "ping: usage error: Destination address required", code: 2 };
    const replies = [];
    for (let i = 1; i <= count; i++) {
      replies.push(`64 bytes from 127.0.0.1: icmp_seq=${i} ttl=64 time=${(0.038 + i * 0.001).toFixed(3)} ms`);
    }
    return {
      out: [
        `PING ${host} (127.0.0.1) 56(84) bytes of data.`,
        ...replies,
        "",
        `--- ${host} ping statistics ---`,
        `${count} packets transmitted, ${count} received, 0% packet loss, time ${count * 751}ms`,
        `rtt min/avg/max/mdev = 0.038/0.040/0.042/0.001 ms`,
      ].join("\n"),
    };
  },

  curl(sh, args) {
    const url = args.find((a) => !a.startsWith("-"));
    return { err: `curl: (6) Could not resolve host: ${url ? url.replace(/^https?:\/\//, "").split("/")[0] : "unknown"}`, code: 6 };
  },

  wget(sh, args) {
    const url = args.find((a) => !a.startsWith("-"));
    return { err: `wget: unable to resolve host address '${url ? url.replace(/^https?:\/\//, "").split("/")[0] : "unknown"}'`, code: 4 };
  },

  systemctl(sh, args) {
    const sub = args[0];
    let unit = args[1] ?? "";
    if (unit && !unit.includes(".")) unit += ".service";
    if (sub === "status" && unit) {
      return {
        out: [
          `● ${unit} - ${unit.replace(/\.service$/, "")} service`,
          `     Loaded: loaded (/lib/systemd/system/${unit}; enabled; preset: enabled)`,
          `     Active: active (running) since Tue 2026-12-08 12:00:00 UTC; 3h ago`,
          `   Main PID: 1000 (bash)`,
          `     Tasks: 1 (limit: 4096)`,
        ].join("\n"),
      };
    }
    if (sub === "list-units" || sub === "list-unit-files") {
      return {
        out: [
          "UNIT                LOAD   ACTIVE SUB     DESCRIPTION",
          "bash.service        loaded active running Shell",
          "ssh.service         loaded active running OpenBSD Secure Shell server",
          "cron.service        loaded active running Regular background program processing daemon",
          "",
          "3 loaded units listed.",
        ].join("\n"),
      };
    }
    if (["start", "stop", "restart", "enable", "disable"].includes(sub)) return { out: "" };
    return { err: "systemctl: missing command or unit name", code: 1 };
  },

  "apt-get"(sh, args) { return COMMANDS.apt(sh, args); },
  apt(sh, args) {
    const sub = args[0];
    if (sub === "update") {
      return { out: "Reading package lists... Done\nBuilding dependency tree... Done\nE: Could not connect to archive.ubuntu.com:80 (sandbox has no network)." };
    }
    if (sub === "upgrade" || sub === "install") {
      const pkg = args[args.length - 1];
      return { err: `E: Unable to locate package ${pkg}`, code: 100 };
    }
    if (sub === "list") return { out: "Listing... Done" };
    return { err: "apt: missing command", code: 1 };
  },

  ip(sh, args) {
    if (args[0] === "addr" || args[0] === "a" || args.length === 0) {
      return {
        out: [
          "1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN",
          "    inet 127.0.0.1/8 scope host lo",
          "2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP",
          "    inet 10.0.2.15/24 brd 10.0.2.255 scope global eth0",
        ].join("\n"),
      };
    }
    if (args[0] === "route" || args[0] === "r") return { out: "default via 10.0.2.2 dev eth0 proto dhcp metric 100\n10.0.2.0/24 dev eth0 proto kernel scope link src 10.0.2.15" };
    return { err: `ip: unknown command '${args[0]}'`, code: 1 };
  },

  ifconfig() {
    return {
      out: [
        "eth0: flags=4163<UP,BROADCAST,RUNNING,MULTICAST>  mtu 1500",
        "        inet 10.0.2.15  netmask 255.255.255.0  broadcast 10.0.2.255",
        "        inet6 fe80::a00:27ff:fe00:1  prefixlen 64  scopeid 0x20<link>",
        "        RX packets 1024  bytes 1048576 (1.0 MB)",
        "        TX packets 512   bytes 524288 (524.2 KB)",
        "",
        "lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536",
        "        inet 127.0.0.1  netmask 255.0.0.0",
      ].join("\n"),
    };
  },

  lsblk() {
    return { out: "NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS\nsda      8:0    0   64G  0 disk\n└─sda1   8:1    0   64G  0 part /" };
  },

  mount() {
    return {
      out: [
        "overlay on / type overlay (rw,relatime,lowerdir=/webterm/lower,upperdir=/webterm/upper)",
        "proc on /proc type proc (rw,nosuid,nodev,noexec,relatime)",
        "tmpfs on /tmp type tmpfs (rw,nosuid,nodev,relatime,size=524288k)",
        "devpts on /dev/pts type devpts (rw,nosuid,noexec,relatime,mode=600)",
      ].join("\n"),
    };
  },

  stat(sh, args) {
    const cIdx = args.findIndex((a) => a === "-c" || a === "--format");
    if (cIdx >= 0) {
      const fmt = args[cIdx + 1] ?? "";
      const targets = args.filter((a, i) => !a.startsWith("-") && i !== cIdx + 1);
      if (!targets.length) return { err: "stat: missing operand", code: 1 };
      const out = [];
      let code = 0;
      for (const p of targets) {
        const abs = sh.fs.resolve(p, sh.cwd);
        if (!sh.canTraversePath(abs)) {
          out.push(`${col(C.red, "stat:")} cannot stat '${p}': Permission denied`);
          code = 1;
          continue;
        }
        const res = sh.fs.stat(p, sh.cwd);
        if (!res) {
          out.push(`${col(C.red, "stat:")} cannot stat '${p}': No such file or directory`);
          code = 1;
          continue;
        }
        const n = res.node;
        const text = fmt
          .replace(/%%/g, "\u0000")
          .replace(/%a/g, n.mode.toString(8))
          .replace(/%A/g, permString(n))
          .replace(/%n/g, res.path)
          .replace(/%U/g, n.owner)
          .replace(/%G/g, n.group)
          .replace(/%s/g, String(sh.fs.sizeOf(n)))
          .replace(/%F/g, n.type === "dir" ? "directory" : "regular file")
          .replace(/\u0000/g, "%");
        out.push(text);
      }
      return { out: out.join("\n"), code };
    }
    if (!args.length) return { err: "stat: missing operand", code: 1 };
    const out = [];
    for (const p of args.filter((a) => !a.startsWith("-"))) {
      const abs = sh.fs.resolve(p, sh.cwd);
      if (!sh.canTraversePath(abs)) {
        out.push(`${col(C.red, "stat:")} cannot stat '${p}': Permission denied`);
        continue;
      }
      const res = sh.fs.stat(p, sh.cwd);
      if (!res) { out.push(`${col(C.red, "stat:")} cannot stat '${p}': No such file or directory`); continue; }
      const n = res.node;
      const uid = n.owner === "root" ? 0 : 1000;
      const gid = n.group === "root" ? 0 : 1000;
      out.push(`  File: ${res.path}`);
      out.push(`  Size: ${sh.fs.sizeOf(n)}\tBlocks: ${Math.ceil(sh.fs.sizeOf(n) / 512)}\tIO Block: 4096 ${n.type === "dir" ? "directory" : "regular file"}`);
      out.push(`Access: (${permString(n).slice(0, 10)}/${n.mode.toString(8)})  Uid: (${String(uid).padStart(5)}/  ${n.owner})   Gid: (${String(gid).padStart(5)}/  ${n.group})`);
      out.push(`Modify: ${n.mtime.toISOString()}`);
    }
    return { out: out.join("\n") };
  },

  du(sh, args) {
    const { f, rest } = flags(args);
    const targets = rest.length ? rest : ["."];
    const out = [];
    const human = f.has("h");
    const sum = (node) => sh.fs.sizeOf(node);
    for (const t of targets) {
      const abs = sh.fs.resolve(t, sh.cwd);
      const res = sh.fs.lookup(abs);
      if (!res) { out.push(`${col(C.red, "du:")} cannot access '${t}': No such file or directory`); continue; }
      const walk = (absPath, node) => {
        const size = Math.ceil(sum(node) / 1024) || 1;
        if (node.type === "dir" && !f.has("s")) {
          out.push(`${(human ? humanSize(sum(node)) : size).toString().padStart(6)}\t${absPath}`);
          for (const entry of sh.fs.list(absPath) || []) walk(entry.path, entry.node);
        } else {
          out.push(`${(human ? humanSize(sum(node)) : size).toString().padStart(6)}\t${absPath}`);
        }
      };
      if (res.node.type === "dir") walk(abs, res.node);
      else out.push(`${Math.ceil(sum(res.node) / 1024) || 1}\t${abs}`);
    }
    return { out: out.join("\n") };
  },

  df() {
    return {
      out: [
        "Filesystem     1K-blocks     Used Available Use% Mounted on",
        "overlay          8388608  1048576   7340032  13% /",
        "tmpfs             524288        0    524288   0% /dev/shm",
        "tmpfs             524288     4096    520192   1% /run",
      ].join("\n"),
    };
  },

  free() {
    return {
      out: [
        "               total        used        free      shared  buff/cache   available",
        "Mem:          524288      102400      280000        1024      190688      400000",
        "Swap:         262144           0      262144",
      ].join("\n"),
    };
  },

  ps(sh) {
    return {
      out: [
        "    PID TTY          TIME CMD",
        `   1000 pts/0    00:00:00 bash`,
        `   1042 pts/0    00:00:00 ps`,
      ].join("\n"),
    };
  },

  top() {
    return {
      out: [
        "top - 12:00:00 up 1 day,  3:27,  1 user,  load average: 0.00, 0.01, 0.05",
        "Tasks:   2 total,   1 running,   1 sleeping,   0 stopped,   0 zombie",
        "%Cpu(s):  0.3 us,  0.1 sy,  0.0 ni, 99.6 id",
        "MiB Mem :    512.0 total,    273.4 free,    100.0 used,    186.2 buff/cache",
        "",
        "    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND",
        "   1000 user      20   0   10800   5200   3100 S   0.0   1.0   0:00.12 bash",
      ].join("\n"),
    };
  },

  kill(sh, args) {
    const pids = args.filter((a) => /^\d+$/.test(a));
    if (!pids.length) return { err: "kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ...", code: 2 };
    const out = [];
    for (const pid of pids) {
      if (pid === "1000" || pid === "1042") out.push(`bash: kill: (${pid}) - Operation not permitted`);
      else out.push(`bash: kill: (${pid}) - No such process`);
    }
    return { out: out.join("\n"), code: 1 };
  },

  jobs() { return { out: "" }; },

  uname(sh, args) {
    if (args.includes("-a") || args.includes("--all")) {
      return { out: "Linux webterm 6.8.0-webterm #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux" };
    }
    if (args.includes("-r")) return { out: "6.8.0-webterm" };
    if (args.includes("-m")) return { out: "x86_64" };
    return { out: "Linux" };
  },

  hostname() { return { out: "webterm" }; },

  date(sh, args) {
    const d = new Date();
    if (args[0] && args[0].startsWith("+")) {
      return { out: args[0].slice(1).replace(/%Y/g, d.getFullYear()).replace(/%m/g, String(d.getMonth() + 1).padStart(2, "0")).replace(/%d/g, String(d.getDate()).padStart(2, "0")).replace(/%H/g, String(d.getHours()).padStart(2, "0")).replace(/%M/g, String(d.getMinutes()).padStart(2, "0")).replace(/%S/g, String(d.getSeconds()).padStart(2, "0")) };
    }
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return { out: `${days[d.getDay()]} ${months[d.getMonth()]} ${String(d.getDate()).padStart(2, " ")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")} UTC ${d.getFullYear()}` };
  },

  uptime() {
    return { out: " 12:00:00 up 1 day,  3:27,  1 user,  load average: 0.00, 0.01, 0.05" };
  },

  whoami(sh) { return { out: sh.isRoot ? "root" : "user" }; },
  who(sh) { return { out: "user     pts/0        2026-01-01 12:00 (:0)" }; },

  id(sh) {
    if (sh.isRoot) return { out: "uid=0(root) gid=0(root) groups=0(root)" };
    const gidMap = { user: 1000, finance: 1001, audit: 1002, staff: 1003 };
    const groups = sh.groups.map((g) => `${gidMap[g] ?? 1000}(${g})`).join(",");
    return { out: `uid=1000(user) gid=1000(user) groups=${groups}` };
  },

  env(sh) {
    return { out: Object.entries(sh.env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n") };
  },

  export(sh, args) {
    if (!args.length) return { out: Object.entries(sh.env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `declare -x ${k}="${v}"`).join("\n") };
    for (const a of args) {
      const idx = a.indexOf("=");
      if (idx > 0) {
        const key = a.slice(0, idx);
        const value = a.slice(idx + 1).replace(/^"(.*)"$/, "$1");
        sh.env[key] = value;
      }
    }
    return { out: "" };
  },

  alias(sh, args) {
    if (!args.length) {
      return { out: Object.entries(sh.aliases).map(([k, v]) => `alias ${k}='${v}'`).join("\n") };
    }
    const out = [];
    let code = 0;
    for (const a of args) {
      const idx = a.indexOf("=");
      if (idx > 0) {
        sh.aliases[a.slice(0, idx)] = a.slice(idx + 1).replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
      } else if (sh.aliases[a]) {
        out.push(`alias ${a}='${sh.aliases[a]}'`);
      } else {
        out.push(`bash: alias: ${a}: not found`);
        code = 1;
      }
    }
    return { out: out.join("\n"), code };
  },

  unalias(sh, args) {
    for (const a of args) delete sh.aliases[a];
    return { out: "" };
  },

  history(sh, args) {
    if (args.includes("-c")) { sh.history = []; return { out: "" }; }
    return { out: sh.history.map((h, i) => `${String(i + 1).padStart(5)}  ${h}`).join("\n") };
  },

  clear() { return { action: { type: "clear" } }; },

  reset() { return { action: { type: "clear" } }; },

  exit() { return { out: "logout", action: { type: "exit" } }; },
  logout() { return { out: "logout", action: { type: "exit" } }; },

  which(sh, args) {
    return { out: args.map((a) => COMMANDS[a] ? `/usr/bin/${a}` : `which: no ${a} in (${sh.env.PATH})`).join("\n") };
  },

  type(sh, args) {
    return {
      out: args.map((a) => {
        if (sh.aliases[a]) return `${a} is aliased to \`${sh.aliases[a]}'`;
        if (COMMANDS[a]) return `${a} is a shell builtin`;
        return `bash: type: ${a}: not found`;
      }).join("\n"),
    };
  },

  chmod(sh, args) {
    const { f, rest } = flags(args);
    if (rest.length < 2) return { err: "chmod: missing operand", code: 1 };
    const recursive = f.has("R");
    const modeArg = rest[0];
    const paths = rest.slice(1);
    const apply = (node) => {
      if (/^[0-7]{3,4}$/.test(modeArg)) {
        node.mode = parseInt(modeArg, 8);
      } else {
        let mode = node.mode;
        for (const clause of modeArg.split(",")) {
          const m = clause.match(/^([ugoa]*)([+=-])([rwx]*)$/);
          if (!m) continue;
          const who = m[1] || "a";
          const op = m[2];
          const perms = m[3];
          let bits = 0;
          for (const p of perms) {
            if (p === "r") bits |= 4;
            if (p === "w") bits |= 2;
            if (p === "x") bits |= 1;
          }
          const shiftFor = (w) => w === "u" ? 6 : w === "g" ? 3 : w === "o" ? 0 : 6;
          const targets = who === "a" ? ["u", "g", "o"] : who.split("");
          for (const w of targets) {
            const shift = shiftFor(w);
            const mask = 7 << shift;
            if (op === "+") mode |= bits << shift;
            else if (op === "-") mode &= ~(bits << shift);
            else mode = (mode & ~mask) | (bits << shift);
          }
        }
        node.mode = mode;
      }
      node.mtime = new Date();
    };
    const out = [];
    let code = 0;
    const walk = (abs) => {
      const res = sh.fs.lookup(abs);
      if (!res) return;
      apply(res.node);
      if (recursive && res.node.type === "dir") for (const e of sh.fs.list(abs) || []) walk(e.path);
    };
    for (const p of paths) {
      const abs = sh.fs.resolve(p, sh.cwd);
      if (!sh.fs.exists(abs)) { out.push(`${col(C.red, "chmod:")} cannot access '${p}': No such file or directory`); code = 1; continue; }
      const target = sh.fs.get(abs);
      if (!sh.isRoot && target && target.owner !== sh.user) {
        out.push(`${col(C.red, "chmod:")} changing permissions of '${p}': Operation not permitted`);
        code = 1;
        continue;
      }
      walk(abs);
    }
    return { out: out.join("\n"), code };
  },

  chown(sh, args) {
    const { rest } = flags(args);
    if (rest.length < 2) return { err: "chown: missing operand", code: 1 };
    if (!sh.isRoot) {
      return { err: `${col(C.red, "chown:")} changing ownership of '${rest[1]}': Operation not permitted`, code: 1 };
    }
    const spec = rest[0];
    const [owner, group] = spec.split(":");
    let code = 0;
    const out = [];
    for (const p of rest.slice(1)) {
      const abs = sh.fs.resolve(p, sh.cwd);
      if (sh.sudoMode && !(abs === "/home/user" || abs.startsWith("/home/user/"))) {
        out.push(`${col(C.red, "chown:")} changing ownership of '${p}': Operation not permitted`);
        code = 1;
        continue;
      }
      const res = sh.fs.stat(abs, "/");
      if (!res) { out.push(`${col(C.red, "chown:")} cannot access '${p}': No such file or directory`); code = 1; continue; }
      if (owner) res.node.owner = owner;
      if (group) res.node.group = group;
      res.node.mode &= ~(0o4000 | 0o2000);
    }
    return { out: out.join("\n"), code };
  },

  sudo(sh, args) {
    if (!args.length) return { err: "usage: sudo command", code: 1 };
    const allowed = new Set([
      "chown",
      "apt",
      "apt-get",
      "systemctl",
      "journalctl",
      "mount",
      "umount",
      "ip",
      "ifconfig",
      "lsblk",
      "date",
      "hostname",
    ]);
    const cmd = args[0];
    if (!allowed.has(cmd)) {
      return { err: `Sorry, user is not allowed to execute '${cmd}' as root on webterm.`, code: 1 };
    }
    const wasRoot = sh.isRoot;
    sh.isRoot = true;
    sh.sudoMode = true;
    sh.executed.push({ name: "sudo", args, cwd: sh.cwd, argv: ["sudo", ...args] });
    const res = sh.dispatchInternal(args, "");
    sh.isRoot = wasRoot;
    sh.sudoMode = false;
    return res;
  },

  su() {
    return { out: "su: Authentication failure\n(Use `sudo <command>` to run a single command as root.)", code: 1 };
  },

  man(sh, args) {
    if (!args.length) return { err: "What manual page do you want?", code: 1 };
    const page = MAN[args[0]] ?? (COMMANDS[args[0]] ? `${args[0]} — sandbox builtin.\n\nUsage: ${args[0]} [ARG]...` : null);
    if (!page) return { err: `No manual entry for ${args[0]}`, code: 1 };
    return { out: page };
  },

  help(sh, args) {
    if (args.length) {
      const page = MAN[args[0]] ?? (COMMANDS[args[0]] ? `${args[0]} — sandbox builtin.\n\nUsage: ${args[0]} [ARG]...` : null);
      if (!page) return { err: `bash: help: no help topics match '${args[0]}'. Try 'help' for the list.`, code: 1 };
      return { out: page };
    }
    return { out: HELP_TEXT };
  },

  seq(sh, args) {
    const nums = args.map((a) => parseInt(a, 10));
    if (!nums.length) return { err: "seq: missing operand", code: 1 };
    let from = 1, to = 1, step = 1;
    if (nums.length === 1) to = nums[0];
    else if (nums.length === 2) { from = nums[0]; to = nums[1]; }
    else { from = nums[0]; step = nums[1]; to = nums[2]; }
    if (step === 0) return { err: "seq: step cannot be 0", code: 1 };
    const out = [];
    if (step > 0) for (let n = from; n <= to; n += step) out.push(String(n));
    else for (let n = from; n >= to; n += step) out.push(String(n));
    return { out: out.join("\n") };
  },

  yes(sh, args) {
    const text = args.length ? args.join(" ") : "y";
    return { out: new Array(20).fill(text).join("\n") + "\n(stopped after 20 lines — simulated pipe closed)" };
  },

  base64(sh, args) {
    const { f, rest } = flags(args);
    const input = readInputFiles(sh, rest, sh.stdin ?? "");
    const text = input.parts.map((p) => p.content).join("");
    if (f.has("d")) {
      try { return { out: atob(text.trim()) }; } catch { return { err: "base64: invalid input", code: 1 }; }
    }
    return { out: btoa(unescape(encodeURIComponent(text))) };
  },

  tee(sh, args) {
    const { f, rest } = flags(args);
    const text = sh.stdin ?? "";
    const errors = [];
    let code = 0;
    for (const file of rest) {
      const abs = sh.fs.resolve(file, sh.cwd);
      const exists = sh.fs.exists(abs);
      const writable = exists
        ? sh.canAccessPath(abs, "w")
        : sh.canAccessPath(sh.fs.parent(abs), "w");
      if (!writable) {
        errors.push(`${col(C.red, "tee:")} ${file}: Permission denied`);
        code = 1;
        continue;
      }
      if (f.has("a")) sh.fs.appendFile(abs, text, "/");
      else sh.fs.writeFile(abs, text, "/");
    }
    return { out: text.replace(/\n$/, ""), err: errors.join("\n"), code };
  },

  vim(sh, args) {
    if (!args.length) return { err: "Vim: Warning: Output is not to a terminal\nVim: Warning: Input is not from a terminal", code: 1 };
    const abs = sh.fs.resolve(args[0], sh.cwd);
    const existing = sh.fs.stat(abs, "/");
    if (existing && existing.node.type === "dir") {
      return { err: `Vim: E502: "${args[0]}" is a directory`, code: 1 };
    }
    if (existing && !sh.canAccessPath(abs, "r")) {
      return { err: `Vim: E212: Can't open file for reading: Permission denied`, code: 1 };
    }
    if (existing && !sh.canAccessPath(abs, "w")) {
      return { err: `Vim: E45: 'readonly' option is set (add ! to override)`, code: 1 };
    }
    if (!existing && !sh.canAccessPath(sh.fs.parent(abs), "w")) {
      return { err: `Vim: E212: Can't open file for writing: Permission denied`, code: 1 };
    }
    return { action: { type: "editor", path: abs, name: args[0] } };
  },

  vi(sh, args) { return COMMANDS.vim(sh, args); },
  nano(sh, args) {
    if (!args.length) return { err: "nano: missing file operand", code: 1 };
    const abs = sh.fs.resolve(args[0], sh.cwd);
    const existing = sh.fs.stat(abs, "/");
    if (existing && !sh.canAccessPath(abs, "r")) {
      return { err: `nano: Permission denied`, code: 1 };
    }
    if (existing && !sh.canAccessPath(abs, "w")) {
      return { err: `nano: Permission denied`, code: 1 };
    }
    if (!existing && !sh.canAccessPath(sh.fs.parent(abs), "w")) {
      return { err: `nano: Permission denied`, code: 1 };
    }
    return { action: { type: "editor", path: abs, name: args[0] } };
  },

  git(sh, args) {
    const res = gitCommand(sh, args);
    if (res.err) return { err: res.err, code: 1 };
    return { out: res.out ?? "" };
  },

  tutorial(sh, args) {
    return { action: { type: "tutorial", args } };
  },

  umask(sh, args) {
    if (!args.length) return { out: "0" + sh.umask.toString(8).padStart(3, "0") };
    if (args[0] === "-S") {
      const m = ~sh.umask & 0o777;
      const part = (shift) => `${(m >> (shift + 2)) & 1 ? "r" : "-"}${(m >> (shift + 1)) & 1 ? "w" : "-"}${(m >> shift) & 1 ? "x" : "-"}`;
      return { out: `u=${part(6)},g=${part(3)},o=${part(0)}` };
    }
    const val = args[0];
    if (!/^[0-7]{1,4}$/.test(val)) {
      return { err: `bash: umask: ${val}: octal number out of range`, code: 1 };
    }
    sh.umask = parseInt(val, 8) & 0o777;
    return { out: "" };
  },

  start() {
    return { action: { type: "exercise", cmd: "start" } };
  },

  restart() {
    return { action: { type: "exercise", cmd: "restart" } };
  },

  exercise() {
    return { action: { type: "exercise-list" } };
  },

  ctf(sh, args) {
    return { action: { type: "ctf", args } };
  },

  bash(sh, args) {
    const cIdx = args.indexOf("-c");
    if (cIdx >= 0) {
      const cmd = args[cIdx + 1] ?? "";
      const res = sh.run(cmd, { nested: true });
      return { out: res.out, code: res.code };
    }
    const file = args.find((a) => !a.startsWith("-"));
    if (!file) return { out: "" };
    return sh.runScript(file);
  },

  sh(sh, args) { return COMMANDS.bash(sh, args); },

  source(sh, args) {
    if (!args.length) return { err: "bash: source: filename argument required", code: 2 };
    return sh.runScript(args[0]);
  },
};

COMMANDS["."] = COMMANDS.source;

const HELP_TEXT = [
  `${col("1;36", "WebTerm")} — available commands:`,
  "",
  `  ${col(C.cyan, "Files")}         ls cd pwd cat cp mv rm mkdir rmdir touch ln find tree stat`,
  `  ${col(C.cyan, "Paths")}         basename dirname realpath readlink file`,
  `  ${col(C.cyan, "Text")}          grep sed awk sort uniq head tail wc cut tr diff echo printf tee nl tac rev xxd`,
  `  ${col(C.cyan, "Permissions")}   chmod chown sudo whoami id groups`,
  `  ${col(C.cyan, "Processes")}     ps top kill jobs df du free uname hostname date uptime lscpu arch nproc cal`,
  `  ${col(C.cyan, "Network")}       ping curl wget ip ifconfig`,
  `  ${col(C.cyan, "System")}        systemctl apt mount lsblk printenv`,
  `  ${col(C.cyan, "Archives")}      tar zip unzip gzip`,
  `  ${col(C.cyan, "Editors")}       vim vi nano less more`,
  `  ${col(C.cyan, "Version ctrl")}  git`,
  `  ${col(C.cyan, "Shell")}         alias export env history clear help man which type source bash`,
  `  ${col(C.cyan, "Learning")}      tutorial exercise ctf start restart`,
  "",
  `Type ${col(C.yellow, "help <command>")} or ${col(C.yellow, "man <command>")} for details.`,
  `Type ${col(C.yellow, "tutorial")} to start a guided lesson.`,
].join("\n");

const MAN = {
  ls: "ls — list directory contents\n\nUsage: ls [OPTION]... [FILE]...\nOptions: -l long format, -a include hidden, -h human sizes, -R recursive, -1 one per line",
  cd: "cd — change the shell working directory\n\nUsage: cd [DIRECTORY]\nUse `cd -` to return to the previous directory.",
  pwd: "pwd — print name of current/working directory\n\nUsage: pwd",
  cat: "cat — concatenate files and print on the standard output\n\nUsage: cat [-n] [FILE]...",
  grep: "grep — print lines matching a pattern\n\nUsage: grep [-i] [-n] [-v] [-c] [-l] [-r] PATTERN [FILE]...",
  sed: "sed — stream editor for filtering and transforming text\n\nUsage: sed [-i] 's/pattern/replacement/[g]' [FILE]...",
  awk: "awk — pattern scanning and processing language\n\nUsage: awk [-F fs] '{print $1, $2}' [FILE]...",
  sort: "sort — sort lines of text files\n\nUsage: sort [-r] [-n] [-u] [FILE]...",
  uniq: "uniq — report or omit repeated lines\n\nUsage: uniq [-c] [-d] [-u] [FILE]...",
  wc: "wc — print newline, word, and byte counts\n\nUsage: wc [-l] [-w] [-c] [FILE]...",
  head: "head — output the first part of files\n\nUsage: head [-n N] [FILE]...",
  tail: "tail — output the last part of files\n\nUsage: tail [-n N] [FILE]...",
  chmod: "chmod — change file mode bits\n\nUsage: chmod [-R] MODE FILE...\nMODE can be octal (755) or symbolic (u+x, go-w).",
  chown: "chown — change file owner and group\n\nUsage: sudo chown OWNER[:GROUP] FILE...",
  sudo: "sudo — execute a command as another user\n\nUsage: sudo COMMAND [ARG]...",
  find: "find — search for files in a directory hierarchy\n\nUsage: find [PATH] [-name PATTERN] [-type f|d] [-maxdepth N]",
  tree: "tree — list contents of directories in a tree-like format\n\nUsage: tree [-a] [-L LEVEL] [DIRECTORY]",
  rm: "rm — remove files or directories\n\nUsage: rm [-r] [-f] FILE...\nCareful: `rm -rf /` triggers the sandbox blue screen (your real files are safe).",
  cp: "cp — copy files and directories\n\nUsage: cp [-r] SOURCE DEST",
  mv: "mv — move (rename) files\n\nUsage: mv SOURCE DEST",
  mkdir: "mkdir — make directories\n\nUsage: mkdir [-p] DIRECTORY...",
  touch: "touch — change file timestamps / create empty files\n\nUsage: touch FILE...",
  echo: "echo — display a line of text\n\nUsage: echo [-n] [-e] [STRING]...",
  ps: "ps — report a snapshot of the current processes\n\nUsage: ps",
  top: "top — display Linux processes\n\nUsage: top",
  kill: "kill — send a signal to a process\n\nUsage: kill [-9] PID...",
  df: "df — report file system disk space usage\n\nUsage: df",
  du: "du — estimate file space usage\n\nUsage: du [-s] [-h] [FILE]...",
  free: "free — display amount of free and used memory\n\nUsage: free",
  uname: "uname — print system information\n\nUsage: uname [-a] [-r] [-m]",
  git: "git — the stupid content tracker\n\nUsage: git <command> [<args>]\nTry: git init, git status, git add ., git commit -m \"msg\", git log --oneline, git branch",
  vim: "vim — Vi IMproved, a programmer's text editor\n\nUsage: vim FILE\nCommands: i insert, Esc normal, :w write, :q quit, :wq write & quit, :q! force quit",
  tutorial: "tutorial — start an interactive learning tutorial\n\nUsage: tutorial [basics|files|git]\nRun `tutorial` with no arguments to list tutorials.",
  exercise: "exercise — list the permission exercises and their status\n\nUsage: exercise",
  start: "start — start the exercise or CTF challenge in the current folder\n\nUsage: cd ~/exercise/exercise1 && start\n       cd ~/ctf/easy/01-shared-folder && start\nCreates the target file(s) and begins the mission.",
  restart: "restart — reset the current exercise or CTF challenge to its initial state\n\nUsage: cd ~/exercise/exercise1 && restart\n       cd ~/ctf/easy/01-shared-folder && restart\nAfter restart, run `start` again to retry.",
  ctf: "ctf - MBC: After Hours mini CTF\n\nUsage: ctf [list|score|start|hint|reset|submit]\n  ctf submit MBC{...}\n  ctf submit --file <path>",
  umask: "umask — set or display the file mode creation mask\n\nUsage: umask [MODE]\nExample: umask 027  -> new files 640, new folders 750",
  stat: "stat — display file status\n\nUsage: stat [-c FORMAT] FILE...\nFormats: %a octal, %A symbolic, %U owner, %G group, %n name, %s size",
  help: "help — display information about builtin commands\n\nUsage: help [COMMAND]",
  man: "man — an interface to the system reference manuals\n\nUsage: man COMMAND",
  history: "history — display the command history\n\nUsage: history [-c]",
  alias: "alias — define or display aliases\n\nUsage: alias [name='value']",
  tar: "tar — manipulate archive files (simulated)\n\nUsage: tar [-c|-x|-t] [-f ARCHIVE] [FILE]...",
  gzip: "gzip — compress or expand files (simulated)\n\nUsage: gzip [-d] FILE",
  zip: "zip — package and compress files (simulated)\n\nUsage: zip ARCHIVE FILE...",
  unzip: "unzip — extract compressed files (simulated)\n\nUsage: unzip ARCHIVE",
};

/* ----------------------------- archives ----------------------------- */

function b64EncodeText(text) {
  let bin = "";
  for (const byte of new TextEncoder().encode(String(text))) bin += String.fromCharCode(byte);
  return btoa(bin);
}

function b64DecodeText(text) {
  const bin = atob(String(text));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const archiveJson = (files) =>
  JSON.stringify(
    {
      type: "webterm-archive",
      encoding: "base64",
      files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, b64EncodeText(content)])),
    },
    null,
    2
  );

function doTar(sh, args) {
  let create = false;
  let list = false;
  let extract = false;
  let toStdout = false;
  let archive = null;
  const files = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--file=")) { archive = a.slice(7); continue; }
    if (a === "--create") { create = true; continue; }
    if (a === "--list") { list = true; continue; }
    if (a === "--extract") { extract = true; continue; }
    if (a === "--to-stdout") { toStdout = true; continue; }
    if (a === "-f" || a === "--file") { archive = args[++i] ?? null; continue; }
    if (a.startsWith("-") && a.length > 1 && !/^-\d/.test(a)) {
      const fl = a.slice(1);
      if (fl.includes("c")) create = true;
      if (fl.includes("t")) list = true;
      if (fl.includes("x")) extract = true;
      if (fl.includes("O")) toStdout = true;
      if (fl.includes("f")) { archive = args[++i] ?? null; }
      continue;
    }
    files.push(a);
  }

  if (create) {
    if (!archive) archive = "archive.tar";
    const payload = {};
    const add = (absPath, rel) => {
      const n = sh.fs.get(absPath);
      if (!n) return;
      if (!sh.canAccessPath(absPath, "r")) return;
      if (n.type === "dir") {
        for (const e of sh.fs.list(absPath) || []) add(e.path, rel.replace(/\/$/, "") + "/" + e.name);
      } else if (n.type === "file") {
        payload[rel] = n.content ?? "";
      }
    };
    for (const file of files) add(sh.fs.resolve(file, sh.cwd), file.replace(/\/$/, ""));
    const archiveAbs = sh.fs.resolve(archive, sh.cwd);
    const archiveExists = sh.fs.exists(archiveAbs);
    const archiveWritable = archiveExists
      ? sh.canAccessPath(archiveAbs, "w")
      : sh.canAccessPath(sh.fs.parent(archiveAbs), "w");
    if (!archiveWritable) return { err: `tar: ${archive}: Permission denied`, code: 2 };
    sh.fs.writeFile(archive, archiveJson(payload), sh.cwd);
    return { out: "" };
  }
  if (!archive) return { err: "tar: no archive specified", code: 2 };
  const archiveAbs = sh.fs.resolve(archive, sh.cwd);
  if (!sh.canAccessPath(archiveAbs, "r")) return { err: `tar: ${archive}: Permission denied`, code: 2 };
  const res = sh.fs.readFile(archive, sh.cwd);
  if (!res.ok) return { err: `tar: ${archive}: Cannot open: No such file or directory`, code: 2 };
  let parsed;
  try { parsed = JSON.parse(res.content); } catch { return { err: `tar: ${archive}: not a valid archive`, code: 2 }; }
  let payload = parsed.files;
  const encoding = parsed.encoding || "";
  if (!payload || typeof payload !== "object") return { err: `tar: ${archive}: not a valid archive`, code: 2 };
  const decodeContent = (v) => (encoding === "base64" ? b64DecodeText(v) : v);
  if (list) return { out: Object.keys(payload).join("\n") };
  if (toStdout) {
    const names = files.length ? files : Object.keys(payload);
    return { out: names.map((n) => decodeContent(payload[n] ?? "")).join("") };
  }
  if (extract) {
    const errs = [];
    let code = 0;
    for (const [name, content] of Object.entries(payload)) {
      const abs = sh.fs.resolve(name, sh.cwd);
      const exists = sh.fs.exists(abs);
      const writable = exists
        ? sh.canAccessPath(abs, "w")
        : sh.canAccessPath(sh.fs.parent(abs), "w");
      if (!writable) {
        errs.push(`${col(C.red, "tar:")} ${name}: Permission denied`);
        code = 1;
        continue;
      }
      sh.fs.mkdir(sh.fs.parent(abs), "/", { parents: true });
      sh.fs.writeFile(abs, decodeContent(content), "/");
    }
    return { out: "", err: errs.join("\n"), code };
  }
  return { err: "tar: You must specify one of -c, -t or -x", code: 2 };
}

COMMANDS.tar = doTar;

COMMANDS.gzip = (sh, args) => {
  const decompress = args.includes("-d");
  const files = args.filter((a) => !a.startsWith("-"));
  if (!files.length) return { err: "gzip: compressed data not read from a terminal", code: 1 };
  let code = 0;
  for (const file of files) {
    const abs = sh.fs.resolve(file, sh.cwd);
    if (!sh.canAccessPath(abs, "r")) { code = 1; continue; }
    if (decompress) {
      if (!file.endsWith(".gz")) { code = 1; continue; }
      const target = file.slice(0, -3);
      const targetAbs = sh.fs.resolve(target, sh.cwd);
      const targetExists = sh.fs.exists(targetAbs);
      const targetWritable = targetExists
        ? sh.canAccessPath(targetAbs, "w")
        : sh.canAccessPath(sh.fs.parent(targetAbs), "w");
      if (!targetWritable) { code = 1; continue; }
      const res = sh.fs.readFile(file, sh.cwd);
      if (!res.ok) { code = 1; continue; }
      sh.fs.writeFile(target, res.content, sh.cwd);
      sh.fs.remove(file, sh.cwd);
    } else {
      const target = file + ".gz";
      const targetAbs = sh.fs.resolve(target, sh.cwd);
      const targetExists = sh.fs.exists(targetAbs);
      const targetWritable = targetExists
        ? sh.canAccessPath(targetAbs, "w")
        : sh.canAccessPath(sh.fs.parent(targetAbs), "w");
      if (!targetWritable) { code = 1; continue; }
      const res = sh.fs.readFile(file, sh.cwd);
      if (!res.ok) { code = 1; continue; }
      sh.fs.writeFile(target, res.content, sh.cwd);
      sh.fs.remove(file, sh.cwd);
    }
  }
  return { code };
};

COMMANDS.zip = (sh, args) => {
  const files = args.filter((a) => !a.startsWith("-"));
  if (files.length < 2) return { err: "zip: need an archive name and at least one file", code: 1 };
  const archive = files[0];
  const archiveAbs = sh.fs.resolve(archive, sh.cwd);
  const archiveExists = sh.fs.exists(archiveAbs);
  const archiveWritable = archiveExists
    ? sh.canAccessPath(archiveAbs, "w")
    : sh.canAccessPath(sh.fs.parent(archiveAbs), "w");
  if (!archiveWritable) return { err: `zip: ${archive}: Permission denied`, code: 1 };
  const payload = {};
  for (const file of files.slice(1)) {
    const abs = sh.fs.resolve(file, sh.cwd);
    if (!sh.canAccessPath(abs, "r")) continue;
    const res = sh.fs.readFile(file, sh.cwd);
    if (res.ok) payload[file] = res.content;
  }
  sh.fs.writeFile(archive, archiveJson(payload), sh.cwd);
  return { out: files.slice(1).map((f) => `  adding: ${f}`).join("\n") };
};

COMMANDS.unzip = (sh, args) => {
  const files = args.filter((a) => !a.startsWith("-"));
  if (!files.length) return { err: "unzip: missing archive name", code: 1 };
  if (!sh.canAccessPath(sh.fs.resolve(files[0], sh.cwd), "r")) return { err: `unzip: cannot find or open ${files[0]}`, code: 1 };
  const res = sh.fs.readFile(files[0], sh.cwd);
  if (!res.ok) return { err: `unzip: cannot find or open ${files[0]}`, code: 1 };
  let parsed;
  try { parsed = JSON.parse(res.content); } catch { return { err: "unzip: not a valid archive", code: 1 }; }
  const payload = parsed.files || {};
  const encoding = parsed.encoding || "";
  const out = [];
  const errs = [];
  let code = 0;
  for (const [name, content] of Object.entries(payload)) {
    const abs = sh.fs.resolve(name, sh.cwd);
    const exists = sh.fs.exists(abs);
    const writable = exists
      ? sh.canAccessPath(abs, "w")
      : sh.canAccessPath(sh.fs.parent(abs), "w");
    if (!writable) {
      errs.push(`unzip: ${name}: Permission denied`);
      code = 1;
      continue;
    }
    sh.fs.mkdir(sh.fs.parent(abs), "/", { parents: true });
    sh.fs.writeFile(abs, encoding === "base64" ? b64DecodeText(content) : content, "/");
    out.push(`  inflating: ${name}`);
  }
  return { out: out.join("\n"), err: errs.join("\n"), code };
};

/* ----------------------------- Shell class ----------------------------- */

function expandWord(word, env, lastCode, positional = []) {
  return word.replace(/\$([A-Za-z_]\w*|\{[^}]+\}|\?|\d+|[@#])/g, (m, name) => {
    if (name === "?") return String(lastCode);
    if (name === "@") return positional.slice(1).join(" ");
    if (name === "#") return String(Math.max(0, positional.length - 1));
    if (/^\d+$/.test(name)) return positional[Number(name)] ?? "";
    if (name.startsWith("{")) name = name.slice(1, -1);
    return env[name] ?? "";
  });
}

export class Shell {
  constructor(fs = new VirtualFS()) {
    this.fs = fs;
    this.cwd = "/home/user";
    this.env = {
      USER: "user",
      LOGNAME: "user",
      HOME: "/home/user",
      HOSTNAME: "webterm",
      SHELL: "/bin/bash",
      PWD: "/home/user",
      OLDPWD: "",
      PATH: "/usr/local/bin:/usr/bin:/bin",
      TERM: "xterm-256color",
      LANG: "en_US.UTF-8",
      EDITOR: "vim",
      PS1: "user@webterm:\\w\\$ ",
    };
    this.aliases = { ll: "ls -la", la: "ls -a", "..": "cd .." };
    this.history = [];
    this.executed = [];
    this.isRoot = false;
    this.user = "user";
    this.groups = ["user", "finance", "audit", "staff"];
    this.positional = [];
    this.sudoMode = false;
    this.umask = 0o022;
    this.lastExitCode = 0;
    this.stdin = "";
    this.onCommand = null;
    this.onFsChange = null;
  }

  canAccess(node, action) {
    return canAccess(node, action, { user: this.user, groups: this.groups, isRoot: this.isRoot });
  }

  canAccessPath(absPath, action) {
    const norm = this.fs.normalize(absPath);
    const root = this.fs.lookup("/");
    if (norm === "/") return !!root && this.canAccess(root.node, action);
    if (!root || !this.canAccess(root.node, "x")) return false;
    const segs = norm.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < segs.length; i++) {
      cur += "/" + segs[i];
      const res = this.fs.lookup(cur);
      if (!res) return false;
      if (i < segs.length - 1) {
        if (res.node.type !== "dir") return false;
        if (!this.canAccess(res.node, "x")) return false;
      } else {
        return this.canAccess(res.node, action);
      }
    }
    return false;
  }

  canTraversePath(absPath) {
    const norm = this.fs.normalize(absPath);
    const root = this.fs.lookup("/");
    if (norm === "/") return !!root && this.canAccess(root.node, "x");
    if (!root || !this.canAccess(root.node, "x")) return false;
    const segs = norm.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < segs.length; i++) {
      cur += "/" + segs[i];
      const res = this.fs.lookup(cur);
      if (!res) return false;
      if (i < segs.length - 1) {
        if (res.node.type !== "dir") return false;
        if (!this.canAccess(res.node, "x")) return false;
      }
    }
    return true;
  }

  prompt() {
    const home = this.env.HOME;
    let display = this.cwd;
    if (this.cwd === home) display = "~";
    else if (this.cwd.startsWith(home + "/")) display = "~" + this.cwd.slice(home.length);
    return `user@webterm:${display}$\u00A0`;
  }

  commandNames() {
    return Object.keys(COMMANDS);
  }

  dispatchInternal(argv, stdin) {
    const expanded = argv.map((w) => expandWord(w, this.env, this.lastExitCode, this.positional));
    if (!expanded.length) return { out: "", code: 0 };
    let [cmd, ...args] = expanded;
    if (this.aliases[cmd]) {
      const aliasTokens = tokenize(this.aliases[cmd]).filter((t) => t.t === "word").map((t) => t.v);
      return this.dispatchInternal([...aliasTokens, ...args], stdin);
    }
    this.executed.push({ name: cmd, args, cwd: this.cwd, argv: [cmd, ...args] });
    const fn = COMMANDS[cmd];
    if (fn) {
      const prevStdin = this.stdin;
      this.stdin = stdin ?? "";
      try {
        const res = fn(this, args, stdin) ?? {};
        return { out: res.out ?? "", err: res.err ?? "", code: res.code ?? 0, action: res.action };
      } catch (err) {
        return { err: `bash: ${cmd}: ${err.message}`, code: 1 };
      } finally {
        this.stdin = prevStdin;
      }
    }
    const looksLikePath = cmd.includes("/");
    if (looksLikePath) {
      const abs = this.fs.resolve(cmd, this.cwd);
      const res = this.fs.stat(abs, "/");
      if (res && res.node.type === "file") {
        if (!this.canAccessPath(abs, "x")) return { err: `bash: ${cmd}: Permission denied`, code: 126 };
        const prev = { isRoot: this.isRoot, user: this.user, groups: this.groups, positional: this.positional };
        if (res.node.mode & 0o4000) {
          this.user = res.node.owner;
          this.isRoot = res.node.owner === "root";
          this.groups = [res.node.owner, res.node.group];
        }
        if (res.node.mode & 0o2000) {
          this.groups = [...new Set([...this.groups, res.node.group])];
        }
        try {
          return this.runScript(abs, args);
        } finally {
          this.isRoot = prev.isRoot;
          this.user = prev.user;
          this.groups = prev.groups;
          this.positional = prev.positional;
        }
      }
    }
    return { err: `bash: ${cmd}: command not found`, code: 127 };
  }

  runScript(path, argv = []) {
    const abs = this.fs.resolve(path, this.cwd);
    if (!this.canAccessPath(abs, "r")) return { err: `bash: ${path}: Permission denied`, code: 1 };
    const res = this.fs.readFile(abs, "/");
    if (!res.ok) return { err: `bash: ${path}: ${res.error}`, code: 1 };
    const prevPositional = this.positional;
    this.positional = [abs, ...argv];
    const lines = res.content.split("\n").filter((l) => l && !l.startsWith("#!"));
    let out = "";
    let code = 0;
    try {
      for (const line of lines) {
        const r = this.run(line, { nested: true });
        if (r.out) out += (out && !out.endsWith("\n") ? "\n" : "") + r.out;
        code = r.code;
        if (r.action) return { out, action: r.action, code };
      }
    } finally {
      this.positional = prevPositional;
    }
    return { out, code };
  }

  run(input, { nested = false } = {}) {
    if (!nested && input.trim()) this.history.push(input);
    const trimmed = input.trim();
    if (!trimmed) return { out: "", code: this.lastExitCode, action: null };

    const tokens = tokenize(trimmed);
    if (!tokens.length) return { out: "", code: this.lastExitCode, action: null };
    const segments = parseSegments(tokens);

    let out = "";
    let code = this.lastExitCode;
    const append = (text) => {
      if (!text) return;
      if (out && !out.endsWith("\n")) out += "\n";
      out += text;
      if (out && !out.endsWith("\n")) out += "\n";
    };

    for (const seg of segments) {
      if (seg.connector === "&&" && code !== 0) continue;
      if (seg.connector === "||" && code === 0) continue;
      const res = this.runPipeline(seg.pipeline);
      code = res.code;
      if (res.err) append(res.err);
      if (res.action) {
        this.lastExitCode = code;
        if (this.onCommand) this.onCommand({ input, argv: res.argv ?? [], cwd: this.cwd, code, action: res.action });
        return { out, code, action: res.action };
      }
      if (res.out) append(res.out);
      if (this.onCommand) this.onCommand({ input, argv: res.argv ?? [], cwd: this.cwd, code, action: null });
    }

    this.lastExitCode = code;
    return { out, code, action: null };
  }

  runPipeline(pipeline) {
    let stdin = "";
    let code = 0;
    let err = "";
    let finalOut = "";
    let lastArgv = [];
    for (let idx = 0; idx < pipeline.length; idx++) {
      const stage = pipeline[idx];
      const isLast = idx === pipeline.length - 1;
      let argv = stage.argv.map((w) => expandWord(w, this.env, this.lastExitCode, this.positional));
      if (!argv.length) continue;
      lastArgv = argv;
      if (stage.redir.in) {
        const inAbs = this.fs.resolve(stage.redir.in, this.cwd);
        if (!this.canAccessPath(inAbs, "r")) {
          err += (err && !err.endsWith("\n") ? "\n" : "") + `bash: ${stage.redir.in}: Permission denied`;
          code = 1;
          continue;
        }
        const res = this.fs.readFile(stage.redir.in, this.cwd);
        if (!res.ok) { err += `bash: ${stage.redir.in}: ${res.error}`; code = 1; continue; }
        stdin = res.content;
      }
      const res = this.dispatchInternal(argv, stdin);
      if (res.action) return { ...res, argv: lastArgv };
      code = res.code ?? 0;
      if (res.err) err += (err && !err.endsWith("\n") ? "\n" : "") + res.err;
      if (stage.redir.out || stage.redir.append) {
        const target = stage.redir.out || stage.redir.append;
        const targetAbs = this.fs.resolve(target, this.cwd);
        const exists = this.fs.exists(targetAbs);
        const writable = exists
          ? this.canAccessPath(targetAbs, "w")
          : this.canAccessPath(this.fs.parent(targetAbs), "w");
        if (!writable) {
          err += (err && !err.endsWith("\n") ? "\n" : "") + `${target}: Permission denied`;
          code = 1;
        } else {
          const written = stage.redir.out
            ? this.fs.writeFile(target, res.out ?? "", this.cwd)
            : this.fs.appendFile(target, res.out ?? "", this.cwd);
          if (written && written.ok && written.created) written.node.mode = 0o666 & ~this.umask;
        }
        stdin = "";
        finalOut = "";
      } else if (isLast) {
        finalOut = res.out ?? "";
      } else {
        stdin = res.out ?? "";
      }
    }
    return { out: finalOut, err, code, argv: lastArgv };
  }
}
