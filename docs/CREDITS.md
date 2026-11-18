# Credits

Every asset or library that was not made for Cage Rivals is listed here with its source and license.

## Libraries

| Name | Version | Files | Source | Creator | License |
|---|---|---|---|---|---|
| three.js | 0.187.0 | `src/vendor/three/` | https://www.npmjs.com/package/three | three.js authors | MIT, full text in `src/vendor/three/LICENSE` |

The vendored three.js files are unmodified copies from the npm package:

- `build/three.module.js` and `build/three.core.js`
- `examples/jsm/controls/OrbitControls.js`
- `examples/jsm/utils/BufferGeometryUtils.js`
- `examples/jsm/environments/RoomEnvironment.js`
- `examples/jsm/postprocessing/`: `EffectComposer.js`, `RenderPass.js`, `ShaderPass.js`, `MaskPass.js`, `Pass.js`, `UnrealBloomPass.js`, `OutputPass.js`
- `examples/jsm/shaders/`: `CopyShader.js`, `LuminosityHighPassShader.js`, `OutputShader.js`
- `examples/jsm/loaders/FBXLoader.js`
- `examples/jsm/curves/`: `NURBSCurve.js`, `NURBSUtils.js`
- `examples/jsm/libs/fflate.module.js`: the fflate compression library by Arjun Barrett, MIT, as bundled with three.js

## Models, textures, animations and audio

| Name | Files | Source | License |
|---|---|---|---|
| Mixamo animations (223 clips) | `assets/animations/` | Adobe Mixamo (https://www.mixamo.com), via the Hugging Face mirror `tanish434/Mixamo-Animations-Characters` (`animation_motion/`), 2026-11-17 | Adobe Mixamo terms: OK to use in this game; do not redistribute the raw files publicly. Keep this repo private. |
| Older character models (crowd, and the hidden animation rig) | `assets/models/characters/{male,female,killer}/`, `assets/textures/characters/` | "Characters Extras" pack, Mixamo-rigged FBX, monster models removed | Owned by the project operator; no third-party credit needed. |
| Fighter bodies, hair and outfit parts (Universal Base Characters, Modular Character Outfits - Fantasy) | `assets/models/characters/base/`, `hair/`, `outfits/`, `assets/textures/characters/base/` | Quaternius, https://quaternius.com (Standard/free versions). Textures shrunk and normal/roughness maps dropped by `tools/import-characters.py` | CC0 1.0 (public domain), no credit required |

Sound effects are synthesized in code (`src/audio/`); there are no audio files.

The arena, cage, signage and all on-screen marks are generated in code and are original to this project.
