import test from 'node:test';
import assert from 'node:assert/strict';
import { scopePrefabObjectIds } from './preview-module-assets.js';

test('scopes cross-prefab component references to the exported component', () => {
  const slot = { kind: 'prefab', id: 'slot-prefab', root: {
    id: 'slot-root', transform: { id: 'slot-transform' },
    components: [{ id: 'slot-component', type: 'InventorySlotUI' }], children: [] } };
  const ui = { kind: 'prefab', id: 'ui-prefab', root: {
    id: 'ui-root', transform: { id: 'ui-transform' },
    components: [{ id: 'ui-component', type: 'InventoryUIManager',
      properties: { SlotPrefab: { $ref: 'slot-component' },
        InventoryScreen: { $ref: 'ui-root' } } }], children: [] } };
  const source = { assets: [ui, slot] };
  scopePrefabObjectIds(source);
  assert.equal(ui.root.components[0].properties.SlotPrefab.$ref,
    slot.root.components[0].id);
  assert.equal(ui.root.components[0].properties.InventoryScreen.$ref, ui.root.id);
});