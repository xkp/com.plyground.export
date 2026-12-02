/** Mark the generated JU player before base-scene Awake callbacks look it up. */
export function selectPreviewPlayerRoot(roots, hasJuController) {
  if (!hasJuController) return null;
  const player = roots.find(root => root.id?.startsWith('item:') && root.active !== false
    && root.components?.some(component => component.type === 'JUTPS.JUCharacterController')
    && !root.components?.some(component => /JU_AI_/.test(component.type ?? '')
      && !component.type?.endsWith('JU_AI_CharacterSoundSource'))) ?? null;
  if (player) player.tag = 'Player';
  return player;
}
