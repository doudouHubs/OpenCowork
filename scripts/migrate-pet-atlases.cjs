const { app, nativeImage } = require('electron')
const { randomUUID } = require('crypto')
const {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} = require('fs')
const { homedir } = require('os')
const { basename, dirname, join, resolve } = require('path')

const POSES = [
  'idle',
  'walk',
  'sleep',
  'beg',
  'eat',
  'munch',
  'bathe',
  'soak',
  'swim',
  'zen',
  'play',
  'held'
]
const ATLAS_VERSION = 1
const IMAGE_NAME = 'atlas.png'
const ALTERNATE_IMAGE_NAME = 'atlas.next.png'
const PADDING = 2
const PREFERRED_LIMIT = 4096
const HARD_LIMIT = 8192
const ALPHA_THRESHOLD = 8

function findSubjectBounds(bitmap, width, height) {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (bitmap[(y * width + x) * 4 + 3] <= ALPHA_THRESHOLD) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < minX || maxY < minY) throw new Error('Frame does not contain visible pixels.')
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

function decodeFrames(directory, prefix) {
  const frames = []
  for (const pose of POSES) {
    const path = join(directory, `${prefix}${pose}.png`)
    if (!existsSync(path)) continue
    const image = nativeImage.createFromBuffer(readFileSync(path))
    if (image.isEmpty()) throw new Error(`Failed to decode ${path}`)
    const { width, height } = image.getSize()
    if (width + PADDING * 2 > HARD_LIMIT || height + PADDING * 2 > HARD_LIMIT) {
      throw new Error(`Frame exceeds ${HARD_LIMIT}px: ${path}`)
    }
    const bitmap = image.toBitmap()
    frames.push({
      id: `${pose}:0`,
      pose,
      index: 0,
      path,
      bitmap,
      width,
      height,
      durationMs: 240,
      subjectBounds: findSubjectBounds(bitmap, width, height)
    })
  }
  if (!frames.some((frame) => frame.pose === 'idle')) {
    throw new Error(`Legacy skin is missing idle.png: ${directory}`)
  }
  return frames
}

function chooseLayout(frames) {
  const packed = []
  let width = 0
  let rowY = 0
  for (const pose of POSES) {
    const actionFrames = frames
      .filter((frame) => frame.pose === pose)
      .sort((left, right) => left.index - right.index)
    if (!actionFrames.length) continue
    const contentHeight = Math.max(...actionFrames.map((frame) => frame.height))
    let frameX = PADDING
    for (const frame of actionFrames) {
      packed.push({
        ...frame,
        x: frameX,
        y: rowY + PADDING + contentHeight - frame.height
      })
      frameX += frame.width + PADDING * 2
    }
    width = Math.max(width, frameX - PADDING)
    rowY += contentHeight + PADDING * 2
  }
  const layout = { width, height: rowY, frames: packed }
  if (width <= PREFERRED_LIMIT && rowY <= PREFERRED_LIMIT) return layout
  if (width <= HARD_LIMIT && rowY <= HARD_LIMIT) return layout
  return null
}

function renderAtlas(layout) {
  const bitmap = Buffer.alloc(layout.width * layout.height * 4)
  for (const frame of layout.frames) {
    for (let row = 0; row < frame.height; row += 1) {
      const sourceStart = row * frame.width * 4
      const sourceEnd = sourceStart + frame.width * 4
      const targetStart = ((frame.y + row) * layout.width + frame.x) * 4
      frame.bitmap.copy(bitmap, targetStart, sourceStart, sourceEnd)
    }
  }
  const image = nativeImage.createFromBitmap(bitmap, {
    width: layout.width,
    height: layout.height,
    scaleFactor: 1
  })
  if (image.isEmpty()) throw new Error('Failed to encode atlas image.')
  return image.toPNG()
}

function buildManifest(metadata, layout) {
  const animations = {}
  for (const pose of POSES) {
    const frames = layout.frames
      .filter((frame) => frame.pose === pose)
      .map((frame) => ({
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
        durationMs: frame.durationMs || 240,
        subjectBounds: frame.subjectBounds
      }))
    if (frames.length) animations[pose] = { loop: true, frames }
  }
  return {
    name: String(metadata.name || basename(metadata.directory)),
    ...(typeof metadata.subject === 'string' ? { subject: metadata.subject } : {}),
    ...(typeof metadata.modelId === 'string' ? { modelId: metadata.modelId } : {}),
    ...(typeof metadata.createdAt === 'number' ? { createdAt: metadata.createdAt } : {}),
    ...(typeof metadata.builtin === 'boolean' ? { builtin: metadata.builtin } : {}),
    ...((typeof metadata.assetVersion === 'number' || metadata.builtin === true)
      ? { assetVersion: Math.max(metadata.builtin === true ? 3 : 0, Number(metadata.assetVersion) || 0) }
      : {}),
    ...(typeof metadata.spriteNormalizationVersion === 'number'
      ? { spriteNormalizationVersion: metadata.spriteNormalizationVersion }
      : {}),
    atlasVersion: ATLAS_VERSION,
    atlas: {
      image: IMAGE_NAME,
      width: layout.width,
      height: layout.height,
      anchor: 'bottom-center',
      layout: 'action-rows'
    },
    animations
  }
}

function assertAtlasMatchesSources(atlasPng, layout) {
  const image = nativeImage.createFromBuffer(atlasPng)
  if (image.isEmpty()) throw new Error('Generated atlas cannot be decoded.')
  const size = image.getSize()
  if (size.width !== layout.width || size.height !== layout.height) {
    throw new Error('Generated atlas dimensions changed during PNG encoding.')
  }
  const bitmap = image.toBitmap()
  for (const frame of layout.frames) {
    for (let y = 0; y < frame.height; y += 1) {
      for (let x = 0; x < frame.width; x += 1) {
        const source = (y * frame.width + x) * 4
        const target = ((frame.y + y) * layout.width + frame.x + x) * 4
        const sourceAlpha = frame.bitmap[source + 3]
        if (sourceAlpha !== bitmap[target + 3]) {
          throw new Error(`Alpha mismatch after packing ${frame.path}`)
        }
        // 完全透明像素的 RGB 不参与显示，Electron 编码时可能规范化为 0；其余通道必须逐字节一致。
        if (
          sourceAlpha > 0 &&
          (frame.bitmap[source] !== bitmap[target] ||
            frame.bitmap[source + 1] !== bitmap[target + 1] ||
            frame.bitmap[source + 2] !== bitmap[target + 2])
        ) {
          throw new Error(`Visible pixel mismatch after packing ${frame.path}`)
        }
      }
    }
  }
}

function atomicWrite(path, data, encoding) {
  const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  try {
    writeFileSync(temporaryPath, data, encoding)
    renameSync(temporaryPath, path)
  } finally {
    rmSync(temporaryPath, { force: true })
  }
}

function readMetadata(directory, defaults = {}) {
  const path = join(directory, 'pet.json')
  if (!existsSync(path)) return { ...defaults, directory }
  try {
    // Windows PowerShell 写出的 UTF-8 JSON 可能带 BOM，迁移时兼容读取并保留原编码标记。
    const content = readFileSync(path, 'utf8')
    return {
      ...JSON.parse(content.replace(/^\uFEFF/, '')),
      utf8Bom: content.startsWith('\uFEFF'),
      ...defaults,
      directory
    }
  } catch (error) {
    throw new Error(`Invalid pet.json at ${path}: ${error.message}`)
  }
}

function decodeExistingAtlasFrames(directory) {
  const manifestPath = join(directory, 'pet.json')
  if (!existsSync(manifestPath)) return null
  const manifestContent = readFileSync(manifestPath, 'utf8')
  const manifest = JSON.parse(manifestContent.replace(/^\uFEFF/, ''))
  if (manifest.atlasVersion !== ATLAS_VERSION || !manifest.animations?.idle) return null
  if (![IMAGE_NAME, ALTERNATE_IMAGE_NAME].includes(manifest.atlas?.image)) return null
  const atlasPath = join(directory, manifest.atlas.image)
  if (!existsSync(atlasPath)) return null
  const image = nativeImage.createFromBuffer(readFileSync(atlasPath))
  if (image.isEmpty()) throw new Error(`Failed to decode existing atlas: ${atlasPath}`)
  const size = image.getSize()
  if (size.width !== manifest.atlas.width || size.height !== manifest.atlas.height) {
    throw new Error(`Existing atlas dimensions do not match manifest: ${atlasPath}`)
  }
  const atlasBitmap = image.toBitmap()
  const frames = []
  for (const pose of POSES) {
    const animation = manifest.animations[pose]
    if (!animation) continue
    for (let index = 0; index < animation.frames.length; index += 1) {
      const sourceFrame = animation.frames[index]
      const bitmap = Buffer.alloc(sourceFrame.width * sourceFrame.height * 4)
      for (let row = 0; row < sourceFrame.height; row += 1) {
        const sourceStart =
          ((sourceFrame.y + row) * size.width + sourceFrame.x) * 4
        const sourceEnd = sourceStart + sourceFrame.width * 4
        atlasBitmap.copy(bitmap, row * sourceFrame.width * 4, sourceStart, sourceEnd)
      }
      frames.push({
        id: `${pose}:${index}`,
        pose,
        index,
        path: `${atlasPath}#${pose}:${index}`,
        bitmap,
        width: sourceFrame.width,
        height: sourceFrame.height,
        durationMs: sourceFrame.durationMs,
        subjectBounds: findSubjectBounds(bitmap, sourceFrame.width, sourceFrame.height)
      })
    }
  }
  return {
    frames,
    metadata: { ...manifest, utf8Bom: manifestContent.startsWith('\uFEFF'), directory }
  }
}

function migrateDirectory(directory, prefix = '', defaults = {}) {
  const idlePath = join(directory, `${prefix}idle.png`)
  const hasLegacyFrames = existsSync(idlePath)
  const existing = hasLegacyFrames ? null : decodeExistingAtlasFrames(directory)
  const encodingAlreadyMatches =
    defaults.utf8Bom === undefined || existing?.metadata.utf8Bom === defaults.utf8Bom
  if (
    !hasLegacyFrames &&
    (!existing || (existing.metadata.atlas?.layout === 'action-rows' && encodingAlreadyMatches))
  ) {
    return null
  }
  const frames = hasLegacyFrames ? decodeFrames(directory, prefix) : existing.frames
  const layout = chooseLayout(frames)
  if (!layout) throw new Error(`Atlas exceeds ${HARD_LIMIT}px: ${directory}`)
  const atlasPng = renderAtlas(layout)
  assertAtlasMatchesSources(atlasPng, layout)
  const metadata = hasLegacyFrames
    ? readMetadata(directory, defaults)
    : { ...existing.metadata, ...defaults, directory }
  const manifest = buildManifest(metadata, layout)

  mkdirSync(directory, { recursive: true })
  atomicWrite(join(directory, IMAGE_NAME), atlasPng)
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`
  atomicWrite(
    join(directory, 'pet.json'),
    `${metadata.utf8Bom ? '\uFEFF' : ''}${manifestJson}`,
    'utf8'
  )

  // 只有 atlas 已重新解码并逐像素验收后才移除旧文件，失败时源素材仍完整保留。
  if (hasLegacyFrames) {
    for (const frame of frames) rmSync(frame.path)
  }
  return { directory, frameCount: frames.length, width: layout.width, height: layout.height }
}

function rectanglesOverlap(left, right) {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  )
}

function findAtlasFrameSubjectBounds(bitmap, atlasWidth, frame) {
  let minX = frame.width
  let minY = frame.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < frame.height; y += 1) {
    for (let x = 0; x < frame.width; x += 1) {
      const alpha = bitmap[((frame.y + y) * atlasWidth + frame.x + x) * 4 + 3]
      if (alpha <= ALPHA_THRESHOLD) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < minX || maxY < minY) throw new Error('Atlas frame has no visible pixels.')
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

function sameBounds(left, right) {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  )
}

function verifyDirectory(directory) {
  const manifestPath = join(directory, 'pet.json')
  if (!existsSync(manifestPath)) return null
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
  if (
    manifest.atlasVersion !== ATLAS_VERSION ||
    ![IMAGE_NAME, ALTERNATE_IMAGE_NAME].includes(manifest.atlas?.image)
  ) {
    throw new Error(`Unsupported atlas manifest: ${manifestPath}`)
  }
  const atlasPath = join(directory, manifest.atlas.image)
  if (!existsSync(atlasPath)) return null
  if (manifest.atlas.layout !== 'action-rows') {
    throw new Error(`Atlas does not use one action per row: ${manifestPath}`)
  }
  const image = nativeImage.createFromBuffer(readFileSync(atlasPath))
  if (image.isEmpty()) throw new Error(`Cannot decode atlas: ${atlasPath}`)
  const size = image.getSize()
  if (
    size.width !== manifest.atlas.width ||
    size.height !== manifest.atlas.height ||
    size.width > HARD_LIMIT ||
    size.height > HARD_LIMIT
  ) {
    throw new Error(`Atlas dimensions do not match manifest: ${atlasPath}`)
  }
  if (!manifest.animations?.idle) throw new Error(`Atlas is missing idle: ${manifestPath}`)

  const bitmap = image.toBitmap()
  const occupied = []
  let frameCount = 0
  let previousRowBottom = -1
  for (const pose of Object.keys(manifest.animations)) {
    if (!POSES.includes(pose)) throw new Error(`Unknown atlas action ${pose}: ${manifestPath}`)
  }
  for (const pose of POSES) {
    const animation = manifest.animations[pose]
    if (!animation) continue
    if (typeof animation.loop !== 'boolean') {
      throw new Error(`Invalid loop flag for ${pose}: ${manifestPath}`)
    }
    if (!Array.isArray(animation.frames) || animation.frames.length < 1 || animation.frames.length > 8) {
      throw new Error(`Invalid frame count for ${pose}: ${manifestPath}`)
    }
    let actionRowBottom = null
    let previousFrameX = -1
    for (const frame of animation.frames) {
      if (
        !Number.isInteger(frame.x) ||
        !Number.isInteger(frame.y) ||
        !Number.isInteger(frame.width) ||
        !Number.isInteger(frame.height) ||
        frame.width < 1 ||
        frame.height < 1 ||
        frame.x < 0 ||
        frame.y < 0 ||
        frame.x + frame.width > size.width ||
        frame.y + frame.height > size.height ||
        !Number.isInteger(frame.durationMs) ||
        frame.durationMs < 16 ||
        frame.durationMs > 60000
      ) {
        throw new Error(`Invalid ${pose} frame bounds: ${manifestPath}`)
      }
      if (occupied.some((candidate) => rectanglesOverlap(candidate, frame))) {
        throw new Error(`Overlapping atlas frames: ${manifestPath}`)
      }
      const frameBottom = frame.y + frame.height
      if (actionRowBottom === null) actionRowBottom = frameBottom
      if (frameBottom !== actionRowBottom || frame.x <= previousFrameX) {
        throw new Error(`Action frames are not bottom-aligned left-to-right: ${manifestPath}`)
      }
      previousFrameX = frame.x
      const actualSubjectBounds = findAtlasFrameSubjectBounds(bitmap, size.width, frame)
      if (!sameBounds(actualSubjectBounds, frame.subjectBounds)) {
        throw new Error(`Visible bounds mismatch for ${pose}: ${manifestPath}`)
      }
      occupied.push(frame)
      frameCount += 1
    }
    const actionRowTop = Math.min(...animation.frames.map((frame) => frame.y))
    if (actionRowTop <= previousRowBottom) {
      throw new Error(`Action rows are not in canonical order: ${manifestPath}`)
    }
    previousRowBottom = actionRowBottom
  }
  return { directory, frameCount, width: size.width, height: size.height }
}

function childDirectories(root) {
  if (!existsSync(root)) return []
  return readdirSync(root)
    .map((name) => join(root, name))
    .filter((path) => statSync(path).isDirectory())
}

function usesBuiltinPetEncoding(directory) {
  const manifestPath = join(directory, 'pet.json')
  if (!existsSync(manifestPath)) return false
  try {
    const content = readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')
    return JSON.parse(content).builtin === true
  } catch {
    return false
  }
}

async function main() {
  const projectRoot = resolve(__dirname, '..')
  const targets = [
    {
      directory: join(projectRoot, 'src', 'renderer', 'src', 'assets', 'pet'),
      prefix: 'capy-',
      defaults: {
        name: 'Capybara',
        subject: 'cute brown capybara with a red flower on its head',
        builtin: true,
        assetVersion: 3,
        spriteNormalizationVersion: 1
      }
    },
    ...childDirectories(join(projectRoot, 'resources', 'pets')).map((directory) => ({
      directory,
      prefix: '',
      defaults: { builtin: true, assetVersion: 3 }
    })),
    ...childDirectories(join(homedir(), '.open-cowork', 'pets')).map((directory) => ({
      directory,
      prefix: '',
      // 内置皮肤最初由 Windows 资源安装器写入并带 BOM；工作室生成皮肤原本不带。
      defaults: { utf8Bom: usesBuiltinPetEncoding(directory) }
    }))
  ]

  let migrated = 0
  for (const target of targets) {
    const result = migrateDirectory(target.directory, target.prefix, target.defaults)
    if (!result) continue
    migrated += 1
    console.log(
      `[Pet Atlas] ${result.directory}: ${result.frameCount} frames -> ${result.width}x${result.height}`
    )
  }
  let verified = 0
  for (const directory of new Set(targets.map((target) => target.directory))) {
    const result = verifyDirectory(directory)
    if (!result) continue
    verified += 1
    console.log(
      `[Pet Atlas] Verified ${result.directory}: ${result.frameCount} frames in ${result.width}x${result.height}`
    )
  }
  console.log(`[Pet Atlas] Migration complete: ${migrated} migrated, ${verified} verified.`)
}

app.whenReady().then(async () => {
  try {
    await main()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
