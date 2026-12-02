import { Animator, Application, AssetBundleLoader, BrowserCanvasUI, BrowserToolkitUI, Camera, Component, LODGroup, Object as UnityObject,
  Input, Physics, PhysicsSystem, QualitySettings, ScriptableObject,
  PlygroundItem, Screen, THREE, UnityRuntime } from './index.js';
import { createPreviewBrowserInput, withPreviewInterpolatedPose } from './preview-browser.js';
import { bindPreviewClothingToBody, installPreviewHumanoidAnimation } from './preview-humanoid-animation.js';
import { PreviewControllerAnimation, installPreviewControllerAnimation } from './preview-controller-animation.js';
import { fetchHumanoidGzipJson } from './humanoid-raw-curve-clip.js';
import { registerPreviewGameplayMessages } from './preview-gameplay-messages.js';
import { selectPreviewPlayerRoot } from './preview-player-selection.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const status = document.querySelector('#status');
const canvas = document.querySelector('#scene');
const reticleStyle = document.createElement('style');
reticleStyle.textContent = `#aim-reticle{position:fixed;left:50%;top:50%;width:30px;height:30px;
  transform:translate(-50%,-50%);pointer-events:none;display:none;color:white;
  filter:drop-shadow(0 0 1px #000)}
  #aim-reticle i{position:absolute;display:block;background:currentColor}
  #aim-reticle .top,#aim-reticle .bottom{width:2px;height:7px;left:14px}
  #aim-reticle .top{top:1px}#aim-reticle .bottom{bottom:1px}
  #aim-reticle .left,#aim-reticle .right{width:7px;height:2px;top:14px}
  #aim-reticle .left{left:1px}#aim-reticle .right{right:1px}
  #aim-reticle .center{width:2px;height:2px;left:14px;top:14px}
  #aim-reticle[data-health]::after{content:attr(data-health);position:absolute;top:34px;left:50%;
    transform:translateX(-50%);white-space:nowrap;color:white;background:#101820cc;
    border-radius:4px;padding:2px 5px;font:600 12px system-ui}`;
document.head.append(reticleStyle);
const reticle = document.createElement('div');
reticle.id = 'aim-reticle';
reticle.setAttribute('aria-hidden', 'true');
reticle.innerHTML = '<i class="top"></i><i class="right"></i><i class="bottom"></i>'
  + '<i class="left"></i><i class="center"></i>';
document.body.append(reticle);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const browserInput = createPreviewBrowserInput(canvas);

try {
  const [bundle, moduleRecords] = await Promise.all([
    fetch('./bundle.json').then(response => { if (!response.ok) throw new Error('Missing scene bundle'); return response.json(); }),
    fetch('./modules.json').then(response => { if (!response.ok) throw new Error('Missing module registry'); return response.json(); })
  ]);
  if (bundle.qualitySettings) QualitySettings.Configure(bundle.qualitySettings);
  if (bundle.inputBindings) Input.ConfigureBindings({ ...bundle.inputBindings, replace: true });
  if (bundle.buildTags) Application.SetBuildTags(bundle.buildTags);
  Application.ConfigureIdentity(bundle.applicationIdentity
    ?? { unityVersion: bundle.sourceUnityVersion ?? '' });
  const types = { 'Plyground.Pipeline.Runtime.PlygroundItem': PlygroundItem };
  for (const module of moduleRecords) {
    const source = await import(new URL(module.codeEntry, new URL('./', document.baseURI)));
    if (!source.unityTypes || typeof source.unityTypes !== 'object')
      throw new Error(`Module ${module.moduleId} does not export unityTypes`);
    for (const [name, constructor] of Object.entries(source.unityTypes)) {
      if (types[name]) throw new Error(`Duplicate transpiled type: ${name}`);
      types[name] = constructor;
    }
  }
  Object.assign(types, registerPreviewGameplayMessages());
  const components = Object.fromEntries(Object.entries(types)
    .filter(([, type]) => typeof type === 'function' && type.prototype instanceof Component));
  const scriptableObjects = Object.fromEntries(Object.entries(types)
    .filter(([, type]) => typeof type === 'function' && type.prototype instanceof ScriptableObject));
  const runtime = new UnityRuntime();
  runtime._onCompatibilityFinding = finding => {
    const count = runtime.compatibilityFindings.length;
    status.hidden = false;
    status.textContent = `Preview compatibility: ${count} finding${count === 1 ? '' : 's'}. `
      + `${finding.api}${finding.gameObject ? ` on ${finding.gameObject}` : ''}: ${finding.detail}`;
  };
  runtime._renderer = renderer;
  for (const phase of [4, 2, 3, 1]) runtime.runRuntimeInitializers(types, phase);
  runtime.scene.background = new THREE.Color(0x8bb9d4);
  const environmentGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  runtime.scene.environment = environmentGenerator.fromScene(roomEnvironment).texture;
  roomEnvironment.dispose();
  environmentGenerator.dispose();
  runtime.scene.add(new THREE.HemisphereLight(0xffffff, 0x8995a6, 2));
  runtime.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const sunlight = new THREE.DirectionalLight(0xffffff, 2);
  sunlight.position.set(4, 10, 5);
  runtime.scene.add(sunlight);
  const fillLight = new THREE.DirectionalLight(0xdce8ff, 1.25);
  fillLight.position.set(-5, 5, -6);
  runtime.scene.add(fillLight);
  const physics = await PhysicsSystem.create(runtime);
  const juType = types['JUTPS.JUCharacterController'];
  // The base scene's UI finds the Player tag in Awake, which runs during load.
  // Assign the tag on the serialized actor before any scene component wakes up.
  const selectedPlayerRoot = selectPreviewPlayerRoot(bundle.scene.roots, Boolean(juType));
  const loaded = await new AssetBundleLoader(runtime, { components, scriptableObjects, types,
    assetConcurrency: 6 })
    .load(bundle, { baseUrl: new URL('./', location.href).href,
      loadingPolicy: 'scene' });
  const player = selectedPlayerRoot ? loaded.objects.get(selectedPlayerRoot.id) ?? null : null;
  // JU3_FPSController.BuildFPSPlayerCharacter calibrates the camera from the
  // avatar marker in Unity's editor, before its Animator changes the neck pose.
  // Preview builds the same scene from serialized data, so apply that editor
  // calibration while the loaded avatar is still in its bind pose.
  if (player && types['JUTPS.CameraSystems.FPSCameraController']) {
    const fpsCamera = loaded.roots.flatMap(root => root._components)
      .find(component => component instanceof types['JUTPS.CameraSystems.FPSCameraController']);
    const neck = player.GetComponent(juType)?.anim?.GetBoneTransform(9); // HumanBodyBones.Neck
    const marker = player.transform.Find('FPS Camera Position');
    if (fpsCamera && neck && marker) {
      const offset = neck.InverseTransformPoint(marker.position);
      for (const state of [fpsCamera.FPSCameraState, fpsCamera.GetCurrentCameraState]) {
        state.RightCameraOffset = offset.x;
        state.UpCameraOffset = offset.y;
        state.ForwardCameraOffset = offset.z;
      }
    }
  }
  runtime.runRuntimeInitializers(types, 0);
  const groundMask = ['Default', 'Terrain', 'Walls'].reduce((mask, name) =>
    mask | (Number.isInteger(bundle.layers?.[name]) ? 1 << bundle.layers[name] : 0), 0);
  for (const root of loaded.roots) {
    if (!root.assetId?.startsWith('item:')) continue;
    bindPreviewClothingToBody(root);
    if (!juType) continue;
    const controller = root.GetComponent(juType);
    if (!controller) continue;
    for (const component of root._components) {
      if (component.constructor.name === 'JU_AI_Zombie' && component.Hear)
        component.Hear.SoundsToIgnore ??= [];
      const fieldOfView = component.FieldOfView;
      if (!fieldOfView) continue;
      if (!fieldOfView.TargetsLayer?.value && Number.isInteger(bundle.layers?.Character))
        fieldOfView.TargetsLayer.value = 1 << bundle.layers.Character;
      fieldOfView.TargetTags ??= [];
      if (component.constructor.name === 'JU_AI_Zombie' && fieldOfView.TargetTags.length === 0)
        fieldOfView.TargetTags = ['Player'];
    }
    if (!controller.WhatIsGround?.value) controller.WhatIsGround.value = groundMask;
  }
  const avatarCalibrations = new Map();
  for (const module of moduleRecords) {
    if (!module.avatarCalibrationEntry) continue;
    const url = new URL(module.avatarCalibrationEntry, new URL('./', document.baseURI));
    const report = await fetchHumanoidGzipJson(url);
    if (report.format !== 'plyground.preview.avatar-calibrations/v1')
      throw new Error(`Invalid Preview Avatar calibration: ${module.avatarCalibrationEntry}`);
    for (const avatar of report.avatars ?? []) {
      if (avatarCalibrations.has(avatar.avatarId))
        throw new Error(`Duplicate Preview Avatar calibration: ${avatar.avatarId}`);
      avatarCalibrations.set(avatar.avatarId, avatar);
    }
  }
  for (const module of moduleRecords) {
    if (!module.animationEntry) continue;
    const animationUrl = new URL(module.animationEntry, new URL('./', document.baseURI));
    const response = await fetch(animationUrl);
    if (!response.ok) throw new Error(`Missing Preview animation data: ${module.animationEntry}`);
    const animation = await response.json();
    if (animation.format === 'plyground.preview.humanoid-controllers/v1') {
      let rawData = null;
      if (animation.rawMotionEntry && animation.calibrationEntry
        && animation.controllers?.some(controller =>
          controller.rawReadyClips?.length)) {
        try {
          const [rawMotion, calibrations] = await Promise.all([
            fetchHumanoidGzipJson(new URL(animation.rawMotionEntry, animationUrl)),
            fetchHumanoidGzipJson(new URL(animation.calibrationEntry, animationUrl)),
          ]);
          if (rawMotion.format !== 'plyground.preview.humanoid-curves/v1'
            || calibrations.format !== 'plyground.preview.avatar-calibrations/v1')
            throw new Error('Unexpected Humanoid raw data format');
          rawData = { rawMotion, calibrations, avatarCalibrations };
        } catch (error) {
          console.error('Preview raw Humanoid motion unavailable; animated poses cannot be built without these assets.', error);
        }
      }
      installPreviewControllerAnimation(loaded.roots, animation, rawData);
    }
    else await installPreviewHumanoidAnimation(loaded.roots, animation, types,
      { baseUrl: animationUrl });
  }
  for (const root of loaded.roots) {
    const controller = juType && root.GetComponent(juType);
    const animator = root.GetComponent(Animator);
    if (!controller || !animator || animator.clips.size
      || root.GetComponent(PreviewControllerAnimation)) continue;
    controller.RootMotion = false;
    // A controller without playable clips cannot supply its base pose for IK.
    const lean = root._components.find(component => component.constructor.name === 'BodyLeanInert');
    if (lean) lean.enabled = false;
  }
  const fallbackCamera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  const juCameraTypes = ['JUTPS.CameraSystems.TDCameraController',
    'JUTPS.CameraSystems.TPSCameraController'];
  const cameraMatch = player && !Camera.main && juCameraTypes
    .map(typeName => ({ typeName, asset: types[typeName] && bundle.assets.find(asset =>
      asset.kind === 'prefab' && (asset.componentTypes?.includes(typeName)
        || asset.root?.components?.some(component => component.type === typeName))) }))
    .find(match => match.asset);
  if (cameraMatch) {
    await loaded.preloadAsset(cameraMatch.asset.id);
    const cameraRoot = UnityObject.Instantiate(loaded.assets.get(cameraMatch.asset.id));
    const controller = cameraRoot.GetComponent(types[cameraMatch.typeName]);
    controller.TargetToFollow = player.GetComponent(juType)?.HumanoidSpine ?? player.transform;
    player.GetComponent(juType).MyPivotCamera = controller;
  }
  const healthType = types['JU.JUHealth'];
  const playerController = player && juType && player.GetComponent(juType);
  const playerHealth = player && healthType && player.GetComponent(healthType);
  const zombieType = types['JU.CharacterSystem.AI.JU_AI_Zombie'];
  const mouseAimType = types['JUTPS.ActionScripts.AimOnMousePosition'];
  const mouseAimer = player && mouseAimType && player.GetComponent(mouseAimType);
  let mouseInsideCanvas = false;
  canvas.addEventListener('mouseenter', () => { mouseInsideCanvas = true; });
  canvas.addEventListener('mousemove', () => { mouseInsideCanvas = true; });
  canvas.addEventListener('mouseleave', () => { mouseInsideCanvas = false; });
  const aimHit = { value: null };
  const updateAimReticle = camera => {
    const weapon = playerController?.RightHandWeapon;
    const pointerAim = Boolean(mouseAimer?.enabled && mouseAimer.Enabled);
    const visible = camera && weapon?.Shoot_Position && weapon.gameObject.activeInHierarchy
      && !playerController.IsDead && !playerHealth?.IsDead
      && (!pointerAim || mouseInsideCanvas);
    reticle.style.display = visible ? 'block' : 'none';
    canvas.style.cursor = pointerAim ? 'none' : '';
    if (!visible) return;
    const aimPoint = pointerAim ? Input.mousePosition
      : new THREE.Vector3(Screen.width / 2, Screen.height / 2, 0);
    if (pointerAim) {
      const rect = canvas.getBoundingClientRect();
      reticle.style.left = `${rect.left + aimPoint.x * rect.width / Screen.width}px`;
      reticle.style.top = `${rect.bottom - aimPoint.y * rect.height / Screen.height}px`;
    } else {
      reticle.style.left = '50%';
      reticle.style.top = '50%';
    }
    const ray = camera.ScreenPointToRay(aimPoint);
    Physics.Raycast(ray, aimHit, 500, weapon.RaycastingLayers);
    if (pointerAim && aimHit.value.collider?.transform?.IsChildOf(player.transform)) {
      const worldHit = Physics.RaycastAll(ray, 500, weapon.RaycastingLayers)
        .filter(hit => hit.collider && !hit.collider.transform.IsChildOf(player.transform))
        .sort((a, b) => a.distance - b.distance)[0];
      if (worldHit) aimHit.value = worldHit;
    }
    const target = aimHit.value.collider?.gameObject;
    const zombie = zombieType && target?.GetComponentInParent(zombieType);
    const shotDirection = aimHit.value.point.clone().sub(weapon.Shoot_Position.position).normalize();
    const canAimAtTarget = shotDirection.dot(weapon.Shoot_Position.forward) >= 0.3;
    const onZombie = Boolean(zombie && (pointerAim || playerController.IsAiming) && canAimAtTarget);
    reticle.style.color = onZombie ? '#ff5252' : 'white';
    reticle.dataset.target = onZombie ? 'zombie' : '';
    const targetHealth = pointerAim && healthType && zombie?.GetComponent(healthType);
    if (targetHealth) reticle.dataset.health = `Zombie ${Math.ceil(targetHealth.Health)} / ${Math.ceil(targetHealth.MaxHealth)}`;
    else delete reticle.dataset.health;
  };
  // Without an exported Unity camera, keep the view's heading independent of
  // the character's turn. JU moves relative to the camera, not the actor.
  const fallbackHeading = new THREE.Quaternion();
  if (player) {
    const forward = player.transform.forward;
    fallbackHeading.setFromAxisAngle(new THREE.Vector3(0, 1, 0),
      Math.atan2(forward.x, forward.z));
  }
  const syncFallbackOrientation = () => {
    if (!Camera.main) playerController?.SetForwardOrientation?.(fallbackHeading.clone());
  };
  syncFallbackOrientation();
  canvas.addEventListener('mousemove', event => {
    if (Camera.main || document.pointerLockElement !== canvas) return;
    fallbackHeading.multiply(new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0), -event.movementX * 0.0025));
    syncFallbackOrientation();
  });
  const followOffset = new THREE.Vector3(0, 3, -6);
  const followLook = new THREE.Vector3(0, 1.5, 0);
  const playerPosition = new THREE.Vector3();
  const desiredPosition = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const currentLook = new THREE.Vector3();
  let lastRender = performance.now();
  const followPlayer = () => {
    if (!player) return;
    player.object3D.updateWorldMatrix(true, false);
    const position = player.object3D.getWorldPosition(playerPosition);
    desiredPosition.copy(followOffset).applyQuaternion(fallbackHeading).add(position);
    desiredLook.copy(followLook).add(position);
    const now = performance.now();
    const blend = 1 - Math.exp(-8 * Math.min((now - lastRender) / 1000, 0.1));
    lastRender = now;
    fallbackCamera.position.lerp(desiredPosition, blend);
    currentLook.lerp(desiredLook, blend);
    fallbackCamera.lookAt(currentLook);
  };
  if (player) {
    player.object3D.updateWorldMatrix(true, false);
    const position = player.object3D.getWorldPosition(new THREE.Vector3());
    fallbackCamera.position.copy(followOffset).applyQuaternion(fallbackHeading).add(position);
    currentLook.copy(followLook).add(position);
    fallbackCamera.lookAt(currentLook);
  }
  if (!player && !Camera.main) {
    // Scene-only Preview still needs a useful view before a player is configured.
    runtime.scene.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(runtime.scene);
    const center = bounds.isEmpty() ? new THREE.Vector3() : bounds.getCenter(new THREE.Vector3());
    const size = bounds.isEmpty() ? new THREE.Vector3(20, 20, 20) : bounds.getSize(new THREE.Vector3());
    const extent = bounds.isEmpty() ? 20 : Math.max(size.x, size.y, size.z, 2);
    const distance = extent / Math.tan(THREE.MathUtils.degToRad(fallbackCamera.fov / 2));
    fallbackCamera.position.copy(center).add(new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(distance));
    fallbackCamera.far = Math.max(2000, distance * 4);
    fallbackCamera.updateProjectionMatrix();
    currentLook.copy(center);
    fallbackCamera.lookAt(center);
  }
  const resize = () => {
    const width = Screen._requestedResolution?.width ?? innerWidth;
    const height = Screen._requestedResolution?.height ?? innerHeight;
    renderer.setSize(width, height, false);
    Screen._ConfigureViewport(width, height);
    fallbackCamera.aspect = width / height;
    fallbackCamera.updateProjectionMatrix();
    Camera.main?.SetViewport(width, height);
  };
  Screen._BindRenderSurface(resize);
  addEventListener('resize', resize);
  resize();
  runtime.addSystem(browserInput);
  const browserUI = runtime.addSystem(new BrowserCanvasUI(document.body));
  const browserToolkitUI = runtime.addSystem(new BrowserToolkitUI(document.body));
  browserInput.addUIRoot(browserUI.root);
  browserInput.addUIRoot(browserToolkitUI.root);
  // Local validation can inspect the materialized Unity objects without
  // reaching into the renderer or changing transpiled gameplay code.
  window.__plygroundPreview = { runtime, loaded, player, types, moduleRecords,
    screenResolutionDiagnostics: Screen._resolutionDiagnostics,
    uiDiagnostics: browserUI.diagnostics,
    toolkitDiagnostics: browserToolkitUI.diagnostics };
  if (runtime.compatibilityFindings.length === 0) status.hidden = true;
  runtime.start({ render: scene => {
    const activeCamera = Camera.main;
    activeCamera?.SetViewport(Screen.width, Screen.height);
    if (activeCamera) activeCamera.useUnityRenderSpace = true;
    updateAimReticle(activeCamera);
    withPreviewInterpolatedPose(physics, player, () => {
      if (activeCamera) {
        activeCamera.Render(renderer, scene);
      } else {
        followPlayer();
        LODGroup.UpdateForCamera(fallbackCamera, runtime);
        renderer.render(scene, fallbackCamera);
      }
    });
  } });
  window.dispatchEvent(new Event('plyground-preview-ready'));
} catch (error) {
  status.hidden = false;
  status.textContent = `Preview failed: ${error.stack ?? error.message}`;
  throw error;
}
