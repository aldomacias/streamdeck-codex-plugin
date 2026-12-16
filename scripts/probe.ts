import { Monitor } from "../src/monitor.js";
import { context } from "../src/session.js";
const monitor = new Monitor();
await monitor.tick();
monitor.close();
console.log(
  "Sesiones locales (sin nombres, mensajes ni identificadores)",
  monitor.sessions().map((s) => ({
    estado: s.state,
    contexto: context(s) !== undefined,
    modelo: !!s.model,
    razonamiento: !!s.effort,
    subagentes: s.agents.size,
  })),
);
await monitor.usage.refresh(Date.now(), true);
const data = monitor.usage.latest;
console.log("Límites", { fuente: data?.source, cincoHoras: !!data?.five, semanal: !!data?.week });
if (monitor.unavailable) console.warn("No se encontró la carpeta de sesiones.");
