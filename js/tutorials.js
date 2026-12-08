// Guided tutorials with missions that are checked against the shell state.

function findGitRepo(sh) {
  let path = sh.cwd;
  for (let i = 0; i < 64; i++) {
    const res = sh.fs.stat(path + "/.git");
    if (res && res.node.type === "dir" && res.node.__git) return { root: path, state: res.node.__git };
    if (path === "/") break;
    path = sh.fs.parent(path);
  }
  return null;
}

const isCmd = (ctx, name, matcher) => {
  if (!ctx.argv || ctx.argv[0] !== name) return false;
  return matcher ? matcher(ctx.argv) : true;
};

export const TUTORIALS = [
  {
    id: "basics",
    name: "Terminal basics",
    description: "Get comfortable with the prompt: find your way around, list files, and read them.",
    missions: [
      {
        id: "pwd",
        title: "Find out where you are",
        desc: 'Run <code>pwd</code> to print the current working directory.',
        hint: "Type: pwd",
        check: (ctx) => isCmd(ctx, "pwd"),
      },
      {
        id: "ls",
        title: "List the directory",
        desc: 'Run <code>ls</code> to see the files in your home directory.',
        hint: "Type: ls",
        check: (ctx) => isCmd(ctx, "ls", (a) => !a.slice(1).some((x) => !x.startsWith("-"))),
      },
      {
        id: "hidden",
        title: "Show hidden files",
        desc: 'Hidden files (like <code>.bashrc</code>) need <code>ls -a</code>. Try <code>ls -la</code> for the long view.',
        hint: "Type: ls -la",
        check: (ctx) => isCmd(ctx, "ls", (a) => a.slice(1).some((x) => x.startsWith("-") && x.includes("a"))),
      },
      {
        id: "cd",
        title: "Change directory",
        desc: 'Move into <code>documents</code> with <code>cd documents</code>.',
        hint: "Type: cd documents",
        check: (ctx) => isCmd(ctx, "cd") && ctx.sh.cwd.endsWith("/documents"),
      },
      {
        id: "cat",
        title: "Read a file",
        desc: 'Open the notes with <code>cat notes.txt</code>.',
        hint: "Type: cat notes.txt",
        check: (ctx) => isCmd(ctx, "cat", (a) => a.some((x) => x.endsWith("notes.txt"))),
      },
      {
        id: "pipe",
        title: "Use a pipe",
        desc: 'Pipes connect commands. Try <code>cat notes.txt | grep TODO</code>.',
        hint: "Type: cat notes.txt | grep TODO",
        check: (ctx) => ctx.input.includes("|") && ctx.input.includes("grep"),
      },
      {
        id: "history",
        title: "Review your history",
        desc: 'Run <code>history</code> to see every command you have typed.',
        hint: "Type: history",
        check: (ctx) => isCmd(ctx, "history"),
      },
    ],
  },
  {
    id: "files",
    name: "File operations",
    description: "Create your own structure with mkdir, touch, echo, cp, mv and rm.",
    missions: [
      {
        id: "mkdir",
        title: "Create a directory",
        desc: 'Make a folder called <code>practice</code> with <code>mkdir practice</code>.',
        hint: "Type: mkdir practice",
        check: (ctx) => ctx.sh.fs.isDir("/home/user/practice") || !!ctx.sh.fs.isDir(ctx.sh.cwd + "/practice"),
      },
      {
        id: "enter",
        title: "Move into it",
        desc: 'Run <code>cd practice</code> to enter your new folder.',
        hint: "Type: cd practice",
        check: (ctx) => ctx.sh.cwd.endsWith("/practice"),
      },
      {
        id: "touch",
        title: "Create an empty file",
        desc: 'Run <code>touch draft.txt</code>.',
        hint: "Type: touch draft.txt",
        check: (ctx) => ctx.sh.fs.exists(ctx.sh.cwd + "/draft.txt"),
      },
      {
        id: "write",
        title: "Write some text",
        desc: 'Put text inside the file: <code>echo "hello world" &gt; draft.txt</code>.',
        hint: 'Type: echo "hello world" > draft.txt',
        check: (ctx) => {
          const res = ctx.sh.fs.readFile(ctx.sh.cwd + "/draft.txt", "/");
          return res.ok && res.content.includes("hello");
        },
      },
      {
        id: "cp",
        title: "Copy the file",
        desc: 'Run <code>cp draft.txt copy.txt</code>.',
        hint: "Type: cp draft.txt copy.txt",
        check: (ctx) => ctx.sh.fs.exists(ctx.sh.cwd + "/copy.txt"),
      },
      {
        id: "mv",
        title: "Rename it",
        desc: 'Run <code>mv copy.txt final.txt</code>.',
        hint: "Type: mv copy.txt final.txt",
        check: (ctx) => ctx.sh.fs.exists(ctx.sh.cwd + "/final.txt") && !ctx.sh.fs.exists(ctx.sh.cwd + "/copy.txt"),
      },
      {
        id: "rm",
        title: "Delete it",
        desc: 'Clean up with <code>rm final.txt</code>.',
        hint: "Type: rm final.txt",
        check: (ctx) => isCmd(ctx, "rm") && !ctx.sh.fs.exists(ctx.sh.cwd + "/final.txt"),
      },
    ],
  },
  {
    id: "git",
    name: "Git basics",
    description: "Initialise a repository, stage files, commit, and branch — all in the sandbox.",
    missions: [
      {
        id: "init",
        title: "Initialise a repository",
        desc: 'Run <code>git init</code> in your home directory.',
        hint: "Type: git init",
        check: (ctx) => !!findGitRepo(ctx.sh),
      },
      {
        id: "status",
        title: "Check the status",
        desc: 'Run <code>git status</code> to see untracked files.',
        hint: "Type: git status",
        check: (ctx) => isCmd(ctx, "git", (a) => a[1] === "status"),
      },
      {
        id: "add",
        title: "Stage your files",
        desc: 'Add everything with <code>git add .</code>.',
        hint: "Type: git add .",
        check: (ctx) => isCmd(ctx, "git", (a) => a[1] === "add"),
      },
      {
        id: "commit",
        title: "Make a commit",
        desc: 'Commit with <code>git commit -m "initial commit"</code>.',
        hint: 'Type: git commit -m "initial commit"',
        check: (ctx) => {
          const repo = findGitRepo(ctx.sh);
          return !!repo && repo.state.commits.length > 0;
        },
      },
      {
        id: "log",
        title: "Read the log",
        desc: 'Run <code>git log</code> (or <code>git log --oneline</code>).',
        hint: "Type: git log --oneline",
        check: (ctx) => isCmd(ctx, "git", (a) => a[1] === "log"),
      },
      {
        id: "branch",
        title: "Create a branch",
        desc: 'Create a branch called <code>feature</code> with <code>git branch feature</code>.',
        hint: "Type: git branch feature",
        check: (ctx) => {
          const repo = findGitRepo(ctx.sh);
          return !!repo && "feature" in repo.state.branches;
        },
      },
      {
        id: "checkout",
        title: "Switch to it",
        desc: 'Run <code>git checkout feature</code> to switch branches.',
        hint: "Type: git checkout feature",
        check: (ctx) => {
          const repo = findGitRepo(ctx.sh);
          return !!repo && repo.state.current === "feature";
        },
      },
    ],
  },
];

export function getTutorial(id) {
  return TUTORIALS.find((t) => t.id === id) || null;
}
