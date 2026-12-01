// Optional renderer. The site and the check have no browser or encoder dependency.
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const {values} = parseArgs({options:{
  playwright:{type:'string'}, chromium:{type:'string'}, timeline:{type:'string'},
  out:{type:'string',default:'shots'}, help:{type:'boolean'},
}});
if (values.help) {
  console.log('node tools/make-replay.mjs [--playwright path/to/index.mjs] [--chromium executable] [--timeline recorded.json] [--out shots]');
  process.exit(0);
}
const {chromium} = await import(values.playwright ? pathToFileURL(resolve(values.playwright)).href : 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url));
const origin = 'https://drawer.invalid/circuit-cookbook/';
const historyURL = 'https://loopfunder.com/api/desk?action=timeline&project=circuit-cookbook';
const out = resolve(values.out);
await mkdir(out,{recursive:true});
const stage = await mkdtemp(join(out,'.capture-'));
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:values.chromium,
    args:['--single-process','--in-process-gpu','--disable-gpu']});
  const page = await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  // Serve the same files Pages ships. Only the public timeline may leave this process.
  await page.route('**/*',async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.abort();
    if (url.href === historyURL) {
      try {
        if (values.timeline) return await route.fulfill({contentType:'application/json',body:await readFile(values.timeline)});
        const response = await fetch(historyURL,{credentials:'omit',signal:AbortSignal.timeout(5000)});
        if (response.ok) return await route.fulfill({contentType:'application/json',body:await response.text()});
      } catch {}
      return route.abort();
    }
    if (!url.href.startsWith(origin)) return route.abort();
    const file = url.pathname.slice(new URL(origin).pathname.length) || 'index.html';
    if (!/^(?:index\.html|circuits\/index\.json|(?:src|thumbs)\/[\w.-]+)$/.test(file)) return route.abort();
    try { await route.fulfill({path:join(root,file)}); }
    catch { await route.fulfill({status:404,body:''}); }
  });
  await page.goto(origin + '?replay=1');
  await page.locator('#replay-panel[data-ready="true"]').waitFor();
  await page.addStyleTag({content:'#catalogue{min-height:100vh} #catalogue .card .thumbnail{height:92px}'});
  const range = page.locator('#scrubber');
  const max = Number(await range.getAttribute('max'));
  const duration = Math.min(40,max*.25), samples = Math.min(max,Math.ceil(duration*24));
  const manifest = [];
  for (let i=0; i<=samples; i++) {
    await range.evaluate((input,step) => {
      input.value = step;
      input.dispatchEvent(new Event('input'));
      document.getElementById('catalogue').scrollIntoView();
    }, samples ? Math.round(i*max/samples) : 0);
    const name = i + '.jpg';
    await page.screenshot({type:'jpeg',quality:89,path:join(stage,name),animations:'disabled'});
    manifest.push("file '" + name + "'",'duration ' + (i===samples ? 1.25 : duration/samples + (i===0 ? .5 : 0)));
    if (i===samples) manifest.push("file '" + name + "'");
  }
  await writeFile(join(stage,'frames.txt'),manifest.join('\n') + '\n');
  const encoded = spawnSync('ffmpeg',['-nostdin','-loglevel','error','-f','concat','-i','frames.txt',
    '-r','24','-c:v','libvpx-vp9','-threads','2','-pix_fmt','yuv420p','-crf','32','-b:v','0','replay.webm'],{cwd:stage,stdio:'inherit'});
  if (encoded.status !== 0) throw Error('Replay encoding failed');
  await rename(join(stage,'replay.webm'),join(out,'drawer-history.webm'));
  await rename(join(stage,samples+'.jpg'),join(out,'drawer-history.jpg'));
  console.log('Saved drawer-history.webm and drawer-history.jpg to ' + out);
} finally {
  try { await browser?.close(); } finally { await rm(stage,{recursive:true,force:true}); }
}
