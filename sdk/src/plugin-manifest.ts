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
/** Who may call a tool: the agent, the plugin's pages inside Bopsy, or a visitor on its public page. */
export type ToolCaller = 'model' | 'app' | 'public'
export interface PluginTool {
  name: string; does: RecordOp; kind: string; visibility: ToolCaller[]; readOnly: boolean; description: string
}
/** What a public link lets visitors do: add only, read only, or both. */
export type LinkLevel = 'submit' | 'view' | 'both'
export interface PluginPage { id: string; title: string; entry: string }
/** A connected app the plugin works with, through its agent: the app's id, and what for in one plain sentence. */
export interface PluginNeed { integration: string; for: string }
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
  /** The one page a public link shows to visitors, when the plugin has one. Only tools with "public" visibility work there. */
  /** Absent on a version saved before plugins could have one. */
  public?: { page: string } | null
  /** Naming an app gives nobody access to it. Absent on a version saved before plugins could name any. */
  needs?: PluginNeed[]
}

const OPS: ReadonlySet<string> = new Set(['records.create', 'records.list', 'records.get', 'records.update', 'records.remove'])
const READ_OPS: ReadonlySet<string> = new Set(['records.list', 'records.get'])
const CALLERS: ReadonlySet<unknown> = new Set(['model', 'app', 'public'])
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
export const MAX_PLUGIN_NEEDS = 5
export const MAX_NEED_FOR = 140
const APP_ID_RE = /^[a-z0-9][a-z0-9.-]{0,99}$/
/**
 * Anything that breaks a line, shows as nothing or turns text around: people and the agent must read the same one
 * sentence. The joiners (U+200C, U+200D) and direction marks (U+200E, U+200F) that some writing and emoji need are fine.
 */
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029\u00ad\u200b\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/u
/** Parts of the block that later phases add; refused now so a package doesn't seem to work and then do nothing. */
const LATER: Record<string, string> = {
  computer: 'Jobs on the computer come in phase 3.',
  chatCards: 'Chat cards come in phase 2.',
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
    if (vis.length === 0 || vis.some((v) => !CALLERS.has(v))) { err(`the tool "${name}" needs "visibility": a list of "model", "app" and "public".`); continue }
    if (vis.includes('public')) {
      if (o.does !== 'records.create' && !READ_OPS.has(o.does)) { err(`the tool "${name}" is public, and a public tool can only add or read records (records.create, records.list, records.get).`); continue }
      if (records.find((r) => r.kind === o.kind)?.owner !== 'shared') { err(`the tool "${name}" is public, but a kind that is private to each person can't be public ("${o.kind}" has "owner": "person").`); continue }
    }
    const description = str(o.description, MAX_TOOL_DESCRIPTION)
    if (!description) { err(`the tool "${name}" needs a description of up to ${MAX_TOOL_DESCRIPTION} characters.`); continue }
    tools.push({ name, does: o.does as RecordOp, kind: o.kind, visibility: vis as ToolCaller[], readOnly: READ_OPS.has(o.does), description })
  }

  const ui = { postToChat: isObj(raw.ui) && raw.ui.postToChat === true }

  const needs: PluginNeed[] = []
  if (raw.needs !== undefined && (!Array.isArray(raw.needs) || raw.needs.length > MAX_PLUGIN_NEEDS)) err(`"needs" should list up to ${MAX_PLUGIN_NEEDS} connected apps.`)
  else for (const n of (raw.needs ?? []) as unknown[]) {
    const o = isObj(n) ? n : {}
    const integration = typeof o.integration === 'string' && APP_ID_RE.test(o.integration) ? o.integration : null
    if (!integration) { err(`an app in "needs" should have "integration": its id in lowercase letters, digits, dots and hyphens (${String(o.integration).slice(0, 40)}).`); continue }
    if (needs.some((x) => x.integration === integration)) { err(`"needs" lists the app "${integration}" twice.`); continue }
    const what = str(o.for, MAX_NEED_FOR)
    if (!what || NOT_ONE_LINE.test(what)) { err(`the app "${integration}" needs "for": one line of up to ${MAX_NEED_FOR} characters saying what the plugin does with it.`); continue }
    needs.push({ integration, for: what })
  }

  let pub: { page: string } | null = null
  const publicTools = tools.filter((t) => t.visibility.includes('public'))
  if (raw.public !== undefined) {
    const page = isObj(raw.public) && typeof raw.public.page === 'string' ? raw.public.page : ''
    if (!pages.some((p) => p.id === page)) err(`"public" names the page "${page.slice(0, 40)}", which isn't in "pages".`)
    else if (publicTools.length === 0) err('"public" needs at least one tool with "public" in its visibility.')
    else pub = { page }
  } else for (const t of publicTools) err(`the tool "${t.name}" is public, but the plugin declares no "public" page.`)
  if (problems.some((p) => p.level === 'error')) return { plugin: null, problems }
  return { plugin: { bopsyApi: PLUGIN_API, version: version!, title: title!, icon, prompt, pages, records, tools, ui, public: pub, needs }, problems }
}

/** The levels a plugin's public link can have, in the order they're offered. None when it has no public part. */
export function publicLevels(m: PluginManifest): LinkLevel[] {
  if (!m.public) return []
  const tools = m.tools.filter((t) => t.visibility.includes('public'))
  const add = tools.some((t) => t.does === 'records.create')
  const read = tools.some((t) => READ_OPS.has(t.does))
  return [...(add && read ? ['both' as const] : []), ...(read ? ['view' as const] : []), ...(add ? ['submit' as const] : [])]
}

const REMOTE: RegExp[] = [
  /<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /<link\b[^>]*\bhref\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i,
  /\bsrc\s*=\s*["']?\s*\/\//i,
  /\b(?:webkit)?RTCPeerConnection\b/,
]
const LONG_LINE = 5000
/** Fields a page for anonymous visitors must never have: sign-in and payment card details. */
const CREDENTIALS: RegExp[] = [
  /\btype\s*=\s*["']?password\b/i,
  /\bautocomplete\s*=\s*["']?(?:cc-|current-password|new-password|one-time-code)/i,
  /\bname\s*=\s*["']?(?:password|passwd|card-?number|cvv|cvc)\b/i,
]

/** The fixed rules for a plugin's pages and code, on top of the package's own scan. */
export function pluginFindings(plugin: PluginManifest, files: ReadonlyMap<string, Buffer>): Finding[] {
  const out: Finding[] = []
  const publicEntry = plugin.public ? plugin.pages.find((p) => p.id === plugin.public!.page)?.entry : undefined
  for (const [path, bytes] of files) {
    if (!/\.(html?|js|mjs|css)$/i.test(path)) continue
    const lines = bytes.toString('utf8').split('\n')
    lines.forEach((text, i) => {
      if (REMOTE.some((re) => re.test(text))) {
        out.push({ severity: 'high', rule: 'plugin-remote-load', file: path, line: i + 1, message: 'Loads something from the internet. A plugin page can only use files inside its package: bundle it instead.' })
      }
      if (path === publicEntry && CREDENTIALS.some((re) => re.test(text))) {
        out.push({ severity: 'high', rule: 'plugin-public-credentials', file: path, line: i + 1, message: "A page for visitors can't ask for a password, a sign-in code or payment card details." })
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
