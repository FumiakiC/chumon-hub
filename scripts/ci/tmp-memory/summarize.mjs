// Temporary harness for the PR #406 pdfjs-dist memory comparison (a draft PR that is never merged).
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const fixtures = ['F0', 'F1', 'F2', 'F3']
const images = ['old', 'new']
const expectedConstants = {
  peakLimitMiB: 435,
  relativeLimit: 1.15,
  runs: 3,
  rounds: 10,
  concurrency: 2,
}
const oldSourceSha = '01ce6fc818932a2ec7bb7ea9b001b10f6c823f72'
const oldImage =
  'ghcr.io/fumiakic/chumon-hub@sha256:0c58e2975f0c129a2eac94e74053ad7a5ee17c8b5d838a27297164a971d6302b'
const pr406HeadSha = 'd6c2b44132f2979e40e32c5e6824e339daaef6b7'
const harnessPath = (path) =>
  path === '.github/workflows/tmp-base-image-memory.yml' ||
  path.startsWith('scripts/ci/tmp-memory/')
// The same expectations as the workflow's version gate.
const expectedGlibcTunables =
  'glibc.malloc.arena_max=2:glibc.malloc.mmap_threshold=131072'
const expectedVersions = {
  arenaMax: '0x2',
  mmapThreshold: '0x20000',
  canvas: { old: '1.2.1', new: '1.2.1' },
  canvasNativePackage: '@napi-rs/canvas-linux-x64-gnu',
  canvasNativeSha256: {
    old: '65caadd0e26522d3672ad3c1d8fbdc1f30bd117f1ac97086740b01f6bc695188',
    new: '65caadd0e26522d3672ad3c1d8fbdc1f30bd117f1ac97086740b01f6bc695188',
  },
  canvasNativeBytes: { old: 35780512, new: 35780512 },
  pdfjsDist: { old: '6.3.289', new: '6.5.438' },
}
const canvasNativeErrors = [
  'CANVAS_REQUIRE_FAILED',
  'NATIVE_LIST_UNAVAILABLE',
  'NATIVE_NOT_UNIQUE',
  'NATIVE_PATH_MISMATCH',
  'NATIVE_PACKAGE_UNKNOWN',
  'NATIVE_READ_FAILED',
]
const mib = 1024 * 1024
const finiteNonnegative = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
const integer = (value) => Number.isSafeInteger(value) && value >= 0
const positiveInteger = (value) => integer(value) && value > 0
const hash = (value) =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const object = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const display = (value) =>
  String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')

function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

function abnormal(record) {
  return (
    record.state?.Running !== true ||
    record.state?.ExitCode !== 0 ||
    record.state?.Dead === true ||
    Boolean(record.state?.Error) ||
    record.restartCount !== 0
  )
}

const diagnosticStatKeys = [
  'anon',
  'file',
  'kernel',
  'shmem',
  'sock',
  'slab',
  'file_mapped',
]
const diagnosticEventKeys = ['low', 'high', 'max', 'oom', 'oom_kill']
const imageTunables = (metadata, image) => {
  const recorded = metadata?.environment?.[image]
  return object(recorded) &&
    Object.hasOwn(recorded, 'imageGlibcTunables') &&
    (recorded.imageGlibcTunables === null ||
      typeof recorded.imageGlibcTunables === 'string')
    ? { value: recorded.imageGlibcTunables }
    : null
}
const nonEmptyText = (value) =>
  typeof value === 'string' && value ? value : null
const nonnegativeCount = (value) => (integer(value) ? value : null)
const stringOrNull = (value) => value === null || typeof value === 'string'
const stringsOrNull = (value) =>
  value === null ||
  (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
// A path counts only when require.cache and /proc/self/maps each hold exactly
// one .node and both are the same realpath.
const identifiedNativePath = (native) =>
  Array.isArray(native?.requireCache) &&
  Array.isArray(native?.procMaps) &&
  native.requireCache.length === 1 &&
  native.procMaps.length === 1 &&
  native.requireCache[0] === native.procMaps[0] &&
  native.path === native.requireCache[0]
    ? nonEmptyText(native.path)
    : null
const both = (value) => ({ old: value, new: value })
// The workflow's version gate rules, recomputed from the recorded environment.
const versionRules = [
  [
    'node',
    'equal',
    null,
    (image) => nonEmptyText(image?.runtime?.versions?.node),
  ],
  ['v8', 'equal', null, (image) => nonEmptyText(image?.runtime?.versions?.v8)],
  ['uv', 'equal', null, (image) => nonEmptyText(image?.runtime?.versions?.uv)],
  [
    'glibcVersionRuntime',
    'equal',
    null,
    (image) => nonEmptyText(image?.runtime?.glibcVersionRuntime),
  ],
  [
    'imageGlibcTunables',
    'exact',
    both(expectedGlibcTunables),
    (image) => nonEmptyText(image?.imageGlibcTunables),
  ],
  [
    'arenaMax',
    'exact',
    both(expectedVersions.arenaMax),
    (image) => nonEmptyText(image?.arenaMax),
  ],
  [
    'mmapThreshold',
    'exact',
    both(expectedVersions.mmapThreshold),
    (image) => nonEmptyText(image?.mmapThreshold),
  ],
  [
    'canvas',
    'exact',
    expectedVersions.canvas,
    (image) => nonEmptyText(image?.runtime?.canvasVersion),
  ],
  [
    'canvasNative.path',
    'identified',
    null,
    (image) => identifiedNativePath(image?.runtime?.canvasNative),
  ],
  [
    'canvasNative.packageName',
    'exact',
    both(expectedVersions.canvasNativePackage),
    (image) => nonEmptyText(image?.runtime?.canvasNative?.packageName),
  ],
  // Also has to equal the canvas version of the same image.
  [
    'canvasNative.packageVersion',
    'exact',
    expectedVersions.canvas,
    (image) => nonEmptyText(image?.runtime?.canvasNative?.packageVersion),
  ],
  [
    'canvasNative.sha256',
    'exact',
    expectedVersions.canvasNativeSha256,
    (image) => nonEmptyText(image?.runtime?.canvasNative?.sha256),
  ],
  [
    'canvasNative.bytes',
    'exact',
    expectedVersions.canvasNativeBytes,
    (image) => nonnegativeCount(image?.runtime?.canvasNative?.bytes),
  ],
  [
    'pdfjsDist',
    'exact',
    expectedVersions.pdfjsDist,
    (image) => nonEmptyText(image?.runtime?.pdfjsDistVersion),
  ],
  // The @napi-rs/canvas resolved from pdfjs-dist's legacy/build/pdf.mjs has to be
  // the app's own: the expectations are the app's realpaths of the same image.
  [
    'pdfjsDist.canvasDirectory',
    'sameAsApp',
    null,
    (image) => nonEmptyText(image?.runtime?.pdfjsDistCanvasDirectory),
  ],
]
const versionGateKeys = [
  'field',
  'rule',
  'old',
  'new',
  'expectedOld',
  'expectedNew',
  'pass',
]

function versionGateFields(environment) {
  const recorded = images.map((image) => environment?.[image])
  return versionRules.map(([field, rule, expected, read]) => {
    const values = recorded.map(read)
    const expectations =
      rule === 'sameAsApp'
        ? recorded.map((image) => nonEmptyText(image?.runtime?.canvasDirectory))
        : images.map((image) => expected?.[image] ?? null)
    const sameAsCanvas =
      field !== 'canvasNative.packageVersion' ||
      values.every(
        (value, index) =>
          value === nonEmptyText(recorded[index]?.runtime?.canvasVersion)
      )
    const pass =
      values.every((value) => value !== null) &&
      sameAsCanvas &&
      {
        equal: values[0] === values[1],
        identified: true,
        exact: values.every(
          (value, index) =>
            expectations[index] !== null && value === expectations[index]
        ),
        sameAsApp: values.every(
          (value, index) =>
            expectations[index] !== null && value === expectations[index]
        ),
      }[rule] === true
    return {
      field,
      rule,
      old: values[0],
      new: values[1],
      expectedOld: expectations[0],
      expectedNew: expectations[1],
      pass,
    }
  })
}

// Every recomputed field must be recorded exactly once with the same values and
// pass; no other field may be recorded, and gates.versions must equal the result.
function versionGateFailures(metadata) {
  const recorded = metadata.versionGate?.fields
  const expected = versionGateFields(metadata.environment)
  const failures = []
  if (
    !Array.isArray(recorded) ||
    recorded.length !== expected.length ||
    recorded.some(
      (entry) =>
        !object(entry) || !expected.some((field) => field.field === entry.field)
    )
  ) {
    failures.push('version gate fields missing or unexpected')
  }
  for (const field of expected) {
    const entries = Array.isArray(recorded)
      ? recorded.filter((entry) => object(entry) && entry.field === field.field)
      : []
    if (
      entries.length !== 1 ||
      Object.keys(entries[0]).length !== versionGateKeys.length ||
      versionGateKeys.some(
        (key) =>
          !Object.hasOwn(entries[0], key) || entries[0][key] !== field[key]
      ) ||
      field.pass !== true
    ) {
      failures.push(
        `version gate ${field.field} missing, mismatched, or failed`
      )
    }
  }
  if (metadata.gates?.versions !== expected.every((field) => field.pass)) {
    failures.push('version gate result mismatched')
  }
  return failures
}

async function diagnosticsFor(root, metadata, measurements) {
  const issues = []
  const issue = (id, reason) => issues.push(`${id}: ${reason}`)
  function recordedIssues(id, values) {
    if (!Array.isArray(values)) {
      issue(id, 'DIAGNOSTICS_MISSING_OR_INVALID')
      return
    }
    for (const value of values) {
      issue(
        id,
        typeof value === 'string' && /^[A-Z_]+(?::[A-Z_a-z]+)?$/.test(value)
          ? value
          : 'INVALID_DIAGNOSTIC_CODE'
      )
    }
  }
  async function read(file, id) {
    try {
      return await readFile(file, 'utf8')
    } catch {
      issue(id, 'FILE_UNAVAILABLE')
      return null
    }
  }
  recordedIssues('metadata', metadata?.diagnostics)
  const settings = {
    imageGlibcTunables: {
      old: imageTunables(metadata, 'old')?.value ?? null,
      new: imageTunables(metadata, 'new')?.value ?? null,
    },
    arenaMax: {
      old: metadata?.environment?.old?.arenaMax ?? null,
      new: metadata?.environment?.new?.arenaMax ?? null,
    },
    mmapThreshold: {
      old: metadata?.environment?.old?.mmapThreshold ?? null,
      new: metadata?.environment?.new?.mmapThreshold ?? null,
    },
    cpuModel: metadata?.environment?.cpuModel ?? null,
    nproc: metadata?.environment?.nproc ?? null,
    matchingMeasurements: { old: 0, new: 0 },
  }
  if (
    typeof settings.cpuModel !== 'string' ||
    !settings.cpuModel.trim() ||
    !positiveInteger(settings.nproc)
  ) {
    issue('metadata', 'HOST_CPU_MISSING_OR_INVALID')
  }
  const manifestText = await read(
    join(root, 'fixtures', 'manifest.json'),
    'fixtures/manifest'
  )
  let manifest = []
  if (manifestText !== null) {
    try {
      const value = JSON.parse(manifestText)
      if (Array.isArray(value)) manifest = value
      else issue('fixtures/manifest', 'INVALID_MANIFEST')
    } catch {
      issue('fixtures/manifest', 'INVALID_JSON')
    }
  }
  const fixtureValues = fixtures.map((fixture) => {
    const entries = manifest.filter(
      (entry) => object(entry) && entry.fixture === fixture
    )
    const entry = entries.length === 1 ? entries[0] : null
    const sha256 =
      typeof entry?.sha256 === 'string' &&
      /^[a-fA-F0-9]{64}$/.test(entry.sha256)
        ? entry.sha256
        : null
    const bytes = integer(entry?.bytes) ? entry.bytes : null
    if (sha256 === null || bytes === null) {
      issue(fixture, 'MANIFEST_ENTRY_MISSING_OR_INVALID')
    }
    return { fixture, sha256, bytes }
  })
  const runtimes = images.map((image) => {
    const runtime = metadata?.environment?.[image]?.runtime
    const versions = runtime?.versions
    const native = runtime?.canvasNative
    // Rejects type errors only: null values with a known canvasNativeError are valid.
    if (
      !object(runtime) ||
      !object(versions) ||
      Object.values(versions).some((value) => typeof value !== 'string') ||
      ['node', 'v8', 'uv'].some(
        (key) => typeof versions[key] !== 'string' || !versions[key]
      ) ||
      !stringOrNull(runtime.glibcVersionRuntime) ||
      !stringOrNull(runtime.canvasVersion) ||
      !stringsOrNull(runtime.canvasPlatformPackages) ||
      !stringOrNull(runtime.canvasDirectory) ||
      !stringOrNull(runtime.nextVersion) ||
      !stringOrNull(runtime.pdfjsDistVersion) ||
      !stringOrNull(runtime.pdfjsDistCanvasDirectory) ||
      !object(native) ||
      [
        'path',
        'packageDirectory',
        'packageName',
        'packageVersion',
        'sha256',
      ].some((key) => !stringOrNull(native[key])) ||
      !(native.bytes === null || integer(native.bytes)) ||
      !stringsOrNull(native.requireCache) ||
      !stringsOrNull(native.procMaps) ||
      !(
        runtime.canvasNativeError === null ||
        canvasNativeErrors.includes(runtime.canvasNativeError)
      )
    ) {
      issue(image, 'RUNTIME_MISSING_OR_INVALID')
      return {
        image,
        runtime: null,
        imageId: metadata?.environment?.[image]?.id ?? null,
      }
    }
    return {
      image,
      runtime,
      imageId: metadata?.environment?.[image]?.id ?? null,
    }
  })
  const rows = []
  for (const image of images) {
    for (const fixture of fixtures) {
      for (let run = 1; run <= 3; run += 1) {
        const id = `${image}-${fixture}-${run}`
        const record = measurements.find((entry) => entry.id === id)
        recordedIssues(id, record?.diagnostics)
        const targetGlibcTunables = record?.targetGlibcTunables
        const expected = imageTunables(metadata, image)
        if (
          expected !== null &&
          (targetGlibcTunables === null ||
            typeof targetGlibcTunables === 'string') &&
          targetGlibcTunables === expected.value
        ) {
          settings.matchingMeasurements[image] += 1
        } else {
          issue(id, 'TARGET_SETTING_MISSING_OR_MISMATCHED')
        }
        const directory = join(root, 'runs', record?.directory ?? id)
        const text = await read(
          join(directory, 'memory-samples.jsonl'),
          `${id}/samples`
        )
        const samples = []
        let previous = null
        if (text !== null) {
          const lines = text.split('\n')
          if (lines.at(-1) === '') lines.pop()
          for (const [index, line] of lines.entries()) {
            let sample
            try {
              sample = JSON.parse(line)
            } catch {
              issue(`${id}/sample[${index}]`, 'INVALID_JSON')
              continue
            }
            if (
              !object(sample) ||
              !finiteNonnegative(sample.elapsedMs) ||
              !['startup', 'load', 'final'].includes(sample.phase) ||
              !integer(sample.memoryCurrent) ||
              !object(sample.stat) ||
              diagnosticStatKeys.some(
                (key) =>
                  !(sample.stat[key] === null || integer(sample.stat[key]))
              )
            ) {
              issue(`${id}/sample[${index}]`, 'INVALID_SAMPLE')
              continue
            }
            if (previous !== null && sample.elapsedMs < previous) {
              issue(`${id}/sample[${index}]`, 'SAMPLE_TIME_OUT_OF_ORDER')
            }
            previous = sample.elapsedMs
            samples.push(sample)
          }
        }
        if (!samples.length) issue(id, 'NO_SAMPLES')
        if (samples.filter((sample) => sample.phase === 'final').length !== 1) {
          issue(id, 'FINAL_SAMPLE_MISSING_OR_DUPLICATE')
        } else if (samples.at(-1)?.phase !== 'final') {
          issue(id, 'FINAL_SAMPLE_NOT_LAST')
        }
        const eventsText = await read(
          join(directory, 'memory-events.json'),
          `${id}/events`
        )
        let events = null
        if (eventsText !== null) {
          try {
            const value = JSON.parse(eventsText)
            if (
              object(value) &&
              diagnosticEventKeys.every((key) => integer(value[key]))
            )
              events = value
            else issue(`${id}/events`, 'INVALID_EVENTS')
          } catch {
            issue(`${id}/events`, 'INVALID_JSON')
          }
        }
        let maximum = null
        let maxIntervalMs = null
        for (const [index, sample] of samples.entries()) {
          if (maximum === null || sample.memoryCurrent > maximum.memoryCurrent)
            maximum = sample
          if (index > 0) {
            const gap = sample.elapsedMs - samples[index - 1].elapsedMs
            if (gap >= 0) maxIntervalMs = Math.max(maxIntervalMs ?? 0, gap)
          }
        }
        rows.push({
          image,
          fixture,
          run,
          sampleCount: samples.length,
          maxIntervalMs,
          maximum,
          events,
          targetGlibcTunables: targetGlibcTunables ?? null,
        })
      }
    }
  }
  return { issues, runtimes, rows, settings, fixtures: fixtureValues }
}

function diagnosticMarkdown(diagnostics) {
  const number = (value) => (integer(value) ? String(value) : '—')
  return [
    '',
    '## 診断（判定には使わない）',
    '',
    '### 診断の設定',
    '',
    'ハーネスは GLIBC_TUNABLES を注入しない。各回のコンテナの値は、イメージ自身の設定（Config.Env）と一致することを前提のゲートで検査する。',
    '',
    `旧イメージ自身の GLIBC_TUNABLES: ${display(diagnostics.settings.imageGlibcTunables.old ?? 'null')}`,
    '',
    `新イメージ自身の GLIBC_TUNABLES: ${display(diagnostics.settings.imageGlibcTunables.new ?? 'null')}`,
    '',
    `glibc.malloc.arena_max（--list-tunables、版のゲートで検査）: 旧 ${display(diagnostics.settings.arenaMax.old ?? '—')}・新 ${display(diagnostics.settings.arenaMax.new ?? '—')}`,
    '',
    `glibc.malloc.mmap_threshold（--list-tunables、版のゲートで検査）: 旧 ${display(diagnostics.settings.mmapThreshold.old ?? '—')}・新 ${display(diagnostics.settings.mmapThreshold.new ?? '—')}`,
    '',
    `ランナーの CPU: ${display(diagnostics.settings.cpuModel ?? '—')}・nproc: ${number(diagnostics.settings.nproc)}`,
    '',
    `イメージ設定との一致: 旧 ${diagnostics.settings.matchingMeasurements.old}/12・新 ${diagnostics.settings.matchingMeasurements.new}/12`,
    '',
    'next は参考（ゲートにしない）。pdfjs-dist の版と、pdfjs-dist の legacy/build/pdf.mjs の realpath から解決した @napi-rs/canvas は、版のゲートで検査する。',
    '',
    '| Image | Node | V8 | uv | canvas | canvas のプラットフォーム別パッケージ | glibcVersionRuntime | next | pdfjs-dist | イメージ ID |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...diagnostics.runtimes.map(
      ({ image, runtime, imageId }) =>
        `| ${image} | ${display(runtime?.versions.node ?? '—')} | ${display(runtime?.versions.v8 ?? '—')} | ${display(runtime?.versions.uv ?? '—')} | ${display(runtime?.canvasVersion ?? '—')} | ${display(runtime?.canvasPlatformPackages?.join(', ') || '—')} | ${display(runtime ? (runtime.glibcVersionRuntime ?? 'null') : '—')} | ${display(runtime?.nextVersion ?? '—')} | ${display(runtime?.pdfjsDistVersion ?? '—')} | ${display(imageId ?? '—')} |`
    ),
    '',
    '### fixture',
    '',
    '| Fixture | sha256 | bytes |',
    '|---|---|---:|',
    ...diagnostics.fixtures.map(
      (entry) =>
        `| ${entry.fixture} | ${entry.sha256 ?? '—'} | ${number(entry.bytes)} |`
    ),
    '',
    '### memory.current が最大だったサンプルの内訳。各項目の個別の最大値ではない。1 秒ごとの採取のため、ピークの瞬間を外しうる。ピークの総量は memory.peak',
    '',
    'メモリの値はバイト、経過時間・最大間隔はミリ秒。',
    '',
    '| Image | Fixture | Run | elapsedMs | phase | memoryCurrent | anon | file | kernel | shmem | slab | events.max | events.oom | events.oom_kill | サンプル数 | 最大間隔 ms | GLIBC_TUNABLES |',
    '|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
    ...diagnostics.rows.map(
      ({
        image,
        fixture,
        run,
        maximum,
        events,
        sampleCount,
        maxIntervalMs,
        targetGlibcTunables,
      }) =>
        `| ${image} | ${fixture} | ${run} | ${number(maximum?.elapsedMs)} | ${maximum?.phase ?? '—'} | ${number(maximum?.memoryCurrent)} | ${number(maximum?.stat.anon)} | ${number(maximum?.stat.file)} | ${number(maximum?.stat.kernel)} | ${number(maximum?.stat.shmem)} | ${number(maximum?.stat.slab)} | ${number(events?.max)} | ${number(events?.oom)} | ${number(events?.oom_kill)} | ${sampleCount} | ${number(maxIntervalMs)} | ${display(targetGlibcTunables ?? 'null')} |`
    ),
    '',
    '### 診断データの不備',
    '',
    ...(diagnostics.issues.length
      ? diagnostics.issues.map((value) => `- ${display(value)}`)
      : ['なし']),
  ]
}

async function summarize(root) {
  const issues = []
  const oldFailures = []
  const criteriaFailures = []
  function invalid(id, reason) {
    issues.push(`${id}: ${reason}`)
  }
  async function readJson(file, id) {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch {
      invalid(id, 'JSON missing or invalid')
      return null
    }
  }
  const metadata = await readJson(join(root, 'metadata.json'), 'metadata')
  if (!object(metadata)) {
    invalid('metadata', 'object required')
  } else {
    if (!positiveInteger(metadata.startedAtMs)) {
      invalid('metadata', 'invalid start timestamp')
    }
    if (
      !/^[a-f0-9]{40}$/.test(metadata.headSha ?? '') ||
      metadata.headSha !== metadata.expectedHeadSha
    ) {
      invalid('metadata', 'checkout SHA missing or mismatched')
    }
    if (
      metadata.oldSourceSha !== oldSourceSha ||
      metadata.oldImage !== oldImage
    ) {
      invalid('metadata', 'old source/image mismatch')
    }
    if (metadata.pr406HeadSha !== pr406HeadSha) {
      invalid('metadata', 'PR #406 head SHA mismatch')
    }
    if (
      !object(metadata.constants) ||
      Object.entries(expectedConstants).some(
        ([key, value]) => metadata.constants[key] !== value
      )
    ) {
      invalid('metadata', 'fixed measurement constants missing or changed')
    }
    if (
      !object(metadata.gates) ||
      ['sha', 'diff', 'digest', 'versions'].some(
        (key) => metadata.gates[key] !== true
      )
    ) {
      invalid('metadata', 'pre-measurement gate failed or incomplete')
    }
    for (const failure of versionGateFailures(metadata)) {
      invalid('metadata', failure)
    }
    if (metadata.smallMemoryStartup?.result !== 'success') {
      invalid('metadata', '32MiB startup check failed or missing')
    }
    // From the production source: only the dependency update, docs, and this harness.
    if (
      !Array.isArray(metadata.difference) ||
      metadata.difference.some(
        (path) =>
          typeof path !== 'string' ||
          !(
            path === 'package.json' ||
            path === 'pnpm-lock.yaml' ||
            path.startsWith('docs/') ||
            harnessPath(path)
          )
      ) ||
      !['package.json', 'pnpm-lock.yaml'].every((path) =>
        metadata.difference.includes(path)
      )
    ) {
      invalid('metadata', 'changed-file allowlist missing or violated')
    }
    // From the PR #406 head: only this harness.
    if (
      metadata.pr406HeadIsAncestor !== true ||
      !Array.isArray(metadata.harnessDifference) ||
      metadata.harnessDifference.some(
        (path) => typeof path !== 'string' || !harnessPath(path)
      )
    ) {
      invalid('metadata', 'PR #406 head ancestry or harness difference invalid')
    }
    if (
      metadata.preparationComplete !== true ||
      metadata.measurementsComplete !== true
    ) {
      invalid('metadata', 'preparation or measurements did not finish')
    }
    if (!Array.isArray(metadata.infrastructure)) {
      invalid('metadata', 'infrastructure status missing')
    } else {
      for (const reason of metadata.infrastructure) {
        invalid('infrastructure', display(reason))
      }
    }
    const environment = metadata.environment
    if (
      !object(environment) ||
      ['kernel', 'dockerVersion'].some(
        (key) =>
          typeof environment[key] !== 'string' || !environment[key].trim()
      ) ||
      environment.cgroupFilesystem !== 'cgroup2fs' ||
      images.some(
        (image) =>
          !object(environment[image]) ||
          !/^sha256:[a-f0-9]{64}$/.test(environment[image].id ?? '') ||
          typeof environment[image].user !== 'string' ||
          !environment[image].user.trim()
      )
    ) {
      invalid(
        'metadata',
        'environment/image ID/runtime user missing or invalid'
      )
    }
    if (
      images.some((image) => imageTunables(metadata, image) === null) ||
      !/^sha256:[a-f0-9]{64}$/.test(environment?.new?.configDigest ?? '')
    ) {
      invalid('metadata', 'image GLIBC_TUNABLES or config digest unrecorded')
    }
  }

  let directories = []
  try {
    directories = await readdir(join(root, 'runs'), { withFileTypes: true })
  } catch {
    invalid('runs', 'measurement directory missing')
  }
  const measurements = []
  const byKey = new Map()
  const dimensionSets = new Map(
    images.flatMap((image) =>
      fixtures.map((fixture) => [`${image}-${fixture}`, new Set()])
    )
  )
  for (const entry of directories) {
    if (!entry.isDirectory()) {
      invalid(entry.name, 'unexpected entry in measurement directory')
      continue
    }
    const directory = join(root, 'runs', entry.name)
    const record = await readJson(
      join(directory, 'measurement.json'),
      entry.name
    )
    if (!object(record)) {
      invalid(entry.name, 'measurement object required')
      continue
    }
    if (
      !images.includes(record.image) ||
      !fixtures.includes(record.fixture) ||
      !integer(record.run) ||
      record.run < 1 ||
      record.run > 3
    ) {
      invalid(entry.name, 'invalid image/fixture/run')
      continue
    }
    const id = `${record.image}-${record.fixture}-${record.run}`
    if (byKey.has(id)) invalid(entry.name, `duplicate combination ${id}`)
    else byKey.set(id, record)
    const validState =
      object(record.state) &&
      typeof record.state.OOMKilled === 'boolean' &&
      typeof record.state.Running === 'boolean' &&
      typeof record.state.Dead === 'boolean' &&
      typeof record.state.Error === 'string' &&
      integer(record.state.ExitCode) &&
      (!('Pid' in record.state) || integer(record.state.Pid)) &&
      integer(record.restartCount)
    if (!validState) {
      invalid(id, 'invalid State or RestartCount')
    }
    if (!(
      (positiveInteger(record.memoryPeakBytes) &&
        record.peakMissingReason === null) ||
      (record.memoryPeakBytes === null &&
        validState &&
        record.state.Running === false &&
        ['TARGET_EXITED_BEFORE_READ', 'TARGET_EXITED_DURING_READ'].includes(
          record.peakMissingReason
        ))
    )) {
      invalid(id, 'invalid memory.peak or peakMissingReason for State')
    }
    if (
      !finiteNonnegative(record.durationMs) ||
      typeof record.warning !== 'boolean'
    ) {
      invalid(id, 'invalid duration or warning flag')
    }
    if (record.infrastructure !== null) {
      invalid(id, `infrastructure ${display(record.infrastructure)}`)
    }
    // Precondition gate: the container ran the recorded image with its own GLIBC_TUNABLES.
    const expectedTunables = imageTunables(metadata, record.image)
    if (
      expectedTunables === null ||
      !Object.hasOwn(record, 'targetGlibcTunables') ||
      record.targetGlibcTunables !== expectedTunables.value
    ) {
      invalid(id, 'target GLIBC_TUNABLES differs from the image setting')
    }
    if (
      typeof record.targetImageId !== 'string' ||
      record.targetImageId !== metadata?.environment?.[record.image]?.id
    ) {
      invalid(id, 'target image ID differs from the recorded image')
    }
    const completion = await readJson(
      join(directory, 'completion.json'),
      `${id}/completion`
    )
    if (
      completion?.complete !== true ||
      completion.requests !== 21 ||
      !integer(completion.failures) ||
      completion.failures > 21
    ) {
      invalid(id, 'missing or invalid load completion')
    }
    let requests = []
    try {
      const lines = (
        await readFile(join(directory, 'requests.jsonl'), 'utf8')
      ).split('\n')
      if (lines.at(-1) === '') lines.pop()
      requests = lines.map((line) => JSON.parse(line))
    } catch {
      invalid(id, 'request JSONL missing or invalid (including partial lines)')
    }
    if (requests.length !== 21) {
      invalid(id, `expected 21 requests, found ${requests.length}`)
    }
    const numbers = new Set()
    for (const [index, request] of requests.entries()) {
      const requestId = `${id}/request[${index}]`
      if (!object(request)) {
        invalid(requestId, 'request object required')
        continue
      }
      if (
        !integer(request.number) ||
        request.number > 20 ||
        numbers.has(request.number)
      ) {
        invalid(requestId, 'invalid or duplicate request number')
      }
      numbers.add(request.number)
      if (
        !integer(request.round) ||
        request.round !==
          (request.number === 0 ? 0 : Math.ceil(request.number / 2)) ||
        !finiteNonnegative(request.durationMs) ||
        typeof request.pass !== 'boolean' ||
        !(
          request.status === null ||
          (integer(request.status) &&
            request.status >= 100 &&
            request.status <= 599)
        ) ||
        !(request.width === null || integer(request.width)) ||
        !(request.height === null || integer(request.height)) ||
        !(request.pngSha256 === null || hash(request.pngSha256))
      ) {
        invalid(requestId, 'invalid request field')
      }
      if (request.pass === true) {
        if (
          request.status !== 200 ||
          request.reason !== null ||
          !positiveInteger(request.width) ||
          !positiveInteger(request.height) ||
          !hash(request.pngSha256)
        ) {
          invalid(requestId, 'inconsistent successful request')
        } else {
          dimensionSets
            .get(`${record.image}-${record.fixture}`)
            ?.add(`${request.width}×${request.height}`)
        }
      } else if (
        typeof request.reason !== 'string' ||
        !/^[A-Z][A-Z0-9_]*$/.test(request.reason)
      ) {
        invalid(requestId, 'failure reason missing or invalid')
      }
    }
    for (let number = 0; number <= 20; number += 1) {
      if (!numbers.has(number)) invalid(id, `missing request number ${number}`)
    }
    const passed = requests.filter((request) => request?.pass === true).length
    if (completion && completion.failures !== requests.length - passed) {
      invalid(id, 'completion failure count does not match requests')
    }
    const durations = requests
      .map((request) => request?.durationMs)
      .filter(finiteNonnegative)
    const dimensions = [
      ...new Set(
        requests
          .filter(
            (request) =>
              positiveInteger(request?.width) &&
              positiveInteger(request?.height)
          )
          .map((request) => `${request.width}×${request.height}`)
      ),
    ]
    const result = {
      ...record,
      id,
      directory: entry.name,
      requests,
      passed,
      medianMs: median(durations),
      maximumMs: durations.length ? Math.max(...durations) : null,
      dimensions,
      abnormalExit: abnormal(record),
    }
    measurements.push(result)
  }
  if (directories.filter((entry) => entry.isDirectory()).length !== 24) {
    invalid('runs', 'expected exactly 24 measurement directories')
  }
  if (measurements.length !== 24) {
    invalid(
      'runs',
      `expected 24 measurement records, found ${measurements.length}`
    )
  }
  for (const image of images) {
    for (const fixture of fixtures) {
      for (let run = 1; run <= 3; run += 1) {
        const id = `${image}-${fixture}-${run}`
        if (!byKey.has(id)) invalid(id, 'measurement missing')
      }
    }
  }
  const complete = issues.length === 0
  if (complete) {
    for (const record of measurements) {
      const failures = record.image === 'old' ? oldFailures : criteriaFailures
      if (record.passed !== 21) {
        const reasons = new Map()
        for (const request of record.requests.filter(
          (request) => !request.pass
        )) {
          reasons.set(request.reason, (reasons.get(request.reason) ?? 0) + 1)
        }
        failures.push(
          `${record.id}: criterion 1 (${21 - record.passed}/21 requests failed; ${[...reasons].map(([reason, count]) => `${reason}: ${count}`).join(', ')})`
        )
      }
      if (record.state.OOMKilled) {
        failures.push(`${record.id}: criterion 1 (OOMKilled)`)
      }
      if (record.abnormalExit) {
        failures.push(
          `${record.id}: criterion 1 (abnormal exit; Running=${record.state.Running}, ExitCode=${record.state.ExitCode}, Dead=${record.state.Dead}, hasError=${Boolean(record.state.Error)}, RestartCount=${record.restartCount})`
        )
      }
      if (record.warning) {
        failures.push(`${record.id}: criterion 1 (renderer warning)`)
      }
      if (
        record.memoryPeakBytes !== null &&
        record.memoryPeakBytes > 435 * mib
      ) {
        failures.push(
          `${record.id}: criterion 2 (peak ${record.memoryPeakBytes} bytes exceeds 435 MiB)`
        )
      }
    }
    for (const fixture of fixtures) {
      const old = dimensionSets.get(`old-${fixture}`)
      const current = dimensionSets.get(`new-${fixture}`)
      if (old.size > 1) {
        oldFailures.push(
          `old-${fixture}: criterion 1 (output dimensions differ across requests/runs: ${[...old].join(', ')})`
        )
      }
      if (current.size > 1) {
        criteriaFailures.push(
          `new-${fixture}: criterion 1 (output dimensions differ across requests/runs: ${[...current].join(', ')})`
        )
      }
      if (old.size && current.size && new Set([...old, ...current]).size > 1) {
        criteriaFailures.push(
          `new-${fixture}: criterion 1 (output dimensions differ from old; old=${[...old].join(', ')}, new=${[...current].join(', ')})`
        )
      }
    }
  }

  const maxima = fixtures.map((fixture) => {
    const maximum = (image) => {
      const peaks = measurements
        .filter(
          (record) =>
            record.fixture === fixture &&
            record.image === image &&
            positiveInteger(record.memoryPeakBytes)
        )
        .map((record) => record.memoryPeakBytes)
      return peaks.length ? Math.max(...peaks) : null
    }
    const old = maximum('old')
    const current = maximum('new')
    // Compare the exact 115/100 boundary without floating-point rounding.
    if (
      complete &&
      old !== null &&
      current !== null &&
      BigInt(current) * 100n > BigInt(old) * 115n
    ) {
      criteriaFailures.push(`${fixture}: criterion 3 (new/old exceeds 1.15)`)
    }
    return {
      fixture,
      oldPeakBytes: old,
      newPeakBytes: current,
      ratio: old && current !== null ? current / old : null,
    }
  })
  const verdict =
    issues.length || oldFailures.length
      ? '中断'
      : criteriaFailures.length
        ? '不合格'
        : '合格'
  const label =
    complete && oldFailures.length
      ? `${verdict}（旧イメージが基準を満たさない）`
      : verdict
  const exitCode = verdict === '合格' ? 0 : verdict === '不合格' ? 1 : 2
  const diagnostics = await diagnosticsFor(root, metadata, measurements)
  const peak = (bytes) =>
    positiveInteger(bytes) ? (bytes / mib).toFixed(3) : '—'
  const time = (value) => (finiteNonnegative(value) ? value.toFixed(1) : '—')
  const markdown = [
    `# 総合判定: ${label}`,
    '',
    '## 旧の不成立',
    '',
    ...(oldFailures.length
      ? oldFailures.map((failure) => `- ${display(failure)}`)
      : ['なし']),
    '',
    '## 新の不合格（旧の不成立時は参考）',
    '',
    ...(criteriaFailures.length
      ? criteriaFailures.map((failure) => `- ${display(failure)}`)
      : ['なし']),
    '',
    '## fixture ごとの新旧最大値',
    '',
    '| Fixture | 旧 最大 MiB | 新 最大 MiB | 新/旧 | 絶対上限 MiB | 相対上限 |',
    '|---|---:|---:|---:|---:|---:|',
    ...maxima.map(
      (entry) =>
        `| ${entry.fixture} | ${peak(entry.oldPeakBytes)} | ${peak(entry.newPeakBytes)} | ${entry.ratio?.toFixed(4) ?? '—'} | 435 | 1.15 |`
    ),
    '',
    '## 24 回の詳細（所要時間はウォームアップを含む要求単位）',
    '',
    '| Image | Fixture | Run | memory.peak MiB | peakMissingReason | OOMKilled | 異常終了 | 要求 合格/計画 | 中央値 ms | 最大 ms | 幅×高さ | 警告 |',
    '|---|---|---:|---:|---|---|---|---:|---:|---:|---|---|',
  ]
  for (const image of images) {
    for (const fixture of fixtures) {
      for (let run = 1; run <= 3; run += 1) {
        const record = measurements.find(
          (value) =>
            value.image === image &&
            value.fixture === fixture &&
            value.run === run
        )
        markdown.push(
          record
            ? `| ${image} | ${fixture} | ${run} | ${peak(record.memoryPeakBytes)} | ${display(record.peakMissingReason ?? '—')} | ${record.state?.OOMKilled ?? '—'} | ${record.abnormalExit} | ${record.passed}/21 | ${time(record.medianMs)} | ${time(record.maximumMs)} | ${record.dimensions.join(', ') || '—'} | ${record.warning ?? '—'} |`
            : `| ${image} | ${fixture} | ${run} | — | — | — | — | 0/21 (missing) | — | — | — | — |`
        )
      }
    }
  }
  markdown.push(
    '',
    '## 32MiB での起動確認（メモリの判定とは別。deploy.yml の取得の確認と同じ上限）',
    '',
    metadata?.smallMemoryStartup
      ? `結果: ${display(metadata.smallMemoryStartup.result)}・終了コード: ${display(metadata.smallMemoryStartup.exitCode ?? '—')}・OOMKilled: ${display(metadata.smallMemoryStartup.oomKilled ?? '—')}`
      : '未実施',
    '',
    '## 版のゲート（不一致・取得不能は中断）',
    '',
    '| 項目 | 規則 | 旧 | 新 | 期待（旧） | 期待（新） | 合否 |',
    '|---|---|---|---|---|---|---|',
    ...(Array.isArray(metadata?.versionGate?.fields)
      ? metadata.versionGate.fields.map(
          (entry) =>
            `| ${display(entry?.field)} | ${display(entry?.rule ?? '—')} | ${display(entry?.old ?? '—')} | ${display(entry?.new ?? '—')} | ${display(entry?.expectedOld ?? '—')} | ${display(entry?.expectedNew ?? '—')} | ${entry?.pass === true ? '合格' : '不合格'} |`
        )
      : ['| — | — | — | — | — | — | 未実施 |']),
    '',
    'pdfjsDist.canvasDirectory（規則 sameAsApp）: 旧・新は pdfjs-dist の legacy/build/pdf.mjs の realpath から解決した @napi-rs/canvas の realpath、期待（旧・新）は同じイメージのアプリの /app/node_modules/@napi-rs/canvas の realpath。',
    ...diagnosticMarkdown(diagnostics),
    '',
    '## 環境・SHA・差分・実行ユーザー',
    '',
    '```json',
    JSON.stringify(
      {
        expectedHeadSha: metadata?.expectedHeadSha ?? null,
        headSha: metadata?.headSha ?? null,
        oldSourceSha: metadata?.oldSourceSha ?? null,
        oldImage: metadata?.oldImage ?? null,
        pr406HeadSha: metadata?.pr406HeadSha ?? null,
        newImage: metadata?.newImage ?? null,
        constants: metadata?.constants ?? null,
        gates: metadata?.gates ?? null,
        environment: metadata?.environment ?? null,
        difference: metadata?.difference ?? null,
        pr406HeadIsAncestor: metadata?.pr406HeadIsAncestor ?? null,
        harnessDifference: metadata?.harnessDifference ?? null,
      },
      null,
      2
    ),
    '```',
    '',
    '## 不完全な記録の識別子',
    '',
    ...(issues.length
      ? issues.map((issue) => `- ${display(issue)}`)
      : ['なし']),
    ''
  )
  const result = {
    verdict,
    label,
    exitCode,
    oldFailures,
    criteriaFailures,
    incompleteRecords: issues,
    diagnosticIssues: diagnostics.issues,
    diagnostics: {
      runtimes: diagnostics.runtimes,
      measurements: diagnostics.rows,
      settings: diagnostics.settings,
      fixtures: diagnostics.fixtures,
    },
    metadata,
    maxima,
    measurements,
  }
  await writeFile(
    join(root, 'result.json'),
    `${JSON.stringify(result, null, 2)}\n`
  )
  await writeFile(join(root, 'summary.md'), markdown.join('\n'))
  process.stdout.write(
    `${JSON.stringify({ verdict: label, exitCode, incompleteRecords: issues })}\n`
  )
  return exitCode
}

const root = resolve(process.argv[2] || process.env.MEMORY_ROOT || '.')
try {
  await mkdir(root, { recursive: true })
  process.exitCode = await summarize(root)
} catch {
  const result = {
    verdict: '中断',
    label: '中断',
    exitCode: 2,
    oldFailures: [],
    criteriaFailures: [],
    diagnosticIssues: [],
    incompleteRecords: ['summarize: unexpected I/O or aggregation failure'],
  }
  process.stderr.write('SUMMARY_FAILED\n')
  try {
    await writeFile(join(root, 'result.json'), JSON.stringify(result) + '\n')
    await writeFile(
      join(root, 'summary.md'),
      '# 総合判定: 中断\n\n## 不完全な記録の識別子\n\n- summarize: aggregation failed\n'
    )
  } catch {
    process.stderr.write('SUMMARY_WRITE_FAILED\n')
  }
  process.exitCode = 2
}
