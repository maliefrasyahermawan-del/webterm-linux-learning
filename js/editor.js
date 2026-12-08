// A small modal editor that emulates the most useful parts of vim.
export class VimEditor {
  constructor({ fs, overlay, titleEl, bodyEl, cmdlineEl, statusEl, onClose }) {
    this.fs = fs;
    this.overlay = overlay;
    this.titleEl = titleEl;
    this.bodyEl = bodyEl;
    this.cmdlineEl = cmdlineEl;
    this.statusEl = statusEl;
    this.onClose = onClose;
    this.open = false;
    this.path = "";
    this.name = "";
    this.lines = [""];
    this.row = 0;
    this.col = 0;
    this.mode = "normal";
    this.cmd = "";
    this.message = "";
    this.dirty = false;
    this.saved = false;
    this.pending = "";
    this.undoStack = [];
    this.yank = null;
  }

  start(path, name) {
    this.path = path;
    this.name = name;
    this.lines = [""];
    this.row = 0;
    this.col = 0;
    this.mode = "normal";
    this.cmd = "";
    this.message = "";
    this.dirty = false;
    this.saved = false;
    this.pending = "";
    this.undoStack = [];
    this.yank = null;

    const res = this.fs.readFile(path, "/");
    if (res.ok) {
      const lines = res.content.split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      this.lines = lines.length ? lines : [""];
      this.message = `"${name}" ${this.lines.length}L`;
    } else {
      this.lines = [""];
      this.message = `"${name}" [New]`;
    }

    this.open = true;
    this.overlay.hidden = false;
    this.render();
  }

  close(wrote) {
    this.open = false;
    this.overlay.hidden = true;
    const info = {
      path: this.path,
      name: this.name,
      wrote: !!wrote || this.saved,
      dirty: this.dirty,
      lines: [...this.lines],
    };
    if (this.onClose) this.onClose(info);
  }

  snapshot() {
    this.undoStack.push({
      lines: [...this.lines],
      row: this.row,
      col: this.col,
    });
    if (this.undoStack.length > 200) this.undoStack.shift();
  }

  markDirty() {
    this.dirty = true;
  }

  save() {
    const content = this.lines.join("\n") + (this.lines.length ? "\n" : "");
    const res = this.fs.writeFile(this.path, content, "/");
    if (!res.ok) {
      this.message = `E212: Can't open file for writing: ${res.error}`;
      return false;
    }
    this.dirty = false;
    this.saved = true;
    this.message = `"${this.name}" ${this.lines.length}L, ${content.length}B written`;
    return true;
  }

  clampCursor() {
    if (this.row < 0) this.row = 0;
    if (this.row >= this.lines.length) this.row = this.lines.length - 1;
    const len = this.lines[this.row].length;
    if (this.col > len) this.col = len;
    if (this.col < 0) this.col = 0;
  }

  insertText(text) {
    this.snapshot();
    const line = this.lines[this.row];
    this.lines[this.row] = line.slice(0, this.col) + text + line.slice(this.col);
    this.col += text.length;
    this.markDirty();
  }

  newline() {
    this.snapshot();
    const line = this.lines[this.row];
    const before = line.slice(0, this.col);
    const after = line.slice(this.col);
    this.lines[this.row] = before;
    this.lines.splice(this.row + 1, 0, after);
    this.row++;
    this.col = 0;
    this.markDirty();
  }

  backspace() {
    if (this.col > 0) {
      this.snapshot();
      const line = this.lines[this.row];
      this.lines[this.row] = line.slice(0, this.col - 1) + line.slice(this.col);
      this.col--;
      this.markDirty();
    } else if (this.row > 0) {
      this.snapshot();
      const prev = this.lines[this.row - 1];
      const cur = this.lines[this.row];
      this.lines[this.row - 1] = prev + cur;
      this.lines.splice(this.row, 1);
      this.row--;
      this.col = prev.length;
      this.markDirty();
    }
  }

  deleteChar() {
    const line = this.lines[this.row];
    if (this.col < line.length) {
      this.snapshot();
      this.lines[this.row] = line.slice(0, this.col) + line.slice(this.col + 1);
      this.markDirty();
    }
  }

  deleteLine() {
    this.snapshot();
    this.yank = this.lines[this.row];
    if (this.lines.length === 1) {
      this.lines[0] = "";
    } else {
      this.lines.splice(this.row, 1);
      if (this.row >= this.lines.length) this.row = this.lines.length - 1;
    }
    this.col = Math.min(this.col, this.lines[this.row].length);
    this.markDirty();
  }

  undo() {
    const last = this.undoStack.pop();
    if (!last) { this.message = "Already at oldest change"; return; }
    this.lines = last.lines;
    this.row = last.row;
    this.col = last.col;
    this.dirty = true;
  }

  wordForward() {
    const line = this.lines[this.row];
    let c = this.col;
    while (c < line.length && /\S/.test(line[c])) c++;
    while (c < line.length && /\s/.test(line[c])) c++;
    if (c === line.length && this.row < this.lines.length - 1) {
      this.row++;
      this.col = 0;
    } else {
      this.col = c;
    }
  }

  wordBack() {
    const line = this.lines[this.row];
    let c = this.col;
    while (c > 0 && /\s/.test(line[c - 1])) c--;
    while (c > 0 && /\S/.test(line[c - 1])) c--;
    if (c === 0 && this.row > 0) {
      this.row--;
      this.col = this.lines[this.row].length;
    } else {
      this.col = c;
    }
  }

  execCommand() {
    const cmd = this.cmd.trim();
    this.cmd = "";
    this.mode = "normal";
    if (!cmd) return;
    if (/^\d+$/.test(cmd)) {
      this.row = Math.max(0, Math.min(this.lines.length - 1, parseInt(cmd, 10) - 1));
      this.col = Math.min(this.col, this.lines[this.row].length);
      return;
    }
    if (cmd === "w" || cmd === "write") { this.save(); return; }
    if (cmd === "q" || cmd === "quit") {
      if (this.dirty) { this.message = "E37: No write since last change (add ! to override)"; return; }
      this.close(false);
      return;
    }
    if (cmd === "wq" || cmd === "x" || cmd === "writequit") {
      if (this.save()) this.close(true);
      return;
    }
    if (cmd === "q!" || cmd === "quit!") { this.close(false); return; }
    if (cmd === "w!") { this.save(); return; }
    if (cmd === "help") {
      this.message = "i insert · Esc normal · :w write · :q quit · :wq write+quit · dd delete line · u undo";
      return;
    }
    const eMatch = cmd.match(/^e(?:d|dit)?\s+(.+)$/);
    if (eMatch) {
      const res = this.fs.readFile(eMatch[1], "/");
      if (!res.ok) { this.message = `E484: Can't open file ${eMatch[1]}`; return; }
      this.name = eMatch[1];
      const lines = res.content.split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      this.lines = lines.length ? lines : [""];
      this.row = 0; this.col = 0; this.dirty = false;
      return;
    }
    this.message = `E492: Not an editor command: ${cmd}`;
  }

  handleKey(e) {
    if (!this.open) return false;
    const key = e.key;

    if (this.mode === "cmd") {
      if (key === "Escape") { this.mode = "normal"; this.cmd = ""; this.render(); return true; }
      if (key === "Enter") { this.execCommand(); this.render(); return true; }
      if (key === "Backspace") { this.cmd = this.cmd.slice(0, -1); this.render(); return true; }
      if (key.length === 1 && !e.ctrlKey && !e.metaKey) { this.cmd += key; this.render(); return true; }
      return true;
    }

    if (this.mode === "insert") {
      if (key === "Escape") {
        this.mode = "normal";
        if (this.col > 0) this.col--;
        this.clampCursor();
        this.render();
        return true;
      }
      if (key === "Enter") { this.newline(); this.render(); return true; }
      if (key === "Backspace") { this.backspace(); this.render(); return true; }
      if (key === "Delete") { this.deleteChar(); this.render(); return true; }
      if (this.moveCursor(key, true)) { this.render(); return true; }
      if (key.length === 1 && !e.ctrlKey && !e.metaKey) { this.insertText(key); this.render(); return true; }
      return true;
    }

    // normal mode
    this.message = "";
    if (this.moveCursor(key)) { this.render(); return true; }
    if (key === "i") { this.mode = "insert"; this.render(); return true; }
    if (key === "a") { this.col = Math.min(this.col + 1, this.lines[this.row].length); this.mode = "insert"; this.render(); return true; }
    if (key === "I") { this.col = 0; this.mode = "insert"; this.render(); return true; }
    if (key === "A") { this.col = this.lines[this.row].length; this.mode = "insert"; this.render(); return true; }
    if (key === "o") {
      this.snapshot();
      this.lines.splice(this.row + 1, 0, "");
      this.row++;
      this.col = 0;
      this.mode = "insert";
      this.markDirty();
      this.render();
      return true;
    }
    if (key === "O") {
      this.snapshot();
      this.lines.splice(this.row, 0, "");
      this.col = 0;
      this.mode = "insert";
      this.markDirty();
      this.render();
      return true;
    }
    if (key === "x") { this.deleteChar(); this.render(); return true; }
    if (key === "X") { if (this.col > 0) { this.col--; this.deleteChar(); this.render(); } return true; }
    if (key === "D") {
      this.snapshot();
      this.lines[this.row] = this.lines[this.row].slice(0, this.col);
      this.markDirty();
      this.render();
      return true;
    }
    if (key === "u") { this.undo(); this.render(); return true; }
    if (key === ":") { this.mode = "cmd"; this.cmd = ""; this.render(); return true; }
    if (key === "0") { this.col = 0; this.render(); return true; }
    if (key === "$") { this.col = this.lines[this.row].length; this.render(); return true; }
    if (key === "g") {
      if (this.pending === "g") { this.row = 0; this.col = 0; this.pending = ""; }
      else this.pending = "g";
      this.render();
      return true;
    }
    if (key === "G") { this.row = this.lines.length - 1; this.col = 0; this.render(); return true; }
    if (key === "d") {
      if (this.pending === "d") { this.pending = ""; this.deleteLine(); }
      else this.pending = "d";
      this.render();
      return true;
    }
    if (key === "y") {
      if (this.pending === "y") { this.pending = ""; this.yank = this.lines[this.row]; this.message = "1 line yanked"; }
      else this.pending = "y";
      this.render();
      return true;
    }
    if (key === "p") {
      if (this.yank != null) {
        this.snapshot();
        const indent = (this.lines[this.row].match(/^\s*/) || [""])[0];
        this.lines.splice(this.row + 1, 0, indent + this.yank);
        this.row++;
        this.markDirty();
        this.render();
      }
      return true;
    }
    if (key === "w") { this.wordForward(); this.render(); return true; }
    if (key === "b") { this.wordBack(); this.render(); return true; }
    if (key === "Escape") {
      this.pending = "";
      this.message = "";
      this.render();
      return true;
    }
    if (key.length === 1) { this.pending = ""; return true; }
    if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"].includes(key)) return true;
    return true;
  }

  moveCursor(key, insertOnly = false) {
    if (key === "ArrowLeft" || (!insertOnly && key === "h")) { if (this.col > 0) this.col--; else if (this.row > 0) { this.row--; this.col = this.lines[this.row].length; } return true; }
    if (key === "ArrowRight" || (!insertOnly && key === "l")) { if (this.col < this.lines[this.row].length) this.col++; else if (this.row < this.lines.length - 1) { this.row++; this.col = 0; } return true; }
    if (key === "ArrowUp" || (!insertOnly && key === "k")) { if (this.row > 0) { this.row--; this.clampCursor(); } return true; }
    if (key === "ArrowDown" || (!insertOnly && key === "j")) { if (this.row < this.lines.length - 1) { this.row++; this.clampCursor(); } return true; }
    if (key === "Home") { this.col = 0; return true; }
    if (key === "End") { this.col = this.lines[this.row].length; return true; }
    return false;
  }

  render() {
    if (!this.open) return;
    this.clampCursor();
    this.bodyEl.innerHTML = "";

    this.lines.forEach((line, idx) => {
      const div = document.createElement("div");
      div.className = "vline";
      if (idx === this.row) {
        const before = document.createTextNode(line.slice(0, this.col) || "");
        const cursorChar = this.col < line.length ? line[this.col] : "\u00A0";
        const cursor = document.createElement("span");
        cursor.className = "vchar-cursor";
        cursor.textContent = cursorChar;
        const after = document.createTextNode(line.slice(this.col + 1));
        div.appendChild(before);
        div.appendChild(cursor);
        div.appendChild(after);
      } else {
        div.textContent = line === "" ? "\u00A0" : line;
      }
      this.bodyEl.appendChild(div);
      if (idx === this.row) {
        requestAnimationFrame(() => {
          const cursor = this.bodyEl.querySelector(".vchar-cursor");
          if (cursor && cursor.scrollIntoView) cursor.scrollIntoView({ block: "nearest" });
        });
      }
    });

    const modeLabel = this.mode === "insert" ? "-- INSERT --" : this.mode === "cmd" ? "-- COMMAND --" : "-- NORMAL --";
    this.statusEl.innerHTML = "";
    const mode = document.createElement("span");
    mode.className = "vs-mode";
    mode.textContent = modeLabel;
    const file = document.createElement("span");
    file.textContent = this.name;
    const pos = document.createElement("span");
    pos.className = "vs-right";
    pos.textContent = `${this.row + 1},${this.col + 1}`;
    const dirty = document.createElement("span");
    dirty.className = "vs-dirty";
    dirty.textContent = this.dirty ? "[+]" : "";
    this.statusEl.appendChild(mode);
    this.statusEl.appendChild(file);
    if (this.dirty) this.statusEl.appendChild(dirty);
    this.statusEl.appendChild(pos);

    if (this.mode === "cmd") {
      this.cmdlineEl.textContent = ":" + this.cmd;
    } else {
      this.cmdlineEl.textContent = this.message || "";
    }
    this.titleEl.textContent = `vim - ${this.name}`;
  }
}
