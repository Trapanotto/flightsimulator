// All CSS of the UI, scoped under .fsui. Injected once.
// Write plain px and ordinary «@media (max-width|max-height: Npx)» queries here: builtCss() (bottom of this file)
// multiplies every px measure by the surface factor --ui (1px hairlines stay) and turns those media queries into
// root classes for the effective viewport (.w-narrow <= 720, .w-mid <= 1100, .h-short <= 480, .h-mid <= 800, …).
import { adaptCss, scaleCss } from './uiScale';
export const CSS = /* css */ `
.fsui{--fg:#eaf6ff;--soft:rgba(234,246,255,.8);--dim:rgba(234,246,255,.62);--rdtxt:#ff8a8a;--cy:#7fe3ff;--cy2:#3bb8e0;--am:#ffc247;--rd:#ff4d4d;--gn:#5ff0a0;
--glass:rgba(10,18,28,.46);--glass2:rgba(14,24,36,.72);--line:rgba(255,255,255,.14);--r:14px;--ease:cubic-bezier(.2,.7,.2,1);
position:absolute;inset:0;overflow:hidden;color:var(--fg);pointer-events:none;
font:400 14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.01em;-webkit-font-smoothing:antialiased}
.fsui *{box-sizing:border-box}
.fsui button{font:inherit;color:inherit;cursor:pointer}
.fsui :focus{outline:none}
.fsui :focus-visible{outline:2px solid var(--cy);outline-offset:2px;border-radius:var(--r1)}
.fsui .hud{position:absolute;inset:0;width:100%;height:100%;transition:opacity .25s var(--ease)}
.fsui.photo .hud,.fsui.photo .map,.fsui.photo .fps,.fsui.photo .pausechip,.fsui.photo .prompt{opacity:0;pointer-events:none}
.fsui.nohud .hud{opacity:0}
.fsui .fps{position:absolute;left:12px;top:10px;padding:2px 8px;border-radius:var(--r1);background:var(--glass);font-size:12px;color:var(--soft);display:none}
.fsui .pausechip{position:absolute;left:50%;top:18%;transform:translateX(-50%);padding:8px 22px;border-radius:var(--pill);background:var(--glass2);border:1px solid var(--line);letter-spacing:.3em;font-weight:600;font-size:13px;display:none;backdrop-filter:blur(10px)}
.fsui .toasts{position:absolute;left:50%;bottom:132px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px}
.fsui.cockpit .toasts{top:96px;bottom:auto}
.fsui .toast{padding:8px 18px;border-radius:var(--pill);background:var(--glass2);border:1px solid var(--line);backdrop-filter:blur(10px);font-size:14px;animation:toastIn .2s var(--ease);transition:opacity .25s,transform .25s}
.fsui .toast.out{opacity:0;transform:translateY(6px)}
@keyframes toastIn{from{opacity:0;transform:translateY(8px)}}
.fsui .prompt{position:absolute;left:50%;bottom:7%;transform:translateX(-50%);padding:6px 16px;border-radius:var(--r1);background:var(--glass2);border:1px solid var(--line);backdrop-filter:blur(10px);font-size:14px;display:none}
.fsui .loading{position:absolute;left:50%;top:14px;transform:translateX(-50%);min-width:240px;padding:8px 16px;border-radius:var(--r2);background:var(--glass2);border:1px solid var(--line);backdrop-filter:blur(10px);font-size:12px;color:var(--soft);display:none}
.fsui .loading i{display:block;height:3px;margin-top:6px;border-radius:var(--pill);background:rgba(255,255,255,.12);overflow:hidden}
.fsui .loading i b{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--cy2),var(--cy));transition:width .2s linear}
.fsui .loading.hold{top:50%;transform:translate(-50%,-50%);padding:18px 28px;font-size:14px;min-width:320px;color:var(--fg)}
/* --- map */
.fsui .map{position:absolute;pointer-events:auto;border-radius:var(--r2);overflow:hidden;background:#0b141c;border:1px solid var(--line);box-shadow:0 8px 30px rgba(0,0,0,.4);display:none;transition:opacity .2s}
.fsui .map.small{right:16px;top:16px;width:min(248px,30vw,34vh);height:min(248px,30vw,34vh)}
/* centre reticle while the mouse yoke (pointer lock) is active */
.fsui .xhair{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;display:none;pointer-events:none}
.fsui .xhair::before,.fsui .xhair::after{content:"";position:absolute;background:var(--am);opacity:.85}
.fsui .xhair::before{left:10px;top:0;width:2px;height:22px}
.fsui .xhair::after{top:10px;left:0;height:2px;width:22px}
.fsui .map canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:crosshair}
.fsui .map .bar{position:absolute;left:12px;top:10px;right:12px;display:none;gap:8px;align-items:center;pointer-events:none}
.fsui .map.large .bar{display:flex}
.fsui .map .bar>*{pointer-events:auto}
.fsui .chip{padding:5px 12px;border-radius:var(--pill);border:1px solid var(--line);background:var(--glass2);font-size:12px;color:var(--fg);backdrop-filter:blur(8px)}
.fsui .chip:hover{border-color:var(--cy)}
.fsui .chip.hint{color:var(--soft);border-color:transparent;background:transparent}
.fsui .confirm{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.35);pointer-events:auto;z-index:5}
.fsui .confirm .box{padding:22px 26px;border-radius:var(--r2);background:var(--glass2);border:1px solid var(--line);backdrop-filter:blur(20px);min-width:300px}
.fsui .confirm .btns{display:flex;gap:10px;margin-top:16px;justify-content:flex-end}
/* --- buttons */
.fsui .btn{padding:10px 20px;border-radius:var(--r1);border:1px solid var(--line);background:rgba(255,255,255,.06);transition:background .15s,border-color .15s,transform .15s;font-weight:500}
.fsui .btn:hover{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.3)}
.fsui .btn:active{transform:scale(.98)}
.fsui .btn.primary{background:linear-gradient(180deg,rgba(127,227,255,.32),rgba(59,184,224,.2));border-color:rgba(127,227,255,.6);color:#fff}
.fsui .btn.primary:hover{background:linear-gradient(180deg,rgba(127,227,255,.46),rgba(59,184,224,.32))}
.fsui .btn.big{padding:16px 54px;font-size:20px;letter-spacing:.08em;border-radius:var(--r2)}
.fsui .btn.danger{border-color:rgba(255,77,77,.5)}
/* --- menu */
.fsui .menu{position:absolute;inset:0;display:none;pointer-events:auto;background:radial-gradient(120% 90% at 20% 10%,rgba(20,40,60,.35),rgba(2,6,12,.72));backdrop-filter:blur(16px) saturate(1.1) brightness(.62);-webkit-backdrop-filter:blur(16px) saturate(1.1) brightness(.62);opacity:0;transition:opacity .22s var(--ease)}
.fsui .menu.open{display:block}
.fsui .menu.dock{backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.fsui .menu.dock .shell{grid-template-columns:minmax(220px,1fr) min(520px,60vw)}
.fsui .menu.vis{opacity:1}
.fsui .shell{position:absolute;inset:0;display:grid;grid-template-columns:minmax(260px,24vw) 1fr;max-width:1500px;margin:0 auto;padding:clamp(20px,5vh,64px) clamp(20px,4vw,64px);gap:clamp(20px,3vw,56px)}
.fsui .side{display:flex;flex-direction:column;min-height:0}
.fsui .brand{margin-bottom:clamp(16px,4vh,44px)}
.fsui .brand h1{margin:0;font-weight:200;font-size:clamp(34px,5vw,64px);letter-spacing:.14em;line-height:1;text-transform:uppercase}
.fsui .brand h1 b{font-weight:600;color:var(--cy)}
.fsui .brand p{margin:10px 0 0;color:var(--soft);letter-spacing:.2em;font-size:12px;text-transform:uppercase}
.fsui .nav{display:flex;flex-direction:column;gap:4px;margin-top:8px}
.fsui .nav button{display:flex;justify-content:space-between;align-items:baseline;gap:12px;text-align:left;padding:12px 16px;border:1px solid transparent;border-radius:var(--r1);background:transparent;font-size:16px;font-weight:300;letter-spacing:.04em;transition:background .15s,border-color .15s,padding .15s}
.fsui .nav button small{color:var(--dim);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:11em}
.fsui .nav button:hover{background:rgba(255,255,255,.07)}
.fsui .nav button[aria-current=true]{background:rgba(127,227,255,.12);border-color:rgba(127,227,255,.35);padding-left:20px}
.fsui .cta{margin:0 0 clamp(14px,3vh,28px);display:flex;flex-direction:column;gap:10px;align-items:stretch;justify-content:flex-start}
.fsui .main{min-height:0;display:flex;flex-direction:column;border-radius:var(--r3);background:var(--glass);border:1px solid var(--line);backdrop-filter:blur(14px);overflow:hidden}
.fsui .main header{padding:22px 28px 10px;display:flex;align-items:baseline;gap:14px}
.fsui .main header h2{margin:0;font-weight:300;font-size:26px;letter-spacing:.06em}
.fsui .main header span{color:var(--soft)}
.fsui .main .body{flex:1;min-height:0;overflow:auto;padding:8px 28px 28px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.25) transparent}
.fsui .main footer{padding:14px 28px;border-top:1px solid var(--line);display:flex;gap:12px;align-items:center;justify-content:space-between;color:var(--soft)}
.fsui .hero{display:flex;flex-direction:column;justify-content:flex-start;min-height:100%;height:auto;gap:18px;color:var(--soft);font-size:15px;line-height:1.7;max-width:46ch}
.fsui .hero h3{margin:0;font-weight:200;font-size:30px;color:var(--fg);letter-spacing:.04em}
.fsui .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px}
.fsui .card{text-align:left;padding:16px 18px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(255,255,255,.04);transition:background .15s,border-color .15s,transform .2s var(--ease);display:flex;flex-direction:column;gap:6px}
.fsui .card:hover{background:rgba(255,255,255,.09);transform:translateY(-2px)}
.fsui .card[aria-pressed=true]{border-color:var(--cy);background:rgba(127,227,255,.12);box-shadow:0 0 0 1px rgba(127,227,255,.3) inset}
.fsui .card h4{margin:0;font-weight:500;font-size:17px;letter-spacing:.03em}
.fsui .card p{margin:0;color:var(--soft);font-size:13px}
.fsui .card dl{display:grid;grid-template-columns:1fr auto;gap:2px 12px;margin:6px 0 0;font-size:13px}
.fsui .card dt{color:var(--dim)} .fsui .card dd{margin:0;text-align:right}
.fsui .card svg{width:100%;height:auto;aspect-ratio:200/112;fill:none;stroke:var(--cy);stroke-width:1.2;vector-effect:non-scaling-stroke;opacity:.9}
.fsui .card{height:100%;display:flex;flex-direction:column;gap:4px;padding:0;border-radius:var(--r2);border:1px solid var(--line);background:rgba(255,255,255,.04)}
.fsui .card .pick{flex:1;display:flex;flex-direction:column;gap:6px;text-align:left;padding:16px 18px 6px;border:0;background:transparent;border-radius:var(--r2);color:inherit}
.fsui .card .pick:hover{background:rgba(255,255,255,.06)}
.fsui .card .pick[aria-pressed=true]{background:rgba(127,227,255,.12)}
.fsui .card details.more{padding:0 18px 14px}
.fsui .card .keyvals{display:grid;grid-template-columns:1fr auto;gap:2px 12px;margin:4px 0 0;font-size:13px}
.fsui .card details.more{margin-top:6px;font-size:13px;color:var(--soft)}
.fsui .card details.more summary{cursor:pointer;color:var(--cy)}
.fsui .card details.more dl{display:grid;grid-template-columns:1fr auto;gap:2px 12px;margin:6px 0 0}
.fsui .badge{display:inline-block;padding:1px 8px;border-radius:var(--pill);border:1px solid rgba(127,227,255,.5);color:var(--cy);font-size:11px;letter-spacing:.08em;text-transform:uppercase;width:max-content}
.fsui .sect{margin:20px 0 8px;color:var(--dim);font-size:12px;letter-spacing:.18em;text-transform:uppercase}
.fsui .row{display:grid;grid-template-columns:minmax(120px,200px) 1fr auto;gap:16px;align-items:center;padding:8px 0}
.fsui .row .lbl small{display:block;color:var(--dim);font-size:12px}
.fsui .row .val{min-width:6.5em;text-align:right;color:var(--cy)}
.fsui .track{position:relative;display:block;height:28px}
.fsui .toggle{grid-template-columns:1fr auto;cursor:pointer}
.fsui .toggle input{position:absolute;opacity:0}
.fsui .toggle .sw{width:42px;height:24px;border-radius:var(--r2);background:rgba(255,255,255,.16);position:relative;transition:background .2s}
.fsui .toggle .sw::after{content:"";position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .2s var(--ease)}
.fsui .toggle input:checked+.sw{background:var(--cy2)} .fsui .toggle input:checked+.sw::after{transform:translateX(18px)}
.fsui .toggle input:focus-visible+.sw{outline:2px solid var(--cy);outline-offset:2px}
.fsui input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:28px;background:transparent;margin:0;position:relative;z-index:1}
.fsui input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:var(--pill);background:linear-gradient(90deg,var(--cy) var(--p,0%),rgba(255,255,255,.18) var(--p,0%))}
.fsui input[type=range]::-moz-range-track{height:4px;border-radius:var(--pill);background:rgba(255,255,255,.18)}
.fsui input[type=range]::-moz-range-progress{height:4px;border-radius:var(--pill);background:var(--cy)}
.fsui input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;margin-top:-6px;box-shadow:0 1px 6px rgba(0,0,0,.5)}
.fsui input[type=range]::-moz-range-thumb{width:16px;height:16px;border-radius:50%;background:#fff;border:0}
.fsui .seg{display:inline-flex;border:1px solid var(--line);border-radius:var(--r1);overflow:hidden;flex-wrap:wrap}
.fsui .seg-btn{padding:8px 16px;border:0;background:transparent;font-size:13px;transition:background .15s}
.fsui .seg-btn+.seg-btn{border-left:1px solid var(--line)}
.fsui .seg-btn:hover{background:rgba(255,255,255,.08)}
.fsui .seg-btn[aria-checked=true]{background:rgba(127,227,255,.22);color:#fff}
.fsui .tl{position:absolute;left:0;right:0;top:0;bottom:0;pointer-events:none;font-size:12px;color:var(--soft)}
.fsui .tl span{position:absolute;top:19px;transform:translateX(-50%);white-space:nowrap}
.fsui .tl i{position:absolute;top:2px;width:2px;height:8px;border-radius:var(--pill);background:var(--am)}
.fsui .list{display:flex;flex-direction:column;gap:2px;max-height:46vh;overflow:auto;padding-right:6px}
.fsui .li{display:grid;grid-template-columns:4.2em 1fr auto;gap:10px;padding:8px 12px;border-radius:var(--r1);border:1px solid transparent;background:transparent;text-align:left}
.fsui .li:hover{background:rgba(255,255,255,.07)}
.fsui .li[aria-pressed=true]{background:rgba(127,227,255,.14);border-color:rgba(127,227,255,.4)}
.fsui .li b{color:var(--cy);font-weight:500} .fsui .li small{color:var(--dim)}
.fsui .split{display:grid;grid-template-columns:minmax(260px,1fr) minmax(260px,1fr);gap:28px}
.fsui .chips{display:flex;flex-wrap:wrap;gap:8px}
.fsui table{width:100%;border-collapse:collapse;font-size:14px}
.fsui td,.fsui th{padding:6px 10px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left;vertical-align:top}
.fsui kbd{display:inline-block;padding:1px 7px;margin:1px 2px;border-radius:var(--r1);border:1px solid var(--line);background:rgba(255,255,255,.08);font:12px ui-monospace,Consolas,monospace}
.fsui .cols{columns:2 340px;column-gap:32px}
/* --- crash */
.fsui .crash{position:absolute;inset:0;display:none;pointer-events:none}
.fsui .crash .bar{position:absolute;left:0;right:0;height:0;background:#000;transition:height 1.2s var(--ease)}
.fsui .crash .bar.t{top:0}.fsui .crash .bar.b{bottom:0}
.fsui .crash.show .bar{height:13vh}
.fsui .crash .panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;opacity:0;transition:opacity 1.2s ease .5s;pointer-events:auto}
.fsui .crash.show .panel{opacity:1}
.fsui .crash h2{margin:0 0 6px;font-weight:300;font-size:clamp(40px,7vw,84px);letter-spacing:.3em;padding-left:.3em;text-transform:uppercase;text-shadow:0 2px 20px rgba(0,0,0,.7)}
.fsui .crash::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(0,0,0,.55),rgba(0,0,0,.25));display:none}
.fsui .crash.show::before{display:block}
.fsui .crash .cause{margin:0 0 14px;color:var(--rdtxt);font-size:16px;text-shadow:0 1px 10px #000}
.fsui:has(.crash.show) .map,.fsui:has(.crash.show) .hud{display:none!important}
.fsui .crash .stats{display:grid;grid-template-columns:repeat(3,160px);justify-content:center;gap:16px;margin:20px 0 28px;text-shadow:0 1px 10px #000}
.fsui .crash .stats div{display:flex;flex-direction:column;gap:2px}
.fsui .crash .stats b{font-weight:300;font-size:28px}
.fsui .crash .stats span{color:var(--soft);font-size:12px;letter-spacing:.14em;text-transform:uppercase}
.fsui .crash .btns{display:flex;gap:12px;justify-content:center;flex-wrap:wrap}
.fsui .photobar{position:absolute;right:16px;bottom:16px;width:min(340px,92vw);padding:10px 14px;border-radius:var(--r2);background:var(--glass2);border:1px solid var(--line);backdrop-filter:blur(12px);display:none;pointer-events:auto;transition:opacity .4s;max-height:calc(100vh - 56px);overflow:auto}
.fsui .photobar.idle{opacity:0}
.fsui .photobar.uihide{display:none!important}
.fsui .photobar.collapsed .pbody{display:none}
.fsui .photobar .phead{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px}
.fsui .photobar .pbtns{display:flex;gap:6px;flex:none}
@media (max-width:1100px){.fsui .shell{grid-template-columns:220px 1fr}.fsui .split{grid-template-columns:1fr}}
/* --- review fixes (UI/UX round) */
.fsui .photobar .row.slider{grid-template-columns:1fr auto;grid-template-areas:"lbl val" "track track";row-gap:2px;padding:6px 0}
.fsui .photobar .row.slider .lbl{grid-area:lbl}
.fsui .photobar .row.slider .val{grid-area:val;min-width:0}
.fsui .photobar .row.slider .track{grid-area:track;min-width:240px}
.fsui .btn{white-space:nowrap;flex:none;min-height:36px}
.fsui .chip{min-height:36px;display:inline-flex;align-items:center}
.fsui .seg{flex-wrap:nowrap;overflow-x:auto;max-width:100%}
.fsui .seg-btn{white-space:nowrap}
.fsui .btn.big{padding-left:calc(54px + .08em)}
.fsui kbd{white-space:nowrap}
.fsui:has(.menu.open) .map,.fsui:has(.menu.open) .toasts,.fsui:has(.menu.open) .prompt,.fsui:has(.menu.open) .pausechip{display:none!important}
.fsui .placing{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,8,14,.92);pointer-events:auto;z-index:6}
.fsui .placing .pbox{text-align:center;max-width:min(520px,90vw);padding:28px}
.fsui .placing h2{margin:0 0 8px;font-weight:300;font-size:26px;letter-spacing:.04em}
.fsui .placing p{margin:0 0 18px;color:var(--soft)}
.fsui .placing i{display:block;height:4px;border-radius:var(--pill);background:rgba(255,255,255,.12);overflow:hidden}
.fsui .placing i b{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--cy2),var(--cy));transition:width .3s linear}
.fsui .placing .btns{display:none;justify-content:center;gap:10px;margin-top:20px;flex-wrap:wrap}
.fsui .placing.stalled h2{color:var(--rdtxt)}
.fsui .menubtn{position:absolute;left:12px;top:12px;width:44px;height:44px;border-radius:var(--r2);border:1px solid var(--line);background:var(--glass2);font-size:20px;pointer-events:auto;display:none;align-items:center;justify-content:center;backdrop-filter:blur(8px)}
.fsui:has(.menu.open) .menubtn{display:none!important}
.fsui .fps{left:64px;top:18px}
.fsui table.bind{table-layout:fixed;columns:auto}
.fsui .touchnote{color:var(--am);margin:12px 0 0}
.fsui .thirds{position:absolute;inset:0;display:none;pointer-events:none}
.fsui .thirds.on{display:block}
.fsui .thirds i{position:absolute;background:rgba(255,255,255,.35)}
.fsui .thirds i:nth-child(1){left:33.33%;top:0;bottom:0;width:1px}
.fsui .thirds i:nth-child(2){left:66.66%;top:0;bottom:0;width:1px}
.fsui .thirds i:nth-child(3){top:33.33%;left:0;right:0;height:1px}
.fsui .thirds i:nth-child(4){top:66.66%;left:0;right:0;height:1px}
.fsui .yokechip{position:absolute;left:50%;top:14px;transform:translateX(-50%);display:none;align-items:center;gap:10px;padding:6px 16px;border-radius:var(--pill);background:var(--glass2);border:1px solid var(--am);color:var(--am);font-size:13px;letter-spacing:.12em;pointer-events:none}
.fsui .yokechip i{width:12px;height:12px;position:relative}
.fsui .yokechip i::before,.fsui .yokechip i::after{content:"";position:absolute;background:var(--am)}
.fsui .yokechip i::before{left:5px;top:0;width:2px;height:12px}
.fsui .yokechip i::after{top:5px;left:0;height:2px;width:12px}
.fsui .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
/* --- hud/touch --- */
/* Status stack below the heading tape and the warnings (--hud-stack-top is set by the HUD layout, hudLayout.ts):
   mouse-yoke chip, loading chip and - in the cockpit view - the toasts. Nothing here covers heading or warning. */
.fsui .hudstack{position:absolute;left:50%;top:var(--hud-stack-top,96px);transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;width:max-content;max-width:calc(100% - 24px);pointer-events:none}
.fsui .hudstack>.loading,.fsui .hudstack>.yokechip,.fsui .hudstack>.toasts{position:static;transform:none}
.fsui .hudstack>.loading{min-width:0;width:var(--chip-w,220px);max-width:min(220px,100%)}
/* portrait phones: loading chip on the left below the menu button, clear of the tapes (hudLayout.ts loadChip) */
.fsui .loading.side{left:var(--chip-x,12px);top:var(--chip-y,76px);width:var(--chip-w,180px);min-width:0;max-width:180px;transform:none;box-sizing:border-box}
.fsui.photo .loading.side,.fsui.maplarge .loading.side{display:none!important}
.fsui .hudstack>.yokechip{white-space:nowrap}
.fsui.photo .hudstack>.yokechip,.fsui.photo .hudstack>.loading,.fsui.maplarge .hudstack>.yokechip,.fsui.maplarge .hudstack>.loading{display:none!important}
/* Toast stack bottom centre, 24 px above the edge, between the lower panels or above whatever is in the way (touch
   bar, attitude ball); the tip above it. Places and widths come from the HUD layout (index.ts applyHudStatus):
   never above the screen centre - where the bottom has no room (.ovtop) both join the status stack instead. */
.fsui .prompt{bottom:var(--prompt-b,7%);width:max-content;max-width:var(--prompt-w,calc(100% - 24px));box-sizing:border-box;text-align:center}
.fsui .toasts{bottom:var(--toast-b,24px);width:max-content;max-width:var(--toast-w,calc(100% - 24px))}
.fsui .toast{white-space:nowrap;max-width:100%;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;text-align:center}
.fsui .hudstack>.prompt{position:static;transform:none}
.fsui .hudstack>.prompt,.fsui .hudstack>.toasts{max-width:var(--toast-w,100%)}
/* column narrower than 200 px (tiny phones): wrap instead of cutting the text off */
.fsui.ovnarrow .toast{white-space:normal;font-size:12px;padding:6px 12px;border-radius:var(--r2)}
.fsui.ovnarrow .prompt{font-size:12px;padding:4px 8px}
/* Source credit (swisstopo, mandatory): bottom centre in menu and map, a small pill in the free bottom-right corner
   in flight - HUD panels and touch controls always leave the bottom 20 px free (hudLayout.ts, touch.ts). */
#attribution.inflight{left:auto;right:max(8px,env(safe-area-inset-right));bottom:max(2px,env(safe-area-inset-bottom));transform:none;max-width:60vw;line-height:14px;padding:1px 7px;white-space:nowrap}
/* Touch mode (.fsui.touch, coarse primary pointer; src/ui/touch.ts positions the controls with touchLayout()):
   stick bottom left, throttle lever bottom right, labelled buttons between or above them. One finger per control. */
html.fs-touch,html.fs-touch body,html.fs-touch #gl{touch-action:none;overscroll-behavior:none}
.fsui .touch{position:absolute;inset:0;display:none;pointer-events:none;z-index:5;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.fsui .tstick,.fsui .tlever,.fsui .tbtn{position:absolute;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent}
.fsui .tstick{border-radius:50%;background:var(--glass);box-shadow:inset 0 0 0 2px var(--line)}
.fsui .tstick::before{content:"";position:absolute;inset:24%;border-radius:50%;border:1px dashed rgba(255,255,255,.2);pointer-events:none}
.fsui .tknob{position:absolute;left:50%;top:50%;width:var(--tk,56px);height:var(--tk,56px);margin:calc(var(--tk,56px)/-2) 0 0 calc(var(--tk,56px)/-2);border-radius:50%;background:var(--glass2);border:2px solid var(--cy);pointer-events:none}
.fsui .tlever{border-radius:var(--pill);background:var(--glass);box-shadow:inset 0 0 0 2px var(--line);overflow:hidden}
.fsui .tlmark{position:absolute;left:0;right:0;bottom:0;height:calc(var(--tlk,52px)/2 + var(--tv,0)*(100% - var(--tlk,52px)));background:linear-gradient(0deg,rgba(127,227,255,.3),rgba(127,227,255,.08));pointer-events:none}
.fsui .tlknob{position:absolute;left:50%;bottom:0;width:var(--tlk,52px);height:var(--tlk,52px);margin:0 0 0 calc(var(--tlk,52px)/-2);border-radius:50%;background:var(--glass2);border:2px solid var(--cy);pointer-events:none}
.fsui .tstick.on,.fsui .tlever.on{box-shadow:inset 0 0 0 2px var(--cy)}
.fsui .tbtn{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px;border-radius:var(--r2);border:1px solid var(--line);background:var(--glass2);color:var(--fg);font-size:11px;line-height:1.15;letter-spacing:0;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.fsui .tbtn .tico,.fsui .tbtn svg{display:block;width:20px;height:20px}
.fsui .tbtn .tlbl{white-space:nowrap}
.fsui .touch.compact .tbtn{font-size:10px}
.fsui .tbtn.on,.fsui .tbtn:active{background:rgba(127,227,255,.24);border-color:var(--cy)}
.fsui.touch .menubtn{left:max(12px,env(safe-area-inset-left));top:max(12px,env(safe-area-inset-top))}
/* --- ui scale --- */
/* --ui is the surface factor (setting «Oberflaechengroesse»; «Auto» follows the window, uiScale.ts). The root font
   size follows it, and builtCss() ties every px measure of this stylesheet to it. */
.fsui{--ui:1;font-size:calc(14px*var(--ui))}
/* switches: hit area at least 36 px high also with a mouse; slider thumbs 20 px on every device */
.fsui .toggle{min-height:36px}
.fsui .toggle .sw{flex:none}
.fsui .toggle .sw::before{content:"";position:absolute;left:-6px;right:-6px;top:-6px;bottom:-6px}
.fsui input[type=range]::-webkit-slider-thumb{width:20px;height:20px;margin-top:-8px}
.fsui input[type=range]::-moz-range-thumb{width:20px;height:20px}
.fsui .row.uiauto{padding-bottom:0}
/* --- large map --- */
/* Modal dialog with an even rim on all four sides (24 px, less on small screens); HUD and toasts are hidden meanwhile.
   Search, hits, zoom buttons, legend and the start popover exist only here: the small map shows none of them. */
.fsui.maplarge .hud,.fsui.maplarge .toasts,.fsui.maplarge .prompt,.fsui.maplarge .pausechip{display:none!important}
.fsui .map{isolation:isolate}
.fsui .map.large{--mi:clamp(8px,3.2vmin,24px);inset:max(var(--mi),env(safe-area-inset-top)) max(var(--mi),env(safe-area-inset-right)) max(var(--mi),env(safe-area-inset-bottom)) max(var(--mi),env(safe-area-inset-left));width:auto;height:auto;border-radius:var(--r3);box-shadow:0 0 0 100vmax rgba(2,6,12,.6),0 12px 40px rgba(0,0,0,.5)}
.fsui .map canvas{touch-action:none}
.fsui .map:focus-visible{outline:none}
/* the large map is modal: touch sticks/buttons must not sit on top of it */
.fsui .map.large~.touch{display:none!important}
.fsui .map .bar{left:12px;top:12px;right:12px;gap:8px;align-items:flex-start;flex-wrap:wrap;z-index:6}
.fsui .map .bar>.mgap{flex:1 1 0;pointer-events:none}
.fsui .map .mbtn{min-height:44px;padding:0 16px;font-size:13px;white-space:nowrap;background:rgba(14,24,36,.92)}
.fsui .msearchw{position:relative;flex:1 1 260px;max-width:400px;min-width:0}
.fsui .msearch{display:block;width:100%;height:44px;padding:0 14px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(14,24,36,.92);color:var(--fg);font:inherit;font-size:14px}
.fsui .msearch::placeholder{color:var(--dim)}
.fsui .msearch:focus-visible{outline:2px solid var(--cy);outline-offset:1px;border-radius:var(--r2)}
.fsui .mres{position:absolute;left:0;right:0;top:calc(100% + 6px);display:flex;flex-direction:column;gap:2px;padding:6px;max-height:min(420px,60vh);overflow:auto;border-radius:var(--r2);border:1px solid var(--line);background:rgba(14,24,36,.96);box-shadow:0 12px 30px rgba(0,0,0,.45)}
.fsui .mres:empty,.fsui .mres-empty:empty{display:none}
.fsui .mres-i{display:grid;grid-template-columns:18px minmax(0,1fr) auto;align-items:center;gap:10px;min-height:44px;padding:4px 10px;border-radius:var(--r1);cursor:pointer}
.fsui .mres-i .mres-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsui .mres-i small{color:var(--dim);font-size:12px;white-space:nowrap}
.fsui .mres-i[aria-selected=true]{background:rgba(127,227,255,.16);box-shadow:0 0 0 1px rgba(127,227,255,.45) inset}
.fsui .mres-empty{position:absolute;left:0;right:0;top:calc(100% + 6px);padding:12px 14px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(14,24,36,.96);color:var(--soft)}
.fsui .mico{flex:none;display:block}
.fsui .mzoom{position:absolute;right:14px;top:50%;transform:translateY(-50%);display:none;flex-direction:column;gap:8px;z-index:3}
.fsui .mzbtn{width:44px;height:44px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(14,24,36,.92);color:var(--fg);font-size:22px;line-height:1;display:flex;align-items:center;justify-content:center}
.fsui .mzbtn:hover{border-color:var(--cy)}
.fsui .mlegend{position:absolute;right:14px;bottom:40px;display:none;flex-direction:column;align-items:stretch;border-radius:var(--r2);border:1px solid var(--line);background:rgba(14,24,36,.86);color:var(--soft);font-size:12px;z-index:3;max-width:min(300px,60%);pointer-events:none;overflow:hidden}
.fsui .mlgbtn{pointer-events:auto;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:0 12px;border:0;background:transparent;color:var(--fg);font:600 12px/1 inherit;font-family:inherit;letter-spacing:.04em;cursor:pointer;text-align:left}
.fsui .mlgbtn:hover{background:rgba(127,227,255,.08)}
.fsui .mlgbtn:focus-visible{outline:2px solid var(--cy);outline-offset:-2px;border-radius:var(--r2)}
.fsui .mlgarrow{width:7px;height:7px;border-right:2px solid var(--soft);border-bottom:2px solid var(--soft);transform:translateY(-2px) rotate(45deg);transition:transform .15s}
.fsui .mlegend.shut .mlgarrow{transform:translateY(2px) rotate(225deg)}
.fsui .mlgbody{display:flex;flex-direction:column;gap:4px;padding:2px 12px 10px}
.fsui .mlgbody[hidden]{display:none}
.fsui .mlg{display:flex;align-items:center;gap:8px;color:var(--fg)}
.fsui .mhint{margin-top:4px;padding-top:6px;border-top:1px solid var(--line);color:var(--dim);line-height:1.5}
.fsui .map.large .mzoom,.fsui .map.large .mlegend{display:flex}
.fsui .mpop{position:absolute;left:12px;top:68px;width:min(360px,calc(100% - 24px));max-height:calc(100% - 124px);overflow:auto;padding:14px 16px 16px;border-radius:var(--r3);background:rgba(14,24,36,.96);border:1px solid var(--line);box-shadow:0 16px 40px rgba(0,0,0,.5);z-index:5}
.fsui .mpop[hidden],.fsui .map.small .mpop,.fsui .map.small .confirm{display:none!important}
.fsui .mpophead{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:4px}
.fsui .mpoptitle{display:flex;flex-direction:column;gap:2px;min-width:0}
.fsui .mpoptitle b{font-size:16px;font-weight:600;overflow-wrap:anywhere}
.fsui .mpoptitle small{color:var(--soft);font-size:13px}
.fsui .mclose{flex:none;width:44px;height:44px;margin:-6px -8px 0 0;border-radius:var(--r2);border:1px solid transparent;background:transparent;font-size:16px;color:var(--soft)}
.fsui .mclose:hover{border-color:var(--line);color:var(--fg)}
.fsui .msect{margin:14px 0 8px;color:var(--dim);font-size:12px;letter-spacing:.16em;text-transform:uppercase}
.fsui .mchips{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}
.fsui .mchip{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:1px;min-height:44px;padding:5px 12px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(255,255,255,.05);text-align:left}
.fsui .mchip b{font-size:15px;font-weight:600}
.fsui .mchip small{color:var(--dim);font-size:11px;white-space:nowrap}
.fsui .mchip:hover{border-color:rgba(255,255,255,.35)}
.fsui .mchip[aria-pressed=true]{border-color:var(--cy);background:rgba(127,227,255,.16)}
.fsui .mpopbtns{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px}
.fsui .mpopbtns .btn{min-height:44px;padding:8px 12px}
.fsui .mpopbtns .btn:disabled{opacity:.4;cursor:not-allowed}
.fsui .mnote{margin:12px 0 0;color:var(--am);font-size:13px;line-height:1.45}
.fsui .map .confirm{z-index:8}
@media (max-width:720px){
  .fsui .msearchw{order:3;flex-basis:100%;max-width:none}
  .fsui .mpop{left:8px;right:8px;top:auto;bottom:8px;width:auto;max-height:60%}
  .fsui .mhint{display:none}
}
@media (max-height:520px){.fsui .mhint{display:none}}
/* layout fixes: mobile 375 px, short screens, small map, radius tokens (r1 8, r2 12, r3 20, pill) */
.fsui{--r1:8px;--r2:12px;--r3:20px;--pill:999px}
.fsui .map.small .mlegend,.fsui .map.small .mzoom,.fsui .map.small .mres,.fsui .map.small .msearch{display:none!important}
@media (max-width:720px){
  .fsui .shell{grid-template-columns:minmax(0,1fr)}
  .fsui .side,.fsui .main{min-width:0}
  .fsui .cta{min-height:0}
  .fsui .cta .btn{flex:1 1 140px;min-width:0;height:48px}
  .fsui .btn.big{padding:12px 16px;font-size:17px}
  .fsui .nav button small{display:none}
}
@media (max-height:800px){
  .fsui .nav button{min-height:44px}
  .fsui .side{overflow-y:auto;scrollbar-width:thin}
}
/* --- bindings editor --- */
/* One row per action in a fixed grid (Aktion | Taste 1 | Taste 2 | Gamepad | Standard). Cells keep their size while a
   key is captured, so nothing jumps. Click targets are at least 36 px high (44 px on touch). */
.fsui .padchip{display:inline-flex;align-items:center;gap:8px;max-width:100%;min-height:32px;margin:0 0 14px;padding:5px 14px;border-radius:var(--pill);border:1px solid var(--line);background:var(--glass2);color:var(--soft);font-size:13px}
.fsui .padchip i{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dim)}
.fsui .padchip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsui .padchip.on{color:var(--fg);border-color:rgba(95,240,160,.5)}
.fsui .padchip.on i{background:var(--gn);box-shadow:0 0 0 3px rgba(95,240,160,.2)}
.fsui .bedit{position:relative;container:bedit/inline-size}
.fsui .bedit [hidden]{display:none!important}
.fsui .bhead{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.fsui .bsearch{flex:1 1 240px;min-width:0;height:40px;padding:0 14px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(255,255,255,.06);color:var(--fg);font:inherit}
.fsui .bsearch::placeholder{color:var(--dim)}
.fsui .bsearch:focus-visible{outline:2px solid var(--cy);outline-offset:1px;border-radius:var(--r2)}
.fsui .bcount{flex:none;min-width:9.5em;color:var(--dim);font-size:13px;text-align:right}
.fsui .bhead .chip{flex:none;padding:0 16px;font-size:13px}
.fsui .bhead .chip:disabled{opacity:.4;cursor:default;border-color:var(--line)}
.fsui .bhelp{margin:10px 0 0;color:var(--dim);font-size:13px}
.fsui .bmsg{min-height:1.4em;margin:6px 0 2px;color:var(--cy);font-size:13px}
.fsui .bempty{margin:8px 0 0;padding:28px 12px;border:1px dashed var(--line);border-radius:var(--r2);color:var(--soft);text-align:center}
.fsui table.bind{table-layout:fixed;width:100%;border-collapse:collapse;columns:auto;font-size:14px}
.fsui table.bind .c-key{width:21%}
.fsui table.bind .c-pad{width:17%}
.fsui table.bind .c-act{width:72px}
.fsui table.bind th,.fsui table.bind td{height:46px;padding:4px 6px;vertical-align:middle;text-align:left;border-bottom:1px solid rgba(255,255,255,.08)}
.fsui table.bind thead th{height:34px;color:var(--dim);font-size:12px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;border-bottom-color:var(--line)}
.fsui table.bind .bgrp th{height:auto;padding:22px 6px 8px;color:var(--cy);font-size:12px;font-weight:600;letter-spacing:.18em;text-transform:uppercase;border-bottom-color:var(--line)}
.fsui table.bind .bname{font-weight:400;overflow-wrap:normal;word-break:normal;hyphens:auto;-webkit-hyphens:auto;line-height:1.25}
.fsui table.bind tr.brow:hover>*{background:rgba(255,255,255,.03)}
.fsui .bkey{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;height:36px;padding:0 8px;border-radius:var(--r1);border:1px solid var(--line);background:rgba(255,255,255,.07);font:500 13px/1 ui-monospace,Consolas,monospace;white-space:nowrap;overflow:hidden}
.fsui .bkey>span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.fsui .bkey:hover{border-color:var(--cy);background:rgba(255,255,255,.12)}
.fsui .bkey.none{color:var(--dim);border-style:dashed;background:transparent}
.fsui .bkey.cap{border-color:var(--am);border-style:solid;color:var(--am);background:rgba(255,194,71,.12);font-family:inherit;font-size:12px}
.fsui .bkey .bmore{flex:none;padding:1px 5px;border-radius:var(--pill);background:rgba(255,255,255,.14);color:var(--soft);font-size:11px}
.fsui .bpad{line-height:1.9}
.fsui .bpad kbd{margin:0;white-space:nowrap}
.fsui .bsep{color:var(--dim)}
.fsui .bnone{color:var(--dim)}
.fsui .bstd{width:100%;height:36px;padding:0 2px;border-radius:var(--pill);border:1px solid var(--line);background:transparent;color:var(--soft);font-size:12px;white-space:nowrap}
.fsui .bstd:hover:not(:disabled){border-color:var(--cy);color:var(--fg)}
.fsui .bstd:disabled{opacity:.35;cursor:default}
.fsui .bdlg{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,12,.62);pointer-events:auto}
.fsui .bdlg-box{width:min(500px,100%);max-height:100%;overflow:auto;padding:22px 24px;border-radius:var(--r3);border:1px solid var(--line);background:rgba(14,24,36,.97);box-shadow:0 20px 60px rgba(0,0,0,.55)}
.fsui .bdlg-box h3{margin:0 0 12px;font-size:18px;font-weight:500;letter-spacing:.02em}
.fsui .bdlg-box p{margin:0 0 8px;color:var(--soft);line-height:1.5}
.fsui .bdlg-box p:first-child{color:var(--fg);font-size:15px}
.fsui .bdlg-btns{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:18px}
.fsui .bdlg-btns .btn{min-height:40px}
.fsui .bdlg-btns .btn:disabled{opacity:.4;cursor:not-allowed}
/* The editor measures its own width (the panel is much narrower than the viewport, e.g. 424 px at 800 x 600):
   below 700 px the Gamepad column moves under the key cells so the action column keeps at least 180 px;
   below 400 px the action name gets its own line. The conditions are written in rem (700 px, 400 px) on purpose:
   scaleCss() would turn px into calc(... var(--ui)), which a container condition cannot evaluate. */
@container bedit (max-width:43.75rem){
  .fsui table.bind,.fsui table.bind thead,.fsui table.bind tbody,.fsui table.bind tr.bgrp,.fsui table.bind tr.bgrp th{display:block}
  .fsui table.bind colgroup{display:none}
  .fsui table.bind thead tr,.fsui table.bind tr.brow{display:grid;grid-template-columns:minmax(180px,1.3fr) minmax(0,1fr) minmax(0,1fr) 72px;column-gap:6px;align-items:center}
  .fsui table.bind thead tr{border-bottom:1px solid var(--line)}
  .fsui table.bind thead th{display:flex;align-items:center;height:34px;padding:0 6px;border:0}
  .fsui table.bind thead th:nth-child(4){display:none}
  .fsui table.bind tr.brow{row-gap:4px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.08)}
  .fsui table.bind tr.brow>*{display:block;height:auto;padding:0;border:0}
  .fsui table.bind .bname{grid-column:1;grid-row:1;padding:0 6px}
  .fsui table.bind .bact{grid-column:4;grid-row:1}
  .fsui table.bind .bpad{grid-column:2/-1;grid-row:2;font-size:13px}
  .fsui table.bind .bpad.none{display:none}
  .fsui table.bind .bpad::before{content:"Gamepad: ";color:var(--dim)}
  .fsui .bkey{padding:0 4px;font-size:12px}
}
@container bedit (max-width:25rem){
  .fsui table.bind thead{display:none}
  .fsui table.bind tr.brow{grid-template-columns:minmax(0,1fr) minmax(0,1fr) 72px;row-gap:6px;padding:10px 0}
  .fsui table.bind .bname{grid-column:1/-1;grid-row:1;padding:0}
  .fsui table.bind .bact{grid-column:3;grid-row:2}
  .fsui table.bind .bpad{grid-column:1/-1;grid-row:3}
}
@media (max-width:720px){
  .fsui .bcount{min-width:0;text-align:left}
  .fsui .bkey,.fsui .bstd{height:44px}
  .fsui .bdlg-btns .btn{flex:1 1 auto;min-height:44px}
}
@media (pointer:coarse){.fsui .bkey,.fsui .bstd{height:44px}.fsui table.bind th,.fsui table.bind td{height:54px}.fsui table.bind thead th{height:34px}}
.fsui .onboard{padding:14px 16px;border-radius:var(--r2);border:1px solid rgba(127,227,255,.35);background:rgba(127,227,255,.08);display:flex;flex-direction:column;gap:8px;color:var(--fg)}
.fsui .onboard h4{margin:0;font-weight:500;font-size:16px}
.fsui .onboard ol{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;font-size:14px}
.fsui .onboard .btn{align-self:flex-start}
.fsui .hsil{max-width:320px}
.fsui .hsil svg{width:100%;height:auto;fill:none;stroke:var(--cy);stroke-width:1.2;vector-effect:non-scaling-stroke}
.fsui kbd{white-space:nowrap}
@media (max-width:720px){
  .fsui .shell{grid-template-columns:1fr;grid-template-rows:auto auto minmax(0,1fr);padding:12px 12px 0;gap:10px}
  .fsui .side{min-height:0}
  .fsui .brand{margin-bottom:8px}
  .fsui .brand h1{font-size:26px}
  .fsui .cta{flex-direction:row;flex-wrap:wrap;margin-bottom:8px}
  .fsui .cta .btn{flex:1 1 auto;min-height:44px}
  .fsui .nav{flex-direction:row;overflow-x:auto;gap:6px;margin-top:0;padding-bottom:4px;scrollbar-width:none}
  .fsui .nav button{min-height:48px;white-space:nowrap;flex:none;flex-direction:column;align-items:flex-start;gap:0;padding:6px 12px}
  .fsui .nav button small{max-width:none}
  .fsui .main{border-radius:var(--r2);min-height:0}
  .fsui .main .body{padding:8px 14px 16px}
  .fsui .main header{padding:14px 16px 6px}
  .fsui .main footer{position:sticky;bottom:0;background:rgba(8,14,22,.92);padding:10px 14px;flex-wrap:wrap}
  .fsui .split{grid-template-columns:1fr}
  .fsui .photobar{left:8px;right:8px;bottom:8px;width:auto}
}
@media (max-height:480px){
  .fsui .side{overflow:auto}
  .fsui .brand h1{font-size:28px}
  .fsui .brand p{margin-top:4px}
}
@media (pointer:coarse){
  .fsui .btn,.fsui .chip,.fsui .seg-btn,.fsui .nav button{min-height:44px}
  .fsui .seg-btn{min-width:44px}
  .fsui input[type=range]{height:44px}
  .fsui input[type=range]::-webkit-slider-thumb{width:20px;height:20px;margin-top:-8px}
  .fsui .toggle .sw{width:52px;height:30px}
  .fsui .toggle .sw::after{width:24px;height:24px}
  .fsui .toggle input:checked+.sw::after{transform:translateX(22px)}
}
@media (prefers-reduced-motion:reduce){.fsui *{transition:none!important;animation:none!important}}
/* --- pause/home --- */
.fsui .menu{z-index:7}
.fsui .main header h2:focus-visible{outline:none;text-decoration:underline;text-decoration-color:rgba(127,227,255,.7);text-decoration-thickness:1px;text-underline-offset:7px}
.fsui h3.sect{font-weight:400}
.fsui .hero h3.sect{font-weight:400;font-size:12px;color:var(--dim);letter-spacing:.18em}
.fsui .home{display:flex;flex-direction:column;gap:16px;max-width:64ch;color:var(--soft);font-size:15px;line-height:1.6}
.fsui .home>*{flex:none}
.fsui .hcard{padding:16px 18px;border-radius:var(--r2);border:1px solid var(--line);background:rgba(255,255,255,.04);display:flex;flex-direction:column;gap:10px}
.fsui .hcard.now{border-color:rgba(127,227,255,.4);background:rgba(127,227,255,.07)}
.fsui .hcard h3,.fsui .onboard h3{margin:0;font-weight:500;font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:var(--fg)}
.fsui .hcard .btn{align-self:flex-start;white-space:normal;text-align:left}
.fsui .facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:0;font-size:14px;line-height:1.5}
.fsui .facts dt{color:var(--dim)}
.fsui .facts dd{margin:0;color:var(--fg);overflow-wrap:anywhere}
.fsui .home .note{margin:0;color:var(--dim);font-size:13px;line-height:1.5}
.fsui .hsil{max-width:300px}
.fsui .onboard{overflow:visible;max-width:100%}
.fsui .onboard li{line-height:1.9;overflow-wrap:anywhere}
.fsui .mconfirm{position:absolute;inset:0;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,12,.6);z-index:2}
.fsui .mconfirm.open{display:flex}
.fsui .mconfirm .box{width:min(440px,100%);padding:22px 24px;border-radius:var(--r2);background:rgba(14,24,36,.96);border:1px solid var(--line);box-shadow:0 20px 60px rgba(0,0,0,.5)}
.fsui .mconfirm h2{margin:0 0 8px;font-weight:400;font-size:22px;letter-spacing:.03em}
.fsui .mconfirm p{margin:0;color:var(--soft);line-height:1.5}
.fsui .mconfirm .btns{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px}
.fsui .btn.danger{background:rgba(255,77,77,.16);border-color:rgba(255,77,77,.6);color:#fff}
.fsui .btn.danger:hover{background:rgba(255,77,77,.28);border-color:var(--rd)}
.fsui .menu .shell[inert]{opacity:.45}
.fsui .main footer{flex-wrap:nowrap}
.fsui .main footer .fsel{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsui .main footer .keys{flex:none;color:var(--dim);white-space:nowrap}
.fsui .main footer .btn{flex:none}
@media (max-width:900px){.fsui .main footer .keys{display:none}}
.fsui .keyline{line-height:2}
.fsui .cta .btn{min-width:0}
.fsui .cta .btn.big{padding-left:calc(12px + .08em);padding-right:12px;font-size:clamp(17px,1.1vw + 8px,20px);text-align:center}
.fsui .prompt kbd{margin:0 4px 0 0}
.fsui .prompt.urgent{border-color:var(--am);color:var(--am);animation:promptPulse .9s ease-in-out infinite alternate}
@keyframes promptPulse{from{opacity:.65}}
.fsui .placing p{overflow-wrap:anywhere;text-wrap:balance;line-height:1.5}
.fsui .crash .cause{display:inline-block;margin:0 0 14px;padding:5px 16px;border-radius:var(--pill);background:rgba(12,6,6,.74);border:1px solid rgba(255,138,138,.5);color:var(--rdtxt);font-size:16px;font-weight:500;letter-spacing:.03em;text-shadow:0 1px 2px #000}
/* --- aircraft cards --- */
.fsui svg.sil{display:block;width:100%;height:auto;max-height:96px;aspect-ratio:240/96;overflow:visible;opacity:1;fill:none;stroke:none}
.fsui .hsil svg.sil{max-height:120px}
.fsui svg.sil path{fill:rgba(127,227,255,.14);stroke:var(--cy);stroke-width:1.5px;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.fsui svg.sil text{fill:var(--dim);stroke:none;font-size:9px;letter-spacing:.06em}
.fsui .acgrid{grid-template-columns:repeat(auto-fill,minmax(250px,1fr));align-items:stretch}
.fsui .card.ac{position:relative;height:100%;transition:border-color .15s,box-shadow .15s,background .15s}
.fsui .card.ac:hover{transform:none}
.fsui .card.ac.sel{border-color:var(--cy);background:rgba(127,227,255,.1);box-shadow:0 0 0 1px var(--cy) inset,0 6px 24px rgba(0,0,0,.25)}
.fsui .card.ac .pick{width:100%;gap:8px}
.fsui .card.ac .pick[aria-checked=true]{background:transparent}
.fsui .card .chead{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
.fsui .card .ct{display:block;margin:0;font-weight:500;font-size:17px;letter-spacing:.03em;color:var(--fg)}
.fsui .card .cp{display:block;margin:0;color:var(--soft);font-size:13px;font-weight:400}
.fsui .card .selmark{display:none;margin-left:auto;padding:1px 8px;border-radius:var(--pill);background:var(--cy);color:#04202b;font-size:11px;font-weight:600;letter-spacing:.04em;white-space:nowrap}
.fsui .card.ac.sel .selmark{display:inline-block}
.fsui .card .pick .keyvals{margin-top:auto;padding-top:6px;width:100%}
.fsui .card .keyvals .k{color:var(--dim)}
.fsui .card .keyvals .v{text-align:right}
.fsui .card details.more dl{grid-template-columns:minmax(0,1fr) auto}
.fsui .card details.more .legend{grid-column:1/-1;margin:8px 0 0;color:var(--dim);font-size:12px;line-height:1.45}
.fsui .li[aria-selected=true]{background:rgba(127,227,255,.14);border-color:rgba(127,227,255,.4)}
/* --- dock --- */
.fsui .menu.dock .side{max-width:320px}
.fsui .menu.dock .row.slider{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"lbl val" "track track";row-gap:2px}
.fsui .menu.dock .row.slider .lbl{grid-area:lbl}
.fsui .menu.dock .row.slider .val{grid-area:val;min-width:0}
.fsui .menu.dock .row.slider .track{grid-area:track;min-width:0}
.fsui .menu.dock .row.slider:has(.tl){padding-bottom:20px}
.fsui .menu.dock .row:not(.slider):not(.toggle){grid-template-columns:minmax(0,1fr);gap:6px}
.fsui .menu.dock .row:not(.slider):not(.toggle)>span:empty{display:none}
.fsui .chips.quick{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:8px;margin:6px 0 10px}
.fsui .chips.quick .chip{justify-content:center;text-align:center;min-width:0}
.fsui .chip[aria-pressed=true]{background:rgba(127,227,255,.22);border-color:var(--cy);color:#fff;box-shadow:0 0 0 1px rgba(127,227,255,.35) inset}
.fsui .seg{display:inline-grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);max-width:100%;overflow:hidden}
.fsui .seg-btn{padding:8px 12px;text-align:center;overflow:hidden;text-overflow:ellipsis}
.fsui .menu.dock .seg{display:grid}
/* --- photo panel --- */
.fsui .photobar{width:min(400px,calc(100vw - 32px));padding:10px 14px 12px}
.fsui .photobar .pgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 16px}
.fsui .photobar .row.slider{padding:3px 0;row-gap:0;font-size:13px}
.fsui .photobar .row.slider .track{min-width:0}
.fsui .photobar .row.slider .lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--soft)}
@media (pointer:fine){.fsui .photobar .row.slider .track,.fsui .photobar .row.slider input[type=range]{height:24px}}
.fsui .photobar .ptog{margin-top:4px;border-top:1px solid var(--line);padding-top:4px}
.fsui .photobar .row.toggle{padding:4px 0;font-size:13px;min-height:32px}
.fsui .photobar .pact{display:flex;gap:8px;margin-top:8px}
.fsui .photobar .pact .chip{flex:1;justify-content:center}
.fsui .photobar .phelp{margin:8px 0 0;color:var(--dim);font-size:12px;line-height:1.7}
.fsui .photobar .phelp[hidden]{display:none}
.fsui .photobar .phelpbtn{min-width:36px;justify-content:center;font-weight:600}
.fsui .photobar .phelpbtn[aria-expanded=true]{border-color:var(--cy);color:var(--cy)}
.fsui .thirds i{background:rgba(255,255,255,.55);box-shadow:1px 1px 0 rgba(0,0,0,.5)}
/* --- side column fit --- */
/* The brand scales with the column (container units), so it is never cut off; the column never scrolls sideways and
   only scrolls vertically (thin bar) when the window really is too low. Short windows get tighter rows (mouse only). */
.fsui .side{min-width:0;padding:3px;margin:-3px;overflow-x:hidden;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent;container-type:inline-size}
.fsui .brand h1{font-size:clamp(22px,16cqw,64px);white-space:nowrap}
.fsui .brand p{font-size:clamp(10px,5.2cqw,12px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-height:740px) and (pointer:fine){
  .fsui .brand{margin-bottom:16px}
  .fsui .cta{gap:8px}
  .fsui .nav button{min-height:38px;padding:8px 16px}
}
@media (max-height:640px) and (pointer:fine){
  .fsui .brand{margin-bottom:12px}
  .fsui .brand h1{font-size:clamp(20px,13cqw,30px)}
  .fsui .brand p{margin-top:6px}
  .fsui .cta{gap:6px;margin-bottom:14px}
  .fsui .cta .btn{min-height:36px;padding:7px 14px}
  .fsui .cta .btn.big{padding-top:10px;padding-bottom:10px}
  .fsui .nav{gap:2px;margin-top:4px}
  .fsui .nav button{min-height:36px;padding:6px 14px}
}
/* --- round 3: cards, silhouettes, start panel, narrow dock sheet, touch menu --- */
/* only the aircraft cards (button + details inside) have no padding of their own */
.fsui .card{padding:14px 16px}
.fsui .card.ac{padding:0}
.fsui .silfig{display:flex;flex-direction:column;gap:4px;width:100%}
.fsui svg.sil path{fill:rgba(127,227,255,.12)}
.fsui svg.sil .bar path{fill:var(--dim);stroke:none}
.fsui svg.sil text{text-anchor:start}
.fsui .silcap{display:block;text-align:center;color:var(--dim);font-size:12px;font-weight:400;letter-spacing:.02em}
.fsui .hsil .silcap{text-align:left}
.fsui details.onboard summary{cursor:pointer;list-style-position:inside;color:var(--cy)}
.fsui details.onboard summary h3{display:inline}
.fsui details.onboard:not([open]){padding-top:10px;padding-bottom:10px}
.fsui .keytable{max-width:560px;font-size:14px}
.fsui .keytable th{color:var(--dim);font-weight:400;font-size:12px;letter-spacing:.14em;text-transform:uppercase}
.fsui .keytable td:first-child{white-space:nowrap;width:1%;padding-right:20px}
.fsui .photobar:focus-visible{outline:none}
.fsui .placing:focus-visible{outline:none}
/* start panel: the list uses the height of the panel, the detail column follows the real selection */
.fsui .startp{display:flex;flex-direction:column;height:100%;min-height:0}
.fsui .startp>*{flex:none}
.fsui .startsel{margin:12px 0 0;color:var(--soft);font-size:13px}
.fsui .startsel b{color:var(--fg);font-weight:500}
.fsui .startp>.split{flex:1 1 auto;min-height:0}
.fsui .startp>.split>.list{max-height:none;min-height:0;scrollbar-width:thin}
.fsui .startp>.split>.startdet{min-height:0;overflow:auto;scrollbar-width:thin}
.fsui .startname{margin:0 0 6px;font-size:20px;font-weight:300;color:var(--fg)}
@media (max-width:1100px){
  .fsui .startp{height:auto}
  .fsui .startp>.split{flex:none}
  .fsui .startp>.split>.list{max-height:40vh}
  .fsui .startp>.split>.startdet{overflow:visible}
}
/* side column: nothing to scroll means no scrollbar; first compact step already below 800 px effective height */
.fsui .side{scrollbar-gutter:auto}
@media (max-height:800px) and (pointer:fine){
  .fsui .brand{margin-bottom:16px}
  .fsui .cta{gap:8px}
  .fsui .nav button{min-height:38px;padding:8px 16px}
}
/* narrow (<= 720 px effective width): no dock. The panel is a bottom sheet over the full width, the scene stays
   visible above it; the navigation strip fades out to the right and snaps; the attribution pill gets room. */
@media (max-width:720px){
  .fsui .menu.dock .shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .fsui .menu.dock .side{max-width:none}
  .fsui .menu.dock .main{width:auto;min-width:0;max-height:55vh;align-self:end}
  .fsui .side{overflow:visible;padding:0;margin:0}
  .fsui .nav{scroll-snap-type:x proximity;scroll-padding:0 44px 0 0;padding-right:44px;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 44px),transparent)}
  .fsui .nav button{scroll-snap-align:start}
  .fsui .main footer{padding-bottom:28px}
  .fsui .keytable td:first-child{white-space:normal;width:auto}
  .fsui .brand h1{font-size:26px}
  .fsui .main header{flex-wrap:wrap;gap:2px 14px}
  .fsui .main header h2{font-size:22px;white-space:nowrap}
  .fsui .main header span{font-size:13px}
}
`;

let built: { css: string; widths: number[]; heights: number[] } | null = null;
/**
 * The stylesheet as it is injected. CSS above is written in plain px with ordinary max-width/max-height media
 * queries; here every px measure is tied to the surface factor (--ui) and every such media query becomes a class
 * on the root for the EFFECTIVE viewport (see uiScale.ts). `widths`/`heights` are the extra breakpoints for
 * effectiveClasses().
 */
export function builtCss(): { css: string; widths: number[]; heights: number[] } {
  if (!built) { const a = adaptCss(CSS); built = { css: scaleCss(a.css), widths: a.widths, heights: a.heights }; }
  return built;
}

let injected = false;
export function injectStyles() {
  if (injected) return;
  injected = true;
  const el = document.createElement('style');
  el.dataset.fsui = '1';
  el.textContent = builtCss().css;
  document.head.appendChild(el);
}
