// Minimal typings for the node built-ins used by test helpers (the project has no @types/node).
declare module 'node:fs' { export function readFileSync(path: string): Uint8Array; }
declare module 'node:url' { export function fileURLToPath(url: string | URL): string; }
declare module 'node:path' { export function dirname(p: string): string; export function join(...p: string[]): string; }
