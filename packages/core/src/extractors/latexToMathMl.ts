/**
 * 零依赖 LaTeX 数学表达式 → W3C 原生 `<math>` MathML 编译器：
 * - 不依赖 KaTeX / MathJax 庞大字体包，利用 Chromium / Electron 原生 MathML Core 引擎直接排版
 * - 完整支持分式 (\frac/\dfrac)、根式 (\sqrt[n]{})、上下标与巨型算子上下限 (\sum/\int/\prod/\lim)、
 *   矩阵环境 (pmatrix/bmatrix/vmatrix/matrix)、分段函数 (cases)、弹性括号 (\left..\right)、重音帽号与希腊/数学符号
 */

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const GREEK_IDENTIFIERS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ϵ",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "ϕ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  ell: "ℓ",
  hbar: "ℏ",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  emptyset: "∅",
  varnothing: "∅"
};

const OPERATORS_MAP: Record<string, string> = {
  pm: "±",
  mp: "∓",
  times: "×",
  div: "÷",
  cdot: "⋅",
  ast: "∗",
  star: "⋆",
  circ: "∘",
  bullet: "•",
  oplus: "⊕",
  otimes: "⊗",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  propto: "∝",
  ll: "≪",
  gg: "≫",
  in: "∈",
  notin: "∉",
  ni: "∋",
  subset: "⊂",
  supset: "⊃",
  subseteq: "⊆",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  land: "∧",
  lor: "∨",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  iff: "⟺",
  mapsto: "↦",
  uparrow: "↑",
  downarrow: "↓",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
  vdots: "⋮",
  ddots: "⋱",
  mid: "∣",
  parallel: "∥",
  perp: "⊥",
  angle: "∠",
  triangle: "△"
};

const BIG_OPS: Record<string, string> = {
  sum: "∑",
  prod: "∏",
  coprod: "∐",
  int: "∫",
  iint: "∬",
  iiint: "∭",
  oint: "∮",
  bigcup: "⋃",
  bigcap: "⋂",
  bigoplus: "⨁",
  bigotimes: "⨂"
};

const NAMED_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "cot",
  "sec",
  "csc",
  "arcsin",
  "arccos",
  "arctan",
  "sinh",
  "cosh",
  "tanh",
  "ln",
  "log",
  "lg",
  "exp",
  "lim",
  "sup",
  "inf",
  "max",
  "min",
  "arg",
  "det",
  "dim",
  "ker",
  "deg",
  "gcd",
  "Pr",
  "Cov",
  "Var"
]);

const UNDER_OVER_FUNCS = new Set(["lim", "sup", "inf", "max", "min"]);

const BLACKBOARD_BOLD: Record<string, string> = {
  R: "ℝ",
  N: "ℕ",
  Z: "ℤ",
  Q: "ℚ",
  C: "ℂ",
  E: "𝔼",
  P: "ℙ",
  I: "𝕀"
};

const ACCENT_CHARS: Record<string, string> = {
  hat: "^",
  widehat: "^",
  bar: "¯",
  overline: "¯",
  vec: "→",
  overrightarrow: "→",
  tilde: "~",
  widetilde: "~",
  dot: "˙",
  ddot: "¨"
};

interface ParseCursor {
  src: string;
  pos: number;
  display: "block" | "inline";
}

function skipSpaces(c: ParseCursor): void {
  while (c.pos < c.src.length && /\s/.test(c.src[c.pos])) {
    c.pos += 1;
  }
}

function readBracedGroup(c: ParseCursor): string {
  skipSpaces(c);
  if (c.src[c.pos] !== "{") {
    if (c.pos >= c.src.length) return "";
    if (c.src[c.pos] === "\\") {
      const start = c.pos;
      c.pos += 1;
      if (c.pos < c.src.length && /[a-zA-Z]/.test(c.src[c.pos])) {
        while (c.pos < c.src.length && /[a-zA-Z]/.test(c.src[c.pos])) c.pos += 1;
      } else if (c.pos < c.src.length) {
        c.pos += 1;
      }
      return c.src.slice(start, c.pos);
    }
    return c.src[c.pos++];
  }
  c.pos += 1;
  let depth = 1;
  const start = c.pos;
  while (c.pos < c.src.length && depth > 0) {
    if (c.src[c.pos] === "\\") {
      c.pos += 2;
      continue;
    }
    if (c.src[c.pos] === "{") depth += 1;
    else if (c.src[c.pos] === "}") depth -= 1;
    c.pos += 1;
  }
  return c.src.slice(start, Math.max(start, c.pos - 1));
}

function readBracketOptional(c: ParseCursor): string | null {
  skipSpaces(c);
  if (c.src[c.pos] !== "[") return null;
  c.pos += 1;
  let depth = 1;
  const start = c.pos;
  while (c.pos < c.src.length && depth > 0) {
    if (c.src[c.pos] === "\\") {
      c.pos += 2;
      continue;
    }
    if (c.src[c.pos] === "[") depth += 1;
    else if (c.src[c.pos] === "]") depth -= 1;
    c.pos += 1;
  }
  return c.src.slice(start, Math.max(start, c.pos - 1));
}

function readDelimiterToken(c: ParseCursor): string {
  skipSpaces(c);
  if (c.pos >= c.src.length) return "";
  if (c.src[c.pos] === "\\") {
    c.pos += 1;
    if (c.src[c.pos] === "{" || c.src[c.pos] === "}" || c.src[c.pos] === "|") {
      const ch = c.src[c.pos++];
      return ch === "|" ? "‖" : ch;
    }
    let cmd = "";
    while (c.pos < c.src.length && /[a-zA-Z]/.test(c.src[c.pos])) {
      cmd += c.src[c.pos++];
    }
    if (cmd === "langle") return "⟨";
    if (cmd === "rangle") return "⟩";
    if (cmd === "lfloor") return "⌊";
    if (cmd === "rfloor") return "⌋";
    if (cmd === "lceil") return "⌈";
    if (cmd === "rceil") return "⌉";
    if (cmd === "vert") return "|";
    if (cmd === "Vert") return "‖";
    return "";
  }
  const ch = c.src[c.pos++];
  return ch === "." ? "" : ch;
}

function parseSubExpr(latex: string, display: "block" | "inline"): string {
  return parseSequence({ src: latex, pos: 0, display });
}

function parseEnvironment(envName: string, body: string, display: "block" | "inline"): string {
  const rows = body
    .split(/\\\\/)
    .map((r) => r.trim())
    .filter(Boolean);

  const mtrHtml = rows
    .map((row) => {
      const cells = row.split("&").map((cell) => `<mtd>${parseSubExpr(cell.trim(), "inline")}</mtd>`);
      return `<mtr>${cells.join("")}</mtr>`;
    })
    .join("");

  const alignAttr = envName === "cases" || envName.startsWith("align") ? ' columnalign="left"' : "";
  const table = `<mtable${alignAttr}>${mtrHtml}</mtable>`;

  if (envName === "pmatrix") return `<mrow><mo>(</mo>${table}<mo>)</mo></mrow>`;
  if (envName === "bmatrix") return `<mrow><mo>[</mo>${table}<mo>]</mo></mrow>`;
  if (envName === "Bmatrix") return `<mrow><mo>{</mo>${table}<mo>}</mo></mrow>`;
  if (envName === "vmatrix") return `<mrow><mo>|</mo>${table}<mo>|</mo></mrow>`;
  if (envName === "Vmatrix") return `<mrow><mo>‖</mo>${table}<mo>‖</mo></mrow>`;
  if (envName === "cases") return `<mrow><mo>{</mo>${table}</mrow>`;
  void display;
  return table;
}

function parseAtom(c: ParseCursor): { html: string; isUnderOverOp: boolean } | null {
  skipSpaces(c);
  if (c.pos >= c.src.length) return null;

  const ch = c.src[c.pos];
  if (ch === "}") return null;

  if (ch === "{") {
    const inner = readBracedGroup(c);
    return { html: `<mrow>${parseSubExpr(inner, c.display)}</mrow>`, isUnderOverOp: false };
  }

  if (ch === "\\") {
    // 检查 \right 结束标记（交还给外层 \left 循环）
    if (c.src.startsWith("\\right", c.pos) && !/[a-zA-Z]/.test(c.src[c.pos + 6] || "")) {
      return null;
    }

    c.pos += 1;
    if (c.pos >= c.src.length) return null;

    if (!/[a-zA-Z]/.test(c.src[c.pos])) {
      const sym = c.src[c.pos++];
      if (sym === "," || sym === ";" || sym === ":") return { html: '<mspace width="0.22em"/>', isUnderOverOp: false };
      if (sym === "!") return { html: "", isUnderOverOp: false };
      if (sym === " ") return { html: '<mspace width="0.33em"/>', isUnderOverOp: false };
      if (sym === "{" || sym === "}" || sym === "%" || sym === "_" || sym === "&" || sym === "#") {
        return { html: `<mo>${escapeXml(sym)}</mo>`, isUnderOverOp: false };
      }
      if (sym === "|") return { html: "<mo>‖</mo>", isUnderOverOp: false };
      return { html: `<mo>${escapeXml(sym)}</mo>`, isUnderOverOp: false };
    }

    let cmd = "";
    while (c.pos < c.src.length && /[a-zA-Z]/.test(c.src[c.pos])) {
      cmd += c.src[c.pos++];
    }

    if (cmd === "quad") return { html: '<mspace width="1em"/>', isUnderOverOp: false };
    if (cmd === "qquad") return { html: '<mspace width="2em"/>', isUnderOverOp: false };
    if (cmd === "displaystyle" || cmd === "textstyle" || cmd === "limits" || cmd === "nolimits") {
      return { html: "", isUnderOverOp: false };
    }

    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
      const num = readBracedGroup(c);
      const den = readBracedGroup(c);
      return {
        html: `<mfrac><mrow>${parseSubExpr(num, "inline")}</mrow><mrow>${parseSubExpr(den, "inline")}</mrow></mfrac>`,
        isUnderOverOp: false
      };
    }

    if (cmd === "binom") {
      const top = readBracedGroup(c);
      const bot = readBracedGroup(c);
      return {
        html: `<mrow><mo>(</mo><mfrac linethickness="0"><mrow>${parseSubExpr(top, "inline")}</mrow><mrow>${parseSubExpr(bot, "inline")}</mrow></mfrac><mo>)</mo></mrow>`,
        isUnderOverOp: false
      };
    }

    if (cmd === "sqrt") {
      const deg = readBracketOptional(c);
      const body = readBracedGroup(c);
      if (deg !== null && deg.trim()) {
        return {
          html: `<mroot><mrow>${parseSubExpr(body, "inline")}</mrow><mrow>${parseSubExpr(deg, "inline")}</mrow></mroot>`,
          isUnderOverOp: false
        };
      }
      return { html: `<msqrt><mrow>${parseSubExpr(body, "inline")}</mrow></msqrt>`, isUnderOverOp: false };
    }

    if (cmd === "text" || cmd === "textrm" || cmd === "mbox") {
      const txt = readBracedGroup(c);
      return { html: `<mtext>${escapeXml(txt)}</mtext>`, isUnderOverOp: false };
    }

    if (cmd === "mathrm" || cmd === "operatorname") {
      const txt = readBracedGroup(c);
      return { html: `<mi mathvariant="normal">${escapeXml(txt)}</mi>`, isUnderOverOp: cmd === "operatorname" };
    }

    if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") {
      const inner = readBracedGroup(c);
      return { html: `<mstyle mathvariant="bold">${parseSubExpr(inner, c.display)}</mstyle>`, isUnderOverOp: false };
    }

    if (cmd === "mathbb") {
      const inner = readBracedGroup(c).trim();
      const mapped = BLACKBOARD_BOLD[inner] || inner;
      return { html: `<mi>${escapeXml(mapped)}</mi>`, isUnderOverOp: false };
    }

    if (cmd === "mathcal") {
      const inner = readBracedGroup(c).trim();
      return { html: `<mi mathvariant="script">${escapeXml(inner)}</mi>`, isUnderOverOp: false };
    }

    if (cmd in ACCENT_CHARS) {
      const base = readBracedGroup(c);
      return {
        html: `<mover accent="true"><mrow>${parseSubExpr(base, "inline")}</mrow><mo>${escapeXml(ACCENT_CHARS[cmd])}</mo></mover>`,
        isUnderOverOp: false
      };
    }

    if (cmd === "underline") {
      const base = readBracedGroup(c);
      return { html: `<munder><mrow>${parseSubExpr(base, "inline")}</mrow><mo>_</mo></munder>`, isUnderOverOp: false };
    }

    if (cmd === "left") {
      const openDelim = readDelimiterToken(c);
      const innerParts: string[] = [];
      while (c.pos < c.src.length) {
        skipSpaces(c);
        if (c.src.startsWith("\\right", c.pos) && !/[a-zA-Z]/.test(c.src[c.pos + 6] || "")) {
          c.pos += 6;
          break;
        }
        const part = parseDecoratedAtom(c);
        if (part === null) {
          if (c.pos < c.src.length) c.pos += 1;
          break;
        }
        innerParts.push(part);
      }
      const closeDelim = readDelimiterToken(c);
      const leftMo = openDelim ? `<mo stretchy="true">${escapeXml(openDelim)}</mo>` : "";
      const rightMo = closeDelim ? `<mo stretchy="true">${escapeXml(closeDelim)}</mo>` : "";
      return { html: `<mrow>${leftMo}${innerParts.join("")}${rightMo}</mrow>`, isUnderOverOp: false };
    }

    if (cmd === "begin") {
      const envName = readBracedGroup(c).trim();
      const endMarker = `\\end{${envName}}`;
      const endIdx = c.src.indexOf(endMarker, c.pos);
      let body = "";
      if (endIdx >= 0) {
        body = c.src.slice(c.pos, endIdx);
        c.pos = endIdx + endMarker.length;
      } else {
        body = c.src.slice(c.pos);
        c.pos = c.src.length;
      }
      return { html: parseEnvironment(envName, body, c.display), isUnderOverOp: false };
    }

    if (cmd in BIG_OPS) {
      return {
        html: `<mo>${escapeXml(BIG_OPS[cmd])}</mo>`,
        isUnderOverOp: c.display === "block" && !cmd.includes("int")
      };
    }

    if (NAMED_FUNCTIONS.has(cmd)) {
      return {
        html: `<mi mathvariant="normal">${escapeXml(cmd)}</mi>`,
        isUnderOverOp: c.display === "block" && UNDER_OVER_FUNCS.has(cmd)
      };
    }

    if (cmd in GREEK_IDENTIFIERS) {
      return { html: `<mi>${escapeXml(GREEK_IDENTIFIERS[cmd])}</mi>`, isUnderOverOp: false };
    }

    if (cmd in OPERATORS_MAP) {
      return { html: `<mo>${escapeXml(OPERATORS_MAP[cmd])}</mo>`, isUnderOverOp: false };
    }

    return { html: `<mi>${escapeXml(cmd)}</mi>`, isUnderOverOp: false };
  }

  if (/\d/.test(ch)) {
    let num = "";
    while (c.pos < c.src.length && /[\d.]/.test(c.src[c.pos])) {
      num += c.src[c.pos++];
    }
    return { html: `<mn>${escapeXml(num)}</mn>`, isUnderOverOp: false };
  }

  if (/[a-zA-Z]/.test(ch)) {
    c.pos += 1;
    return { html: `<mi>${escapeXml(ch)}</mi>`, isUnderOverOp: false };
  }

  if (/[\u4e00-\u9fff]/.test(ch)) {
    let cjk = "";
    while (c.pos < c.src.length && /[\u4e00-\u9fff]/.test(c.src[c.pos])) {
      cjk += c.src[c.pos++];
    }
    return { html: `<mtext>${escapeXml(cjk)}</mtext>`, isUnderOverOp: false };
  }

  c.pos += 1;
  if (ch === "'") {
    return { html: "<mo>′</mo>", isUnderOverOp: false };
  }
  if (ch === "-") {
    return { html: "<mo>−</mo>", isUnderOverOp: false };
  }
  return { html: `<mo>${escapeXml(ch)}</mo>`, isUnderOverOp: false };
}

function parseDecoratedAtom(c: ParseCursor): string | null {
  const base = parseAtom(c);
  if (!base) return null;
  if (!base.html) return "";

  let subHtml: string | null = null;
  let supHtml: string | null = null;

  for (let pass = 0; pass < 2; pass += 1) {
    skipSpaces(c);
    const next = c.src[c.pos];
    if (next === "_" && subHtml === null) {
      c.pos += 1;
      const g = readBracedGroup(c);
      subHtml = `<mrow>${parseSubExpr(g, "inline")}</mrow>`;
    } else if (next === "^" && supHtml === null) {
      c.pos += 1;
      const g = readBracedGroup(c);
      supHtml = `<mrow>${parseSubExpr(g, "inline")}</mrow>`;
    } else if (next === "'" && supHtml === null) {
      let primes = "";
      while (c.src[c.pos] === "'") {
        primes += "′";
        c.pos += 1;
      }
      supHtml = `<mo>${primes}</mo>`;
    } else {
      break;
    }
  }

  if (subHtml && supHtml) {
    return base.isUnderOverOp
      ? `<munderover>${base.html}${subHtml}${supHtml}</munderover>`
      : `<msubsup>${base.html}${subHtml}${supHtml}</msubsup>`;
  }
  if (subHtml) {
    return base.isUnderOverOp
      ? `<munder>${base.html}${subHtml}</munder>`
      : `<msub>${base.html}${subHtml}</msub>`;
  }
  if (supHtml) {
    return base.isUnderOverOp
      ? `<mover>${base.html}${supHtml}</mover>`
      : `<msup>${base.html}${supHtml}</msup>`;
  }
  return base.html;
}

function parseSequence(c: ParseCursor): string {
  const out: string[] = [];
  while (c.pos < c.src.length) {
    skipSpaces(c);
    if (c.pos >= c.src.length || c.src[c.pos] === "}") break;
    if (c.src.startsWith("\\right", c.pos) && !/[a-zA-Z]/.test(c.src[c.pos + 6] || "")) break;
    const item = parseDecoratedAtom(c);
    if (item === null) break;
    if (item) out.push(item);
  }
  return out.join("");
}

/** 将单条 LaTeX 数学公式编译为安全的 `<math xmlns="http://www.w3.org/1998/Math/MathML">` 字符串 */
export function convertLatexToMathMl(latex: string, display: "block" | "inline" = "inline"): string {
  const cleaned = String(latex || "").trim();
  if (!cleaned) return "";
  try {
    const inner = parseSubExpr(cleaned, display);
    if (!inner) {
      return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}"><mtext>${escapeXml(cleaned)}</mtext></math>`;
    }
    return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}">${inner}</math>`;
  } catch {
    return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}"><mtext>${escapeXml(cleaned)}</mtext></math>`;
  }
}
