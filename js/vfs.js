// In-browser virtual file system. Everything lives in memory and is reset
// on page reload, so destructive experiments are always safe.

import { EXERCISES, EXERCISE_OVERVIEW } from "./exercises.js";
import { CTF_CHALLENGES, CTF_OVERVIEW, CTF_ROOT } from "./ctf.js";

function now() {
  return new Date();
}

export function dir(name, children = {}) {
  const node = {
    type: "dir",
    name,
    children: new Map(),
    mode: 0o755,
    owner: "user",
    group: "user",
    mtime: now(),
  };
  for (const [key, value] of Object.entries(children)) {
    node.children.set(key, value);
  }
  return node;
}

export function file(name, content = "", mode = 0o644) {
  return {
    type: "file",
    name,
    content,
    mode,
    owner: "user",
    group: "user",
    mtime: now(),
  };
}

export function symlink(name, target) {
  return {
    type: "symlink",
    name,
    target,
    mode: 0o777,
    owner: "user",
    group: "user",
    mtime: now(),
  };
}

export function cloneNode(node, name = node.name) {
  const copy = { ...node, name, mtime: now() };
  if (node.type === "dir") {
    copy.children = new Map();
    for (const [k, v] of node.children) copy.children.set(k, cloneNode(v, k));
  }
  return copy;
}

// ~/ctf/<kategori>_(level)/challN/instruction.txt, disusun dari ch.dir di ctf.js.
function buildCtfDir() {
  const ctf = dir("ctf", { "instruction.txt": file("instruction.txt", CTF_OVERVIEW) });
  for (const ch of CTF_CHALLENGES) {
    const [category, slug] = ch.dir.slice(CTF_ROOT.length + 1).split("/");
    if (!ctf.children.has(category)) ctf.children.set(category, dir(category));
    ctf.children.get(category).children.set(slug, dir(slug, { "instruction.txt": file("instruction.txt", ch.instruction) }));
  }
  return ctf;
}

export class VirtualFS {
  constructor() {
    this.root = this.buildDefault();
  }

  normalize(path) {
    const abs = path.startsWith("/");
    const parts = [];
    for (const seg of path.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        if (parts.length) parts.pop();
      } else {
        parts.push(seg);
      }
    }
    const joined = parts.join("/");
    if (abs) return "/" + joined;
    return joined;
  }

  resolve(path, cwd = "/home/user") {
    let p = path == null ? "." : String(path);
    if (p === "~") p = "/home/user";
    else if (p.startsWith("~/")) p = "/home/user/" + p.slice(2);
    if (!p.startsWith("/")) p = (cwd === "/" ? "" : cwd) + "/" + p;
    return this.normalize(p);
  }

  lookup(path) {
    return this._lookup(this.normalize(path), 0);
  }

  _lookup(path, depth) {
    if (depth > 32) return null;
    const segs = path.split("/").filter(Boolean);
    let node = this.root;
    let cur = "/";
    for (let i = 0; i < segs.length; i++) {
      if (node.type !== "dir") return null;
      const child = node.children.get(segs[i]);
      if (!child) return null;
      if (child.type === "symlink") {
        const target = child.target.startsWith("/")
          ? child.target
          : this.normalize((cur === "/" ? "" : cur) + "/" + child.target);
        const rest = segs.slice(i + 1).join("/");
        const combined = rest ? `${target}/${rest}` : target;
        return this._lookup(this.normalize(combined), depth + 1);
      }
      node = child;
      cur = cur === "/" ? "/" + segs[i] : cur + "/" + segs[i];
    }
    return { node, path: cur };
  }

  get(path, cwd) {
    const res = this.lookup(this.resolve(path, cwd));
    return res ? res.node : null;
  }

  stat(path, cwd) {
    return this.lookup(this.resolve(path, cwd));
  }

  lstat(path, cwd) {
    const abs = this.resolve(path, cwd);
    if (abs === "/") return { node: this.root, path: "/" };
    const parent = this.lookup(this.parent(abs));
    if (!parent || parent.node.type !== "dir") return null;
    const node = parent.node.children.get(this.basename(abs));
    if (!node) return null;
    return { node, path: abs };
  }

  exists(path, cwd) {
    return !!this.stat(path, cwd);
  }

  isDir(path, cwd) {
    const n = this.get(path, cwd);
    return !!n && n.type === "dir";
  }

  list(path, cwd) {
    const res = this.stat(path, cwd);
    if (!res || res.node.type !== "dir") return null;
    const out = [];
    for (const [name, node] of res.node.children) {
      out.push({ name, node, path: res.path === "/" ? "/" + name : res.path + "/" + name });
    }
    return out;
  }

  parent(path) {
    const norm = this.normalize(path);
    if (norm === "/") return "/";
    const idx = norm.lastIndexOf("/");
    return idx <= 0 ? "/" : norm.slice(0, idx);
  }

  basename(path) {
    const norm = this.normalize(path);
    if (norm === "/") return "/";
    return norm.slice(norm.lastIndexOf("/") + 1);
  }

  touchNode(node) {
    node.mtime = now();
    return node;
  }

  mkdir(path, cwd, { parents = false } = {}) {
    const abs = this.resolve(path, cwd);
    if (abs === "/") return { ok: false, error: "File exists" };
    if (this.exists(abs)) {
      return { ok: false, error: parents ? null : "File exists" };
    }
    const parent = this.parent(abs);
    const parentRes = this.lookup(parent);
    if (!parentRes) {
      if (!parents) return { ok: false, error: "No such file or directory" };
      const segments = abs.split("/").filter(Boolean);
      let cur = "";
      for (const seg of segments) {
        cur += "/" + seg;
        if (!this.exists(cur)) {
          const res = this.mkdir(cur, "/", { parents: false });
          if (!res.ok && res.error) return res;
        }
      }
      return { ok: true, path: abs };
    }
    if (parentRes.node.type !== "dir") {
      return { ok: false, error: "Not a directory" };
    }
    const node = dir(this.basename(abs));
    parentRes.node.children.set(node.name, node);
    this.touchNode(parentRes.node);
    return { ok: true, path: abs, node };
  }

  writeFile(path, content, cwd, { create = true } = {}) {
    const abs = this.resolve(path, cwd);
    const res = this.lookup(abs);
    if (res) {
      if (res.node.type === "dir") return { ok: false, error: "Is a directory" };
      res.node.type = "file";
      res.node.content = String(content);
      this.touchNode(res.node);
      return { ok: true, path: abs, node: res.node, created: false };
    }
    if (!create) return { ok: false, error: "No such file or directory" };
    const parent = this.lookup(this.parent(abs));
    if (!parent) return { ok: false, error: "No such file or directory" };
    if (parent.node.type !== "dir") return { ok: false, error: "Not a directory" };
    const node = file(this.basename(abs), String(content));
    parent.node.children.set(node.name, node);
    this.touchNode(parent.node);
    return { ok: true, path: abs, node, created: true };
  }

  appendFile(path, content, cwd) {
    const abs = this.resolve(path, cwd);
    const cur = this.get(abs);
    if (cur && cur.type === "file") {
      return this.writeFile(abs, cur.content + String(content), "/");
    }
    return this.writeFile(abs, content, "/");
  }

  readFile(path, cwd) {
    const res = this.stat(path, cwd);
    if (!res) return { ok: false, error: "No such file or directory" };
    if (res.node.type === "dir") return { ok: false, error: "Is a directory" };
    return { ok: true, content: res.node.content ?? "", path: res.path };
  }

  remove(path, cwd, { recursive = false } = {}) {
    const abs = this.resolve(path, cwd);
    if (abs === "/") return { ok: false, error: "cannot remove root", root: true };
    const res = this.lookup(abs);
    if (!res) return { ok: false, error: "No such file or directory" };
    if (res.node.type === "dir" && res.node.children.size > 0 && !recursive) {
      return { ok: false, error: "Is a directory", isDir: true };
    }
    const parent = this.lookup(this.parent(abs));
    if (!parent) return { ok: false, error: "No such file or directory" };
    parent.node.children.delete(this.basename(abs));
    this.touchNode(parent.node);
    return { ok: true, path: abs, removed: res.node };
  }

  rename(src, dst, cwd) {
    const from = this.resolve(src, cwd);
    const to = this.resolve(dst, cwd);
    if (from === "/") return { ok: false, error: "cannot move root" };
    const srcRes = this.lookup(from);
    if (!srcRes) return { ok: false, error: "No such file or directory" };
    if (to === from) return { ok: true, path: to, node: srcRes.node };
    if (to.startsWith(from + "/")) return { ok: false, error: "Invalid argument" };
    const destRes = this.lookup(to);
    const fromParent = this.lookup(this.parent(from));
    if (!fromParent) return { ok: false, error: "No such file or directory" };

    let finalPath = to;
    if (destRes && destRes.node.type === "dir") {
      finalPath = (to === "/" ? "" : to) + "/" + this.basename(from);
    } else if (destRes) {
      const dp = this.lookup(this.parent(to));
      if (!dp) return { ok: false, error: "No such file or directory" };
      dp.node.children.delete(this.basename(to));
    }

    const toParent = this.lookup(this.parent(finalPath));
    if (!toParent || toParent.node.type !== "dir") {
      return { ok: false, error: "No such file or directory" };
    }
    fromParent.node.children.delete(this.basename(from));
    const moved = srcRes.node;
    moved.name = this.basename(finalPath);
    toParent.node.children.set(moved.name, moved);
    this.touchNode(fromParent.node);
    this.touchNode(toParent.node);
    this.touchNode(moved);
    return { ok: true, path: finalPath, node: moved };
  }

  copy(src, dst, cwd, { recursive = false } = {}) {
    const from = this.resolve(src, cwd);
    const to = this.resolve(dst, cwd);
    const srcRes = this.lookup(from);
    if (!srcRes) return { ok: false, error: "No such file or directory" };
    if (srcRes.node.type === "dir" && !recursive) {
      return { ok: false, error: "Is a directory", isDir: true };
    }
    let finalPath = to;
    const destRes = this.lookup(to);
    if (destRes && destRes.node.type === "dir") {
      finalPath = (to === "/" ? "" : to) + "/" + this.basename(from);
    }
    if (finalPath === from) return { ok: false, error: "are the same file" };
    if (finalPath.startsWith(from + "/")) return { ok: false, error: "cannot copy a directory into itself" };
    const parent = this.lookup(this.parent(finalPath));
    if (!parent) return { ok: false, error: "No such file or directory" };
    if (parent.node.type !== "dir") return { ok: false, error: "Not a directory" };
    const copy = cloneNode(srcRes.node, this.basename(finalPath));
    parent.node.children.set(copy.name, copy);
    this.touchNode(parent.node);
    return { ok: true, path: finalPath, node: copy };
  }

  symlink(target, linkPath, cwd) {
    const abs = this.resolve(linkPath, cwd);
    if (this.exists(abs)) return { ok: false, error: "File exists" };
    const parent = this.lookup(this.parent(abs));
    if (!parent) return { ok: false, error: "No such file or directory" };
    if (parent.node.type !== "dir") return { ok: false, error: "Not a directory" };
    const node = symlink(this.basename(abs), target);
    parent.node.children.set(node.name, node);
    this.touchNode(parent.node);
    return { ok: true, path: abs, node };
  }

  sizeOf(node) {
    if (node.type === "file") return (node.content ?? "").length;
    if (node.type === "symlink") return (node.target ?? "").length;
    let total = 4096;
    for (const child of node.children.values()) total += this.sizeOf(child);
    return total;
  }

  snapshot() {
    const out = {};
    const walk = (node, base) => {
      if (node.type !== "dir") {
        out[base] = node.type === "file" ? node.content ?? "" : "";
        return;
      }
      for (const [name, child] of node.children) {
        const p = base === "/" ? "/" + name : base + "/" + name;
        if (name === ".git") continue;
        walk(child, p);
      }
    };
    walk(this.root, "/");
    return out;
  }

  buildDefault() {
    const home = dir("user", {
      documents: dir("documents", {
        "notes.txt": file(
          "notes.txt",
          [
            "Meeting notes",
            "=============",
            "- Finish the Linux course",
            "- Review pull request #42",
            "TODO: write documentation",
            "TODO: add tests for the parser",
            "Remember to water the plants",
            "",
          ].join("\n")
        ),
        "todo.txt": file(
          "todo.txt",
          ["buy milk", "call the dentist", "finish the report", "read chapter 4", ""].join("\n")
        ),
        "shopping-list.txt": file(
          "shopping-list.txt",
          ["banana", "apple", "banana", "cherry", "apple", "banana", "date", ""].join("\n")
        ),
        "readme.md": file(
          "readme.md",
          ["# Documents", "", "This folder holds notes and reports.", "See notes.txt for the latest meeting notes.", ""].join("\n")
        ),
      }),
      projects: dir("projects", {
        "hello.sh": file("hello.sh", ['#!/bin/bash', 'echo "Hello, world!"', ""].join("\n"), 0o755),
        "readme.md": file("readme.md", ["# Projects", "", "A place for small experiments.", ""].join("\n")),
        src: dir("src", {
          "app.js": file(
            "app.js",
            ["// TODO: refactor this file", "export function greet(name) {", "  return `Hello, ${name}!`;", "}", ""].join("\n")
          ),
        }),
      }),
      downloads: dir("downloads", {
        "ubuntu-24.04-desktop-amd64.iso": file("ubuntu-24.04-desktop-amd64.iso", "simulated ISO image\n"),
      }),
      pictures: dir("pictures", {}),
      music: dir("music", {}),
      ".config": dir(".config", {
        webterm: dir("webterm", {
          "settings.json": file(
            "settings.json",
            ['{', '  "theme": "tokyo-night",', '  "fontSize": 16', "}", ""].join("\n")
          ),
        }),
      }),
      ".bashrc": file(
        ".bashrc",
        [
          "# ~/.bashrc: executed by bash for non-login shells.",
          "export PS1='user@webterm:\\w\\$ '",
          "alias ll='ls -la'",
          "alias ..='cd ..'",
          "",
        ].join("\n")
      ),
      ".profile": file(".profile", ["# ~/.profile", "export EDITOR=vim", ""].join("\n")),
      exercise: dir("exercise", {
        "instruction.txt": file("instruction.txt", EXERCISE_OVERVIEW),
        ...Object.fromEntries(
          EXERCISES.map((ex) => [
            ex.id,
            dir(ex.id, {
              "instruction.txt": file("instruction.txt", ex.instruction),
            }),
          ])
        ),
      }),
      ctf: buildCtfDir(),
      notes: symlink("notes", "documents/notes.txt"),
    });

    const johnHome = dir("john", {});
    johnHome.mode = 0o700;
    johnHome.owner = "john";
    johnHome.group = "john";
    const steveHome = dir("steve", {});
    steveHome.mode = 0o700;
    steveHome.owner = "steve";
    steveHome.group = "steve";
    const mayaHome = dir("maya", {});
    mayaHome.mode = 0o700;
    mayaHome.owner = "maya";
    mayaHome.group = "audit";

    const srv = dir("srv", {});
    srv.mode = 0o755;
    srv.owner = "root";
    srv.group = "root";
    const opt = dir("opt", {});
    opt.mode = 0o755;
    opt.owner = "root";
    opt.group = "root";
    const rootHome = dir("root", {});
    rootHome.mode = 0o700;
    rootHome.owner = "root";
    rootHome.group = "root";

    const rootNode = dir("", {
      bin: dir("bin", {}),
      etc: dir("etc", {
        hostname: file("hostname", "webterm\n"),
        hosts: file("hosts", ["127.0.0.1   localhost", "::1         localhost", "127.0.1.1   webterm", ""].join("\n")),
        passwd: file(
          "passwd",
          [
            "root:x:0:0:root:/root:/bin/bash",
            "user:x:1000:1000:user:/home/user:/bin/bash",
            "john:x:1001:1001:John:/home/john:/bin/bash",
            "steve:x:1002:1002:Steve:/home/steve:/bin/bash",
            "maya:x:1003:1002:Maya:/home/maya:/bin/bash",
            "",
          ].join("\n")
        ),
        group: file(
          "group",
          [
            "root:x:0:",
            "user:x:1000:",
            "finance:x:1001:user",
            "audit:x:1002:user",
            "staff:x:1003:user",
            "",
          ].join("\n")
        ),
        "os-release": file(
          "os-release",
          ['NAME="WebTerm Linux"', 'PRETTY_NAME="WebTerm Linux 24.04 LTS"', 'ID=webterm', 'VERSION_ID="24.04"', ""].join("\n")
        ),
        motd: file("motd", "Welcome to WebTerm Linux!\n"),
      }),
      home: dir("home", { user: home, john: johnHome, steve: steveHome, maya: mayaHome }),
      srv,
      opt,
      root: rootHome,
      tmp: dir("tmp", {}),
      usr: dir("usr", { local: dir("local", { bin: dir("bin", {}) }), share: dir("share", {}) }),
      var: dir("var", { log: dir("log", { syslog: file("syslog", "webterm kernel: sandbox started\n") }) }),
    });
    rootNode.mode = 0o755;
    rootNode.owner = "root";
    rootNode.group = "root";
    return rootNode;
  }
}
