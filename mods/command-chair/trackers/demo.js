// The simulation's issues. They live in memory: nothing is sent anywhere.

const hours = (n) => new Date(Date.now() - n * 3600000).toISOString();
const issue = (id, title, labels, age, body) => ({
  id, key: `#${id}`, title, labels, people: [], updated: hours(age), url: "https://example.com/", open: true, author: "dana", body, comments: [],
});

const issues = [
  issue(131, "Refund webhooks arrive twice when the bank retries", ["bug"], 1, "The bank sends the same event again after a timeout, and we refund twice.\n\n**Expected:** one refund per event."),
  issue(128, "Redesign the checkout so payment fits on one page", ["feature"], 3, "People leave between the address and the payment step."),
  issue(126, "Show tax before the last step", ["feature"], 20, "The total changes at the end, which surprises people."),
  issue(119, "Cart loses its items after signing in on another device", ["bug"], 50, "Steps:\n\n1. Fill a cart\n2. Sign in elsewhere\n3. The cart is empty"),
  issue(112, "Document the orders API", ["docs"], 90, "Start with the errors."),
];
const find = (id) => issues.find((i) => i.id === id);
const touch = (i) => Object.assign(i, { updated: hours(0) });

export const demo = {
  id: "demo",
  name: "the simulation",
  markup: "Markdown",
  fields: [],
  suggest: () => null,
  clean: (config) => config,
  token: () => null,
  client: () => ({
    list: async (mine, words = "") => (mine ? [] : issues.filter((i) => i.open && `${i.title} ${i.body}`.toLowerCase().includes(words.toLowerCase()))),
    read: async (id) => structured(find(id)),
    create: async (title, body) => { issues.unshift(issue(Math.max(...issues.map((i) => i.id)) + 1, title, [], 0, body)); },
    comment: async (id, body) => { touch(find(id)).comments.push({ author: "you", body }); },
    setOpen: async (id, open) => { touch(find(id)).open = open; },
  }),
};

const structured = (i) => JSON.parse(JSON.stringify(i));
