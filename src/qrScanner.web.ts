// `barcode-detector` is expo-camera's own dependency (its web QR reader); imported statically, so expo-camera's lazy
// import of it finds the module already loaded (two lazy imports of the same chunk raced: «Requiring unknown module»).
import { setZXingModuleOverrides } from 'barcode-detector';
// @ts-expect-error: a .wasm import is a bundled asset (metro.config.js), typed nowhere; like expo-sqlite's own wasm.
import zxingWasm from 'zxing-wasm/dist/reader/zxing_reader.wasm';

/**
 * Web: expo-camera reads QR codes with the browser's BarcodeDetector; where the browser has none (iPhone Safari,
 * Firefox, Chrome on Windows) the `barcode-detector` polyfill is used, whose WebAssembly reader would by default be
 * downloaded from a CDN. It is served from this app instead: works with the strict CSP of docs/web-deploy.md and
 * needs no third-party site.
 */
let prepared = false;
export function prepareQrScanner(): void {
  if (prepared) return;
  const url = typeof zxingWasm === 'string' ? zxingWasm : (zxingWasm as { uri?: string } | null)?.uri;
  if (!url) return;
  setZXingModuleOverrides({ locateFile: (path: string, prefix: string) => path.endsWith('.wasm') ? url : prefix + path });
  prepared = true;
}
