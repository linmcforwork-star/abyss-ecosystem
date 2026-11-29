// Builds ../npc-room.html: the empty test room for the NPC fish (room.html with src/npc.js pasted in, so the behaviour is the game's own code)
//   node build-room.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const npc = readFileSync(path.join(here, 'src', 'npc.js'), 'utf8');
const html = readFileSync(path.join(here, 'room.html'), 'utf8').replace('/*NPC*/', () => npc);
writeFileSync(path.join(here, '..', 'npc-room.html'), html);
console.log(`npc-room.html: ${(html.length / 1024).toFixed(1)} kB`);
