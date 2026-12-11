// Regenerate every platform icon from the supplied brand artwork: npm run icons.
import sharp from 'sharp'
import { readdir, writeFile } from 'node:fs/promises'

const square = 'assets/branding/logo-square.png'
const rounded = 'assets/branding/logo-rounded.png'
const transparent = 'assets/branding/logo-transparent.png'
const background = '#080a10'
const files = (await readdir('public')).filter(name =>
  /^(\d+|launchericon-\d+x\d+|SmallTile\..+|Square.+|StoreLogo\..+|Wide.+|apple-touch-icon|favicon|icon-192|icon-512|icon-maskable-512)\.png$/.test(name),
)
for (const name of files) {
  const path = `public/${name}`
  const { width, height } = await sharp(path).metadata()
  const isTransparent = name.includes('unplated')
  const isMaskable = name === 'icon-maskable-512.png'
  let output
  if (isMaskable) {
    // Keep the entire symbol inside the central 80% maskable safe zone.
    const emblem = await sharp(transparent).resize(Math.round(width * 0.8)).png().toBuffer()
    output = sharp({ create: { width, height, channels: 4, background } })
      .composite([{ input: emblem, gravity: 'centre' }])
  } else {
    const source = isTransparent ? transparent : /^(icon-192|icon-512|favicon)\.png$/.test(name) ? rounded : square
    output = sharp(source).resize(width, height, { fit: 'contain', background: isTransparent ? '#00000000' : background })
  }
  await writeFile(path, await output.png().toBuffer())
}
await sharp(transparent).resize(256, 256).png().toFile('public/logo-transparent.png')
console.log(`Updated ${files.length} platform icons and the transparent assistant logo.`)
