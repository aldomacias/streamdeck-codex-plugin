"use strict";
const byId = (id) => document.getElementById(id);
const fields = ["project", "label", "detail", "steady", "metric"];

window.connectElgatoStreamDeckSocket = (port, uuid, registerEvent, _info, actionInfo) => {
  const data = JSON.parse(actionInfo);
  const kind = data.action.split(".").pop();
  const ws = new WebSocket("ws://127.0.0.1:" + Number(port));
  let settings = data.payload.settings || {};
  let enabled = false;
  const send = (event, payload) => {
    if (ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ event, action: data.action, context: uuid, payload }));
  };
  for (const name of ["usage", "inbox", "session"]) byId(name).hidden = name !== kind;
  byId("animation").hidden = kind === "usage";
  byId("permissions").hidden = kind !== "session";
  function sync() {
    for (const name of fields) {
      const el = byId(name);
      if (el === document.activeElement) continue;
      if (name === "steady") el.checked = Boolean(settings.steady);
      else el.value = settings[name] ?? (el.tagName === "SELECT" ? el.options[0].value : "");
    }
  }
  sync();
  for (const name of fields) {
    const el = byId(name);
    el.addEventListener("input", () => {
      settings[name] = name === "steady" ? el.checked : el.value;
      send("setSettings", settings);
    });
  }
  ws.onopen = () => {
    ws.send(JSON.stringify({ event: registerEvent, uuid }));
    send("getSettings", {});
    if (kind === "session") send("sendToPlugin", { permissions: "status" });
  };
  ws.onmessage = ({ data: raw }) => {
    const { event, payload } = JSON.parse(raw);
    if (event === "didReceiveSettings") {
      settings = payload.settings;
      sync();
    }
    if (event === "sendToPropertyInspector") {
      const button = byId("toggle");
      if (payload.error) {
        button.disabled = true;
        byId("status").textContent = "No se pudo actualizar hooks.json. Revisa su formato y permisos.";
        return;
      }
      enabled = !!payload.enabled;
      button.disabled = false;
      button.textContent = enabled ? "Quitar avisos" : "Activar avisos";
      byId("status").textContent = enabled
        ? "Configurado. Revisa y acepta el hook en Ajustes → Hooks de Codex para activarlo."
        : "";
    }
  };
  byId("toggle").onclick = () => {
    byId("toggle").disabled = true;
    send("sendToPlugin", { permissions: enabled ? "remove" : "install" });
  };
};
