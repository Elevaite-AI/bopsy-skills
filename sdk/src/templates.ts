/** The files `pnpm bopsy-skill new` writes: one skill, a scripts folder and a bopsy.json, ready to fill in. */

const titleOf = (slug: string) => slug.split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ')

export function skillTemplate(slug: string): Record<string, string> {
  return {
    'bopsy.json': `${JSON.stringify({ name: titleOf(slug), description: '', needs: [], settings: [] }, null, 2)}\n`,
    [`skills/${slug}/SKILL.md`]: `---
name: ${slug}
description: TODO what this skill does and when the agent should use it, in one or two sentences.
---

# ${titleOf(slug)}

## When to use

- TODO the requests or situations this skill is for.

## Steps

1. TODO the steps, in order. Run scripts from this folder: \`cd\` here first, then \`python3 scripts/<name>.py\`.

## Never

- Never print or repeat a setting's value (keys and tokens are already in your environment).
- Never change an account, send anything or spend money without the person's approval.
`,
    [`skills/${slug}/scripts/.gitkeep`]: '',
  }
}

/**
 * The page side of the plugin bridge (MCP Apps messages over postMessage), inlined into a plugin's pages. A page has no
 * network: it asks the host, which checks every call. `bopsy.ready()` gives the theme and who's viewing; `bopsy.call`
 * runs one of the plugin's own tools; `bopsy.post` asks the person to send a message in the chat (when the plugin declares
 * ui.postToChat): it resolves once they do. `bopsy.at({ tab, record })` keeps the page's address on what's open, so it can
 * be shared; `ready()` gives the same back as `place` when a link opens the page.
 */
export const PAGE_BRIDGE_JS = `(function () {
  var next = 1, pending = new Map();
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var m = e.data;
    if (!m || m.jsonrpc !== '2.0' || !pending.has(m.id)) return;
    var p = pending.get(m.id); pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
  });
  function ask(method, params) {
    return new Promise(function (resolve, reject) {
      var id = next++; pending.set(id, { resolve: resolve, reject: reject });
      window.parent.postMessage({ jsonrpc: '2.0', id: id, method: method, params: params }, '*');
    });
  }
  window.bopsy = {
    ready: function () { return ask('ui/initialize', {}).then(function (r) { return r.hostContext; }); },
    call: function (name, args) {
      return ask('tools/call', { name: name, arguments: args || {} }).then(function (r) {
        var text = r && r.content && r.content[0] ? r.content[0].text : 'null';
        if (r && r.isError) throw new Error(text);
        return JSON.parse(text);
      });
    },
    post: function (text) { return ask('ui/message', { role: 'user', content: [{ type: 'text', text: text }] }); },
    resize: function (height) { window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: height } }, '*'); },
    at: function (place) { window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/place-changed', params: place || {} }, '*'); },
  };
})();`

/** The files `bopsy-skill new <slug> --plugin` writes: a skill plus a plugin block with one kind, two tools and a page. */
export function pluginTemplate(slug: string): Record<string, string> {
  const title = titleOf(slug)
  const skill = skillTemplate(slug)
  const bopsy = {
    name: title, description: '', needs: [], settings: [],
    plugin: {
      bopsyApi: '1', version: '1.0.0', title,
      pages: [{ id: 'main', title, entry: 'ui/index.html' }],
      records: [{ kind: 'note', owner: 'shared', schema: 'schemas/note.json', max: 1000 }],
      tools: [
        { name: 'add_note', does: 'records.create', kind: 'note', visibility: ['model', 'app'], description: 'Add a note to the list.' },
        { name: 'list_notes', does: 'records.list', kind: 'note', visibility: ['model', 'app'], description: 'The newest notes.' },
      ],
    },
  }
  return {
    ...skill,
    'bopsy.json': `${JSON.stringify(bopsy, null, 2)}\n`,
    'schemas/note.json': `${JSON.stringify({ type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string', minLength: 1, maxLength: 500 } } }, null, 2)}\n`,
    'ui/index.html': `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 16px; background: var(--background, #fff); color: var(--foreground, #111); }
  li { padding: 4px 0; }
</style>
</head>
<body>
<h1>${title}</h1>
<div><input id="text" placeholder="Add a note" maxlength="500"> <button id="add" type="button">Add</button></div>
<ul id="list"></ul>
<script>${PAGE_BRIDGE_JS}</script>
<script>
  async function load() {
    const { records } = await bopsy.call('list_notes', {});
    document.getElementById('list').replaceChildren(...records.map((r) => {
      const li = document.createElement('li'); li.textContent = r.data.text; return li;
    }));
  }
  // A Bopsy page is sandboxed: forms don't submit, so the button and Enter add the note.
  async function add() {
    const input = document.getElementById('text');
    if (!input.value.trim()) return;
    await bopsy.call('add_note', { data: { text: input.value.trim() } });
    input.value = '';
    load();
  }
  document.getElementById('add').addEventListener('click', add);
  document.getElementById('text').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  bopsy.ready().then((ctx) => {
    for (const [k, v] of Object.entries(ctx.theme || {})) document.documentElement.style.setProperty(k, v);
    load();
  });
</script>
</body>
</html>
`,
  }
}
