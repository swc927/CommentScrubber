// Comment Scrubber by SWC
// All logic runs client side. No frameworks.

const codeInput = document.getElementById("codeInput");
const codeOutput = document.getElementById("codeOutput");
const commentsList = document.getElementById("commentsList");
const summary = document.getElementById("summary");
const langSelect = document.getElementById("lang");
const detectBtn = document.getElementById("detectBtn");
const keepBtn = document.getElementById("keepBtn");
const removeBtn = document.getElementById("removeBtn");
const copyBtn = document.getElementById("copyBtn");
const sampleBtn = document.getElementById("sampleBtn");
const riskBanner = document.getElementById("riskBanner");

let lastDetection = { lang: "auto", complex: false, commentCount: 0 };

// Language detection: heuristic, non destructive
function detectLanguage(src) {
  const s = src.trim();
  // Quick checks
  if (/<!doctype html|<html[\s>]|<\/(html|body|head)>/i.test(s)) return "html";
  if (/<\s*script\b[^>]*>/.test(s) && /<\/\s*script\s*>/.test(s)) return "html"; // HTML with script
  if (/^\s*#\!/.test(s)) return "shell"; // shebang
  if (
    /\bimport\s+\w+|from\s+["'][^"']+["']\s+import\b/.test(s) &&
    /\bdef\s+\w+\s*\(/.test(s)
  )
    return "python";
  if (/\bclass\s+\w+\s*{|\bfunction\b|\bconst\b|\blet\b|\b=>/.test(s))
    return "javascript";
  if (
    /{\s*[^}]*:\s*[^}]*;/.test(s) &&
    /;/.test(s) &&
    !/function|=>/.test(s) &&
    /[.#][\w-]+\s*{/.test(s)
  )
    return "css";
  if (/\bpublic\s+class\b|\bSystem\.out\.println\b/.test(s)) return "java";
  if (/\b#include\b|\bint\s+main\s*\(/.test(s)) return "c";
  // Fallback: if many tags, assume HTML
  const tagMatches = s.match(/<\w+[\s>]/g);
  if (tagMatches && tagMatches.length >= 3) return "html";
  return "javascript";
}

// Complexity detection: mixed blocks or suspicious patterns
function isComplexDocument(src) {
  const hasHTML = /<\s*(html|head|body|script|style)\b/i.test(src);
  const hasCSSBlock =
    /{[^}]*:[^}]*;[^}]*}/.test(src) && /[.#][\w-]+\s*{/.test(src);
  const hasPython = /\bdef\s+\w+\s*\(|^\s*#\!/.test(src);
  const hasJS = /\b(function|const|let|=>)\b/.test(src);
  const mixes = [hasHTML, hasCSSBlock, hasPython, hasJS].filter(Boolean).length;
  if (mixes >= 2) return true;
  if (/<\s*script\b[^>]*>/.test(src) && /<\/\s*script\s*>/.test(src))
    return true;
  return false;
}

// Core stripping functions per language
function stripHTML(src, comments) {
  return src.replace(/<!--[\s\S]*?-->/g, (m) => {
    comments.push({ kind: "html", text: m.slice(0, 80) });
    return "";
  });
}

function stripCSS(src, comments) {
  // Only remove /* ... */ blocks. Do not treat # or long dashes as comments.
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => {
    comments.push({ kind: "css", text: m.slice(0, 80) });
    return "";
  });
}

// JS and TS: state machine that preserves strings and template literals
function stripJS(src, comments) {
  const NORMAL = 0,
    SLASH = 1,
    LINE = 2,
    BLOCK = 3,
    SQ = 4,
    DQ = 5,
    TEMPLATE = 6,
    REGEX = 7;
  let state = NORMAL;
  let out = "";
  let i = 0;

  function isRegexAllowed(prev) {
    // rough heuristic per JS grammar for regex literal start
    return (
      /[({\[=:+!?,;&|*%^~<>]\s*$/.test(prev) ||
      prev === "" ||
      /\breturn\s*$/.test(prev)
    );
  }

  while (i < src.length) {
    const ch = src[i];
    const prevOut = out.slice(-40);

    if (state === NORMAL) {
      if (ch === "'") {
        state = SQ;
        out += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        state = DQ;
        out += ch;
        i++;
        continue;
      }
      if (ch === "`") {
        state = TEMPLATE;
        out += ch;
        i++;
        continue;
      }
      if (ch === "/") {
        state = SLASH;
        i++;
        continue;
      }
      out += ch;
      i++;
      continue;
    }

    if (state === SLASH) {
      const next = src[i];
      const prevNonSpace = prevOut.replace(/\s+$/, "");
      if (next === "/") {
        state = LINE;
        i++;
        let buf = "//";
        while (i < src.length && src[i] !== "\n") {
          buf += src[i];
          i++;
        }
        comments.push({ kind: "js-line", text: buf.slice(0, 80) });
        if (i < src.length && src[i] === "\n") out += "\n";
        state = NORMAL;
        continue;
      } else if (next === "*") {
        state = BLOCK;
        i++;
        let buf = "/*";
        while (i < src.length) {
          const c2 = src[i];
          buf += c2;
          i++;
          if (c2 === "*" && src[i] === "/") {
            buf += "/";
            i++;
            break;
          }
        }
        comments.push({ kind: "js-block", text: buf.slice(0, 80) });
        state = NORMAL;
        continue;
      } else if (isRegexAllowed(prevNonSpace)) {
        state = REGEX;
        out += "/";
        continue;
      } else {
        out += "/";
        state = NORMAL;
        continue;
      }
    }

    if (state === SQ) {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === "'") state = NORMAL;
      continue;
    }

    if (state === DQ) {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === '"') state = NORMAL;
      continue;
    }

    if (state === TEMPLATE) {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === "`") {
        state = NORMAL;
        continue;
      }
      if (ch === "$" && src[i] === "{") {
        out += "{";
        i++;
        // parse balanced braces inside ${ ... }
        let depth = 1;
        while (i < src.length && depth > 0) {
          const c = src[i];
          out += c;
          i++;
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === "'" || c === '"' || c === "`") {
            const quote = c;
            while (i < src.length) {
              const c2 = src[i];
              out += c2;
              i++;
              if (c2 === "\\") {
                out += src[i] || "";
                i++;
                continue;
              }
              if (c2 === quote) break;
            }
          } else if (c === "/") {
            // handle /* */ or // inside interpolation as plain code, not as comments in the outer stripper
            if (src[i] === "*") {
              out += "*";
              i++;
              while (i < src.length) {
                const c3 = src[i];
                out += c3;
                i++;
                if (c3 === "*" && src[i] === "/") {
                  out += "/";
                  i++;
                  break;
                }
              }
            } else if (src[i] === "/") {
              out += "/";
              i++;
              while (i < src.length && src[i] !== "\n") {
                out += src[i];
                i++;
              }
            }
          }
        }
      }
      continue;
    }

    if (state === REGEX) {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === "/") {
        while (i < src.length && /[a-z]/i.test(src[i])) {
          out += src[i];
          i++;
        }
        state = NORMAL;
      }
      continue;
    }
  }
  return out;
}

function stripPython(src, comments) {
  // Remove # comments not inside strings. Handle triple quotes.
  let out = "";
  let i = 0;
  let state = "code"; // code, sq, dq, tsq, tdq
  while (i < src.length) {
    const ch = src[i];
    const next3 = src.slice(i, i + 3);
    if (state === "code") {
      if (next3 === "'''") {
        state = "tsq";
        out += next3;
        i += 3;
        continue;
      }
      if (next3 === '"""') {
        state = "tdq";
        out += next3;
        i += 3;
        continue;
      }
      if (ch === "'") {
        state = "sq";
        out += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        state = "dq";
        out += ch;
        i++;
        continue;
      }
      if (ch === "#") {
        let buf = "";
        while (i < src.length && src[i] !== "\n") {
          buf += src[i];
          i++;
        }
        comments.push({ kind: "py", text: buf.slice(0, 80) });
        if (i < src.length && src[i] === "\n") out += "\n";
        continue;
      }
      out += ch;
      i++;
      continue;
    } else if (state === "sq") {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === "'") state = "code";
    } else if (state === "dq") {
      out += ch;
      i++;
      if (ch === "\\") {
        out += src[i] || "";
        i++;
        continue;
      }
      if (ch === '"') state = "code";
    } else if (state === "tsq") {
      out += ch;
      i++;
      if (next3 === "'''") {
        out += "''";
        i += 2;
        state = "code";
      }
    } else if (state === "tdq") {
      out += ch;
      i++;
      if (next3 === '"""') {
        out += '""';
        i += 2;
        state = "code";
      }
    }
  }
  return out;
}

function stripJavaLike(src, comments) {
  // For Java, C, C++, C#
  // Reuse JS stripper because comment syntax and strings are similar
  const jsLike = src.replace(/`/g, "\u200b"); // neutralise backticks
  return stripJS(jsLike, comments);
}

function stripShell(src, comments) {
  // Remove # comments not inside single or double quotes
  let out = "";
  let i = 0;
  let state = "code"; // code, sq, dq
  while (i < src.length) {
    const ch = src[i];
    if (state === "code") {
      if (ch === "'") {
        state = "sq";
        out += ch;
        i++;
        continue;
      }
      if (ch === '"') {
        state = "dq";
        out += ch;
        i++;
        continue;
      }
      if (ch === "#") {
        let buf = "";
        while (i < src.length && src[i] !== "\n") {
          buf += src[i];
          i++;
        }
        comments.push({ kind: "sh", text: buf.slice(0, 80) });
        if (i < src.length && src[i] === "\n") out += "\n";
        continue;
      }
      out += ch;
      i++;
      continue;
    } else if (state === "sq") {
      out += ch;
      i++;
      if (ch === "'") state = "code";
    } else if (state === "dq") {
      out += ch;
      i++;
      if (ch === '"') state = "code";
    }
  }
  return out;
}

// HTML with embedded scripts and styles
function stripHTMLWithEmbedded(src, comments) {
  let stripped = stripHTML(src, comments);
  stripped = stripped.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (m, css) => {
      const cleaned = stripCSS(css, comments);
      return m.replace(css, cleaned);
    }
  );
  stripped = stripped.replace(
    /<script\b[^>]*>([\s\S]*?)<\/script>/gi,
    (m, js) => {
      const cleaned = stripJS(js, comments);
      return m.replace(js, cleaned);
    }
  );
  return stripped;
}

function process(autoOnly = false) {
  const src = codeInput.value || "";
  const forced = langSelect.value;
  const complex = isComplexDocument(src);
  riskBanner.classList.toggle("hidden", !(complex && forced === "auto"));

  const lang = forced === "auto" ? detectLanguage(src) : forced;
  const willStrip = !(complex && forced === "auto");

  let comments = [];
  let output = src;

  if (willStrip) {
    switch (lang) {
      case "html":
        output = stripHTMLWithEmbedded(src, comments);
        break;
      case "css":
        output = stripCSS(src, comments);
        break;
      case "javascript":
        output = stripJS(src, comments);
        break;
      case "python":
        output = stripPython(src, comments);
        break;
      case "java":
      case "c":
        output = stripJavaLike(src, comments);
        break;
      case "shell":
        output = stripShell(src, comments);
        break;
      default:
        output = stripJS(src, comments);
        break;
    }
  }

  // Update UI
  codeOutput.value = output;
  commentsList.innerHTML = "";
  comments.forEach((c) => {
    const li = document.createElement("li");
    li.textContent = `[${c.kind}] ${c.text.replace(/\s+/g, " ").trim()}`;
    commentsList.appendChild(li);
  });
  lastDetection = { lang, complex, commentCount: comments.length };
  summary.textContent = [
    `Language: ${lang}`,
    `Mixed or complex: ${complex ? "yes" : "no"}`,
    `Comments detected: ${comments.length}`,
    willStrip
      ? "Mode: removal or keep view ready"
      : "Mode: safe lock active until you choose a language",
  ].join("\n");
}

detectBtn.addEventListener("click", () => process(true));

keepBtn.addEventListener("click", () => {
  const src = codeInput.value || "";
  const forced = langSelect.value;
  const lang = forced === "auto" ? detectLanguage(src) : forced;
  let comments = [];
  if (lang === "html") {
    stripHTML(src, comments);
  } else if (lang === "css") {
    stripCSS(src, comments);
  } else if (lang === "javascript") {
    stripJS(src, comments); // collect only
  } else if (lang === "python") {
    stripPython(src, comments);
  } else if (lang === "java" || lang === "c") {
    stripJavaLike(src, comments);
  } else if (lang === "shell") {
    stripShell(src, comments);
  }
  codeOutput.value = src;
  commentsList.innerHTML = "";
  comments.forEach((c) => {
    const li = document.createElement("li");
    li.textContent = `[${c.kind}] ${c.text.replace(/\s+/g, " ").trim()}`;
    commentsList.appendChild(li);
  });
  summary.textContent = `Language: ${lang}\nComments detected: ${comments.length}\nMode: keep`;
});

removeBtn.addEventListener("click", () => process());

copyBtn.addEventListener("click", async () => {
  const txt = codeOutput.value || "";
  try {
    await navigator.clipboard.writeText(txt);
    copyBtn.textContent = "Copied";
    setTimeout(() => {
      copyBtn.textContent = "Copy output";
    }, 1100);
  } catch {
    codeOutput.select();
    document.execCommand("copy");
    copyBtn.textContent = "Copied";
    setTimeout(() => {
      copyBtn.textContent = "Copy output";
    }, 1100);
  }
});

sampleBtn.addEventListener("click", () => {
  const sample = String.raw`#!/usr/bin/env python3
# Top line comment in Python
def fib(n):
    a, b = 0, 1
    while a < n:
        print(a)  # print current number
        a, b = b, a + b
    return a

/* HTML, JS, and CSS mixed to show complex detection */
<!doctype html>
<html>
<head>
  <style>
    .chip { color: #ffaa33; } /* css comment */
    .title { content: "not a comment"; }
  </style>
</head>
<body>
  <!-- HTML comment lives here -->
  <script>
    const name = "WengChun";
    // This is a JS line comment
    const tpl = \`Hello \${name} /* not a comment inside template */ 
    and this line keeps //
    and more \${1 + 2}\`;
    /*
      Block comment should be removed
    */
    function greet(x){
      console.log(\`value: \${x}\`); // trailing comment
    }
    greet(42);
  </script>
</body>
</html>`;
  codeInput.value = sample;
  process(true);
});

// Initialise
process(true);

// Save as TXT
;(() => {
  const field = id => document.getElementById(id);
  const control = field('toolExtra');
  control.addEventListener('click', () => {
    const value = field('codeOutput').value;
    if (!value.trim()) return field('codeOutput').focus();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([value], {type: 'text/plain;charset=utf-8'}));
    a.download = 'clean-source.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  });
})();
