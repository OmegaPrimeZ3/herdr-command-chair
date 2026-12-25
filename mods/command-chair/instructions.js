// Read both instruction folders. Only personal files can change here.

import { appHome, checking, exec, readTextFile, writeTextFile } from "herdr";
import { isDemo } from "./demoswitch.js";
import { instruction, slug, starters } from "./instructionsmodel.js";

const own = () => appHome() + "/data/command-chair/instructions";
const sample = () => isDemo() || checking();
const changed = "Instructions changed. Close Saved and open it again.";
const initial = () => starters.map(([name, body]) => ({ name, body, file: slug(name) + ".md" }));

function live() {
  if (sample()) throw new Error("Reopen the dialog.");
}

async function shell(script, args, on) {
  live();
  const r = await exec("sh", ["-c", script, "instructions", ...args], { on });
  if (r.code !== 0) throw new Error(changed);
  return r.stdout;
}

async function prepare() {
  const linked = await shell(`
    cd "$1" || exit 1
    for part in data command-chair instructions; do
      if [ -L "$part" ]; then echo link; exit 0; fi
      mkdir -p "$part" && cd "$part" || exit 1
    done
  `, [appHome()]);
  if (linked) throw new Error("The instructions folder is a link. Use a real folder.");
}

async function seed() {
  await prepare();
  if (await shell('[ ! -e "$1" ] && [ ! -L "$1" ] || echo done', [own() + "/.started"])) return;
  let room = 100 - (await list()).length;
  for (const { file, name, body } of initial()) {
    if (!room) break;
    if (await shell('[ ! -L "$1" ] && [ ! -e "$1" ] || echo taken', [own() + "/" + file])) continue;
    room--;
    live();
    await writeTextFile(own() + "/" + file, `# ${name}\n\n${body}\n`, null);
  }
  await shell('mkdir "$1/.started"', [own()]);
}

async function list(repo) {
  const dir = repo ? repo.root + "/.command-chair/instructions" : own();
  const files = await shell(`
    { [ -z "$1" ] || [ ! -L "$1/.command-chair" ]; } && [ ! -L "$2" ] && [ -d "$2" ] || exit 0
    find "$2" -maxdepth 1 -type f -name '*.md' -size -20481c -print0
  `, [repo?.root ?? "", dir], repo?.on);
  return files.split("\0").filter(path => path.startsWith(dir + "/")).sort().slice(0, 100);
}

async function read(repo) {
  const items = [];
  for (const path of await list(repo)) {
    live();
    const raw = await readTextFile(path, { on: repo?.on }).catch(() => null);
    const parsed = instruction(raw);
    if (parsed) items.push({ ...parsed, raw, file: path.split("/").pop(), repo: repo?.name });
  }
  return items;
}

export async function loadInstructions(repo, warn = () => {}) {
  if (sample()) return [{ name: "Check the sample", body: "Check the sample project. Report what you find.", repo: "Sample" }, ...initial()];
  const items = [];
  if (repo) {
    try {
      items.push(...await read(repo));
    } catch {
      warn("Couldn't read the repository's instructions.");
    }
  }
  try {
    await seed();
    items.push(...await read());
  } catch (e) {
    warn(e.message);
  }
  return items;
}

export async function changeInstruction(items, old, name, body, demo) {
  if (demo !== sample() || old?.repo || (old && !items.includes(old))) throw new Error(changed);
  const remove = name === null;
  if (!remove && !body.trim()) throw new Error("Type the instruction first.");
  let file = old?.file ?? slug(name) + ".md";
  const raw = remove ? "" : old?.raw && name !== old.name
    ? old.raw.replace(/^#[^\r\n]*/, () => "# " + name)
    : `# ${name}\n\n${body}\n`;
  if (!remove && (!instruction(raw) || /[\r\n]/.test(name))) throw new Error("Give the text a one-line name and keep it under 20 KB.");
  const others = items.filter(i => i !== old);
  if (!remove && others.some(i => !i.repo && i.name.toLowerCase() === name.toLowerCase())) {
    throw new Error("Choose another name.");
  }
  if (!demo) {
    await prepare();
    const files = await list();
    if (!old) {
      file = await shell(`
        cd "$1" || exit 1
        file="$2.md"
        n=1
        while [ -e "$file" ] || [ -L "$file" ]; do
          n=$((n+1))
          file="$2-$n.md"
        done
        printf %s "$file"
      `, [own(), slug(name)]);
    }
    const path = own() + "/" + file;
    if (old && !files.includes(path)) throw new Error(changed);
    if (!old && files.length >= 100) throw new Error("Remove an instruction first. The folder holds 100.");
    live();
    await writeTextFile(path, raw, old?.raw ?? null).catch(() => { throw new Error(changed); });
    // The conditional write has already removed the contents. Only unlink an empty file.
    if (remove) await shell('[ ! -L "$1" ] && [ -f "$1" ] && [ ! -s "$1" ] && rm "$1"', [path]);
  }
  return remove ? others : [...others, { name, body, raw, file }];
}
