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
        buildIndex: -1, roots: [camera] },
      diagnostics: ['Light shadows are not rendered in Preview on Directional Light'] }));
    await writeFile(itemMap, JSON.stringify({ format: 'plyground.preview.item-prefabs/v1', items: [] }));
    const output = join(root, 'output');
    const bundle = await preprocessPreviewModuleAssets(moduleSource, output, itemMap, sceneSource);
    assert.deepEqual(bundle.baseScene.roots, [camera]);
    assert.equal(bundle.baseScene.path, 'Assets/Scenes/MainScene.unity');
    assert.equal(bundle.scenes, undefined);
    assert.deepEqual(bundle.previewDiagnostics,
      ['Light shadows are not rendered in Preview on Directional Light']);
    assert.deepEqual(JSON.parse(await readFile(join(output, 'bundle.json'), 'utf8')).baseScene,
      bundle.baseScene);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('module and base scene share scoped cross-prefab components', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plyground-cross-prefab-'));
  try {
    const moduleSource = join(root, 'module.json');
    const sceneSource = join(root, 'scene.json');
    const itemMap = join(root, 'items.json');
    const node = (id, name, type, properties = {}) => ({ id, name, active: true,
      tag: 'Untagged', layer: 0, transform: { id: `${id}:transform`,
        position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: `${id}:component`, type, properties }], children: [] });
    const assets = [
      { id: 'slot-prefab', kind: 'prefab', root: node('slot-root', 'Inventory Slot',
        'JUTPS.InventorySystem.UI.InventorySlotUI') },
      { id: 'ui-prefab', kind: 'prefab', root: node('ui-root', 'UI',
        'JUTPS.InventorySystem.UI.InventoryUIManager',
        { SlotPrefab: { $ref: 'slot-root:component' } }) }
    ];
    const source = { format: 'unity-bridge-source', version: 1,
      coordinateSystem: 'unity', assets,
      scene: { name: 'Module Prefabs', roots: [] } };
    await writeFile(moduleSource, JSON.stringify(source));
    await writeFile(sceneSource, JSON.stringify({ ...source,
      scene: { name: 'MainScene', path: 'Assets/Scenes/MainScene.unity',
        buildIndex: -1, roots: [node('scene-ui', 'Scene UI',
          'JUTPS.InventorySystem.UI.InventoryUIManager',
          { SlotPrefab: { $ref: 'slot-root:component' } })] } }));
    await writeFile(itemMap, JSON.stringify({ format: 'plyground.preview.item-prefabs/v1',
      items: [] }));
    const bundle = await preprocessPreviewModuleAssets(moduleSource,
      join(root, 'output'), itemMap, sceneSource);
    const slot = bundle.assets.find(asset => asset.id === 'slot-prefab');
    const ui = bundle.assets.find(asset => asset.id === 'ui-prefab');
    assert.equal(ui.root.components[0].properties.SlotPrefab.$ref,
      slot.root.components[0].id);
    assert.equal(bundle.baseScene.roots[0].components[0].properties.SlotPrefab.$ref,
      slot.root.components[0].id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});