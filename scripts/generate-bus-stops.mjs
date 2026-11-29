#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { DEFAULT_INPUT_DIR, measureCoverage } from './measure-osm-bus-coverage.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_DIR = resolve(SCRIPT_DIR, '..')
const DEFAULT_OUTPUT_FILE = resolve(PROJECT_DIR, 'public', 'data', 'bus-stops.json')
const VERSION_FILE = resolve(PROJECT_DIR, 'src', 'data', 'busStopDatasetVersion.ts')
const ATTRIBUTION = '© OpenStreetMap contributors'
const LICENSE = 'ODbL-1.0'

export function generateBusStopsAsset(
  inputDir = DEFAULT_INPUT_DIR,
  outputFile = DEFAULT_OUTPUT_FILE,
  versionFile = VERSION_FILE,
) {
  const result = measureCoverage(inputDir)
  const stops = result.compactPayload
  const version = `sha256:${createHash('sha256').update(JSON.stringify(stops)).digest('hex')}`
  const asset = {
    version,
    attribution: ATTRIBUTION,
    license: LICENSE,
    stops,
  }
  const json = `${JSON.stringify(asset)}\n`
  const versionModule = `export const BUS_STOP_DATASET_VERSION = '${version}'\n`
  const versionBytes = Buffer.byteLength(versionModule, 'utf8')
  const outputBytes = Buffer.byteLength(json, 'utf8')
  const gzipBytes = gzipSync(Buffer.from(json, 'utf8')).byteLength

  mkdirSync(dirname(outputFile), { recursive: true })
  mkdirSync(dirname(versionFile), { recursive: true })
  writeFileSync(outputFile, json)
  writeFileSync(versionFile, versionModule)

  return { outputFile, version, stops: stops.length, outputBytes, gzipBytes, versionBytes }
}

function runCli() {
  const args = process.argv.slice(2)
  const inputDir = resolve(args[0] ?? DEFAULT_INPUT_DIR)
  const outputFile = resolve(args[1] ?? DEFAULT_OUTPUT_FILE)
  const versionFile = resolve(args[2] ?? VERSION_FILE)
  const result = generateBusStopsAsset(inputDir, outputFile, versionFile)
  console.log(
    `Generated ${result.stops} stops at ${result.outputFile} (${result.outputBytes} bytes, ${result.gzipBytes} bytes gzip).`,
  )
  console.log(`Dataset version: ${result.version}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
