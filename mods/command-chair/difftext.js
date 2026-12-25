// Reads what `git diff` and `git show` print, and writes one hunk as a patch.
// Pure: no Herdr, so it runs in Node's tests.

const ESCAPES = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };

const utf8 = (octals) => {
  const hex = octals.split("\\").slice(1).map((o) => `%${parseInt(o, 8).toString(16).padStart(2, "0")}`).join("");
  try {
    return decodeURIComponent(hex);
  } catch {
    return hex;
  }
};

/** Git quotes a path with quotes, backslashes or control characters in it. */
function unquote(path) {
  if (!path.startsWith('"')) return path;
  // Octal escapes are the bytes of UTF-8, so a run of them is read as one.
  return path.slice(1, -1).replace(/((?:\\[0-7]{3})+)|\\(.)/g, (_, bytes, c) => (bytes ? utf8(bytes) : ESCAPES[c] ?? c));
}

/** The path in a file's first line. Both sides are the same there, but for a rename or copy, which names them later. */
function firstPath(line) {
  const combined = /^diff --(?:cc|combined) (.*)$/.exec(line);
  if (combined) return unquote(combined[1]);
  const both = line.slice("diff --git ".length);
  return unquote(both.slice((both.length + 1) / 2)).slice(2);
}

/**
 * The files in a diff, in order: { path, oldPath, mark, binary, combined, added, removed, at, header, hunks }.
 * `mark` is A, D, R, C or M as in a status, `oldPath` is only for a rename or copy, and `at` is
 * the file's first line. A hunk is { at, lines }, its "@@" line first. `combined` is a
 * conflicted file's or a merge's diff, against more than one side: Git can't apply those.
 */
export function parseDiff(lines) {
  const files = [];
  let file;
  let hunk;
  lines.forEach((line, at) => {
    // Every line inside a hunk starts with a space, + or -, so these can't be mistaken for one.
    if (/^diff --(git|cc|combined) /.test(line)) {
      file = { path: firstPath(line), oldPath: null, mark: "M", binary: false, combined: !line.startsWith("diff --git "), added: 0, removed: 0, at, header: [line], hunks: [] };
      hunk = null;
      files.push(file);
    } else if (file && line.startsWith("@@")) {
      hunk = { at, lines: [line] };
      file.hunks.push(hunk);
    } else if (hunk) {
      hunk.lines.push(line);
      count(file, hunk, line);
    } else if (file) {
      file.header.push(line);
      readHeader(file, line);
    }
  });
  return files;
}

/** A combined diff has a column of + and - for each side it compares with. */
function count(file, hunk, line) {
  const marks = line.slice(0, /^@+/.exec(hunk.lines[0])[0].length - 1);
  if (marks.includes("+")) file.added += 1;
  else if (marks.includes("-")) file.removed += 1;
}

function readHeader(file, line) {
  if (line.startsWith("new file mode")) file.mark = "A";
  else if (line.startsWith("deleted file mode")) file.mark = "D";
  else if (/^(Binary files |GIT binary patch)/.test(line)) file.binary = true;
  else if (/^(rename|copy) from /.test(line)) {
    file.mark = line[0].toUpperCase();
    file.oldPath = unquote(line.replace(/^\w+ from /, ""));
  } else if (/^(rename|copy) to /.test(line)) file.path = unquote(line.replace(/^\w+ to /, ""));
}

/** A patch with only this hunk. A changed mode is left out, since it isn't part of any hunk. */
export function hunkPatch(file, hunk) {
  const header = file.header.filter((line) => !/^(old|new) mode /.test(line));
  return `${[...header, ...hunk.lines].join("\n")}\n`;
}
