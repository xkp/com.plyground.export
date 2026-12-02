import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preprocess } from './preprocess.js';

export function scopePrefabObjectIds(source) {
  const prefabRefs = new Map();
  const globalRefs = new Map();
  for (const asset of source.assets.filter(value => value.kind === 'prefab')) {
    const refs = new Map();
    prefabRefs.set(asset, refs);
    const remember = (oldId, newId) => {
      if (!refs.has(oldId)) refs.set(oldId, newId);
      if (!globalRefs.has(oldId)) globalRefs.set(oldId, new Set());
      globalRefs.get(oldId).add(newId);
    };
    const visit = (node, path) => {
      const oldId = node.id;
      node.id = `${asset.id}:node:${path}`;
      remember(oldId, node.id);
      if (node.transform?.id) {
        const oldTransform = node.transform.id;
        node.transform.id = `${node.id}:transform`;
        remember(oldTransform, node.transform.id);
      }
      for (let index = 0; index < (node.components ?? []).length; index++) {
        const component = node.components[index];
        const oldComponent = component.id;
        component.id = `${node.id}:component:${index}`;
        remember(oldComponent, component.id);
      }
      node.children?.forEach((child, index) => visit(child, `${path}/${index}`));
    };
    visit(asset.root, '0');
  }
  const rewriteRefs = (value, localRefs) => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string') {
      if (localRefs.has(value.$ref)) value.$ref = localRefs.get(value.$ref);
      else if (globalRefs.has(value.$ref)) {
        const candidates = globalRefs.get(value.$ref);
        if (candidates.size !== 1)
          throw new Error(`Ambiguous cross-prefab object reference: ${value.$ref}`);
        value.$ref = candidates.values().next().value;
      }
    }
    for (const child of Object.values(value)) rewriteRefs(child, localRefs);
  };
  for (const asset of source.assets) {
    if (asset.kind === 'prefab') rewriteRefs(asset.root, prefabRefs.get(asset));
    else if (asset.kind === 'scriptableObject') rewriteRefs(asset.properties, new Map());
  }
  for (const root of source.scene?.roots ?? []) rewriteRefs(root, new Map());
}
/** Convert Unity-exported module prefabs and retain the item-template mapping. */
export async function preprocessPreviewModuleAssets(sourcePath, outputDirectory, itemMapPath,
  baseScenePath = null) {
  const source = JSON.parse((await readFile(sourcePath, 'utf8')).replace(/^\uFEFF/, ''));
  if (source.format !== 'unity-bridge-source' || !Array.isArray(source.assets))
    throw new Error('Invalid Unity Preview asset source');
  const allowApproximations = process.env.PLYGROUND_PREVIEW_ALLOW_APPROXIMATIONS === '1';
  // Unity reports both visual approximations and missing data in diagnostics.
  // Preserve them for validation without treating every skipped particle curve or
  // shader channel as a reason to discard the entire module package. Structural
  // bundle and reference checks below still fail independently.
  if (allowApproximations) {
    const assetIds = new Set(source.assets.map(asset => asset.id));
    for (const [kind, mapping] of [['AssetDatabase', source.assetPaths], ['Resources', source.resources],
      ...Object.entries(source.assetBundles ?? {}).map(([name, paths]) => [`AssetBundle ${name}`, paths])]) {
      for (const [path, id] of Object.entries(mapping ?? {})) {
        if (assetIds.has(id)) continue;
        delete mapping[path];
        (source.diagnostics ??= []).push(`${kind} asset has no Preview representation: ${path}`);
      }
    }
  }
  scopePrefabObjectIds(source);
  await writeFile(sourcePath, `${JSON.stringify(source)}\n`);
  if (baseScenePath) {
    const baseSource = JSON.parse((await readFile(baseScenePath, 'utf8')).replace(/^\uFEFF/, ''));
    scopePrefabObjectIds(baseSource);
    await writeFile(baseScenePath, `${JSON.stringify(baseSource)}\n`);
  }
  const itemMap = JSON.parse((await readFile(itemMapPath, 'utf8')).replace(/^\uFEFF/, ''));
  if (itemMap.format !== 'plyground.preview.item-prefabs/v1' || !Array.isArray(itemMap.items))
    throw new Error('Invalid Preview item-to-prefab map');
  const prefabIds = new Set(source.assets.filter(asset => asset.kind === 'prefab').map(asset => asset.id));
  const itemPrefabs = {};
  const itemTemplates = {};
  for (const entry of itemMap.items) {
    if (typeof entry?.id !== 'string' || !entry.id || Object.hasOwn(itemTemplates, entry.id)
      || (entry.prefabId && !prefabIds.has(entry.prefabId)))
      throw new Error(`Invalid Preview prefab mapping for item ${entry?.id ?? '(missing)'}`);
    itemTemplates[entry.id] = { id: entry.id, name: entry.name ?? '',
      description: entry.description ?? '', prefab: entry.prefab ?? '',
      icon: entry.icon ?? '', icon3d: entry.icon3d ?? '',
      unique: entry.unique ?? false, notDraggable: entry.notDraggable ?? false,
      template: entry.template ?? false };
    if (entry.prefabId) itemPrefabs[entry.id] = entry.prefabId;
  }
  const bundle = await preprocess(sourcePath, outputDirectory,
    baseScenePath ? [baseScenePath] : []);
  let sceneDiagnostics = [];
  if (baseScenePath) {
    if (bundle.scenes?.length !== 1)
      throw new Error('Preview module needs exactly one exported base scene');
    const scene = bundle.scenes[0];
    bundle.baseScene = JSON.parse(await readFile(join(outputDirectory, scene.recordUrl), 'utf8'));
    sceneDiagnostics = JSON.parse((await readFile(baseScenePath, 'utf8')).replace(/^\uFEFF/, ''))
      .diagnostics ?? [];
    delete bundle.scenes;
  }
  const assetIds = new Set(bundle.assets.map(asset => asset.id));
  const assetPaths = source.assetPaths ?? {};
  for (const [path, id] of Object.entries(assetPaths)) {
    if (!path.startsWith('Assets/') || !assetIds.has(id))
      throw new Error(`Invalid Preview AssetDatabase mapping: ${path} -> ${id}`);
  }
  bundle.assetPaths = assetPaths;
  bundle.itemPrefabs = itemPrefabs;
  bundle.itemTemplates = itemTemplates;
  const previewDiagnostics = [...(source.diagnostics ?? []), ...sceneDiagnostics];
  if (previewDiagnostics.length) bundle.previewDiagnostics = previewDiagnostics;
  if (allowApproximations) bundle.allowRuntimeApproximation = true;
  await writeFile(join(outputDirectory, 'bundle.json'), `${JSON.stringify(bundle, null, 2)}\n`);
  return bundle;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 5 && process.argv.length !== 6) {
    process.stderr.write('Usage: node src/preview-module-assets.js <source.json> <output-directory> <item-map.json> [base-scene.json]\n');
    process.exitCode = 2;
  } else {
    preprocessPreviewModuleAssets(process.argv[2], process.argv[3], process.argv[4], process.argv[5])
      .then(bundle => process.stdout.write(`Prepared ${Object.keys(bundle.itemPrefabs).length} Preview item prefabs\n`))
      .catch(error => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
  }
}
