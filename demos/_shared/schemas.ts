import { schemas as d_01_coreSchemas } from '../01-core/content'
import { schemas as d_02_worldSchemas } from '../02-world/content'
import { schemas as d_03_inputSchemas } from '../03-input/content'
import { schemas as d_04_screenSchemas } from '../04-screen/content'
import { schemas as d_05_uiSchemas } from '../05-ui/content'
import { schemas as d_06_collisionSchemas } from '../06-collision/content'
import { schemas as d_07_physicsSchemas } from '../07-physics/content'
import { schemas as d_08_tilemapSchemas } from '../08-tilemap/content'
import { schemas as d_09_cameraSchemas } from '../09-camera/content'
import { schemas as d_10_tweenSchemas } from '../10-tween/content'
import { schemas as d_11_animationSchemas } from '../11-animation/content'
import { schemas as d_12_particlesSchemas } from '../12-particles/content'
import { schemas as d_13_renderSchemas } from '../13-render/content'
import { schemas as d_14_audioSchemas } from '../14-audio/content'
import { schemas as d_15_assetsSchemas } from '../15-assets/content'
import { schemas as d_99_showcaseSchemas } from '../99-showcase/content'
import type { SchemaMap } from '@neg/content'
import { schemas as smoke } from '../00-smoke/content'

/** 每个 demo 的数据 schema（vite 插件按 demo 目录选取）。新增 demo 在这里登记一行。 */
export const schemasByDemo: Record<string, SchemaMap> = {
  '00-smoke': smoke,
  '01-core': d_01_coreSchemas,
  '02-world': d_02_worldSchemas,
  '03-input': d_03_inputSchemas,
  '04-screen': d_04_screenSchemas,
  '05-ui': d_05_uiSchemas,
  '06-collision': d_06_collisionSchemas,
  '07-physics': d_07_physicsSchemas,
  '08-tilemap': d_08_tilemapSchemas,
  '09-camera': d_09_cameraSchemas,
  '10-tween': d_10_tweenSchemas,
  '11-animation': d_11_animationSchemas,
  '12-particles': d_12_particlesSchemas,
  '13-render': d_13_renderSchemas,
  '14-audio': d_14_audioSchemas,
  '15-assets': d_15_assetsSchemas,
  '99-showcase': d_99_showcaseSchemas,
}
