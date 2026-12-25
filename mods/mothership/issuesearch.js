// Narrowing the issues already loaded while the person types. Pure.

/** Those with every typed word somewhere in the key, title, labels or people. */
export function matchingIssues(issues, typed) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return issues.filter((i) => {
    const text = [i.key, i.title, ...i.labels, ...i.people].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
