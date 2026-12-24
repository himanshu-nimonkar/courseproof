// Turns a course package (zip or folder) into { dir, type, title, lang, launches }.
// Third-party packages are untrusted: entry paths and sizes are checked before anything is written.
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

export const LIMITS = { entries: 20000, totalBytes: 2 * 1024 ** 3 };

export function safeJoin(root, relative) {
  const target = path.resolve(root, relative);
  if (target !== path.resolve(root) && !target.startsWith(path.resolve(root) + path.sep)) {
    throw new Error(`Unsafe path in package: ${relative}`);
  }
  return target;
}

export async function unzipTo(zipPath, dir, limits = LIMITS) {
  const data = new Uint8Array(await readFile(zipPath));
  let entries = 0;
  let total = 0;
  const files = unzipSync(data, {
    filter: (file) => {
      entries += 1;
      total += file.originalSize;
      if (entries > limits.entries) throw new Error('Package has too many files');
      if (total > limits.totalBytes) throw new Error('Package is too large when unpacked');
      return !file.name.endsWith('/');
    },
  });
  for (const [name, content] of Object.entries(files)) {
    const clean = name.replaceAll('\\', '/');
    if (path.posix.isAbsolute(clean) || clean.split('/').includes('..')) {
      throw new Error(`Unsafe path in package: ${name}`);
    }
    const target = safeJoin(dir, clean);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

export async function walk(dir, base = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export async function zipDir(dir, zipPath) {
  const tree = {};
  for (const file of await walk(dir)) tree[file] = new Uint8Array(await readFile(path.join(dir, file)));
  await writeFile(zipPath, zipSync(tree, { level: 6 }));
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  textNodeName: '#text',
  processEntities: false,
});
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const text = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));

function parseImsManifest(source) {
  const manifest = xml.parse(source).manifest;
  if (!manifest) throw new Error('imsmanifest.xml has no <manifest> element');
  const version = text(manifest.metadata?.schemaversion);
  const scorm2004 = /2004|CAM 1\.3/i.test(version) || /adlcp_v1p3|imsss/.test(source);
  const resources = new Map(list(manifest.resources?.resource).map((r) => [r['@identifier'], r]));
  const organizations = list(manifest.organizations?.organization);
  const preferred = manifest.organizations?.['@default'];
  const org = organizations.find((o) => o['@identifier'] === preferred) ?? organizations[0];
  const launches = [];
  const visit = (item) => {
    const resource = resources.get(item['@identifierref']);
    if (resource?.['@href']) {
      const base = `${resource['@base'] ?? ''}`;
      const params = text(item['@parameters']);
      const query = params && !/^[?#]/.test(params) ? `?${params}` : params;
      launches.push({ title: text(item.title), href: base + resource['@href'], query });
    }
    list(item.item).forEach(visit);
  };
  list(org?.item).forEach(visit);
  if (!launches.length) {
    for (const r of resources.values()) if (r['@href']) launches.push({ title: '', href: r['@href'], query: '' });
  }
  return {
    type: scorm2004 ? 'scorm2004' : 'scorm12',
    title: text(org?.title),
    lang: text(manifest.metadata?.lom?.general?.language),
    launches,
  };
}

// AICC: the .au file is a CSV table with the launch URL in "file_name".
function parseCsv(source) {
  const rows = source.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cell += '"'; i += 1; } else quoted = !quoted;
      } else if (ch === ',' && !quoted) { cells.push(cell); cell = ''; } else cell += ch;
    }
    cells.push(cell);
    return cells.map((c) => c.trim());
  });
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries((header ?? []).map((h, i) => [h.toLowerCase(), r[i] ?? ''])));
}

export async function loadPackage(input) {
  const info = await stat(input);
  const dir = await mkdtemp(path.join(tmpdir(), 'courseproof-'));
  if (info.isDirectory()) await cp(input, dir, { recursive: true, dereference: false, filter: (s) => !/node_modules|\.git$/.test(s) });
  else await unzipTo(input, dir);

  const files = await walk(dir);
  const find = (re) => files.filter((f) => re.test(f)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  const read = (f) => readFile(path.join(dir, f), 'utf8');
  const under = (manifestFile, href) => (/^https?:/i.test(href) ? href : path.posix.join(path.posix.dirname(manifestFile), href));

  let result;
  const ims = find(/(^|\/)imsmanifest\.xml$/i);
  const cmi5 = find(/(^|\/)cmi5\.xml$/i);
  const au = find(/\.au$/i);
  const tincan = find(/(^|\/)tincan\.xml$/i);
  if (ims) {
    result = parseImsManifest(await read(ims));
    result.launches = result.launches.map((l) => ({ ...l, href: under(ims, l.href) }));
  } else if (cmi5) {
    const doc = xml.parse(await read(cmi5)).courseStructure ?? {};
    const units = [];
    const visit = (node) => { units.push(...list(node.au)); list(node.block).forEach(visit); };
    visit(doc);
    result = {
      type: 'cmi5',
      title: text(doc.course?.title?.langstring),
      launches: units.map((u) => ({ title: text(u.title?.langstring), href: under(cmi5, text(u.url)), query: '' })),
    };
  } else if (au) {
    const rows = parseCsv(await read(au));
    result = {
      type: 'aicc',
      title: '',
      launches: rows.filter((r) => r.file_name).map((r) => ({
        title: r.system_id ?? '', href: under(au, r.file_name), query: r.web_launch ? `?${r.web_launch}` : '',
      })),
    };
  } else if (tincan) {
    const doc = xml.parse(await read(tincan)).tincan ?? {};
    const launch = list(doc.activities?.activity).map((a) => text(a.launch)).find(Boolean);
    result = { type: 'xapi', title: '', launches: launch ? [{ title: '', href: under(tincan, launch), query: '' }] : [] };
  } else {
    const index = find(/(^|\/)(index|story|launch|index_lms)\.html?$/i) ?? find(/\.html?$/i);
    result = { type: 'html', title: '', launches: index ? [{ title: '', href: index, query: '' }] : [] };
  }
  if (!result.launches.length) throw new Error('No launchable page found in the package');

  const captionFiles = files.filter((f) => /\.(vtt|srt)$/i.test(f));
  return { dir, files, captionFiles, lang: '', ...result, source: path.basename(input) };
}
