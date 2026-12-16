"""CubeAP HTTP server and local GAN BLE relay (Windows/Linux/macOS)."""
import argparse
import asyncio
import json
import mimetypes
import re
from pathlib import Path
from aiohttp import web
from bleak import BleakClient, BleakScanner

ROOT = Path(__file__).resolve().parent
PORT = 3642
SERVICES = {
    "6e400001-b5a3-f393-e0a9-e50e24dc4179": (
        "28be4a4a-cd67-11e9-a32f-2a2ae2dbcce4", "28be4cb6-cd67-11e9-a32f-2a2ae2dbcce4"),
    "8653000a-43e6-47b7-9cb0-5fc21d4ae340": (
        "8653000c-43e6-47b7-9cb0-5fc21d4ae340", "8653000b-43e6-47b7-9cb0-5fc21d4ae340"),
    "00000010-0000-fff7-fff6-fff5fff4fff0": (
        "0000fff5-0000-1000-8000-00805f9b34fb", "0000fff6-0000-1000-8000-00805f9b34fb"),
}
COMMANDS = {p[0] for p in SERVICES.values()}
STATES = {p[1] for p in SERVICES.values()}
MAC = re.compile(r"^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$")
FILES = {"index.html", "aplogin.js", "archipelago.js", "favicon.svg",
         "redesign.css", "script.js", "soloplay.js", "style.css",
         "gan.js", "gan-facelets.js", "gan-local.js"}

@web.middleware
async def local_only(request, handler):
    # Reject DNS rebinding and cross-origin access to the BLE bridge.
    hosts = {"localhost:" + str(PORT), "127.0.0.1:" + str(PORT)}
    if request.host not in hosts:
        raise web.HTTPForbidden(text="Localhost only")
    origin = request.headers.get("Origin")
    if origin and origin not in {"http://" + h for h in hosts}:
        raise web.HTTPForbidden(text="Origin not allowed")
    return await handler(request)

async def health(request):
    return web.json_response({"bridge": "cubeap-gan", "version": 1})

async def static_file(request):
    name = request.match_info.get("name") or "index.html"
    if name not in FILES:
        raise web.HTTPNotFound()
    response = web.FileResponse(ROOT / name)
    response.headers["Cache-Control"] = "no-cache"
    if name.endswith((".js", ".mjs")):
        response.content_type = "application/javascript"
    return response

def advertised_mac(device, advertisement):
    # GAN manufacturer records use CIC values 0xXX01 and reversed address bytes.
    for company, data in advertisement.manufacturer_data.items():
        if company & 0xff == 1 and len(data) >= 6:
            return ":".join(f"{b:02X}" for b in reversed(data[-6:]))
    if MAC.fullmatch(device.address):
        return device.address.upper()
    return None

async def bridge(request):
    if request.headers.get("Origin") != "http://" + request.host:
        raise web.HTTPForbidden(text="Same-origin browser required")
    if request.app["ble_lock"].locked():
        raise web.HTTPConflict(text="Another cube connection is already active")
    async with request.app["ble_lock"]:
        ws = web.WebSocketResponse(heartbeat=20, max_msg_size=16384)
        await ws.prepare(request)
        loop = asyncio.get_running_loop()
        client = None
        devices = {}
        notifications = set()
        queue = asyncio.Queue()
        closing = False

        def enqueue(message):
            if not closing and not ws.closed:
                queue.put_nowait(message)

        async def sender():
            while True:
                await ws.send_json(await queue.get())

        send_task = asyncio.create_task(sender())

        def disconnected(_):
            loop.call_soon_threadsafe(enqueue, {"event": "disconnect"})

        def on_notify(characteristic, data):
            loop.call_soon_threadsafe(enqueue, {
                "event": "notification", "uuid": characteristic.uuid.lower(),
                "data": list(data),
            })

        async def command(msg):
            nonlocal client, devices
            op = msg.get("op")
            if op == "scan":
                if client and client.is_connected:
                    raise ValueError("Disconnect before scanning")
                found = await BleakScanner.discover(timeout=5.0, return_adv=True)
                devices = {}
                result = []
                for address, (device, adv) in found.items():
                    name = adv.local_name or device.name or ""
                    advertised = {s.lower() for s in adv.service_uuids}
                    if not (name.lower().startswith(("gan", "mg", "aicube"))
                            or advertised.intersection(SERVICES)):
                        continue
                    devices[address] = device
                    result.append({"id": address, "name": name or "GAN cube",
                                   "mac": advertised_mac(device, adv)})
                return result
            if op == "connect":
                if client and client.is_connected:
                    raise ValueError("Already connected")
                device = devices.get(msg.get("device"))
                if not device:
                    raise ValueError("Scan and select a cube first")
                client = BleakClient(device, disconnected_callback=disconnected, timeout=20)
                try:
                    await client.connect()
                    services = [s.uuid.lower() for s in client.services if s.uuid.lower() in SERVICES]
                    if not services:
                        raise ValueError("No supported GAN GATT service found")
                    return services
                except Exception:
                    if client.is_connected:
                        await client.disconnect()
                    client = None
                    raise
            if op == "disconnect":
                if client and client.is_connected:
                    await client.disconnect()
                client = None
                notifications.clear()
                return None
            if op == "unsubscribe" and (not client or not client.is_connected):
                return None
            if not client or not client.is_connected:
                raise ValueError("Cube not connected")
            uuid = str(msg.get("uuid", "")).lower()
            if op == "subscribe" and uuid in STATES:
                if uuid not in notifications:
                    await client.start_notify(uuid, on_notify)
                    notifications.add(uuid)
                return None
            if op == "unsubscribe" and uuid in STATES:
                if uuid in notifications:
                    await client.stop_notify(uuid)
                    notifications.discard(uuid)
                return None
            if op == "write" and uuid in COMMANDS:
                values = msg.get("data")
                if not isinstance(values, list) or not 1 <= len(values) <= 64 or any(type(v) is not int or not 0 <= v <= 255 for v in values):
                    raise ValueError("Invalid BLE packet")
                characteristic = client.services.get_characteristic(uuid)
                if characteristic is None:
                    raise ValueError("Characteristic unavailable")
                await client.write_gatt_char(characteristic, bytes(values),
                                             response="write" in characteristic.properties)
                return None
            raise ValueError("Unsupported operation or characteristic")

        try:
            async for message in ws:
                if message.type != web.WSMsgType.TEXT:
                    continue
                rid = None
                try:
                    msg = json.loads(message.data)
                    rid = msg.get("id")
                    result = await command(msg)
                    enqueue({"id": rid, "result": result})
                except Exception as exc:
                    enqueue({"id": rid, "error": str(exc) or type(exc).__name__})
        finally:
            closing = True
            send_task.cancel()
            await asyncio.gather(send_task, return_exceptions=True)
            if client and client.is_connected:
                try:
                    await client.disconnect()
                except Exception as exc:
                    print("BLE cleanup:", exc)
        return ws

def make_app():
    app = web.Application(middlewares=[local_only])
    app["ble_lock"] = asyncio.Lock()
    app.router.add_get("/api/gan/health", health)
    app.router.add_get("/api/gan/ws", bridge)
    app.router.add_get("/", static_file)
    app.router.add_get("/{name}", static_file)
    return app

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=3642)
    PORT = parser.parse_args().port
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("application/javascript", ".mjs")
    web.run_app(make_app(), host="127.0.0.1", port=PORT)
