// Exercise definitions for the permission / chmod learning module.
// Everything is state-based so completion can be detected after any command.

export const EXERCISE_ROOT = "/home/user/exercise";

export const EXERCISE_OVERVIEW = `LATIHAN PERMISSION LINUX - 5 EXERCISE
=====================================

Setiap exercise punya folder sendiri dan file instruction.txt.
Di dalam instruction.txt ada beberapa sub-exercise yang harus dikerjakan.

Cara pakai:
  1. Masuk ke folder exercise:
       cd ~/exercise
  2. Pilih exercise:
       cd exercise1
  3. Baca instruksinya:
       cat instruction.txt
  4. Mulai latihan (WAJIB, untuk membuat file target):
       start
  5. Kerjakan sub-exercise sesuai instruction.txt.
  6. Selesai otomatis kalau semua sub-exercise terpenuhi.

Kalau ingin mengulang:
  restart   -> mengembalikan exercise ke kondisi awal
  start     -> mulai lagi dari awal

Daftar exercise:
  exercise1  chmod simbolik (u/g/o/a, + - =, rwx)
  exercise2  chmod angka (oktal)
  exercise3  chown (owner dan group)
  exercise4  umask
  exercise5  chmod rekursif (-R)

Command bantu:
  ls -l              melihat izin file
  stat -c "%a" FILE  melihat izin dalam bentuk angka
  id                 melihat user dan group saat ini
  sudo               menjalankan command sebagai root
`;

function modeAt(fs, path) {
  const node = fs.get(path, "/");
  return node ? node.mode : -1;
}

function nodeAt(fs, path) {
  return fs.get(path, "/");
}

function walkAll(fs, abs, out = []) {
  const res = fs.lstat(abs, "/");
  if (!res) return out;
  out.push({ path: abs, node: res.node });
  if (res.node.type === "dir") {
    for (const name of res.node.children.keys()) {
      walkAll(fs, abs === "/" ? "/" + name : abs + "/" + name, out);
    }
  }
  return out;
}

function writeNode(fs, abs, content, mode, owner = "user", group = "user") {
  const res = fs.writeFile(abs, content, "/");
  if (!res.ok) return null;
  res.node.mode = mode;
  res.node.owner = owner;
  res.node.group = group;
  return res.node;
}

function ensureDir(fs, abs, mode = 0o755) {
  if (!fs.exists(abs)) fs.mkdir(abs, "/", { parents: true });
  const node = fs.get(abs, "/");
  if (node) node.mode = mode;
  return node;
}

function cleanupDir(fs, dir) {
  const node = fs.get(dir, "/");
  if (!node || node.type !== "dir") return;
  for (const name of [...node.children.keys()]) {
    if (name === "instruction.txt") continue;
    fs.remove(dir + "/" + name, "/", { recursive: true });
  }
}

function ranStat(ctx, fmt, file) {
  const argv = ctx.argv || [];
  if (argv[0] !== "stat") return false;
  const fmtHit = argv.some((a) => a.includes(fmt));
  const fileHit = argv.some((a) => a === file || a.endsWith("/" + file));
  return fmtHit && fileHit;
}

function ranLs(ctx, flags, target) {
  const argv = ctx.argv || [];
  if (argv[0] !== "ls") return false;
  const flagHit = argv.some((a) => a.startsWith("-") && flags.split("").every((f) => a.includes(f)));
  const targetHit = argv.some((a) => a === target || a.endsWith("/" + target));
  return flagHit && targetHit;
}

const D1 = EXERCISE_ROOT + "/exercise1";
const D2 = EXERCISE_ROOT + "/exercise2";
const D3 = EXERCISE_ROOT + "/exercise3";
const D4 = EXERCISE_ROOT + "/exercise4";
const D5 = EXERCISE_ROOT + "/exercise5";

export const EXERCISES = [
  {
    id: "exercise1",
    number: 1,
    title: "chmod simbolik (u/g/o/a + - = rwx)",
    startNote: "file_name dibuat dengan izin awal 666 (rw-rw-rw-).",
    dir: D1,
    instruction: `EXERCISE 1 - chmod simbolik
================================================

Target file: file_name

Sub-exercise:
1. Beri pemilik (u) izin execute
     chmod u+x file_name

2. Cabut izin tulis dari grup (g)
     chmod g-w file_name

3. Hapus semua izin untuk others (o)
     chmod o= file_name

4. Verifikasi hasilnya
     ls -l file_name

Hasil akhir yang diharapkan:
     -rwxr-----   (740)

Catatan:
- u = owner, g = group, o = others, a = semua
- + = tambah izin, - = cabut izin, = = set persis
- r = 4, w = 2, x = 1

Alternatif satu perintah:
     chmod u=rwx,g=r,o= file_name

Jalankan "start" untuk membuat file_name, lalu kerjakan sub-exercise di atas.
`,
    setup(fs) {
      ensureDir(fs, D1);
      writeNode(fs, D1 + "/file_name", "latihan chmod simbolik\n", 0o666);
    },
    cleanup(fs) {
      cleanupDir(fs, D1);
    },
    steps: [
      {
        id: "owner-x",
        title: "Pemilik bisa execute",
        check: (ctx) => (modeAt(ctx.fs, D1 + "/file_name") & 0o100) !== 0,
      },
      {
        id: "group-w",
        title: "Grup tidak bisa menulis",
        check: (ctx) => {
          const mode = modeAt(ctx.fs, D1 + "/file_name");
          return mode >= 0 && (mode & 0o020) === 0;
        },
      },
      {
        id: "other-none",
        title: "Others tidak punya izin",
        check: (ctx) => {
          const mode = modeAt(ctx.fs, D1 + "/file_name");
          return mode >= 0 && (mode & 0o007) === 0;
        },
      },
      {
        id: "verify",
        title: "Verifikasi dengan ls -l",
        check: (ctx) => ranLs(ctx, "l", "file_name"),
      },
    ],
  },

  {
    id: "exercise2",
    number: 2,
    title: "chmod angka (oktal)",
    startNote: "script.sh dan notes.txt dibuat dengan izin awal 644.",
    dir: D2,
    instruction: `EXERCISE 2 - chmod angka (oktal)
================================================

Target file: script.sh dan notes.txt

Sub-exercise:
1. Set izin script.sh menjadi 750
     chmod 750 script.sh

2. Set izin notes.txt menjadi 600
     chmod 600 notes.txt

3. Verifikasi izin angka script.sh
     stat -c "%a" script.sh

Hasil yang diharapkan:
     script.sh   -rwxr-x---   (750)
     notes.txt   -rw-------   (600)

Rumus oktal:
   r = 4, w = 2, x = 1
   750 = owner 7 (rwx), group 5 (r-x), others 0 (---)
   600 = owner 6 (rw-), group 0 (---), others 0 (---)

Jalankan "start" untuk membuat kedua file, lalu kerjakan sub-exercise di atas.
`,
    setup(fs) {
      ensureDir(fs, D2);
      writeNode(fs, D2 + "/script.sh", "#!/bin/bash\necho \"latihan chmod\"\n", 0o644);
      writeNode(fs, D2 + "/notes.txt", "catatan latihan chmod\n", 0o644);
    },
    cleanup(fs) {
      cleanupDir(fs, D2);
    },
    steps: [
      {
        id: "script-750",
        title: "script.sh menjadi 750",
        check: (ctx) => modeAt(ctx.fs, D2 + "/script.sh") === 0o750,
      },
      {
        id: "notes-600",
        title: "notes.txt menjadi 600",
        check: (ctx) => modeAt(ctx.fs, D2 + "/notes.txt") === 0o600,
      },
      {
        id: "verify",
        title: 'Verifikasi dengan stat -c "%a" script.sh',
        check: (ctx) => ranStat(ctx, "%a", "script.sh") && modeAt(ctx.fs, D2 + "/script.sh") === 0o750,
      },
    ],
  },

  {
    id: "exercise3",
    number: 3,
    title: "chown (owner dan group)",
    startNote: "report.txt dan data.txt dibuat dengan owner user:user.",
    dir: D3,
    instruction: `EXERCISE 3 - chown (kepemilikan)
================================================

Target file: report.txt dan data.txt

Sub-exercise:
1. Ubah owner report.txt menjadi root dan group menjadi staff
     sudo chown root:staff report.txt

2. Ubah owner dan group data.txt menjadi root
     sudo chown root:root data.txt

3. Verifikasi kepemilikan report.txt
     stat -c "%U:%G" report.txt

Hasil yang diharapkan:
     report.txt   owner root, group staff
     data.txt     owner root, group root

Catatan:
- chmod  = mengatur IZIN (baca/tulis/eksekusi)
- chown  = mengatur PEMILIK (owner dan group)
- chown membutuhkan sudo

Jalankan "start" untuk membuat kedua file, lalu kerjakan sub-exercise di atas.
`,
    setup(fs) {
      ensureDir(fs, D3);
      writeNode(fs, D3 + "/report.txt", "laporan latihan\n", 0o644, "user", "user");
      writeNode(fs, D3 + "/data.txt", "data latihan\n", 0o644, "user", "user");
    },
    cleanup(fs) {
      cleanupDir(fs, D3);
    },
    steps: [
      {
        id: "report",
        title: "report.txt dimiliki root:staff",
        check: (ctx) => {
          const n = nodeAt(ctx.fs, D3 + "/report.txt");
          return !!n && n.owner === "root" && n.group === "staff";
        },
      },
      {
        id: "data",
        title: "data.txt dimiliki root:root",
        check: (ctx) => {
          const n = nodeAt(ctx.fs, D3 + "/data.txt");
          return !!n && n.owner === "root" && n.group === "root";
        },
      },
      {
        id: "verify",
        title: 'Verifikasi dengan stat -c "%U:%G" report.txt',
        check: (ctx) => {
          const n = nodeAt(ctx.fs, D3 + "/report.txt");
          return ranStat(ctx, "%U", "report.txt") && !!n && n.owner === "root" && n.group === "staff";
        },
      },
    ],
  },

  {
    id: "exercise4",
    number: 4,
    title: "umask",
    startNote: "umask di-set ke 0027; cek dengan perintah: umask.",
    dir: D4,
    instruction: `EXERCISE 4 - umask
================================================

Saat "start", umask di-set menjadi 0027.
Cek dengan:
     umask

Sub-exercise:
1. Buat file private.txt
     touch private.txt
   File baru memakai rumus: 666 & ~umask
   666 & ~027 = 640

2. Buat folder private_dir
     mkdir private_dir
   Folder baru memakai rumus: 777 & ~umask
   777 & ~027 = 750

3. Verifikasi izin file
     stat -c "%a" private.txt

Hasil yang diharapkan:
     private.txt   -rw-r-----   (640)
     private_dir   drwxr-x---   (750)

Catatan:
- umask = izin default yang DICABUT saat membuat file/folder baru
- File default 666, folder default 777
- 0027 artinya cabut write untuk group dan semua izin untuk others

Jalankan "start" untuk menyiapkan umask 0027, lalu kerjakan sub-exercise di atas.
`,
    setup(fs, sh) {
      ensureDir(fs, D4);
      if (sh) sh.umask = 0o027;
    },
    cleanup(fs, sh) {
      cleanupDir(fs, D4);
      if (sh) sh.umask = 0o022;
    },
    steps: [
      {
        id: "file",
        title: "private.txt punya izin 640",
        check: (ctx) => modeAt(ctx.fs, D4 + "/private.txt") === 0o640,
      },
      {
        id: "dir",
        title: "private_dir punya izin 750",
        check: (ctx) => modeAt(ctx.fs, D4 + "/private_dir") === 0o750,
      },
      {
        id: "verify",
        title: 'Verifikasi dengan stat -c "%a" private.txt',
        check: (ctx) => ranStat(ctx, "%a", "private.txt") && modeAt(ctx.fs, D4 + "/private.txt") === 0o640,
      },
    ],
  },

  {
    id: "exercise5",
    number: 5,
    title: "chmod rekursif (-R)",
    startNote: "folder team beserta isinya sudah dibuat.",
    dir: D5,
    instruction: `EXERCISE 5 - chmod rekursif (-R)
================================================

Target folder: team

Saat "start", folder team berisi:
     team/run.sh            755
     team/secret.txt        644
     team/sub/note.txt      644
     team/sub/tool.sh       755

Sub-exercise:
1. Ubah SEMUA file dan folder di dalam team menjadi 750
     chmod -R 750 team

2. Verifikasi satu file
     stat -c "%a" team/run.sh

3. Verifikasi semuanya secara rekursif
     ls -lR team

Hasil yang diharapkan:
     Semua file dan folder di team menjadi -rwxr-x--- / drwxr-x---
     (750)

Catatan:
- -R / --recursive = terapkan ke folder dan seluruh isinya
- Contoh lain: chmod -R o-x team (mencabut execute untuk others)

Jalankan "start" untuk membuat folder team, lalu kerjakan sub-exercise di atas.
`,
    setup(fs) {
      ensureDir(fs, D5);
      ensureDir(fs, D5 + "/team", 0o755);
      writeNode(fs, D5 + "/team/run.sh", "#!/bin/bash\necho run\n", 0o755);
      writeNode(fs, D5 + "/team/secret.txt", "rahasia tim\n", 0o644);
      ensureDir(fs, D5 + "/team/sub", 0o755);
      writeNode(fs, D5 + "/team/sub/note.txt", "catatan sub\n", 0o644);
      writeNode(fs, D5 + "/team/sub/tool.sh", "#!/bin/bash\necho tool\n", 0o755);
    },
    cleanup(fs) {
      cleanupDir(fs, D5);
    },
    steps: [
      {
        id: "all-750",
        title: "Semua isi team menjadi 750",
        check: (ctx) => {
          const nodes = walkAll(ctx.fs, D5 + "/team");
          return nodes.length > 0 && nodes.every(({ node }) => node.mode === 0o750);
        },
      },
      {
        id: "verify-stat",
        title: 'Verifikasi dengan stat -c "%a" team/run.sh',
        check: (ctx) => ranStat(ctx, "%a", "run.sh") && modeAt(ctx.fs, D5 + "/team/run.sh") === 0o750,
      },
      {
        id: "verify-ls",
        title: "Verifikasi dengan ls -lR team",
        check: (ctx) => ranLs(ctx, "lR", "team"),
      },
    ],
  },
];

export function getExerciseByDir(dir) {
  const match = String(dir).match(/^\/home\/user\/exercise\/(exercise[1-5])(?:\/|$)/);
  if (!match) return null;
  return EXERCISES.find((e) => e.id === match[1]) || null;
}

export function getExercise(id) {
  return EXERCISES.find((e) => e.id === id) || null;
}
