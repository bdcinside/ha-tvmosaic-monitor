# Third-party playback library

- [mpegts.js](https://github.com/xqq/mpegts.js), version 1.8.2, Apache-2.0.
  Unmodified official npm distribution `dist/mpegts.min.js` from
  [mpegts.js@1.8.2](https://www.npmjs.com/package/mpegts.js/v/1.8.2),
  shipped here as `mpegts-1.8.2.js`.
- NPM package SHA-1: `c3e51fb527382923953dc73a10fe0fcd8040974f`.
- Shipped JavaScript SHA-256:
  `bda31748736a69cb610c2edf4623e633f1f4f47b5bda83668c8d287e51b0c3a8`.
- The original distribution's licence notice is included along with the
  Apache-2.0 licence and bundled MIT dependency licences:
  [mpegts.js](LICENSE-mpegts.txt),
  [es6-promise 4.2.8](LICENSE-es6-promise.txt),
  [events 3.3.0](LICENSE-events.txt).
- The optional development source map is not included. The full upstream
  source is available from the upstream project and npm package.

The integration loads this copy from Home Assistant only when native
playback is requested. It transmuxes transport streams, not transcodes
them; decoding and output depend on the browser and operating system.
The rest of the integration retains its MIT licence.
