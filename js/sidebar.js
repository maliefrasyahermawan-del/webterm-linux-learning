// Live file tree rendered from the virtual file system.
import { CTF_ROOT } from "./ctf.js";

const ICONS = {
  chevron: "M9 5l7 7-7 7",
  folder: "M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z",
  file: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
  link: "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
};

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(kind, className) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-width", "2");
  path.setAttribute("d", ICONS[kind]);
  svg.appendChild(path);
  return svg;
}

export class Sidebar {
  constructor(container, { fs, getCwd, onChanged }) {
    this.container = container;
    this.fs = fs;
    this.getCwd = getCwd;
    this.onChanged = onChanged;
    this.expanded = new Set();
    this.newPaths = new Map();
  }

  expandTo(cwd) {
    let path = cwd;
    this.expanded.add(path);
    while (path !== "/") {
      path = this.fs.parent(path);
      this.expanded.add(path);
    }
  }

  markNew(paths = []) {
    const now = Date.now();
    for (const p of paths) {
      this.expanded.add(this.fs.parent(p));
      this.newPaths.set(p, now + 1600);
    }
  }

  toggle(path) {
    if (this.expanded.has(path)) this.expanded.delete(path);
    else this.expanded.add(path);
    this.render();
    if (this.onChanged) this.onChanged();
  }

  render() {
    const cwd = this.getCwd();
    this.expandTo(cwd);
    this.container.innerHTML = "";
    const now = Date.now();
    for (const [path, expiry] of this.newPaths) if (expiry < now) this.newPaths.delete(path);

    const rootRes = this.fs.lookup("/");
    if (!rootRes) return;
    const entries = [...rootRes.node.children.entries()]
      .map(([name, node]) => ({ name, node, path: "/" + name }))
      .sort((a, b) => {
        const aDir = a.node.type === "dir";
        const bDir = b.node.type === "dir";
        if (aDir !== bDir) return aDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    for (const entry of entries) {
      this.renderNode(entry.node, entry.path, 0, cwd);
    }
  }

  renderNode(node, path, level, cwd) {
    const isDir = node.type === "dir";
    const row = document.createElement("div");
    row.className = "tree-row";
    if (isDir) row.classList.add("dir");
    if (path === cwd && isDir) row.classList.add("current");
    if (node.type === "symlink") row.classList.add("link");
    if (this.newPaths.has(path)) row.classList.add("new");
    row.style.paddingLeft = `${level * 20}px`;

    if (isDir) {
      const chevron = icon("chevron", "tree-chevron" + (this.expanded.has(path) ? " open" : ""));
      row.appendChild(chevron);
      const folder = icon("folder", "tree-icon folder");
      row.appendChild(folder);
      const name = document.createElement("span");
      name.className = "tree-name";
      name.textContent = node.name || "/";
      row.appendChild(name);
      row.addEventListener("click", () => this.toggle(path));
    } else if (node.type === "symlink") {
      const spacer = icon("chevron", "tree-chevron hidden-arrow");
      row.appendChild(spacer);
      const link = icon("link", "tree-icon link");
      row.appendChild(link);
      const name = document.createElement("span");
      name.className = "tree-name";
      name.textContent = node.name;
      row.appendChild(name);
      const target = document.createElement("span");
      target.className = "tree-target";
      target.textContent = "→ " + node.target;
      row.appendChild(target);
    } else {
      const spacer = icon("chevron", "tree-chevron hidden-arrow");
      row.appendChild(spacer);
      const fileIcon = icon("file", "tree-icon file");
      row.appendChild(fileIcon);
      const name = document.createElement("span");
      name.className = "tree-name";
      name.textContent = node.name;
      row.appendChild(name);
    }

    this.container.appendChild(row);

    if (isDir && this.expanded.has(path)) {
      const children = [...node.children.entries()]
        .map(([name, child]) => ({ name, node: child, path: path === "/" ? "/" + name : path + "/" + name }));
      if (path !== CTF_ROOT) {
        children.sort((a, b) => {
          const aDir = a.node.type === "dir";
          const bDir = b.node.type === "dir";
          if (aDir !== bDir) return aDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
      }
      for (const child of children) {
        this.renderNode(child.node, child.path, level + 1, cwd);
      }
    }
  }
}
