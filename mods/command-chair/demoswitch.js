// Whether the simulation is running, and which step of it.

import { setShared, shared } from "herdr";

export const demoStep = () => shared("command-chair.demo") ?? null;
export const isDemo = () => demoStep() !== null;
export const setDemoStep = (step) => setShared("command-chair.demo", step);
