// TAF's browser export normally binds these Node identifiers at bundle time.
// Retro also runs as unbundled ES modules, with the same SDK implementations.
import { Buffer, setImmediate, clearImmediate } from './taf/web/shims/globals.js';

globalThis.Buffer ??= Buffer;
globalThis.setImmediate ??= setImmediate;
globalThis.clearImmediate ??= clearImmediate;
