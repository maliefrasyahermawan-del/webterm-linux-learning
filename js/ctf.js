// MBC: After Hours — permission-themed mini CTF.
// Real flags are stored base64-encoded; validation uses SHA-256 hashes.

export const CTF_ROOT = "/home/user/ctf";

export const CTF_OVERVIEW = `MBC CTF: AFTER HOURS
====================

Three doors left unlocked after everyone went home.

Flag format (selalu):
     MBC{...}

Cara mulai:
  1. Masuk ke folder challenge:
       cd ~/ctf/challenge1
  2. Baca cerita dan instruksinya:
       cat instruction.txt
  3. Siapkan target files:
       start
  4. Kerjakan, lalu submit flag:
       ctf submit MBC{...}
       ctf submit --file /path/ke/file

Command CTF:
  ctf                  daftar challenge, status, dan total poin
  ctf start            mulai challenge di folder saat ini
  ctf hint             hint berikutnya
  ctf submit MBC{...}  submit flag manual
  ctf submit --file P  ambil kandidat flag dari file P
  ctf reset            kembalikan challenge ke kondisi awal
  restart              sama seperti ctf reset
  ctf score            lihat skor

Challenge:
  challenge1  the lamp left on             Easy    100
  challenge2  the vending machine is lying Medium  250
  challenge3  the room where keys sleep    Hard    500

Catatan:
- start/restart harus dijalankan di dalam folder challenge.
- ctf submit bisa dari mana saja.
- Hint tidak mengurangi poin.
- Flag disimpan sebagai hash; jangan cuma mengandalkan tebakan nama challenge.
`;

const D1 = CTF_ROOT + "/challenge1";
const D2 = CTF_ROOT + "/challenge2";
const D3 = CTF_ROOT + "/challenge3";

const FLAG1_B64 = "TUJDe2w0bXBfdzRzX3c0cm1fN2YzYTkxfQ==";
const FLAG2_B64 = "TUJDe2MwZmYzM193NHNfbjB0X3IwMHRfMmM5ZTRhfQ==";
const PART1_B64 = "TUJDe2szeXNf";
const PART2_B64 = "ZHIzNG1fMGZf";
const PART3_B64 = "ZDAwcl81YTJmOGN9";

function ensureDir(fs, path, mode = 0o755, owner = "root", group = "root") {
  if (!fs.exists(path)) fs.mkdir(path, "/", { parents: true });
  const node = fs.get(path, "/");
  if (node) {
    node.mode = mode;
    node.owner = owner;
    node.group = group;
  }
  return node;
}

function put(fs, path, content, mode = 0o644, owner = "root", group = "root") {
  const parent = fs.parent(path);
  ensureDir(fs, parent, 0o755, owner, group);
  const res = fs.writeFile(path, content, "/");
  if (res.ok && res.node) {
    res.node.mode = mode;
    res.node.owner = owner;
    res.node.group = group;
    res.node.mtime = new Date();
  }
  return res;
}

function removePath(fs, path) {
  if (fs.exists(path)) fs.remove(path, "/", { recursive: true });
}

function b64EncodeText(text) {
  let bin = "";
  for (const byte of new TextEncoder().encode(String(text))) bin += String.fromCharCode(byte);
  return btoa(bin);
}

function encodeArchive(files) {
  return JSON.stringify(
    {
      type: "webterm-archive",
      encoding: "base64",
      files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, b64EncodeText(content)])),
    },
    null,
    2
  );
}

function link(fs, target, path) {
  removePath(fs, path);
  ensureDir(fs, fs.parent(path), 0o755, "root", "root");
  fs.symlink(target, path, "/");
}

export const CTF_CHALLENGES = [
  {
    id: "challenge1",
    number: 1,
    name: "the lamp left on",
    difficulty: "Easy",
    points: 100,
    flagHash: "1d0259e0049253a35f9b2b64bcd2df0fad897274fe85a847969f9a122d454e2e",
    flagData: FLAG1_B64,
    dir: D1,
    startNote: "Backup world-readable dibuat di /srv/backups.",
    instruction: `THE LAMP LEFT ON
Difficulty: Easy | Points: 100

John dari finance sudah keluar. IT membuat salinan home-nya
"supaya gampang restore", lalu meninggalkannya di /srv/backups.

Katanya backup itu aman. Katanya lampunya sudah dimatikan.

Objective:
  Temukan arsip backup John, periksa isinya, dan pulihkan
  audit token yang seharusnya tidak ikut terbawa.

Target:
  /srv/backups

Petunjuk:
  - Perhatikan permission file. Tidak semua file seharusnya
    bisa dibaca semua orang.
  - Coba cari file yang world-readable.
  - Arsip bisa dilihat isinya tanpa langsung mengekstrak semuanya.
  - Periksa file yang biasanya menyimpan kebiasaan pemiliknya.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Cari file regular yang bisa dibaca semua orang: find /srv -type f -perm -o+r",
      "Lihat isi arsip: tar -tf /srv/backups/john-home-2026.tar. Ekstrak ke /tmp kalau perlu.",
      "Flag ada di dalam .bash_history John, ditulis sebagai AUDIT_TOKEN.",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      ensureDir(fs, "/srv", 0o755);
      ensureDir(fs, "/srv/backups", 0o755);
      const files = {
        "home/john/.bash_history":
          "# ~/.bash_history\ncd ~/payroll\nexport AUDIT_TOKEN=" +
          flag +
          "\nrm -f ~/payroll/2026-q4.csv\n",
        "home/john/Documents/passwords.txt": "MBC{j0hn_s4v3d_th1s_0badc0}\n",
        "home/john/Desktop/severance.txt":
          "They said the lamp would be off by 6. It was still on.\n",
        "home/john/.ssh/id_rsa":
          "-----BEGIN FAKE KEY-----\nnot-a-real-key\n-----END FAKE KEY-----\n",
      };
      put(
        fs,
        "/srv/backups/john-home-2026.tar",
        encodeArchive(files),
        0o644
      );
      put(
        fs,
        "/srv/backups/restore-notes.txt",
        "IT note: backup is world-readable so the helpdesk can restore it.\nJohn (finance) - exit interview 2026-12-05\n",
        0o644
      );
    },
    cleanup(fs) {
      removePath(fs, "/srv/backups/john-home-2026.tar");
      removePath(fs, "/srv/backups/restore-notes.txt");
    },
  },

  {
    id: "challenge2",
    number: 2,
    name: "the vending machine is lying",
    difficulty: "Medium",
    points: 250,
    flagHash: "7f74ab05df6206ffc359303cbbcf42222a015133bd508acb350026362fd31bf7",
    flagData: FLAG2_B64,
    dir: D2,
    startNote: "Helper SUID dan decoy vending machine disiapkan.",
    instruction: `THE VENDING MACHINE IS LYING
Difficulty: Medium | Points: 250

Steve, SRE yang sudah pergi, meninggalkan dua executable kecil
di /opt/ops. Salah satunya katanya "cuma mesin kopi".
Yang lain adalah helper audit yang masih berjalan dengan
kekuatan root.

Satu-satunya file yang kamu butuhkan ada di:
  /root/incident/flag.txt

Tapi root tidak membiarkan siapa pun membacanya.

Objective:
  Temukan helper yang tepat, pahami apa yang bisa dilakukannya,
  dan baca file terlarang itu tanpa menjadi root.

Petunjuk:
  - Cari executable dengan bit setuid.
  - Jangan percaya output pertama yang terlihat seperti flag.
  - Perhatikan siapa pemilik helper dan izin apa yang dimilikinya.
  - sudo di sini dibatasi; bukan jalan pintas.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Enumerasi setuid: find / -perm -4000 -type f",
      "Ada dua file di /opt/ops: coffee dan steve-audit. Coba jalankan keduanya.",
      "steve-audit menerima path sebagai argumen dan membacanya sebagai root: /opt/ops/steve-audit /root/incident/flag.txt",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      ensureDir(fs, "/opt", 0o755);
      ensureDir(fs, "/opt/ops", 0o755);
      put(
        fs,
        "/opt/ops/steve-audit",
        '#!/bin/bash\ncat "$1"\n',
        0o4755,
        "root",
        "root"
      );
      put(
        fs,
        "/opt/ops/coffee",
        '#!/bin/bash\necho "MBC{c0ff33_1s_4lw4ys_r00t_d3c0y1}"\necho "the machine hums, then goes dark"\n',
        0o4755,
        "root",
        "root"
      );
      ensureDir(fs, "/root", 0o700, "root", "root");
      ensureDir(fs, "/root/incident", 0o700, "root", "root");
      put(fs, "/root/incident/flag.txt", flag + "\n", 0o600, "root", "root");
    },
    cleanup(fs) {
      removePath(fs, "/opt/ops/steve-audit");
      removePath(fs, "/opt/ops/coffee");
      removePath(fs, "/root/incident/flag.txt");
    },
  },

  {
    id: "challenge3",
    number: 3,
    name: "the room where keys sleep",
    difficulty: "Hard",
    points: 500,
    flagHash: "7a722bc10078cdfa6f62245a5cb4cc4532285db4e190ec7e9980f37da927452f",
    dir: D3,
    startNote: "Ledger Maya dan tiga lock-nya disiapkan di /srv/ledger.",
    instruction: `THE ROOM WHERE KEYS SLEEP
Difficulty: Hard | Points: 500

Maya, auditor, memecah audit key menjadi tiga fragmen.
Setiap fragmen dikunci dengan cara berbeda: ownership, group,
dan sebuah symbolic link.

Di /srv/ledger ada README berisi matriks akses.
Di sana juga ada decoy yang sengaja dibuat mirip.

Objective:
  Kumpulkan tiga fragmen, susun flag, lalu submit.

Target:
  /srv/ledger

Petunjuk:
  - Baca /srv/ledger/README.txt lebih dulu.
  - Owner + group + mode adalah kombinasi, bukan satu-satunya.
  - Satu fragmen bukan file regular.
  - Satu fragmen perlu di-decode.
  - Decoy punya nama, group, atau mode yang mirip.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Baca /srv/ledger/README.txt untuk matriks lock dan daftar decoy.",
      "Gunakan find dengan -user, -group, dan -perm. Contoh: find /srv/ledger -user john -type f",
      "lock3 adalah symlink. Cari dengan find -type l lalu readlink. Fragmen kedua di-decode dengan base64 -d.",
    ],
    setup(fs) {
      ensureDir(fs, "/srv", 0o755);
      ensureDir(fs, "/srv/ledger", 0o755);
      put(
        fs,
        "/srv/ledger/README.txt",
        [
          "MBC: AFTER HOURS — COMPLIANCE LEDGER",
          "",
          "LOCK 1: owner john, group finance, mode 640, regular file.",
          "LOCK 2: owner steve, group audit, mode 440, regular file (encoded).",
          "LOCK 3: not a regular file. Follow the link, not the decoy.",
          "",
          "Traps: staff notes, 644 copies, and the wrong key.",
          "Three locks. One ledger. No shortcuts.",
          "",
        ].join("\n"),
        0o644
      );
      ensureDir(fs, "/srv/ledger/.archive", 0o755);
      put(fs, "/srv/ledger/.archive/lock1", atob(PART1_B64), 0o640, "john", "finance");
      put(fs, "/srv/ledger/.archive/lock2", PART2_B64, 0o440, "steve", "audit");
      link(fs, "../keys/final", "/srv/ledger/.archive/lock3");
      link(fs, "../keys/wrong", "/srv/ledger/.archive/also-lock3");
      put(
        fs,
        "/srv/ledger/.archive/staff-note",
        "MBC{st4ff_n0t3_wr0ng_0badc0}\n",
        0o640,
        "john",
        "staff"
      );
      put(
        fs,
        "/srv/ledger/.archive/audit-copy",
        "MBC{4ud1t_c0py_wr0ng_d3c0y2}\n",
        0o644,
        "steve",
        "audit"
      );
      ensureDir(fs, "/srv/ledger/keys", 0o755);
      put(fs, "/srv/ledger/keys/final", atob(PART3_B64), 0o440, "root", "audit");
      put(
        fs,
        "/srv/ledger/keys/wrong",
        "MBC{wr0ng_k3y_4lw4ys_f33ls_r1ght_d3c0y2}\n",
        0o440,
        "root",
        "audit"
      );
    },
    cleanup(fs) {
      removePath(fs, "/srv/ledger");
    },
  },
];

export function getChallenge(id) {
  if (!id) return null;
  const key = { "1": "challenge1", "2": "challenge2", "3": "challenge3" }[id] || id;
  return CTF_CHALLENGES.find((c) => c.id === key) || null;
}

export function getChallengeByDir(dir) {
  const match = String(dir).match(/^\/home\/user\/ctf\/(challenge[1-3])(?:\/|$)/);
  return match ? getChallenge(match[1]) : null;
}
