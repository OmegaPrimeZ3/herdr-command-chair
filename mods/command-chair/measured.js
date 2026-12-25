// How big an element is drawn, in the px the mod writes.

import { settings } from "herdr";

export const measured = (el, set) => el.on_size_change((size, cx) => {
  const zoom = Number(settings()?.zoom) || 1;
  set({ w: size.width / zoom, h: size.height / zoom });
  cx.notify();
});
