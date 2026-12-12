// A small textual status distinguishes controller command from physical motion.
import { PhysPorts } from "./values.js";
const FAULT_LABELS = { jam: { label: "phys.fault.jam" }, power_loss: { label: "phys.fault.power" }, speed_factor: { label: "phys.fault.speed" }, stuck: { label: "phys.fault.stuck" }, delay: { label: "phys.fault.delay" } };
export function physicalStatus(plan, fields, frame, t, { count, finished = false }) {
  const parts = [];
  if (plan.bodies.some(body => body.observe)) parts.push(t("phys.observed"));
  parts.push(t(finished ? "phys.finished" : "phys.history", { count }));
  const ports = new PhysPorts(fields, {}); ports.values = new Map(Object.entries(frame.ports));
  for (const drive of plan.drives.slice(0, 2)) parts.push(t("phys.driveStatus", { name: drive.name ?? drive.id, command: String(ports.read(drive.command)), speed: Number(frame.world.drives[drive.id].velocity.toFixed(3)), unit: drive.axis === "angle" ? t("phys.degreesPerSecond") : `${plan.space.unit}/s` }));
  if (frame.world.faults.length) {
    const names = frame.world.faults.slice(0, 3).map(fault => {
      const target = [...plan.drives, ...plan.sensors].find(item => item.id === fault.target);
      return `${target?.name ?? fault.target}: ${t(FAULT_LABELS[fault.type].label)}`;
    });
    parts.push(`${t("phys.faults", { count: frame.world.faults.length })} (${names.join(", ")})`);
  }
  const sensors = plan.sensors.map(sensor => ({ definition: sensor, state: frame.world.sensors[sensor.id] })).sort((a, b) => (b.state.lastEvent?.time ?? -1) - (a.state.lastEvent?.time ?? -1));
  const last = sensors[0];
  if (last) {
    parts.push(t("phys.sensorStatus", { name: last.definition.name ?? last.definition.id, raw: Number(last.state.level), signal: Number(last.state.output) }));
    if (last.state.lastEvent) parts.push(t(last.state.lastEvent.kind === "enter" ? "phys.sensorEntered" : "phys.sensorLeft", { time: last.state.lastEvent.time.toFixed(3) }));
  }
  return parts.join(" · ");
}
