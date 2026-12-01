import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { preprocessPreviewModuleAssets } from './preview-module-assets.js';

test('module Preview keeps the authored scene as its base', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plyground-base-scene-'));
  try {
    const moduleSource = join(root, 'module.json');
    const sceneSource = join(root, 'scene.json');
    const itemMap = join(root, 'items.json');
    const source = { format: 'unity-bridge-source', version: 1,
      coordinateSystem: 'unity', assets: [],
      scene: { name: 'Module Prefabs', roots: [] } };
    const camera = { id: 'scene-camera', name: 'Main Camera', active: true,
      tag: 'MainCamera', layer: 0,
      transform: { id: 'scene-camera:transform', position: [0, 0, -10],
        rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [], children: [] };
    await writeFile(moduleSource, JSON.stringify(source));
    await writeFile(sceneSource, JSON.stringify({ ...source,
      scene: { name: 'MainScene', path: 'Assets/Scenes/MainScene.unity',
        buildIndex: -1, roots: [camera] } }));
    await writeFile(itemMap, JSON.stringify({ format: 'plyground.preview.item-prefabs/v1', items: [] }));
    const output = join(root, 'output');
    const bundle = await preprocessPreviewModuleAssets(moduleSource, output, itemMap, sceneSource);
    assert.deepEqual(bundle.baseScene.roots, [camera]);
    assert.equal(bundle.baseScene.path, 'Assets/Scenes/MainScene.unity');
    assert.equal(bundle.scenes, undefined);
    assert.deepEqual(JSON.parse(await readFile(join(output, 'bundle.json'), 'utf8')).baseScene,
      bundle.baseScene);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
