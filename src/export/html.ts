/** One page of the snapshot: its picture (a data: address), its size and what is on it, in words. */
export interface SnapshotPage { name: string; width: number; height: number; image: string; contents: string[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#f3f2f1;color:#252423;font:15px/1.5 "Segoe UI",system-ui,sans-serif}
header{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #d2d0ce;padding:12px 20px 0}
h1{margin:0;font-size:19px;font-weight:600;overflow-wrap:anywhere}
header p{margin:0 0 8px;color:#605e5c;font-size:13px}
[role=tablist]{display:flex;gap:4px;overflow-x:auto}
[role=tab]{flex:none;min-height:44px;padding:0 14px;border:0;border-bottom:3px solid transparent;background:none;color:inherit;font:inherit;cursor:pointer}
[role=tab]:hover{background:#f3f2f1}
[role=tab][aria-selected=true]{border-color:#f2c811;font-weight:600}
[role=tab]:focus-visible{outline:2px solid #252423;outline-offset:-2px}
main{padding:20px}
section{margin:0 auto 24px}
h2{margin:0 0 8px;font-size:16px;font-weight:600}
.tabs h2{display:none}
img{display:block;width:100%;height:auto;background:#fff;box-shadow:0 1px 4px #0003}
@media(max-width:600px){header{padding:10px 12px 0}main{padding:12px}}
@media print{header{position:static}[role=tablist]{display:none}body{background:#fff}main{padding:0}section,section[hidden]{display:block!important;break-after:page}.tabs h2{display:block}img{box-shadow:none}}
`;

// Without scripts the pages simply follow each other; with them they become tabs.
const SCRIPT = `
(function(){
var pages=[].slice.call(document.querySelectorAll('section'));if(pages.length<2)return;
var list=document.createElement('div');list.setAttribute('role','tablist');list.setAttribute('aria-label','Pages');
function show(n,focus){pages.forEach(function(p,i){p.hidden=i!==n;var t=list.children[i];t.setAttribute('aria-selected',String(i===n));t.tabIndex=i===n?0:-1;});
if(focus)list.children[n].focus();list.children[n].scrollIntoView({block:'nearest',inline:'nearest'});}
pages.forEach(function(p,i){var t=document.createElement('button');t.type='button';t.id='tab-'+(i+1);t.textContent=p.querySelector('h2').textContent;
t.setAttribute('role','tab');t.setAttribute('aria-controls',p.id);t.onclick=function(){show(i);window.scrollTo(0,0);};
p.setAttribute('role','tabpanel');p.setAttribute('aria-labelledby',t.id);list.appendChild(t);});
list.onkeydown=function(e){var n=[].indexOf.call(list.children,document.activeElement),l=pages.length;
var to=e.key==='ArrowRight'?(n+1)%l:e.key==='ArrowLeft'?(n+l-1)%l:e.key==='Home'?0:e.key==='End'?l-1:-1;if(n<0||to<0)return;e.preventDefault();show(to,true);};
document.querySelector('header').appendChild(list);document.body.className='tabs';show(0);
})();
`;

/** The report as one web page that needs nothing else: no app, no connection, and (by its own policy) no way to load anything. */
export function snapshotHtml(title: string, saved: Date, pages: SnapshotPage[]): string {
  const day = saved.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const section = (p: SnapshotPage, i: number) => {
    const alt = `${p.name}.${p.contents.length ? ` On this page: ${p.contents.join('; ')}.` : ' An empty page.'}`;
    return `<section id="page-${i + 1}" style="max-width:${p.width * 1.25}px">
<h2>${esc(p.name)}</h2>
<img src="${p.image}" width="${p.width}" height="${p.height}" alt="${esc(alt)}">
</section>`;
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1>${esc(title)}</h1>
<p>A snapshot from ${day}. Slicers, filters and buttons in it are part of the picture.</p>
</header>
<main>
${pages.map(section).join('\n')}
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
