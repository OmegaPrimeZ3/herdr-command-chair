// What to say about the tools that aren't there. Pure.

const TOOLS = [
  { id: "git", needs: (f) => f.git === false, text: "Git isn't installed.", command: "xcode-select --install" },
  { id: "gh", needs: (f) => f.gh === false, text: "GitHub issues and pull requests need gh.", command: "brew install gh" },
  { id: "login", needs: (f) => f.gh === true && f.login === false, text: "gh isn't logged in.", command: "gh auth login" },
  { id: "agent", needs: (f) => f.agent === false, text: "No coding agent is installed.", command: "npm install -g @anthropic-ai/claude-code" },
];

/** `found` is { git, gh, login, agent }; one not known yet is left out. */
export const missing = (found, platform = "macos") => TOOLS.filter((tool) => tool.needs(found))
  .map(({ id, text, command }) => ({ id, text, command: platform === "macos" ? command : ELSEWHERE[id] ?? command }));

const ELSEWHERE = { git: "https://git-scm.com/downloads", gh: "https://cli.github.com" };
