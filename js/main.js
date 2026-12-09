import { Ansi, color } from "./ansi.js";
import { Shell } from "./shell.js";
import { VirtualFS } from "./vfs.js";
import { Sidebar } from "./sidebar.js";
import { VimEditor } from "./editor.js";
import { TUTORIALS, getTutorial } from "./tutorials.js";
import { EXERCISES, getExerciseByDir } from "./exercises.js";
import { CTF_CHALLENGES, getChallenge, getChallengeByDir, challengeLabel } from "./ctf.js";

const BLOCK_CLIPBOARD = true; // set to false to allow normal copy/paste again
const ENABLE_SCREENSHOT_GUARD = true; // best-effort deterrence; real screenshots cannot be blocked

const $ = (id) => document.getElementById(id);

function walkPaths(fs) {
  const set = new Set();
  const walk = (node, base) => {
    set.add(base === "" ? "/" : base);
    if (node.type !== "dir") return;
    for (const [name, child] of node.children) {
      walk(child, base === "/" ? "/" + name : base + "/" + name);
    }
  };
  const root = fs.lookup("/");
  if (root) walk(root.node, "/");
  return set;
}

class App {
  constructor() {
    this.fs = new VirtualFS();
    this.shell = new Shell(this.fs);

    this.linesEl = $("lines");
    this.termScroll = $("termScroll");
    this.hiddenInput = $("hiddenInput");
    this.promptEl = $("prompt");
    this.typedEl = $("typed");
    this.inputLine = $("inputLine");
    this.treeEl = $("tree");
    this.drawer = $("drawer");
    this.overlay = $("overlay");
    this.bluescreen = $("bluescreen");
    this.tutorialBar = $("tutorialBar");

    this.histPos = null;
    this.historyDraft = "";
    this.activeTutorial = null;
    this.bsTimer = null;
    this.toastsEl = $("toasts");
    this.watermarkLayer = $("watermarkLayer");
    this.privacyShield = $("privacyShield");
    this._shieldTimer = null;
    this._wmResize = null;
    this.exerciseState = new Map(
      EXERCISES.map((ex) => [ex.id, { status: "idle", steps: new Set(), finished: false }])
    );
    this.ctfSolved = this.loadCtfSolved();
    this.ctfState = new Map(
      CTF_CHALLENGES.map((ch) => [
        ch.id,
        { status: this.ctfSolved.has(ch.id) ? "done" : "idle", hintsUsed: 0 },
      ])
    );

    this.sidebar = new Sidebar(this.treeEl, {
      fs: this.fs,
      getCwd: () => this.shell.cwd,
    });

    this.editor = new VimEditor({
      fs: this.fs,
      overlay: $("editorOverlay"),
      titleEl: $("editorTitle"),
      bodyEl: $("editorBody"),
      cmdlineEl: $("editorCmdline"),
      statusEl: $("editorStatus"),
      onClose: (info) => this.onEditorClose(info),
    });
  }

  init() {
    this.bind();
    this.welcome();
    this.lastPaths = walkPaths(this.fs);
    this.sidebar.expandTo(this.shell.cwd);
    this.sidebar.render();
    this.renderInput();
    this.focusInput();
  }

  /* ----------------------------- terminal ----------------------------- */

  welcome() {
    this.printLine("Welcome to WebTerm!");
    this.printLine('Type "help" to see available commands.');
    this.printLine('Type "tutorial" to select a tutorial.');
  }

  printLine(line) {
    const div = document.createElement("div");
    div.className = "term-line";
    if (line === "") div.textContent = "\u00A0";
    else if (Ansi.has(line)) div.appendChild(Ansi.render(line));
    else div.textContent = line;
    this.decorateFlagButtons(div, line);
    this.linesEl.appendChild(div);
  }

  flagTokens(text) {
    const plain = Ansi.strip(String(text ?? ""));
    const out = [];
    for (const token of plain.match(/MBC\{[^}\s]{3,}\}/g) || []) {
      const inner = token.slice(4, -1);
      if (/^\.+$/.test(inner)) continue;
      if (!/[A-Za-z0-9]/.test(inner)) continue;
      if (!out.includes(token)) out.push(token);
    }
    return out;
  }

  decorateFlagButtons(div, line) {
    const flags = this.flagTokens(line);
    for (const flag of flags.slice(0, 3)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "flag-copy";
      btn.textContent = "copy flag";
      btn.title = `Copy ${flag}`;
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.copyFlag(flag, btn);
      });
      div.appendChild(document.createTextNode("  "));
      div.appendChild(btn);
    }
  }

  async copyFlag(flag, btn) {
    try {
      await navigator.clipboard.writeText(flag);
      this.flashCopied(btn, flag);
      return;
    } catch {
      /* fall back to execCommand below */
    }
    this._allowCopy = true;
    try {
      const area = document.createElement("textarea");
      area.value = flag;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      if (!ok) throw new Error("copy blocked");
      this.flashCopied(btn, flag);
    } catch {
      this.showToast("error", "Gagal copy", `Clipboard diblokir browser. Salin manual: ${flag}`, 4200);
    } finally {
      this._allowCopy = false;
    }
  }

  flashCopied(btn, flag) {
    this.showToast("finish", "Flag dicopy", flag, 2600);
    if (!btn || !btn.isConnected) return;
    btn.textContent = "copied";
    btn.classList.add("copied");
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      if (!btn.isConnected) return;
      btn.textContent = "copy flag";
      btn.classList.remove("copied");
    }, 1500);
    this.focusInput();
  }

  print(text) {
    if (!text) return;
    const lines = String(text).split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    for (const line of lines) this.printLine(line);
    this.scrollBottom();
  }

  echoLine(prompt, cmd) {
    const div = document.createElement("div");
    div.className = "term-line";
    const p = document.createElement("span");
    p.className = "prompt";
    p.textContent = prompt;
    const c = document.createElement("span");
    c.style.color = "#ffffff";
    c.textContent = cmd;
    div.appendChild(p);
    div.appendChild(c);
    this.linesEl.appendChild(div);
  }

  scrollBottom() {
    this.termScroll.scrollTop = this.termScroll.scrollHeight;
  }

  renderInput() {
    const value = this.hiddenInput.value;
    const caret = Math.max(0, Math.min(value.length, this.hiddenInput.selectionStart ?? value.length));
    this.promptEl.textContent = this.shell.prompt();
    this.typedEl.innerHTML = "";

    const before = value.slice(0, caret).replace(/ /g, "\u00A0");
    const at = caret < value.length ? value[caret] : "\u00A0";
    const after = value.slice(caret + 1).replace(/ /g, "\u00A0");

    if (before) this.typedEl.appendChild(document.createTextNode(before));
    const cursor = document.createElement("span");
    cursor.className = "cursor";
    cursor.textContent = at === " " ? "\u00A0" : at;
    this.typedEl.appendChild(cursor);
    if (after) this.typedEl.appendChild(document.createTextNode(after));

    this.scrollBottom();
  }

  setInput(value, caret = value.length) {
    this.hiddenInput.value = value;
    try { this.hiddenInput.setSelectionRange(caret, caret); } catch { /* ignore */ }
    this.renderInput();
  }

  focusInput() {
    try { this.hiddenInput.focus({ preventScroll: true }); } catch { this.hiddenInput.focus(); }
    this.renderInput();
  }

  submit() {
    const input = this.hiddenInput.value;
    const prompt = this.shell.prompt();

    this.echoLine(prompt, input);
    this.hiddenInput.value = "";
    this.histPos = null;
    this.historyDraft = "";

    const res = this.shell.run(input);

    if (res.out) this.print(res.out);

    this.updateSidebar();

    if (res.action) {
      this.handleAction(res.action, input, res);
    } else {
      const ctx = { sh: this.shell, input, fs: this.fs, code: res.code, argv: this.lastArgv(), cwd: this.shell.cwd };
      this.checkMissions(ctx);
      this.checkExercise(ctx);
    }

    this.renderInput();
    this.focusInput();
    this.scrollBottom();
  }

  lastArgv() {
    const last = this.shell.executed[this.shell.executed.length - 1];
    return last ? [last.name, ...last.args] : [];
  }

  handleAction(action, input, res) {
    if (action.type === "clear") {
      this.linesEl.innerHTML = "";
      this.scrollBottom();
      return;
    }
    if (action.type === "bluescreen") {
      this.showBluescreen();
      return;
    }
    if (action.type === "tutorial") {
      this.handleTutorial(action.args);
      return;
    }
    if (action.type === "exercise") {
      this.handleExerciseCommand(action.cmd);
      return;
    }
    if (action.type === "exercise-list") {
      this.handleExerciseList();
      return;
    }
    if (action.type === "ctf") {
      this.handleCtfCommand(action.args);
      return;
    }
    if (action.type === "editor") {
      this.hiddenInput.blur();
      this.editor.start(action.path, action.name);
      return;
    }
    if (action.type === "exit") {
      return;
    }
  }

  /* ----------------------------- exercises ----------------------------- */

  stateFor(id) {
    let state = this.exerciseState.get(id);
    if (!state) {
      state = { status: "idle", steps: new Set(), finished: false };
      this.exerciseState.set(id, state);
    }
    return state;
  }

  showToast(kind, title, msg, duration = 4800) {
    if (!this.toastsEl) return;
    const el = document.createElement("div");
    el.className = `toast ${kind || "info"}`;
    const dot = document.createElement("span");
    dot.className = "toast-dot";
    const body = document.createElement("div");
    body.className = "toast-body";
    const t = document.createElement("div");
    t.className = "toast-title";
    t.textContent = title;
    const m = document.createElement("div");
    m.className = "toast-msg";
    m.textContent = msg;
    body.appendChild(t);
    body.appendChild(m);
    const close = document.createElement("button");
    close.className = "toast-close";
    close.type = "button";
    close.setAttribute("aria-label", "Tutup");
    close.textContent = "x";
    el.appendChild(dot);
    el.appendChild(body);
    el.appendChild(close);
    this.toastsEl.appendChild(el);
    while (this.toastsEl.children.length > 4) this.toastsEl.firstElementChild.remove();
    const remove = () => {
      if (!el.isConnected) return;
      el.classList.add("leaving");
      setTimeout(() => el.remove(), 260);
    };
    close.addEventListener("click", remove);
    setTimeout(remove, duration);
  }

  handleExerciseCommand(cmd) {
    const challenge = getChallengeByDir(this.shell.cwd);
    if (challenge) {
      if (cmd === "start") this.startCtfChallenge(challenge);
      else if (cmd === "restart" || cmd === "reset") this.resetCtfChallenge(challenge);
      return;
    }
    const ex = getExerciseByDir(this.shell.cwd);
    if (!ex) {
      this.showToast(
        "error",
        "Belum di folder latihan",
        `Pilih folder dari exercise atau ctf list, masuk ke folder itu, lalu jalankan ${cmd}.`
      );
      this.printLine(color(31, `[latihan] ${cmd}: masuk ke folder exercise/ctf dulu.`));
      this.scrollBottom();
      return;
    }
    if (cmd === "start") this.startExercise(ex);
    else if (cmd === "restart") this.restartExercise(ex);
  }

  startExercise(ex) {
    const st = this.stateFor(ex.id);
    if (st.status === "active") {
      this.showToast("info", `Exercise ${ex.number} sudah berjalan`, "Kerjakan sub-exercise di instruction.txt, atau jalankan restart untuk mengulang.");
      this.printLine(color(90, `[exercise] Exercise ${ex.number} sudah berjalan.`));
      this.scrollBottom();
      return;
    }
    if (st.status === "done") {
      this.showToast("info", `Exercise ${ex.number} sudah selesai`, "Jalankan restart kalau ingin mencoba lagi.");
      this.printLine(color(90, `[exercise] Exercise ${ex.number} sudah selesai. Jalankan restart untuk mengulang.`));
      this.scrollBottom();
      return;
    }
    ex.cleanup(this.fs, this.shell);
    ex.setup(this.fs, this.shell);
    st.status = "active";
    st.steps.clear();
    st.finished = false;
    this.updateSidebar();
    this.printLine("");
    this.printLine(`${color(36, "[exercise]")} Exercise ${ex.number} dimulai: ${color(1, ex.title)}`);
    this.printLine(color(90, ex.startNote || "Persiapan selesai."));
    this.printLine(color(90, "Baca instruction.txt, lalu kerjakan sub-exercise."));
    this.showToast(
      "start",
      `Exercise ${ex.number} dimulai`,
      `${ex.startNote || "Persiapan selesai."} Cek instruction.txt.`,
      5600
    );
    this.scrollBottom();
  }

  restartExercise(ex) {
    const st = this.stateFor(ex.id);
    ex.cleanup(this.fs, this.shell);
    st.status = "idle";
    st.steps.clear();
    st.finished = false;
    this.updateSidebar();
    this.printLine("");
    this.printLine(`${color(33, "[exercise]")} Exercise ${ex.number} direset.`);
    this.printLine(color(90, 'Jalankan "start" untuk mencoba lagi.'));
    this.showToast(
      "restart",
      `Exercise ${ex.number} direset`,
      "File latihan dibersihkan. Jalankan start untuk mencoba lagi.",
      5600
    );
    this.scrollBottom();
  }

  handleExerciseList() {
    this.printLine("");
    this.printLine(color(36, "Exercise permission/chmod:"));
    for (const ex of EXERCISES) {
      const st = this.stateFor(ex.id);
      const badge =
        st.status === "done"
          ? color(32, "[SELESAI]")
          : st.status === "active"
          ? color(33, "[AKTIF]")
          : color(90, "[BELUM]");
      this.printLine(`  ${color(1, ex.id.padEnd(9))} ${badge}  ${ex.title}`);
    }
    this.printLine(color(90, "Masuk ke folder exercise, baca instruction.txt, lalu jalankan start."));
    this.scrollBottom();
  }

  checkExercise(ctx) {
    let changed = false;
    for (const ex of EXERCISES) {
      const st = this.stateFor(ex.id);
      if (st.status !== "active") continue;
      for (const step of ex.steps) {
        if (st.steps.has(step.id)) continue;
        let ok = false;
        try {
          ok = !!step.check({ ...ctx, fs: this.fs, sh: this.shell, dir: ex.dir, ex });
        } catch {
          ok = false;
        }
        if (!ok) break;
        st.steps.add(step.id);
        this.printLine(`${color(32, "  ✓")} ${color(90, `sub-exercise ${st.steps.size}/${ex.steps.length}:`)} ${step.title}`);
        changed = true;
      }
      if (st.status === "active" && st.steps.size === ex.steps.length) {
        st.status = "done";
        this.printLine("");
        this.printLine(`${color(32, "[exercise]")} Exercise ${ex.number} selesai: ${color(1, ex.title)}`);
        this.showToast(
          "finish",
          `Exercise ${ex.number} selesai!`,
          "Semua sub-exercise terpenuhi. Jalankan restart untuk mengulang.",
          6500
        );
        changed = true;
      }
    }
    if (changed) this.scrollBottom();
  }

  handleTutorial(args) {
    if (!args || !args.length) {
      this.printLine(color(36, "Available tutorials:"));
      for (const t of TUTORIALS) {
        this.printLine(`  ${color(1, t.id)}  ${t.name} ${color(90, "— " + t.description)}`);
      }
      this.printLine("");
      this.printLine(`Start one with ${color(33, "tutorial <id>")}, e.g. ${color(33, "tutorial basics")}.`);
      this.scrollBottom();
      return;
    }
    const id = args[0];
    if (id === "list") return this.handleTutorial([]);
    this.startTutorial(id);
  }

  startTutorial(id) {
    const tut = getTutorial(id);
    if (!tut) {
      this.printLine(`${color(31, "tutorial:")} no tutorial named '${id}'. Run 'tutorial' to list them.`);
      this.scrollBottom();
      return;
    }
    this.activeTutorial = { tut, done: new Set(), celebrated: false };
    this.tutorialBar.hidden = false;
    this.printLine("");
    this.printLine(`${color(36, "Tutorial started:")} ${color(1, tut.name)}`);
    this.printLine(color(90, tut.description));
    this.printLine(color(90, "Complete the missions below; progress is checked automatically."));
    this.renderTutorial();
    this.scrollBottom();
  }

  exitTutorial() {
    if (!this.activeTutorial) return;
    const name = this.activeTutorial.tut.name;
    this.activeTutorial = null;
    this.tutorialBar.hidden = true;
    this.printLine("");
    this.printLine(color(90, `Tutorial "${name}" closed.`));
    this.scrollBottom();
  }

  renderTutorial() {
    if (!this.activeTutorial) {
      this.tutorialBar.hidden = true;
      return;
    }
    const { tut, done } = this.activeTutorial;
    $("tutorialName").textContent = tut.name;

    const dots = $("tutorialDots");
    dots.innerHTML = "";
    tut.missions.forEach((m, i) => {
      const dot = document.createElement("span");
      dot.className = "dot" + (done.has(m.id) ? " done" : "");
      if (!done.has(m.id) && tut.missions.findIndex((x) => !done.has(x.id)) === i) dot.classList.add("active");
      dots.appendChild(dot);
    });

    const nextIndex = tut.missions.findIndex((m) => !done.has(m.id));
    if (nextIndex === -1) {
      $("tutorialStep").textContent = `${tut.missions.length}/${tut.missions.length} complete`;
      $("tutorialDesc").textContent = "All missions complete — nice work!";
      $("tutorialHint").innerHTML = "Type <code>tutorial</code> to pick another lesson, or keep exploring.";
    } else {
      const m = tut.missions[nextIndex];
      $("tutorialStep").textContent = `Mission ${nextIndex + 1}/${tut.missions.length}:`;
      $("tutorialDesc").innerHTML = m.title;
      $("tutorialHint").innerHTML = `Hint: ${m.hint.replace(/</g, "&lt;")}`;
    }
  }

  checkMissions(ctx) {
    if (!this.activeTutorial) return;
    const { tut, done } = this.activeTutorial;
    let completed = false;
    for (const mission of tut.missions) {
      if (done.has(mission.id)) continue;
      let ok = false;
      try { ok = !!mission.check(ctx); } catch { ok = false; }
      if (!ok) break;
      done.add(mission.id);
      completed = true;
      this.printLine("");
      this.printLine(`${color(32, "✓")} ${color(1, "Mission complete:")} ${mission.title}`);
    }
    if (completed) {
      this.renderTutorial();
      if (done.size === tut.missions.length && !this.activeTutorial.celebrated) {
        this.activeTutorial.celebrated = true;
        this.printLine("");
        this.printLine(`${color(32, "★★★")} ${color(1, `Tutorial complete: ${tut.name}`)} — great job!`);
      }
      this.scrollBottom();
    }
  }

  onEditorClose(info) {
    this.focusInput();
    if (info.wrote) {
      this.printLine(color(90, `"${info.name}" ${info.lines.length}L written`));
    }
    this.checkMissions({
      sh: this.shell,
      input: "",
      fs: this.fs,
      code: 0,
      editor: info,
      argv: ["vim", info.name],
    });
    this.updateSidebar();
    this.renderInput();
    this.scrollBottom();
  }

  updateSidebar() {
    const paths = walkPaths(this.fs);
    const added = [...paths].filter((p) => !this.lastPaths.has(p));
    if (added.length) this.sidebar.markNew(added);
    this.lastPaths = paths;
    this.sidebar.render();
  }

  /* ----------------------------- CTF: After Hours ----------------------------- */

  loadCtfSolved() {
    try {
      const raw = localStorage.getItem("mbc_ctf_solved_v1");
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  }

  saveCtfSolved() {
    try {
      localStorage.setItem("mbc_ctf_solved_v1", JSON.stringify([...this.ctfSolved]));
    } catch {
      /* ignore */
    }
  }

  ctfStateFor(id) {
    let st = this.ctfState.get(id);
    if (!st) {
      st = { status: this.ctfSolved.has(id) ? "done" : "idle", hintsUsed: 0 };
      this.ctfState.set(id, st);
    }
    return st;
  }

  ctfPoints() {
    return CTF_CHALLENGES.filter((ch) => this.ctfSolved.has(ch.id)).reduce((sum, ch) => sum + ch.points, 0);
  }

  ctfMaxPoints() {
    return CTF_CHALLENGES.reduce((sum, ch) => sum + ch.points, 0);
  }

  ctfCurrent() {
    return getChallengeByDir(this.shell.cwd);
  }

  resolveChallenge(extraArgs = []) {
    const id = extraArgs[0];
    if (id) return getChallenge(id);
    return this.ctfCurrent();
  }

  handleCtfCommand(args = []) {
    const sub = args[0] || "list";
    if (sub === "list" || sub === "status") {
      this.printCtfList();
      return;
    }
    if (sub === "score") {
      this.printCtfScore();
      return;
    }
    if (sub === "help" || sub === "-h" || sub === "--help") {
      this.printCtfHelp();
      return;
    }
    if (sub === "start") {
      const ch = this.resolveChallenge(args.slice(1));
      if (!ch) {
        this.showToast("error", "Pilih challenge dulu", "Lihat folder dan nomor challenge di ctf list, atau jalankan ctf start 1.");
        this.printLine(color(31, "[ctf] masuk ke folder challenge dulu, atau: ctf start 1"));
        this.scrollBottom();
        return;
      }
      this.startCtfChallenge(ch);
      return;
    }
    if (sub === "reset" || sub === "restart") {
      const ch = this.resolveChallenge(args.slice(1));
      if (!ch) {
        this.showToast("error", "Pilih challenge dulu", "Masuk ke folder challenge atau jalankan ctf reset 1.");
        this.printLine(color(31, "[ctf] masuk ke folder challenge dulu, atau: ctf reset 1"));
        this.scrollBottom();
        return;
      }
      this.resetCtfChallenge(ch);
      return;
    }
    if (sub === "hint") {
      const ch = this.resolveChallenge(args.slice(1));
      if (!ch) {
        this.showToast("error", "Pilih challenge dulu", "Masuk ke folder challenge atau jalankan ctf hint 1.");
        this.printLine(color(31, "[ctf] masuk ke folder challenge dulu, atau: ctf hint 1"));
        this.scrollBottom();
        return;
      }
      this.ctfHint(ch);
      return;
    }
    if (sub === "submit") {
      this.handleCtfSubmit(args.slice(1));
      return;
    }
    this.printCtfHelp();
  }

  printCtfList() {
    this.printLine("");
    this.printLine(`${color(36, "MBC: After Hours")} ${color(90, "- permission mini CTF")}`);
    this.printLine(color(90, `Score: ${this.ctfPoints()} / ${this.ctfMaxPoints()}`));
    this.printLine("");
    const byCategory = new Map();
    for (const ch of CTF_CHALLENGES) {
      const [category] = challengeLabel(ch).split("/");
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(ch);
    }
    for (const [category, list] of byCategory) {
      this.printLine(color(36, `~/ctf/${category}/`));
      for (const ch of list) {
        const solved = this.ctfSolved.has(ch.id);
        const st = this.ctfStateFor(ch.id);
        const badge = solved
          ? color(32, "[SOLVED]")
          : st.status === "active"
          ? color(33, "[ACTIVE]")
          : color(90, "[IDLE]");
        this.printLine(
          `  ${color(1, "#" + ch.number)} ${challengeLabel(ch).split("/")[1]}  ${badge}  ${ch.name} ${color(90, `(${ch.difficulty}, ${ch.points} pts)`)}`
        );
      }
    }
    this.printLine("");
    this.printLine(color(90, "Masuk ke folder challenge dari daftar di atas, baca instruction.txt, lalu jalankan start."));
    this.printLine(color(90, "Nomor #N dipakai untuk ctf start N / ctf hint N / ctf reset N dari folder mana saja."));
    this.printLine(color(90, "Submit: ctf submit MBC{...}  atau  ctf submit --file <path>"));
    this.scrollBottom();
  }

  printCtfScore() {
    this.printLine("");
    this.printLine(`${color(36, "MBC: After Hours")} ${color(90, `- ${this.ctfPoints()}/${this.ctfMaxPoints()} poin`)}`);
    for (const ch of CTF_CHALLENGES) {
      const solved = this.ctfSolved.has(ch.id);
      this.printLine(`  ${solved ? color(32, "[x]") : color(90, "[ ]")} ${ch.name} ${color(90, `(${ch.points})`)}`);
    }
    this.scrollBottom();
  }

  printCtfHelp() {
    this.printLine("");
    this.printLine(color(36, "MBC: After Hours - command"));
    this.printLine("  ctf                  daftar challenge dan skor");
    this.printLine("  ctf score            ringkasan skor");
    this.printLine("  ctf start [id]       mulai challenge (butuh folder challenge, atau id 1..6)");
    this.printLine("  ctf hint [id]        hint berikutnya");
    this.printLine("  ctf reset [id]       kembalikan challenge ke awal");
    this.printLine("  ctf submit MBC{...}  submit flag manual");
    this.printLine("  ctf submit --file P  ambil kandidat flag dari file P");
    this.printLine(color(90, "start/restart juga bisa dipakai di dalam folder challenge."));
    this.printLine(color(90, "Flag MBC{...} yang muncul di terminal punya tombol copy."));
    this.scrollBottom();
  }

  startCtfChallenge(ch) {
    const st = this.ctfStateFor(ch.id);
    if (st.status === "active") {
      this.showToast("info", `Challenge sudah aktif: ${ch.name}`, "Kerjakan target yang sudah disiapkan, atau reset dulu.");
      this.printLine(color(90, `[ctf] ${ch.name} sudah aktif.`));
      this.scrollBottom();
      return;
    }
    ch.cleanup(this.fs);
    ch.setup(this.fs);
    st.status = "active";
    st.hintsUsed = 0;
    this.updateSidebar();
    const replay = this.ctfSolved.has(ch.id);
    this.printLine("");
    this.printLine(
      `${color(36, "[ctf]")} ${color(1, ch.name)} ${color(90, `(${ch.difficulty}, ${ch.points} pts)`)} dimulai.`
    );
    this.printLine(color(90, ch.startNote || "Target disiapkan."));
    this.printLine(color(90, "Baca instruction.txt. Submit dengan ctf submit MBC{...} atau ctf submit --file <path>."));
    this.showToast(
      "start",
      `${replay ? "Replay" : "Challenge"} dimulai: ${ch.name}`,
      `${ch.difficulty} - ${ch.points} poin. ${ch.startNote || ""}`,
      5600
    );
    this.scrollBottom();
  }

  resetCtfChallenge(ch) {
    ch.cleanup(this.fs);
    const st = this.ctfStateFor(ch.id);
    st.status = this.ctfSolved.has(ch.id) ? "done" : "idle";
    st.hintsUsed = 0;
    this.updateSidebar();
    this.printLine("");
    this.printLine(`${color(33, "[ctf]")} ${ch.name} direset.`);
    this.printLine(color(90, this.ctfSolved.has(ch.id) ? "Status solved tetap tercatat. Jalankan start untuk replay." : 'Jalankan "start" untuk mencoba lagi.'));
    this.showToast("restart", `Challenge direset: ${ch.name}`, "Target dibersihkan. Jalankan start untuk mencoba lagi.", 5600);
    this.scrollBottom();
  }

  ctfHint(ch) {
    const st = this.ctfStateFor(ch.id);
    if (!ch.hints || st.hintsUsed >= ch.hints.length) {
      this.printLine(color(90, `[ctf] Tidak ada hint lagi untuk ${ch.name}.`));
      this.scrollBottom();
      return;
    }
    const idx = st.hintsUsed;
    st.hintsUsed++;
    this.printLine("");
    this.printLine(`${color(36, "[ctf hint]")} ${ch.name} ${color(90, `(${st.hintsUsed}/${ch.hints.length})`)}`);
    this.printLine(`  ${ch.hints[idx]}`);
    this.scrollBottom();
  }

  extractCtfCandidates(text) {
    const set = new Set();
    const add = (s) => {
      const t = String(s).trim();
      if (/^MBC\{[^}]*\}$/.test(t)) set.add(t);
    };
    add(text);
    for (const m of String(text).match(/MBC\{[^}]*\}/g) || []) add(m);
    const compact = String(text).replace(/\s+/g, "");
    for (const m of compact.match(/MBC\{[^}]*\}/g) || []) add(m);
    return [...set];
  }

  async sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async handleCtfSubmit(args = []) {
    const fileIdx = args.findIndex((a) => a === "--file" || a === "-f");
    let candidates = [];

    if (fileIdx >= 0) {
      const target = args[fileIdx + 1];
      if (!target || target.startsWith("-")) {
        this.printLine(color(31, "ctf submit: --file membutuhkan path."));
        this.showToast("error", "Path file kosong", "Contoh: ctf submit --file /tmp/flag.txt");
        this.scrollBottom();
        return;
      }
      const abs = this.shell.fs.resolve(target, this.shell.cwd);
      if (!this.shell.fs.exists(abs)) {
        this.printLine(color(31, `ctf submit: file '${target}' tidak ditemukan.`));
        this.showToast("error", "File tidak ditemukan", target);
        this.scrollBottom();
        return;
      }
      if (!this.shell.canAccessPath(abs, "r")) {
        this.printLine(color(31, `ctf submit: file '${target}': Permission denied.`));
        this.showToast("error", "Tidak bisa membaca file", target);
        this.scrollBottom();
        return;
      }
      const res = this.shell.fs.readFile(abs, "/");
      candidates = this.extractCtfCandidates(res.content ?? "");
      if (!candidates.length) {
        this.printLine(color(31, `ctf submit: tidak ada kandidat MBC{...} di '${target}'.`));
        this.showToast("error", "Flag tidak ditemukan di file", target);
        this.scrollBottom();
        return;
      }
    } else {
      const raw = args.filter((a) => !a.startsWith("-")).join(" ").trim();
      if (!raw) {
        this.printLine(color(31, "ctf submit: usage: ctf submit MBC{...} | ctf submit --file <path>"));
        this.scrollBottom();
        return;
      }
      candidates = [raw];
    }

    const valid = candidates.filter((c) => /^MBC\{[^}]*\}$/.test(c.trim())).map((c) => c.trim());
    if (!valid.length) {
      this.printLine(color(31, "ctf submit: format flag harus MBC{...}."));
      this.showToast("error", "Format flag salah", "Flag harus diawali MBC{ dan diakhiri }.");
      this.scrollBottom();
      return;
    }

    try {
      for (const candidate of valid) {
        const hash = await this.sha256Hex(candidate);
        const match = CTF_CHALLENGES.find((ch) => ch.flagHash === hash);
        if (match) {
          this.solveCtfChallenge(match);
          return;
        }
      }
    } catch {
      this.printLine(color(31, "ctf submit: gagal memvalidasi flag (crypto error)."));
      this.scrollBottom();
      return;
    }

    this.printLine("");
    this.printLine(color(31, "ctf submit: flag tidak cocok dengan challenge mana pun."));
    this.printLine(color(90, "Coba periksa lagi fragmen/encoding, atau submit lewat file: ctf submit --file <path>"));
    this.showToast("error", "Flag salah", "Belum cocok dengan challenge mana pun.", 4200);
    this.scrollBottom();
  }

  solveCtfChallenge(ch) {
    if (this.ctfSolved.has(ch.id)) {
      this.showToast("info", "Sudah solved", `${ch.name} sudah pernah kamu selesaikan.`);
      this.printLine(color(90, `[ctf] ${ch.name} sudah solved.`));
      this.scrollBottom();
      return;
    }
    this.ctfSolved.add(ch.id);
    this.saveCtfSolved();
    const st = this.ctfStateFor(ch.id);
    st.status = "done";
    const total = this.ctfPoints();
    const max = this.ctfMaxPoints();
    this.printLine("");
    this.printLine(`${color(32, "[ctf] SOLVED:")} ${color(1, ch.name)} ${color(90, `(+${ch.points} pts)`)}`);
    let solvedFlag = "";
    try { solvedFlag = atob(ch.flagData); } catch { solvedFlag = ""; }
    if (solvedFlag) this.printLine(color(90, "Flag: ") + color(1, solvedFlag));
    this.printLine(color(90, `Total score: ${total}/${max}`));
    this.showToast("finish", `Solved: ${ch.name}`, `+${ch.points} poin - total ${total}/${max}.`, 6200);
    this.scrollBottom();
  }

  /* ----------------------------- completion / history ----------------------------- */

  complete() {
    const value = this.hiddenInput.value;
    const caret = this.hiddenInput.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const match = before.match(/[^\s|;&<>]*$/);
    const word = match ? match[0] : "";
    const start = caret - word.length;
    const first = before.slice(0, start).trim() === "";

    let candidates = [];
    // Kandidat hanya menggantikan bagian terakhir (setelah "/"), bukan seluruh path yang sudah diketik.
    let replStart = start;
    let typed = word;
    if (first) {
      const names = new Set([...this.shell.commandNames(), ...Object.keys(this.shell.aliases)]);
      candidates = [...names].filter((n) => n.startsWith(word)).sort();
    } else {
      const slash = word.lastIndexOf("/");
      const dirPart = slash >= 0 ? word.slice(0, slash + 1) : "";
      const base = slash >= 0 ? word.slice(slash + 1) : word;
      replStart = start + dirPart.length;
      typed = base;
      const dirAbs = this.shell.fs.resolve(dirPart || ".", this.shell.cwd);
      const entries = this.shell.fs.list(dirAbs) || [];
      candidates = entries
        .filter((e) => e.name.startsWith(base) && (base.startsWith(".") || !e.name.startsWith(".")))
        .map((e) => (e.node.type === "dir" ? e.name + "/" : e.name))
        .sort();
    }

    if (!candidates.length) return;

    if (candidates.length === 1) {
      const comp = candidates[0];
      this.setInput(value.slice(0, replStart) + comp + value.slice(caret), replStart + comp.length);
      return;
    }

    let prefix = candidates[0];
    for (const c of candidates) {
      while (!c.startsWith(prefix)) prefix = prefix.slice(0, -1);
    }
    if (prefix.length > typed.length) {
      this.setInput(value.slice(0, replStart) + prefix + value.slice(caret), replStart + prefix.length);
    } else {
      this.printLine(color(90, candidates.join("  ")));
      this.scrollBottom();
    }
  }

  historyUp() {
    const h = this.shell.history;
    if (!h.length) return;
    if (this.histPos === null) {
      this.histPos = h.length;
      this.historyDraft = this.hiddenInput.value;
    }
    if (this.histPos > 0) this.histPos--;
    const val = h[this.histPos] ?? "";
    this.setInput(val, val.length);
  }

  historyDown() {
    if (this.histPos === null) return;
    this.histPos++;
    if (this.histPos >= this.shell.history.length) {
      this.histPos = null;
      this.setInput(this.historyDraft, this.historyDraft.length);
    } else {
      const val = this.shell.history[this.histPos] ?? "";
      this.setInput(val, val.length);
    }
  }

  /* ----------------------------- guide / mobile / crash ----------------------------- */

  openDrawer() {
    this.drawer.classList.add("open");
    this.drawer.setAttribute("aria-hidden", "false");
    this.overlay.classList.add("show");
  }

  closeDrawer() {
    this.drawer.classList.remove("open");
    this.drawer.setAttribute("aria-hidden", "true");
    this.overlay.classList.remove("show");
  }

  toggleMobileSidebar(force) {
    const open = force ?? !$("sidebar").classList.contains("mobile-open");
    let scrim = document.querySelector(".mobile-scrim");
    if (!scrim) {
      scrim = document.createElement("div");
      scrim.className = "mobile-scrim";
      scrim.addEventListener("click", () => this.toggleMobileSidebar(false));
      document.body.appendChild(scrim);
    }
    $("sidebar").classList.toggle("mobile-open", open);
    scrim.classList.toggle("show", open);
  }

  showBluescreen() {
    this.bluescreen.hidden = false;
    $("bsCount").textContent = "10";
    let n = 10;
    clearInterval(this.bsTimer);
    this.bsTimer = setInterval(() => {
      n--;
      $("bsCount").textContent = String(Math.max(0, n * 10));
      if (n <= 0) {
        clearInterval(this.bsTimer);
        this.reboot();
      }
    }, 1000);
  }

  reboot() {
    clearInterval(this.bsTimer);
    window.location.reload();
  }

  /* ----------------------------- events ----------------------------- */

  bind() {
    const input = this.hiddenInput;

    input.addEventListener("input", () => {
      this.histPos = null;
      this.renderInput();
    });
    input.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key)) this.renderInput();
    });
    input.addEventListener("click", () => this.renderInput());
    input.addEventListener("select", () => this.renderInput());
    input.addEventListener("wheel", (e) => {
      this.termScroll.scrollTop += e.deltaY;
      e.preventDefault();
    }, { passive: false });

    input.addEventListener("keydown", (e) => {
      const ctrl = e.ctrlKey || (e.metaKey && !e.altKey);

      if (e.key === "Enter") {
        e.preventDefault();
        this.submit();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        this.complete();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this.historyUp();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.historyDown();
        return;
      }
      if (ctrl && e.key.toLowerCase() === "l") {
        e.preventDefault();
        this.linesEl.innerHTML = "";
        this.renderInput();
        return;
      }
      if (ctrl && e.key.toLowerCase() === "c") {
        e.preventDefault();
        this.printLine(color(90, "^C"));
        this.setInput("");
        return;
      }
      if (ctrl && e.key.toLowerCase() === "u") {
        e.preventDefault();
        const caret = input.selectionStart ?? 0;
        this.setInput(input.value.slice(caret), 0);
        return;
      }
      if (ctrl && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const caret = input.selectionStart ?? 0;
        this.setInput(input.value.slice(0, caret), caret);
        return;
      }
      if (ctrl && e.key.toLowerCase() === "w") {
        e.preventDefault();
        const caret = input.selectionStart ?? 0;
        const before = input.value.slice(0, caret).replace(/\s*\S*$/, "");
        const after = input.value.slice(caret);
        this.setInput(before + after, before.length);
        return;
      }
      if (ctrl && e.key.toLowerCase() === "a") {
        e.preventDefault();
        this.setInput(input.value, 0);
        return;
      }
      if (ctrl && e.key.toLowerCase() === "e") {
        e.preventDefault();
        this.setInput(input.value, input.value.length);
        return;
      }
      if (ctrl && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (!input.value) {
          this.printLine("logout");
        } else {
          const caret = input.selectionStart ?? 0;
          this.setInput(input.value.slice(0, caret) + input.value.slice(caret + 1), caret);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        this.setInput("");
      }
    });

    $("terminal").addEventListener("click", (e) => {
      if (e.target.closest(".tutorial-bar")) return;
      this.focusInput();
    });

    document.addEventListener("keydown", (e) => {
      if (!this.editor.open) return;
      e.preventDefault();
      e.stopPropagation();
      this.editor.handleKey(e);
    }, true);

    $("guideBtn").addEventListener("click", () => this.openDrawer());
    $("drawerClose").addEventListener("click", () => this.closeDrawer());
    this.overlay.addEventListener("click", () => this.closeDrawer());
    $("tourBtn").addEventListener("click", () => this.openDrawer());
    $("logo").addEventListener("click", (e) => {
      e.preventDefault();
      this.focusInput();
    });
    $("tutorialExit").addEventListener("click", () => this.exitTutorial());
    $("filesBtn").addEventListener("click", () => this.toggleMobileSidebar(true));

    document.querySelectorAll("[data-guide-tut]").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const id = a.getAttribute("data-guide-tut");
        this.closeDrawer();
        this.startTutorial(id);
      });
    });

    $("bsRestart").addEventListener("click", () => this.reboot());

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.drawer.classList.contains("open")) this.closeDrawer();
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth >= 768) this.toggleMobileSidebar(false);
    });

    this.setupClipboardGuard();
    this.setupScreenshotGuard();
  }

  /* ----------------------------- screenshot deterrence ----------------------------- */

  setupScreenshotGuard() {
    if (!ENABLE_SCREENSHOT_GUARD) return;
    try {
      window.print = () => {
        this.showToast("error", "Print dinonaktifkan", "Halaman ini tidak bisa dicetak.", 3000);
      };
    } catch {
      /* ignore */
    }

    this.buildWatermark();
    this._focusSeen = document.hasFocus();
    setInterval(() => this.updateWatermark(), 20000);

    window.addEventListener("resize", () => {
      clearTimeout(this._wmResize);
      this._wmResize = setTimeout(() => this.buildWatermark(), 250);
    });

    window.addEventListener("focus", () => {
      this._focusSeen = true;
      clearTimeout(this._shieldTimer);
      this.hidePrivacyShield();
    });

    window.addEventListener("blur", () => {
      clearTimeout(this._shieldTimer);
      this._shieldTimer = setTimeout(() => {
        if (this._focusSeen && !document.hasFocus()) this.showPrivacyShield();
      }, 300);
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.showPrivacyShield();
      else this.hidePrivacyShield();
    });

    $("psContinue").addEventListener("click", () => {
      this.hidePrivacyShield();
      this.focusInput();
    });

    window.addEventListener(
      "keydown",
      (e) => {
        const key = (e.key || "").toLowerCase();
        if (e.key === "PrintScreen" || e.code === "PrintScreen") {
          e.preventDefault();
          this.showToast("error", "Screenshot terdeteksi", "PrintScreen tidak diizinkan. Konten diberi watermark.", 3200);
          this.flashPrivacyShield();
        }
        if ((e.ctrlKey || e.metaKey) && key === "p") {
          e.preventDefault();
          this.showToast("error", "Print dinonaktifkan", "Halaman ini tidak bisa dicetak.", 3000);
        }
      },
      true
    );

    window.addEventListener("beforeprint", () => this.showPrivacyShield());
  }

  sessionCode() {
    try {
      let id = localStorage.getItem("mbc_session_code");
      if (!id) {
        id = "MBC-" + Math.random().toString(36).slice(2, 8).toUpperCase();
        localStorage.setItem("mbc_session_code", id);
      }
      return id;
    } catch {
      return "MBC-GUEST";
    }
  }

  watermarkText() {
    let time = "";
    try {
      time = new Date().toLocaleString("id-ID", { hour12: false });
    } catch {
      time = new Date().toISOString();
    }
    return `${this.sessionCode()} / ${time}`;
  }

  buildWatermark() {
    if (!this.watermarkLayer) return;
    const layer = this.watermarkLayer;
    layer.innerHTML = "";
    const mobile = window.innerWidth < 768;
    const stepX = mobile ? 190 : 250;
    const stepY = mobile ? 110 : 135;
    const text = this.watermarkText();
    for (let y = -stepY; y < window.innerHeight + stepY; y += stepY) {
      for (let x = -stepX; x < window.innerWidth + stepX; x += stepX) {
        const span = document.createElement("span");
        span.textContent = text;
        span.style.left = `${x}px`;
        span.style.top = `${y}px`;
        layer.appendChild(span);
      }
    }
  }

  updateWatermark() {
    const text = this.watermarkText();
    if (!this.watermarkLayer) return;
    this.watermarkLayer.querySelectorAll("span").forEach((s) => {
      s.textContent = text;
    });
  }

  showPrivacyShield() {
    if (this.privacyShield) this.privacyShield.hidden = false;
  }

  hidePrivacyShield() {
    if (this.privacyShield) this.privacyShield.hidden = true;
  }

  flashPrivacyShield() {
    this.showPrivacyShield();
    setTimeout(() => {
      if (document.hasFocus()) this.hidePrivacyShield();
    }, 800);
  }

  /* ----------------------------- copy/paste guard ----------------------------- */

  setupClipboardGuard() {
    if (!BLOCK_CLIPBOARD) return;

    const blockAndNotify = (e) => {
      if (this._allowCopy) return;
      e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
      this.notifyClipboardBlocked();
    };

    for (const type of ["copy", "cut", "paste", "contextmenu", "dragstart", "drop", "dragover"]) {
      document.addEventListener(type, blockAndNotify, true);
    }

    document.addEventListener(
      "beforeinput",
      (e) => {
        if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop" || e.inputType === "insertFromYank") {
          e.preventDefault();
          this.notifyClipboardBlocked();
        }
      },
      true
    );

    document.addEventListener(
      "selectstart",
      (e) => {
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
      },
      true
    );

    document.addEventListener(
      "keydown",
      (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (!mod) return;
        const key = (e.key || "").toLowerCase();
        const pasteShortcut = key === "v" || (e.shiftKey && key === "insert");
        const cutShortcut = key === "x";
        if (pasteShortcut || cutShortcut) {
          e.preventDefault();
          e.stopPropagation();
          this.notifyClipboardBlocked();
        }
      },
      true
    );
  }

  notifyClipboardBlocked() {
    const now = Date.now();
    if (now - (this._lastCopyWarn || 0) < 2200) return;
    this._lastCopyWarn = now;
    this.showToast(
      "error",
      "Copy/paste dinonaktifkan",
      "Materi di halaman ini tidak bisa dicopy atau dipaste. Ketik perintah secara manual.",
      3200
    );
  }
}

const app = new App();
app.init();
window.__webterm = app;
