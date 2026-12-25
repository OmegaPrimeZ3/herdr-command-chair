// JSON over HTTPS for the trackers with a web API.

export const query = (params) =>
  Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

/** A host name from what a person typed, which may be a whole address. */
export function cleanHost(text) {
  const host = (text ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/.test(host)) throw new Error(`"${text ?? ""}" isn't a host name.`);
  return host;
}

/** The words an API used for what went wrong, wherever it put them. */
export function reason(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return "";
  }
  const said = [body.message, body.error, body.errorMessages, body.errors].filter(Boolean);
  const words = (x) => (typeof x === "object" ? Object.entries(x).map(([k, v]) => (Array.isArray(x) ? words(v) : `${k}: ${words(v)}`)).join(", ") : String(x));
  return said.map(words).filter(Boolean).join(". ").slice(0, 300);
}

/** `call(method, path, body, as)` for one API. `as` reads the answer's text, which is JSON if not said otherwise. */
export function api(name, base, headers) {
  return async (method, path, body, as = JSON.parse) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { Accept: "application/json", ...headers, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    if (response.ok) return text ? as(text) : null;
    const hint = { 401: " Check the token in the tracker settings.", 403: " The token may lack permission.", 404: " Check the tracker settings; it also says this when the token can't see it." }[response.status] ?? "";
    throw new Error(`${name} answered ${response.status}. ${reason(text)}${hint}`.replace(/\s+/g, " "));
  };
}
