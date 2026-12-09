/**
 * The `plugin` block of a bopsy.json: a package that also has pages people come back to, records it keeps, and tools
 * the agent and its pages call. Everything is declared, nothing is code the host runs: tools map to record operations,
 * pages are HTML drawn in a sandboxed frame. Read only when asked (`plugins: true`); not yet part of the public guide.
 */
import { MANIFEST_FILE, type Problem } from './manifest.js'
import type { Finding } from './scan.js'

export const PLUGIN_API = '1'

export type RecordOp = 'records.create' | 'records.list' | 'records.get' | 'records.update' | 'records.remove'
export interface PluginKind {
  kind: string; owner: 'shared' | 'person'; schema: Record<string, unknown>; max: number
  /** The package file the schema came from. */
  schemaFile?: string
}
export interface PluginTool {
  name: string; does: RecordOp; kind: string; visibility: Array<'model' | 'app'>; readOnly: boolean; description: string
}
export interface PluginPage { id: string; title: string; entry: string }
export interface PluginManifest {
  bopsyApi: '1'
  /** The plugin's own version, like package.json's: numbers and dots (1, 1.2, 1.2.3). Never read from a file name. */
  version: string
  title: string
  icon: string | null
  prompt: string | null
  pages: PluginPage[]
  records: PluginKind[]
  tools: PluginTool[]
  ui: { postToChat: boolean }
}

const OPS: ReadonlySet<string> = new Set(['records.create', 'records.list', 'records.get', 'records.update', 'records.remove'])
const READ_OPS: ReadonlySet<string> = new Set(['records.list', 'records.get'])
const KIND_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const TOOL_RE = /^[a-z][a-z0-9_]{0,39}$/
const PAGE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
export const MAX_PAGE_BYTES = 1024 * 1024
export const MAX_SCHEMA_BYTES = 16 * 1024
export const MAX_KIND_RECORDS = 20000
const DEFAULT_KIND_RECORDS = 1000
const MAX_PROMPT = 2000
const MAX_TOOL_DESCRIPTION = 500
const MAX_PAGES = 10
const MAX_KINDS = 20
const MAX_TOOLS = 40
/** Parts of the block that later phases add; refused now so a package doesn't seem to work and then do nothing. */
const LATER: Record<string, string> = {
  computer: 'Jobs on the computer come in phase 3.',
  chatCards: 'Chat cards come in phase 2.',
  needs: 'Connected apps for plugins come in phase 2 (declare needs at the top level of bopsy.json for scripts).',
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null)

/** The plugin block, checked against the package's files; null with errors when it can't be used. */
export function readPluginManifest(raw: unknown, files: ReadonlyMap<string, Buffer>): { plugin: PluginManifest | null; problems: Problem[] } {
  const problems: Problem[] = []
  const err = (message: string) => problems.push({ level: 'error', file: MANIFEST_FILE, line: null, message: `${MANIFEST_FILE} plugin: ${message}`, field: 'other' })
  if (!isObj(raw)) { err('should be an object ({ … }).'); return { plugin: null, problems } }

  if (raw.bopsyApi !== PLUGIN_API) err(`"bopsyApi" should be "${PLUGIN_API}".`)
  for (const [k, why] of Object.entries(LATER)) if (raw[k] !== undefined) err(`"${k}" isn't supported yet. ${why}`)
  const version = typeof raw.version === 'string' && /^\d{1,5}(\.\d{1,5}){0,2}$/.test(raw.version) ? raw.version : null
  if (!version) err('"version" should be the plugin\'s version in numbers and dots, like "1.0.0". Raise it every time you change the plugin.')
  const title = str(raw.title, 80)
  if (!title) err('"title" should be text of up to 80 characters.')

  let icon: string | null = null
  if (raw.icon !== undefined) {
    if (typeof raw.icon === 'string' && files.has(raw.icon)) icon = raw.icon
    else err(`"icon" names a file that isn't in the package (${String(raw.icon).slice(0, 80)}).`)
  }
  let prompt: string | null = null
  if (raw.prompt !== undefined) {
    if (typeof raw.prompt === 'string' && raw.prompt.length <= MAX_PROMPT) prompt = raw.prompt.trim() || null
    else err(`"prompt" should be text of up to ${MAX_PROMPT} characters.`)
  }

  const pages: PluginPage[] = []
  if (!Array.isArray(raw.pages) || raw.pages.length === 0 || raw.pages.length > MAX_PAGES) err(`"pages" should list 1 to ${MAX_PAGES} pages.`)
  else for (const p of raw.pages) {
    const o = isObj(p) ? p : {}
    const id = typeof o.id === 'string' && PAGE_ID_RE.test(o.id) ? o.id : null
    const ptitle = str(o.title, 80)
    const entry = typeof o.entry === 'string' ? o.entry : ''
    if (!id) { err(`a page id should be lowercase letters, digits and hyphens (${String(o.id).slice(0, 40)}).`); continue }
    if (pages.some((x) => x.id === id)) { err(`two pages are called "${id}".`); continue }
    if (!ptitle) { err(`the page "${id}" needs a title of up to 80 characters.`); continue }
    const bytes = files.get(entry)
    if (!bytes) { err(`the page "${id}" names ${entry.slice(0, 120) || 'no file'}, which isn't in the package.`); continue }
    if (bytes.length > MAX_PAGE_BYTES) { err(`the page "${id}" (${entry}) is over 1 MB.`); continue }
    pages.push({ id, title: ptitle, entry })
  }

  const records: PluginKind[] = []
  if (!Array.isArray(raw.records) || raw.records.length > MAX_KINDS) err(`"records" should list up to ${MAX_KINDS} kinds of record.`)
  else for (const r of raw.records) {
    const o = isObj(r) ? r : {}
    const kind = typeof o.kind === 'string' && KIND_RE.test(o.kind) ? o.kind : null
    if (!kind) { err(`a kind should be lowercase letters, digits, - and _ (${String(o.kind).slice(0, 40)}).`); continue }
    if (records.some((x) => x.kind === kind)) { err(`the kind "${kind}" is listed twice.`); continue }
    if (o.owner !== 'shared' && o.owner !== 'person') { err(`the kind "${kind}" needs "owner": "shared" or "person".`); continue }
    const path = typeof o.schema === 'string' ? o.schema : ''
    const bytes = files.get(path)
    if (!bytes) { err(`the kind "${kind}" names the schema ${path || '(none)'}, which isn't in the package.`); continue }
    if (bytes.length > MAX_SCHEMA_BYTES) { err(`the schema ${path} is over 16 KB.`); continue }
    let schema: unknown
    try { schema = JSON.parse(bytes.toString('utf8')) } catch { schema = undefined }
    if (!isObj(schema)) { err(`the schema ${path} should be a JSON object (a JSON Schema).`); continue }
    const max = typeof o.max === 'number' && Number.isFinite(o.max) ? Math.min(MAX_KIND_RECORDS, Math.max(1, Math.floor(o.max))) : DEFAULT_KIND_RECORDS
    records.push({ kind, owner: o.owner, schema, max, schemaFile: path })
  }

  const tools: PluginTool[] = []
  if (!Array.isArray(raw.tools) || raw.tools.length > MAX_TOOLS) err(`"tools" should list up to ${MAX_TOOLS} tools.`)
  else for (const t of raw.tools) {
    const o = isObj(t) ? t : {}
    const name = typeof o.name === 'string' && TOOL_RE.test(o.name) ? o.name : null
    if (!name) { err(`a tool name should start with a letter and use lowercase letters, digits and _ (${String(o.name).slice(0, 40)}).`); continue }
    if (tools.some((x) => x.name === name)) { err(`two tools are called "${name}".`); continue }
    if (typeof o.does !== 'string' || !OPS.has(o.does)) { err(`the tool "${name}" should do one of ${[...OPS].join(', ')}.`); continue }
    if (typeof o.kind !== 'string' || !records.some((r) => r.kind === o.kind)) { err(`the tool "${name}" works on the kind "${String(o.kind).slice(0, 40)}", which isn't declared in "records".`); continue }
    const vis = Array.isArray(o.visibility) ? [...new Set(o.visibility)] : []
    if (vis.length === 0 || vis.some((v) => v !== 'model' && v !== 'app')) { err(`the tool "${name}" needs "visibility": ["model"], ["app"] or both.`); continue }
    const description = str(o.description, MAX_TOOL_DESCRIPTION)
    if (!description) { err(`the tool "${name}" needs a description of up to ${MAX_TOOL_DESCRIPTION} characters.`); continue }
    tools.push({ name, does: o.does as RecordOp, kind: o.kind, visibility: vis as Array<'model' | 'app'>, readOnly: READ_OPS.has(o.does), description })
  }

  const ui = { postToChat: isObj(raw.ui) && raw.ui.postToChat === true }
  if (problems.some((p) => p.level === 'error')) return { plugin: null, problems }
  return { plugin: { bopsyApi: PLUGIN_API, version: version!, title: title!, icon, prompt, pages, records, tools, ui }, problems }
}

const REMOTE: RegExp[] = [
  /<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i,
  /\bsrc\s*=\s*["']?\s*\/\//i,
  /\b(?:webkit)?RTCPeerConnection\b/,
]
const LONG_LINE = 5000

/** The fixed rules for a plugin's pages and code, on top of the package's own scan. */
export function pluginFindings(_plugin: PluginManifest, files: ReadonlyMap<string, Buffer>): Finding[] {
  const out: Finding[] = []
  for (const [path, bytes] of files) {
    if (!/\.(html?|js|mjs|css)$/i.test(path)) continue
    const lines = bytes.toString('utf8').split('\n')
    lines.forEach((text, i) => {
      if (REMOTE.some((re) => re.test(text))) {
        out.push({ severity: 'high', rule: 'plugin-remote-load', file: path, line: i + 1, message: 'Loads something from the internet. A plugin page can only use files inside its package: bundle it instead.' })
      }
      if (/\.html?$/i.test(path) && /<form\b/i.test(text)) {
        out.push({ severity: 'medium', rule: 'plugin-form', file: path, line: i + 1, message: "Forms don't submit in a Bopsy page (it's sandboxed): handle the button's click, and Enter, in a script instead." })
      }
      if (/\.(html?|js|mjs)$/i.test(path) && text.length > LONG_LINE) {
        out.push({ severity: 'medium', rule: 'plugin-unreadable-code', file: path, line: i + 1, message: "A very long line (minified or packed code) can't be reviewed. Ship the readable source." })
      }
    })
  }
  return out
}
