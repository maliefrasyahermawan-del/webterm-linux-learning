// MBC: After Hours — permission-themed mini CTF.
// Real flags are stored base64-encoded; validation uses SHA-256 hashes.

export const CTF_ROOT = "/home/user/ctf";

export const CTF_OVERVIEW = `MBC CTF: AFTER HOURS
====================

Six doors left unlocked after everyone went home.

Flag format (selalu):
     MBC{...}

Struktur folder: ~/ctf/<kategori>_(level)/challN
Penomoran challN dimulai dari 1 di tiap kategori.

Cara mulai:
  1. Pilih kategori, lalu masuk ke folder challenge (tekan Tab untuk melengkapi):
       cd ~/ctf/linuxfilepermission_(easy)/chall1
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

Kategori dan challenge:
  linuxfilepermission_(easy)
    chall1  the shared folder            Easy    100
    chall2  the door with no handle      Easy    100
    chall3  the borrowed key             Easy    100
    chall4  the lamp left on             Easy    100
  linuxfilepermission_(medium)
    chall1  the vending machine is lying Medium  250
  linuxfilepermission_(hard)
    chall1  the room where keys sleep    Hard    500

Catatan:
- Di Linux asli, nama folder berkurung harus dikutip: cd 'linuxfilepermission_(easy)'.
  Di sini Tab akan melengkapinya.
- start/restart harus dijalankan di dalam folder challenge.
- ctf submit bisa dari mana saja.
- Hint tidak mengurangi poin.
- Flag disimpan sebagai hash; jangan cuma mengandalkan tebakan nama challenge.
- Flag MBC{...} yang muncul di terminal punya tombol copy.
`;

// Folder = <kategori>_(level)/challN. Id internal challenge1..6 tetap supaya progres solved di localStorage aman.
const CAT_EASY = "linuxfilepermission_(easy)";
const CAT_MEDIUM = "linuxfilepermission_(medium)";
const CAT_HARD = "linuxfilepermission_(hard)";
const D1 = `${CTF_ROOT}/${CAT_EASY}/chall4`; // the lamp left on: butuh find/tar, jadi challenge terakhir di kategori easy
const D2 = `${CTF_ROOT}/${CAT_MEDIUM}/chall1`;
const D3 = `${CTF_ROOT}/${CAT_HARD}/chall1`;
const D4 = `${CTF_ROOT}/${CAT_EASY}/chall1`;
const D5 = `${CTF_ROOT}/${CAT_EASY}/chall2`;
const D6 = `${CTF_ROOT}/${CAT_EASY}/chall3`;

const FLAG1_B64 = "TUJDe2w0bXBfdzRzX3c0cm1fN2YzYTkxfQ==";
const FLAG2_B64 = "TUJDe2MwZmYzM193NHNfbjB0X3IwMHRfMmM5ZTRhfQ==";
const PART1_B64 = "TUJDe2szeXNf";
const PART2_B64 = "ZHIzNG1fMGZf";
const PART3_B64 = "ZDAwcl81YTJmOGN9";
const FLAG4_B64 = "TUJDe2dyMHVwX3AwdzNyXzFzX3IzNGx9";
const FLAG5_B64 = "TUJDe3hfbTRyazVfdGgzX2QwMHJ9";
const FLAG6_B64 = "TUJDe3N1ZDBfdzF0aF9ncmU0dF9wMHczcn0=";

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

export const CTF_CHALLENGES = [
  {
    id: "challenge1",
    number: 4,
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
    number: 5,
    name: "the vending machine is lying",
    difficulty: "Medium",
    points: 250,
    flagHash: "7f74ab05df6206ffc359303cbbcf42222a015133bd508acb350026362fd31bf7",
    flagData: FLAG2_B64,
    dir: D2,
    startNote: "Folder ~/vending disiapkan: mesin kopi, catatan Steve, dan folder service yang terkunci.",
    instruction: `THE VENDING MACHINE IS LYING
Difficulty: Medium | Points: 250

Steve, SRE yang sudah pergi, meninggalkan folder ~/vending berisi
program "mesin kopi" dan sebuah catatan singkat. Mesin itu mengaku
menyimpan flag. Mesin itu berbohong.

Log servis yang asli ada di folder service/, dikunci rapat oleh Steve
berlapis-lapis.

Objective:
  Buka kuncinya selapis demi selapis, lalu baca token di dalam
  maintenance.log.

Target:
  ~/vending

Petunjuk:
  - Baca catatan Steve dan jalankan mesinnya, tapi jangan percaya
    output pertama yang terlihat seperti flag.
  - Setiap Permission denied punya sebab. Bandingkan owner, group,
    dan izin dengan ls -l dan ls -ld.
  - Folder butuh hak x untuk dimasuki. File butuh hak r untuk dibaca.
  - Pemilik file pun bisa ditolak kalau izin miliknya tidak memberi hak.
  - sudo di sini dibatasi; hanya perintah tertentu yang boleh.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Masuk ke ~/vending, baca steve-note.txt, lalu coba cd service. Baca pesan error-nya dan cek izin foldernya dengan ls -ld service.",
      "Folder service tidak punya hak x untuk owner. Beri dengan chmod u+x service, lalu ls -l service untuk melihat siapa pemilik maintenance.log.",
      "File itu milik root dengan izin 000. Ambil alih dengan sudo chown user:user maintenance.log, tapi owner pun masih ditolak: tambahkan chmod u+r maintenance.log, baru cat.",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      const home = "/home/user/vending";
      put(
        fs,
        home + "/coffee",
        '#!/bin/bash\necho "MBC{c0ff33_1s_4lw4ys_r00t_d3c0y1}"\necho "the machine hums, then goes dark"\n',
        0o755,
        "user",
        "user"
      );
      put(
        fs,
        home + "/steve-note.txt",
        [
          "Catatan Steve",
          "- mesin kopi bisa dijalankan: ./coffee",
          "- log servis yang asli ada di folder service/",
          "- kuncinya sengaja saya rapatkan, jangan diganggu",
          "- mesin itu suka berbohong, jangan percaya outputnya",
          "",
        ].join("\n"),
        0o644,
        "user",
        "user"
      );
      put(fs, home + "/service/maintenance.log", "restock token: " + flag + "\n", 0o000, "root", "root");
      // put() mereset mode/owner folder induk, jadi kunci folder dipasang terakhir.
      ensureDir(fs, home, 0o755, "user", "user");
      ensureDir(fs, home + "/service", 0o600, "user", "user");
    },
    cleanup(fs) {
      removePath(fs, "/home/user/vending");
    },
  },

  {
    id: "challenge3",
    number: 6,
    name: "the room where keys sleep",
    difficulty: "Hard",
    points: 500,
    flagHash: "7a722bc10078cdfa6f62245a5cb4cc4532285db4e190ec7e9980f37da927452f",
    dir: D3,
    startNote: "Ledger Maya di /srv/ledger dan titipan root di ~/ledger-drop disiapkan.",
    instruction: `THE ROOM WHERE KEYS SLEEP
Difficulty: Hard | Points: 500

Maya, auditor, memecah audit key menjadi tiga fragmen. Setiap fragmen
dikunci dengan cara berbeda: lewat group, lewat izin file, dan lewat
kepemilikan folder oleh root.

Catatan Maya ada di /srv/ledger/README.txt. Di sekitar tiap fragmen
ada decoy yang sengaja dibuat mirip.

Objective:
  Kumpulkan tiga fragmen berurutan (LOCK 1, 2, 3), susun menjadi
  satu flag, lalu submit.

Target:
  /srv/ledger  dan  ~/ledger-drop

Petunjuk:
  - Baca README.txt lebih dulu. Isinya petunjuk, bukan perintah.
  - Cari tahu dulu cara kunci tiap lock, baru bertindak.
  - Folder tersembunyi tidak tampil di ls biasa.
  - Decoy bisa punya nama, group, atau izin yang mirip.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Baca /srv/ledger/README.txt. Ada tiga cara kunci: group, izin file milikmu sendiri, dan kepemilikan folder oleh root.",
      "LOCK 1: lihat gid Maya di /etc/passwd, cocokkan namanya di /etc/group, lalu bandingkan dengan id kamu. ls -l /srv/ledger/team-room menampilkan group tiap file; salinan yang terbuka untuk semua itu jebakan.",
      "LOCK 2: ls -la /srv/ledger/desk menampilkan laci tersembunyi. File di dalamnya milikmu tapi izinnya 000, jadi pakai chmod u+r.",
      "LOCK 3: ~/ledger-drop milik root. sudo chown user:user untuk folder itu dan untuk file yang masih ditolak, lalu baca. Gabungkan tiga fragmen berurutan.",
    ],
    setup(fs) {
      const root = "/srv/ledger";
      put(
        fs,
        root + "/README.txt",
        [
          "MBC: AFTER HOURS - COMPLIANCE LEDGER",
          "Catatan Maya (auditor)",
          "",
          "Audit key kupecah jadi tiga fragmen. Susun berurutan: LOCK 1, LOCK 2, LOCK 3.",
          "",
          "LOCK 1  Ruang tim ada di /srv/ledger/team-room. Fragmennya hanya bisa dibaca",
          "        oleh group yang sama dengan group utamaku (cek gid-ku di /etc/passwd,",
          "        lalu cocokkan namanya di /etc/group).",
          "LOCK 2  Ada di mejaku, /srv/ledger/desk, di laci yang tidak terlihat.",
          "        File itu milik akunmu, tapi izinnya kututup rapat.",
          "LOCK 3  Kutitipkan di ~/ledger-drop. Semuanya milik root, jadi pinjam",
          "        kuasa root secukupnya.",
          "",
          "Jebakan: catatan staff, salinan yang terbuka untuk semua, dan kunci yang salah.",
          "",
        ].join("\n"),
        0o644
      );

      const room = root + "/team-room";
      put(fs, room + "/lock1.txt", atob(PART1_B64), 0o640, "steve", "audit");
      put(fs, room + "/lock1-hr.txt", "MBC{wr0ng_t34m_hr_0nly_d3c0y}\n", 0o640, "steve", "hr");
      put(fs, room + "/staff-note", "MBC{st4ff_n0t3_wr0ng_0badc0}\n", 0o640, "john", "staff");
      put(fs, room + "/audit-copy", "MBC{4ud1t_c0py_wr0ng_d3c0y2}\n", 0o644, "steve", "audit");

      put(fs, root + "/desk/.drawer/lock2.txt", atob(PART2_B64), 0o000, "user", "user");
      put(fs, root + "/desk/lock2.txt", "MBC{wr0ng_k3y_4lw4ys_f33ls_r1ght_d3c0y2}\n", 0o644, "root", "root");

      const drop = "/home/user/ledger-drop";
      put(fs, drop + "/lock3.txt", atob(PART3_B64), 0o600, "root", "root");
      put(fs, drop + "/lock3.old", "MBC{0ld_dr0p_n0t_th3_k3y_d3c0y3}\n", 0o644, "root", "root");

      // put() mereset mode/owner folder induk, jadi folder dikembalikan ke keadaan yang dimaksud.
      for (const d of [root, room, root + "/desk", root + "/desk/.drawer"]) ensureDir(fs, d, 0o755, "root", "root");
      ensureDir(fs, drop, 0o700, "root", "root");
    },
    cleanup(fs) {
      removePath(fs, "/srv/ledger");
      removePath(fs, "/home/user/ledger-drop");
    },
  },

  {
    id: "challenge4",
    number: 1,
    name: "the shared folder",
    difficulty: "Easy",
    points: 100,
    flagHash: "29d9548a055d0c3c0f8de658e41a2c3f1848dad95e7fd46b6c5baa2c0471ea89",
    flagData: FLAG4_B64,
    dir: D4,
    startNote: "Catatan tim dibagikan lewat group finance di /srv/teams.",
    instruction: `THE SHARED FOLDER
Difficulty: Easy | Points: 100

Tim finance membagikan catatan rilis ke semua anggota group-nya.
Katanya cukup lewat group, jangan dibuka untuk semua orang.
Tapi di folder yang sama ada salinan milik tim lain.

Objective:
  Baca file yang memang boleh diakses oleh group kamu,
  bukan file yang cuma kelihatan mirip.

Target:
  /srv/teams

Petunjuk:
  - Cek identitas dan group kamu: id dan groups.
  - Lihat kolom owner dan group pada output ls -l.
  - File yang benar hanya bisa dibaca lewat group, bukan world-readable.
  - Cari berdasarkan group: find /srv/teams -group finance -type f

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Jalankan id (atau id -Gn) untuk melihat group yang kamu ikuti.",
      "ls -l /srv/teams menampilkan owner, group, dan mode setiap file.",
      "Cari milik group finance: find /srv/teams -group finance -type f, lalu cat file itu.",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      ensureDir(fs, "/srv", 0o755);
      ensureDir(fs, "/srv/teams", 0o755);
      put(fs, "/srv/teams/release-note.txt", "release token: " + flag + "\n", 0o640, "maya", "finance");
      put(fs, "/srv/teams/release-note-draft.txt", "MBC{dr4ft_f0r_hr_0nly_d3c0y}\n", 0o640, "maya", "hr");
      put(fs, "/srv/teams/old-release-notes.txt", "arsip lama: tidak ada yang penting di sini.\n", 0o640, "steve", "hr");
    },
    cleanup(fs) {
      removePath(fs, "/srv/teams");
    },
  },

  {
    id: "challenge5",
    number: 2,
    name: "the door with no handle",
    difficulty: "Easy",
    points: 100,
    flagHash: "50d8ee1d3b397fe3088fd3518fde61509a9db2c6a30e559f14553772213f2621",
    flagData: FLAG5_B64,
    dir: D5,
    startNote: "Folder /srv/attic kehilangan hak execute milik owner.",
    instruction: `THE DOOR WITH NO HANDLE
Difficulty: Easy | Points: 100

Seseorang mengunci folder arsip dengan cara aneh: hak baca masih ada,
tapi hak untuk masuk dicabut. Kamu bisa melihat nama file di dalamnya,
tetapi tidak bisa masuk atau membacanya.

Objective:
  Kembalikan hak yang kurang secukupnya, lalu baca token di dalamnya.

Target:
  /srv/attic

Petunjuk:
  - ls /srv/attic masih bisa menampilkan isi walaupun kamu tidak bisa cd.
  - Hak x pada folder adalah izin untuk masuk dan menembus isinya.
  - Folder ini milikmu, jadi chmod boleh dipakai.
  - Beri execute hanya ke owner, bukan ke semua orang: chmod u+x /srv/attic

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "Coba ls -ld /srv/attic dan ls /srv/attic. Perhatikan izin folder-nya.",
      "cd dan cat akan ditolak selama folder tidak punya hak x.",
      "chmod u+x /srv/attic, lalu cd /srv/attic dan cat flag.txt.",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      ensureDir(fs, "/srv", 0o755);
      ensureDir(fs, "/srv/attic", 0o755, "user", "user");
      put(fs, "/srv/attic/flag.txt", flag + "\n", 0o644, "user", "user");
      put(fs, "/srv/attic/note.txt", "the light is off, the door has no handle.\n", 0o644, "user", "user");
      ensureDir(fs, "/srv/attic", 0o400, "user", "user");
    },
    cleanup(fs) {
      removePath(fs, "/srv/attic");
    },
  },

  {
    id: "challenge6",
    number: 3,
    name: "the borrowed key",
    difficulty: "Easy",
    points: 100,
    flagHash: "cc8f1e451c34c80842cb48746555fa62beb8848f70b2f7bd8b1f47a470d3f064",
    flagData: FLAG6_B64,
    dir: D6,
    startNote: "File milik root dikunci di dalam home-mu sendiri.",
    instruction: `THE BORROWED KEY
Difficulty: Easy | Points: 100

Root meninggalkan satu file di dalam home-mu: /home/user/locked/flag.txt.
Namanya flag, tapi pemiliknya root dan hanya root yang bisa membacanya.
sudo di sini dibatasi. Kamu tidak bisa menjadi root, tapi kamu boleh
meminjam satu perintah root untuk memindahkan kepemilikan file itu.

Objective:
  Ubah kepemilikan file tersebut lewat sudo, lalu baca isinya.

Target:
  /home/user/locked

Petunjuk:
  - cat akan ditolak karena file milik root dengan mode 600.
  - Hanya root yang boleh chown; gunakan sudo.
  - sudo chown user:user /home/user/locked/flag.txt
  - Setelah owner menjadi kamu, cat file tersebut.

Jalankan "start" di folder ini untuk menyiapkan target.
Submit dengan:
  ctf submit MBC{...}
atau
  ctf submit --file <path>
`,
    hints: [
      "ls -l /home/user/locked untuk melihat owner dan mode file.",
      "chown langsung sebagai user akan ditolak. Coba lewat sudo chown.",
      "sudo chown user:user /home/user/locked/flag.txt lalu cat /home/user/locked/flag.txt.",
    ],
    setup(fs) {
      const flag = atob(this.flagData);
      ensureDir(fs, "/home/user/locked", 0o755, "root", "root");
      put(fs, "/home/user/locked/flag.txt", flag + "\n", 0o600, "root", "root");
      put(fs, "/home/user/locked/readme.txt", "root keeps the only key.\n", 0o644, "root", "root");
    },
    cleanup(fs) {
      removePath(fs, "/home/user/locked");
    },
  },
];

// Urut sesuai nomor global (= urutan kategori dan challN).
CTF_CHALLENGES.sort((a, b) => a.number - b.number);

// id: nomor global 1..6 (lihat `ctf`) atau id internal "challenge1".."challenge6".
export function getChallenge(id) {
  if (!id) return null;
  return CTF_CHALLENGES.find((c) => String(c.number) === String(id) || c.id === id) || null;
}

export function getChallengeByDir(dir) {
  const d = String(dir);
  return CTF_CHALLENGES.find((c) => d === c.dir || d.startsWith(c.dir + "/")) || null;
}

// "kategori_(level)/challN", dipakai untuk tampilan daftar.
export function challengeLabel(ch) {
  return ch.dir.slice(CTF_ROOT.length + 1);
}
