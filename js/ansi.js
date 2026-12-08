// Minimal ANSI/SGR parser that mirrors WebTerm's terminal renderer.
// It converts a string containing ANSI escape sequences into DOM nodes.

const PALETTE = {
  30: "#000000",
  31: "#dc2626",
  32: "#16a34a",
  33: "#ca8a04",
  34: "#2563eb",
  35: "#9333ea",
  36: "#0891b2",
  37: "#ffffff",
  90: "#6b7280",
  91: "#ef4444",
  92: "#22c55e",
  93: "#eab308",
  94: "#3b82f6",
  95: "#a855f7",
  96: "#06b6d4",
  97: "#f9fafb",
};

const ESC_RE = /\x1b\[([0-9;:?]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ESC_TEST = /\x1b\[[0-9;:?]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/;

function trueColor(index) {
  if (index < 8) return PALETTE[30 + index];
  if (index < 16) return PALETTE[90 + index - 8];
  if (index < 232) {
    const c = index - 16;
    const f = (n) => (n === 0 ? 0 : 55 + 40 * n);
    return `rgb(${f(Math.floor(c / 36))}, ${f(Math.floor(c / 6) % 6)}, ${f(c % 6)})`;
  }
  if (index < 256) {
    const g = 8 + (index - 232) * 10;
    return `rgb(${g}, ${g}, ${g})`;
  }
  return undefined;
}

function applySgr(codes, state) {
  if (codes === "") return { style: {}, inverse: false };
  const parts = codes.split(/[;:]/).map((x) => (x === "" ? 0 : parseInt(x, 10)));
  let style = { ...state.style };
  let inverse = state.inverse;

  for (let i = 0; i < parts.length; i++) {
    const n = parts[i];
    if (n === 0) { style = {}; inverse = false; }
    else if (n === 7) inverse = true;
    else if (n === 27) inverse = false;
    else if (n === 1) style.fontWeight = "bold";
    else if (n === 2) style.fontWeight = "lighter";
    else if (n === 22) delete style.fontWeight;
    else if (n === 3) style.fontStyle = "italic";
    else if (n === 23) delete style.fontStyle;
    else if (n === 4) style.textDecoration = "underline";
    else if (n === 24) delete style.textDecoration;
    else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) style.color = PALETTE[n];
    else if (n === 39) delete style.color;
    else if ((n >= 40 && n <= 47) || (n >= 100 && n <= 107)) style.backgroundColor = PALETTE[n - 10];
    else if (n === 49) delete style.backgroundColor;
    else if (n === 38 || n === 48) {
      const key = n === 38 ? "color" : "backgroundColor";
      let value;
      if (parts[i + 1] === 5) {
        value = trueColor(parts[i + 2] ?? 0);
        i += 2;
      } else if (parts[i + 1] === 2) {
        value = `rgb(${parts[i + 2] ?? 0}, ${parts[i + 3] ?? 0}, ${parts[i + 4] ?? 0})`;
        i += 4;
      }
      if (value) style[key] = value;
    }
  }
  for (const k of Object.keys(style)) if (style[k] === undefined) delete style[k];
  return { style, inverse };
}

export const Ansi = {
  has(text) {
    return ESC_TEST.test(String(text));
  },

  render(text) {
    const frag = document.createDocumentFragment();
    const out = [];
    let style = {};
    let inverse = false;

    const push = (chunk) => {
      if (!chunk) return;
      const effective = inverse
        ? { ...style, color: style.backgroundColor ?? "#1a1b26", backgroundColor: style.color ?? "#f3f4f6" }
        : style;
      if (Object.keys(effective).length) {
        out.push({ type: "span", style: { ...effective }, text: chunk });
      } else {
        out.push({ type: "text", text: chunk });
      }
    };

    const re = new RegExp(ESC_RE.source, "g");
    let match;
    let last = 0;
    while ((match = re.exec(text)) !== null) {
      push(text.slice(last, match.index));
      if (match[2] === "m") {
        const res = applySgr(match[1], { style, inverse });
        style = res.style;
        inverse = res.inverse;
      }
      last = re.lastIndex;
    }
    push(text.slice(last));

    for (const item of out) {
      if (item.type === "text") {
        frag.appendChild(document.createTextNode(item.text));
      } else {
        const span = document.createElement("span");
        Object.assign(span.style, item.style);
        span.textContent = item.text;
        frag.appendChild(span);
      }
    }
    return frag;
  },

  strip(text) {
    return String(text).replace(/\x1b\[[0-9;:?]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
  },
};

export function color(code, text) {
  return `\x1b[${code}m${text}\x1b[0m`;
}

export function visibleLength(text) {
  return Ansi.strip(text).length;
}
