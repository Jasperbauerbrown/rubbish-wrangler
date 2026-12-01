// Transports carry the JSON contract between the dashboard and a robot.
//   LocalSimTransport : runs sim.js in this page (default, works on static hosting).
//   WebSocketTransport: talks to the original FastAPI server (trashbot-control/server.py), unchanged.
// Both expose: start(), stop(), send(msg), onTelemetry(cb), onStatus(cb), label.
// Status values: 'connecting' | 'connected' | 'disconnected'.
import { SimRobot } from './sim.js';

class Base {
  constructor() { this._tel = []; this._st = []; this.status = 'connecting'; }
  onTelemetry(cb) { this._tel.push(cb); }
  onStatus(cb) { this._st.push(cb); }
  _emitTel(t) { for (const cb of this._tel) cb(t); }
  _setStatus(s) { this.status = s; for (const cb of this._st) cb(s); }
}

export class LocalSimTransport extends Base {
  constructor({ seed, physicsHz = 50, telemetryHz = 20 } = {}) {
    super();
    this.label = 'local simulation';
    this.sim = new SimRobot({ seed });
    this.dt = 1 / physicsHz;
    this.telPeriod = 1 / telemetryHz;
    this._timer = null;
  }
  start() {
    if (this._timer) return;
    let last = performance.now(), acc = 0, telAcc = 0;
    this._timer = setInterval(() => {
      const now = performance.now();
      acc += Math.min(0.25, (now - last) / 1000); // drop time after a long stall (background tab)
      telAcc += (now - last) / 1000;
      last = now;
      while (acc >= this.dt) { this.sim.step(this.dt); acc -= this.dt; }
      if (telAcc >= this.telPeriod) { telAcc = 0; this._emitTel(this.sim.telemetry()); }
    }, 1000 / 100);
    this._setStatus('connected');
    this._emitTel(this.sim.telemetry());
  }
  stop() { clearInterval(this._timer); this._timer = null; this._setStatus('disconnected'); }
  send(msg) { this.sim.command(msg); }
}

export class WebSocketTransport extends Base {
  constructor(url) {
    super();
    this.url = url;
    this.label = 'robot server ' + url;
    this.ws = null; this._retry = null; this._stopped = false;
  }
  start() { this._stopped = false; this._connect(); }
  _connect() {
    this._setStatus('connecting');
    try {
      this.ws = new WebSocket(this.url);
    } catch (err) { // bad URL, or ws:// blocked from an https page
      this._setStatus('disconnected');
      this._schedule();
      return;
    }
    const ws = this.ws;
    ws.onopen = () => this._setStatus('connected');
    ws.onmessage = (e) => { try { this._emitTel(JSON.parse(e.data)); } catch (_) { /* ignore bad frame */ } };
    ws.onerror = () => {};
    ws.onclose = () => { this._setStatus('disconnected'); this._schedule(); };
  }
  _schedule() {
    if (this._stopped) return;
    clearTimeout(this._retry);
    this._retry = setTimeout(() => this._connect(), 2000); // a server restart must not orphan the tab
  }
  stop() {
    this._stopped = true; clearTimeout(this._retry);
    if (this.ws) this.ws.close();
  }
  send(msg) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
}

/** Pick a transport from the page URL: ?ws=ws://host:8765/ws selects the WebSocket server. */
export function createTransport(search = '') {
  const q = new URLSearchParams(search);
  const ws = q.get('ws');
  if (ws) return new WebSocketTransport(ws);
  const seed = q.get('seed');
  return new LocalSimTransport({ seed: seed !== null && seed !== '' ? Number(seed) : undefined });
}
