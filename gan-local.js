// Narrow Web Bluetooth adapter for the existing GAN protocol driver.
export async function connectLocalGanCube(connectGanCube, macProvider) {
  const url = new URL('/api/gan/ws', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  const pending = new Map(), characteristics = new Map();
  let nextId = 0, device, closed = false, remoteDisconnected = false;

  function failAll(error) {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); }
    pending.clear();
  }
  function markDisconnected() {
    if (device && device.gatt.connected) {
      device.gatt.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    failAll(new Error('Local Bluetooth relay closed'));
    socket.close();
  }
  socket.addEventListener('close', () => {
    closed = true;
    failAll(new Error('Local Bluetooth relay disconnected'));
    markDisconnected();
  });
  socket.addEventListener('message', ({data}) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg.event === 'notification') {
      const c = characteristics.get(msg.uuid);
      if (c) {
        c.value = new DataView(Uint8Array.from(msg.data).buffer);
        c.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    } else if (msg.event === 'disconnect') {
      remoteDisconnected = true;
      markDisconnected();
      close();
    } else {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.result);
    }
  });
  function rpc(op, fields = {}) {
    return new Promise((resolve, reject) => {
      if (closed || socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Local Bluetooth relay is not connected')); return;
      }
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Bluetooth operation timed out: ' + op));
        close();
      }, 30000);
      pending.set(id, {resolve, reject, timer});
      try { socket.send(JSON.stringify({id, op, ...fields})); }
      catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
    });
  }
  class LocalCharacteristic extends EventTarget {
    constructor(uuid) { super(); this.uuid = uuid.toLowerCase(); this.value = null; }
    async startNotifications() { await rpc('subscribe', {uuid:this.uuid}); return this; }
    async stopNotifications() {
      if (!closed && !remoteDisconnected) await rpc('unsubscribe', {uuid:this.uuid});
      return this;
    }
    writeValue(value) {
      const bytes = ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : new Uint8Array(value);
      return rpc('write', {uuid:this.uuid, data:Array.from(bytes)});
    }
  }
  class LocalService {
    constructor(uuid) { this.uuid = uuid; }
    async getCharacteristic(uuid) {
      uuid = uuid.toLowerCase();
      if (!characteristics.has(uuid)) characteristics.set(uuid, new LocalCharacteristic(uuid));
      return characteristics.get(uuid);
    }
  }
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Local BLE server timeout')), 5000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once:true});
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Cannot reach local BLE server. Start python server.py.')); }, {once:true});
      socket.addEventListener('close', () => { clearTimeout(timer); reject(new Error('Local BLE server closed')); }, {once:true});
    });
    const adapter = {
      async requestDevice() {
        const devices = await rpc('scan');
        if (!devices.length) throw new Error('No GAN cube found. Wake it, close CubeStation and scan again.');
        let choice = 0;
        if (devices.length > 1) {
          const list = devices.map((d,i) => (i+1) + '. ' + d.name + ' (' + (d.mac || d.id) + ')').join('\n');
          const answer = prompt('Select your cube by number:\n' + list, '1');
          if (answer === null) throw new DOMException('Cancelled', 'NotFoundError');
          choice = Number(answer) - 1;
          if (!Number.isInteger(choice) || !devices[choice]) throw new Error('Invalid cube selection');
        }
        const selected = devices[choice];
        device = new EventTarget();
        Object.assign(device, {id:selected.id, name:selected.name, bridgeMac:selected.mac});
        device.gatt = {
          connected:false,
          services:[],
          async connect() {
            this.services = (await rpc('connect', {device:device.id})).map(uuid => new LocalService(uuid));
            this.connected = true;
            return this;
          },
          async getPrimaryServices() { return this.services; },
          disconnect() {
            this.connected = false;
            if (!closed) rpc('disconnect').catch(() => {}).finally(close);
          }
        };
        return device;
      }
    };
    // Only during setup, and only on a browser without native Web Bluetooth.
    // The pinned GAN driver subsequently retains references to the device.
    const original = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');
    if (navigator.bluetooth) throw new Error('Native Web Bluetooth already available');
    Object.defineProperty(navigator, 'bluetooth', {configurable:true, value:adapter});
    let conn;
    try {
      conn = await connectGanCube(async (d, fallback) =>
        d.bridgeMac || await macProvider(d, fallback));
    } finally {
      if (original) Object.defineProperty(navigator, 'bluetooth', original);
      else delete navigator.bluetooth;
    }
    // Ensure an explicit disconnect also closes the underlying websocket.
    const disconnect = conn.disconnect.bind(conn);
    conn.disconnect = async () => {
      try { await disconnect(); }
      finally { if (!closed) close(); }
    };
    return conn;
  } catch(e) { close(); throw e; }
}
