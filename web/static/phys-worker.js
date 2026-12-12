// Physical sessions are isolated from the existing graph simulation Worker.
import { Bridge } from "./bridge.js";
import { readPhys } from "./phys/schema.js";
import { readPhysScenario } from "./phys/scenario.js";
import { BridgeModel, PhysSession } from "./phys/session.js";

let session = null, bridge = null, bridgeUrl = null, epoch = 0, running = false, busy = false, runToken = 0, delay = 0, wake = null;
function post(type, data = {}) { self.postMessage({ type, epoch, ...data }); }
function frame(phase = "paused") { if (session) post("frame", { frame: session.current(), count: session.history.length, bytes: session.history.bytes, phase }); }
function failure(error) { running = false; if (session?.history.length) frame(); post("error", { message: String(error?.message ?? error), path: error?.path ?? "" }); }
function halt() { running = false; runToken++; wake?.(); wake = null; }
function close() { epoch++; halt(); session?.close(); session = null; }
function pause(milliseconds) { return new Promise(resolve => { const timer = setTimeout(() => { wake = null; resolve(); }, milliseconds); wake = () => { clearTimeout(timer); resolve(); }; }); }

self.onmessage = async ({ data: message = {} }) => {
  if (message.type === "stop") { halt(); if (!busy) frame(); return; }
  if (message.type === "speed") { delay = Math.max(0, Math.min(100, Number(message.delay) || 0)); wake?.(); wake = null; return; }
  if (message.type === "close") { close(); return; }
  if (message.type === "open") {
    close(); epoch = message.epoch; const generation = epoch;
    busy = true;
    try {
      const plan = readPhys(message.plan), scenario = readPhysScenario(message.scenario);
      if (!bridge || bridgeUrl !== message.wasmUrl) { bridge = await Bridge.load(message.wasmUrl); bridgeUrl = message.wasmUrl; }
      if (generation !== epoch) return;
      bridge.lang = message.lang ?? null;
      const source = message.files?.[plan.model];
      if (typeof source !== "string") throw new Error("Physical model source is absent");
      const frequency = message.frequency ?? plan.frequency;
      const files = Object.fromEntries(Object.entries(message.files ?? {}).filter(([name]) => name.endsWith(".takt")));
      const model = new BridgeModel(bridge, { source, files, scenario: scenario.legacy ?? "", frequency, steps: plan.steps });
      session = new PhysSession(plan, scenario, model, { frequency });
      const initial = session.open();
      post("ready", { plan, fields: [...session.ports.fields.values()], frame: initial, count: session.history.length });
    } catch (error) { if (generation === epoch) failure(error); }
    finally { if (generation === epoch) busy = false; }
    return;
  }
  if (!session || busy) return;
  if (message.type === "run") {
    if (running) return;
    running = true; const generation = epoch, token = ++runToken; delay = Math.max(0, Math.min(100, Number(message.delay) || 0));
    try {
      while (running && token === runToken && generation === epoch && !session.finished) {
        const began = performance.now(); let count = 0;
        do { session.forward(); count++; } while (running && !session.finished && count < 32 && performance.now() - began < 12 && !(delay > 0));
        frame(session.finished ? "finished" : "running");
        await pause(delay * 1000);
      }
      if (generation === epoch && token === runToken) { running = false; if (!busy) frame(session.finished ? "finished" : "paused"); }
    } catch (error) { if (generation === epoch) failure(error); }
    return;
  }
  halt();
  try {
    if (message.type === "step") { session.forward(); frame(session.finished ? "finished" : "paused"); }
    if (message.type === "back") {
      busy = true; const generation = epoch;
      post("busy");
      await session.restore(Math.max(0, session.cursor - 1), () => generation !== epoch);
      if (generation === epoch) frame();
      busy = false;
    }
  } catch (error) { busy = false; failure(error); }
};
