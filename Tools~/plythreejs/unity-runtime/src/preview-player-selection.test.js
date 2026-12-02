import assert from 'node:assert/strict';
import test from 'node:test';
import { selectPreviewPlayerRoot } from './preview-player-selection.js';

test('tags the JU player before base-scene UI Awake and leaves NPCs alone', () => {
  const roots = [
    { id: 'base:inventory-ui', active: true, tag: 'Untagged', components: [
      { type: 'JUTPS.InventorySystem.UI.InventoryUIManager' }] },
    { id: 'item:zombie', active: true, tag: 'Untagged', components: [
      { type: 'JUTPS.JUCharacterController' }, { type: 'JU.CharacterSystem.AI.JU_AI_Zombie' }] },
    { id: 'item:player', active: true, tag: 'Untagged', components: [
      { type: 'JUTPS.JUCharacterController' }, { type: 'JUTPS.InventorySystem.JUInventory' },
      { type: 'JU.CharacterSystem.AI.HearSystem.JU_AI_CharacterSoundSource' }] }
  ];
  assert.equal(selectPreviewPlayerRoot(roots, true), roots[2]);
  assert.equal(roots[2].tag, 'Player');
  assert.equal(roots[1].tag, 'Untagged');
});

test('does not tag an actor when the JU controller or player is absent', () => {
  const roots = [{ id: 'item:npc', active: true, tag: 'Untagged', components: [
    { type: 'JUTPS.JUCharacterController' }, { type: 'JU_AI_Orchestrator' }] }];
  assert.equal(selectPreviewPlayerRoot(roots, true), null);
  assert.equal(selectPreviewPlayerRoot(roots, false), null);
  assert.equal(roots[0].tag, 'Untagged');
});
