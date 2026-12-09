// Optimize the Onshape glTF export for the web.
// usage: node optimize.mjs <in.gltf> <out.glb> [errorFrac=0.002] [heavyErrorFrac=0.01] [heavyTris=40000]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, join, instance, simplify, quantize, reorder, getBounds } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';

const [inp, out, errArg, heavyErrArg, heavyArg] = process.argv.slice(2);
const ERR = parseFloat(errArg ?? '0.002');
const HEAVY_ERR = parseFloat(heavyErrArg ?? '0.01');
const HEAVY = parseInt(heavyArg ?? '40000');

await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
const root = doc.getRoot();

const tris = () => root.listMeshes().reduce((s, m) => s + m.listPrimitives().reduce((a, p) => {
  const idx = p.getIndices(); return a + (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3; }, 0), 0);
const instTris = () => root.listNodes().reduce((s, n) => {
  const m = n.getMesh(); if (!m) return s;
  const inst = n.getExtension('EXT_mesh_gpu_instancing');
  const k = inst ? inst.getAttribute('TRANSLATION')?.getCount() ?? 1 : 1;
  return s + k * m.listPrimitives().reduce((a, p) => { const i = p.getIndices(); return a + (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }, 0);
}, 0);

console.log('in: meshes', root.listMeshes().length, 'prims', root.listMeshes().reduce((s, m) => s + m.listPrimitives().length, 0), 'unique tris', tris(), 'drawn tris', instTris());

// Onshape writes appearance colors as sRGB, but glTF baseColorFactor is linear: convert so the
// viewer matches Onshape (otherwise every color renders washed out).
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
for (const m of root.listMaterials()) { const [r, g, b, a] = m.getBaseColorFactor(); m.setBaseColorFactor([toLinear(r), toLinear(g), toLinear(b), a]); }

await doc.transform(dedup(), prune(), weld());

// Per-mesh simplify: heavier meshes (vendor parts like the KP001 pillow block) get a looser error bound.
const { Document } = await import('@gltf-transform/core');
for (const mesh of root.listMeshes()) {
  const t = mesh.listPrimitives().reduce((a, p) => { const i = p.getIndices(); return a + (i ? i.getCount() : 0) / 3; }, 0);
  const err = t > HEAVY ? HEAVY_ERR : ERR;
  // simplify() operates on the whole document; run it on a temp doc containing only this mesh is overkill,
  // so tag and use the primitive-level API instead.
  const { simplifyPrimitive } = await import('@gltf-transform/functions');
  for (const prim of mesh.listPrimitives()) {
    if (!prim.getIndices() || prim.getIndices().getCount() < 300) continue;
    simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: 0, error: err, lockBorder: false });
  }
}

await doc.transform(
  join({ keepNamed: true }),
  instance({ min: 3 }),
  prune(),
  reorder({ encoder: MeshoptEncoder }),
  quantize(),
);
// Onshape exports Z-up; glTF is Y-up. Wrap the scene in a -90deg X rotation.
{ const scene = root.listScenes()[0]; const wrap = doc.createNode('Rubbish Wrangler').setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  for (const c of scene.listChildren()) { scene.removeChild(c); wrap.addChild(c); } scene.addChild(wrap); }
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

console.log('out: meshes', root.listMeshes().length, 'prims', root.listMeshes().reduce((s, m) => s + m.listPrimitives().length, 0), 'unique tris', Math.round(tris()), 'drawn tris', Math.round(instTris()));
await io.write(out, doc);
console.log('size MB', (fs.statSync(out).size / 1e6).toFixed(2));
const b = getBounds(root.listScenes()[0]); console.log('bounds m', b.min.map(v => v.toFixed(3)), b.max.map(v => v.toFixed(3)));
