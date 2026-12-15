import assert from 'node:assert/strict';
import {faceletsGeometry} from '../gan-facelets.mjs';
const {faces,valid,turn}=faceletsGeometry();
const solved=[...faces].map(f=>f.repeat(9)).join('');
assert(valid(solved));assert(!valid(solved.slice(1)));assert(!valid('U'.repeat(54)));
for(const f of faces){let s=solved;for(let i=0;i<4;i++)s=turn(s,f);assert.equal(s,solved);assert.notEqual(turn(solved,f),solved);assert.equal(turn(turn(solved,f),f+"'"),solved);}
assert.equal(turn(solved,'R'),'UUFUUFUUFRRRRRRRRRFFDFFDFFDDDBDDBDDBLLLLLLLLLUBBUBBUBB');
assert.equal(turn(solved,'U'),'UUUUUUUUUBBBRRRRRRRRRFFFFFFDDDDDDDDDFFFLLLLLLLLLBBBBBB');
const seq=['R','U','F','D','L','B',"U'","F'"];let state=solved;for(const m of seq)state=turn(state,m);for(const m of seq.reverse())state=turn(state,m.endsWith("'")?m[0]:m+"'");assert.equal(state,solved);
console.log('GAN facelet geometry tests passed');
