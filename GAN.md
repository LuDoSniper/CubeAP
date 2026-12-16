# GAN smart cube (experimental)

Use Chrome/Edge with Bluetooth enabled and serve the project on localhost or HTTPS. No npm build step is required; the pinned gan-web-bluetooth 3.0.2 ESM driver is loaded from esm.sh. The driver implements GAN Gen2/3/4; GAN i4 hardware/firmware still needs real-device validation.

1. Start a 3×3 solo or Archipelago game, then double-click the virtual cube and wait for the scramble.
2. Open Bluetooth · GAN, wake the cube, click Connect cube and select it. If automatic MAC retrieval is unavailable, enter the actual Bluetooth MAC. Close other cube apps first.
3. Match the physical cube to the displayed target; for a fresh game, apply the initial scramble from solved. Face letters refer to fixed physical centers, not camera orientation or Archipelago sticker colors. The facelet guide uses conventional colors; letters are authoritative.
4. When Synced appears, physical moves are routed through the original game rotation/score/storage path. Do not mix virtual face turns or undo with the physical cube; a mismatch pauses physical input. DeathLink, missed events, reconnects and saved games can require matching the current target again. Check sync requests a new snapshot without changing the game or resetting the cube.

No gyroscope mapping or automatic solve/scramble-to-target algorithm yet. Physical connection cannot be verified without a real device. Other cube sizes retain the original controls.

Geometry test: `node tests/gan-facelets.test.mjs`.

Driver: https://github.com/afedotov/gan-web-bluetooth (MIT).

The browser module uses a `.js` extension for compatibility with Python's static HTTP server on Windows. The package metadata enables native ES modules for the Node geometry tests; `npm test` requires no dependencies.
