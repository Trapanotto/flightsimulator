// Instantiates the draco3d WASM decoder inside a Vite ES module worker.
//
// Choice: `draco3d` ships only CommonJS glue (`draco_decoder_nodejs.js`, a classic script that ends with
// `module.exports = DracoDecoderModule`) and no ESM entry. Importing it as a module under Vite's worker
// bundler is fragile (dev pre-bundling vs. build CJS interop differ), so the glue source is imported with
// `?raw` (a plain string, identical in dev and build) and evaluated once with `new Function`, which makes
// the top-level `var DracoDecoderModule` available as the factory. The .wasm is imported with `?url`
// (emitted as an asset), fetched here and handed to the factory as `wasmBinary` so no node `fs` / `require`
// path is ever taken (environment detection sees a worker, not node).
import dracoGlue from 'draco3d/draco_decoder_nodejs.js?raw';
import wasmUrl from 'draco3d/draco_decoder.wasm?url';

let modulePromise: Promise<any> | null = null;

export function getDracoModule(): Promise<any> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const factory = new Function(`${dracoGlue}\n;return DracoDecoderModule;`)() as (o: object) => Promise<any>;
      const res = await fetch(wasmUrl);
      if (!res.ok) throw new Error('draco wasm fetch failed: ' + res.status);
      const wasmBinary = await res.arrayBuffer();
      return await factory({ wasmBinary, locateFile: () => wasmUrl });
    })();
    modulePromise.catch(() => { modulePromise = null; });
  }
  return modulePromise;
}
