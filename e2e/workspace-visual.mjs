// Manual visual acceptance for #331. Run from the repo root against the local dev server.
// The reference is operator-supplied, not a dependency of the regular E2E suite.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const reference = pathToFileURL(process.argv[2] || 'docs/design/pi-workspace-final.html');
await access(reference);
const out = 'test-results/workspace-visual';
await mkdir(out, { recursive: true });
const suites = ['execution-overview', 'settings-controls', 'workspace-pages'];
if (process.env.E2E_REUSE_CAPTURES !== '1') {
  for (const suite of suites) execFileSync(process.execPath, [`e2e/${suite}.mjs`], {
    stdio: 'inherit', env: { ...process.env, E2E_WORKSPACE_VISUAL: '1' },
  });
}
const titles = ['新建会话','执行中','完成摘要','文件审查','外观设置','模型服务','MCP 连接','Skills 技能库','Agent 配置','插件','终端','任务中心','自动化','生成物','等待确认'];
function source(scene, width, theme) {
  const section = ['appearance','models','mcp','skills','agents','plugins'][scene - 5];
  if (section) return `settings-controls/${theme}-${width}-${section}${scene === 5 ? '' : width<=640 ? '-list' : '-detail'}`;
  const page = ['tasks','automation','gallery'][scene - 12];
  if (page) return `workspace-pages/${page}-${width}-${theme}`;
  return `execution-overview/${scene}-${width}-${theme}`;
}
const browser = await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
const links = [];
try {
  for (const width of [1280,390]) for (const theme of ['light','dark']) {
    const page = await browser.newPage({ viewport:{width,height:900}, colorScheme:theme });
    const failures = [];
    page.on('pageerror', error=>failures.push(error.message));
    await page.route(/^https?:/, route=>route.abort());
    for (const [index,title] of titles.entries()) {
      const scene = index + 1;
      const url = new URL(reference);
      url.searchParams.set('scene',String(scene));
      url.searchParams.set('theme',theme);
      await page.goto(url.href);
      await page.evaluate(()=>document.fonts.ready);
      assert.deepEqual(failures,[],`prototype scene ${scene}`);
      assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('dark')),theme==='dark');
      // The demo counter is rendered before the Settings modal opens.
      if (scene>=5 && scene<=10) {
        const heading = await page.locator('.prefs h3').innerText({timeout:3000});
        assert.equal(heading,scene===5?'外观':title);
      } else {
        await page.locator('.demo').getByText(`${scene} / ${titles.length}`,{exact:true}).waitFor({state:'attached',timeout:3000});
      }
      const ref = await page.screenshot({animations:'disabled'});
      const actual = await readFile(`test-results/${source(scene,width,theme)}.png`);
      for (const image of [ref,actual]) {
        assert.equal(image.readUInt32BE(16),width,`${scene} width`);
        assert.equal(image.readUInt32BE(20),900,`${scene} height`);
      }
      const name = `${String(scene).padStart(2,'0')}-${width}-${theme}`;
      await writeFile(`${out}/${name}-ref.png`,ref);
      await writeFile(`${out}/${name}-actual.png`,actual);
      links.push(`<section><h2>${scene}. ${title} · ${width}px · ${theme}</h2><div><img loading="lazy" alt="原型" src="${name}-ref.png"><img loading="lazy" alt="实际组件" src="${name}-actual.png"></div></section>`);
    }
    await page.close();
  }
} finally { await browser.close(); }
await writeFile(`${out}/index.html`, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Workspace · #331</title>
<style>body{font:14px system-ui;background:#333;color:white;margin:12px}header{position:sticky;top:0;background:#333;padding:12px}div,header{display:grid;grid-template-columns:1fr 1fr;gap:10px;text-align:center}img{max-width:100%;margin:auto}h2{font-size:16px}</style>
<header><b>设计原型</b><b>实际组件 · 模拟数据</b></header>${links.join('\n')}</html>`);
console.log(`${links.length} pairs for manual review: ${out}/index.html`);
