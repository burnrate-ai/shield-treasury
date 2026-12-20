// Member app styles. Dark theme, Zcash gold accent, one heavy weight (the page title), mobile first.
export const CSS = String.raw`
:root{--bg:#0d0f13;--bg2:#12151b;--card:#161a21;--card2:#1b2029;--line:#262c37;--line2:#323a47;--tx:#e9ecf1;--dim:#9aa3b2;--mute:#6f7886;
--gold:#f4b728;--gold2:#ffd36b;--goldbg:rgba(244,183,40,.12);--ok:#4cc38a;--okbg:rgba(76,195,138,.13);--bad:#f2766b;--badbg:rgba(242,118,107,.13);--warn:#e8a93b;--warnbg:rgba(232,169,59,.13);
--r:14px;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-x:hidden}
a{color:var(--gold2);text-decoration:none}a:hover{text-decoration:underline}
button,input,select,textarea{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--gold);outline-offset:2px;border-radius:6px}
.mono{font-family:var(--mono);font-size:.92em}
.dim{color:var(--dim)}.small{font-size:13px}.nowrap{white-space:nowrap}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
/* top bar */
.top{position:sticky;top:0;z-index:20;background:rgba(13,15,19,.86);backdrop-filter:blur(12px);border-bottom:1px solid var(--line)}
.top .wrap{display:flex;align-items:center;gap:6px;height:60px}
.brand{display:flex;align-items:center;gap:10px;color:var(--tx);font-weight:500;margin-right:14px;white-space:nowrap}.brand:hover{text-decoration:none}
.brand small{display:block;color:var(--dim);font-size:12px;font-weight:400;line-height:1.2}
.tabs{display:flex;gap:2px;flex:1;min-width:0}
.tab{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:9px;color:var(--dim);font-size:14px;white-space:nowrap}
.tab:hover{color:var(--tx);background:var(--card);text-decoration:none}.tab[aria-current=page]{color:var(--tx);background:var(--card2)}
.tab svg{width:18px;height:18px;flex:none}
.who{display:flex;align-items:center;gap:8px;border:1px solid var(--line);background:var(--card);border-radius:999px;padding:4px 12px 4px 4px;color:var(--tx);font-size:14px;cursor:pointer;white-space:nowrap;max-width:220px}
.who:hover{border-color:var(--line2);text-decoration:none}
.av{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--goldbg);color:var(--gold2);font-size:12px;font-weight:500;flex:none}
.av.lg{width:44px;height:44px;font-size:15px}
.who .nm{overflow:hidden;text-overflow:ellipsis}
.bottom{display:none}
/* snapshot ribbon */
.ribbon{border-bottom:1px solid var(--line);background:var(--bg2);font-size:13px;color:var(--dim)}
.ribbon .wrap{display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap;padding-top:8px;padding-bottom:8px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--gold);display:inline-block;flex:none}
/* page */
main.wrap{padding-top:28px;padding-bottom:60px}
.ph{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:22px}
h1{font-size:28px;line-height:1.2;margin:0;font-weight:650;letter-spacing:-.01em}
.lede{color:var(--dim);margin:6px 0 0;max-width:680px}
h2{font-size:17px;font-weight:500;margin:0 0 4px}
h3{font-size:15px;font-weight:500;margin:0}
.sub{color:var(--dim);font-size:14px;margin:0 0 14px}
section{margin-top:30px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:18px;min-width:0}
.card+.card{margin-top:12px}
.grid{display:grid;gap:12px}.g4{grid-template-columns:repeat(4,minmax(0,1fr))}.g2{grid-template-columns:repeat(2,minmax(0,1fr))}.g3{grid-template-columns:repeat(3,minmax(0,1fr))}
.split{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:16px;align-items:start}
.kpi .v{font-size:22px;font-weight:500;letter-spacing:-.01em;white-space:nowrap}.kpi .v small{font-size:14px;color:var(--dim);font-weight:400}
.kpi .l{color:var(--dim);font-size:13px;margin-top:2px}
.bar{height:6px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:10px}.bar>span{display:block;height:100%;background:var(--gold);border-radius:99px}
.bar.ok>span{background:var(--ok)}
.pill{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;color:var(--dim);white-space:nowrap}
.pill i{width:7px;height:7px;border-radius:50%;background:var(--mute)}
.pill.ok{color:var(--ok);border-color:rgba(76,195,138,.35);background:var(--okbg)}.pill.ok i{background:var(--ok)}
.pill.bad{color:var(--bad);border-color:rgba(242,118,107,.35);background:var(--badbg)}.pill.bad i{background:var(--bad)}
.pill.warn{color:var(--warn);border-color:rgba(232,169,59,.35);background:var(--warnbg)}.pill.warn i{background:var(--warn)}
.pill.gold{color:var(--gold2);border-color:rgba(244,183,40,.35);background:var(--goldbg)}.pill.gold i{background:var(--gold)}
.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.between{justify-content:space-between}
.stack>*+*{margin-top:10px}
.line{padding:12px 0;border-top:1px solid var(--line)}.line:first-child{border-top:0;padding-top:0}.line:last-child{padding-bottom:0}
.lhead{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.lnum{white-space:nowrap;color:var(--dim);font-size:14px}.lnum b{color:var(--tx);font-weight:500}
/* buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;border-radius:10px;padding:8px 16px;border:1px solid var(--line2);background:var(--card2);color:var(--tx);font-size:14px;font-weight:500;cursor:pointer;white-space:nowrap;text-decoration:none!important}
.btn:hover{border-color:#46505f;background:#202632}
.btn.primary{background:var(--gold);border-color:var(--gold);color:#1a1405}.btn.primary:hover{background:var(--gold2)}
.btn.good{background:var(--okbg);border-color:rgba(76,195,138,.45);color:#7fe0b0}
.btn.danger{background:var(--badbg);border-color:rgba(242,118,107,.45);color:#ffaaa2}
.btn.ghost{background:transparent;border-color:transparent;color:var(--dim)}.btn.ghost:hover{color:var(--tx);background:var(--card2)}
.btn[disabled]{opacity:.45;cursor:not-allowed}
.btn svg{width:16px;height:16px}
.btn.block{width:100%}
/* forms */
label.f{display:block;font-size:13px;color:var(--dim);margin:0 0 6px}
.in{width:100%;min-height:42px;background:var(--bg2);border:1px solid var(--line2);border-radius:10px;padding:9px 12px;color:var(--tx)}
.in:focus{border-color:var(--gold);outline:none}
textarea.in{min-height:110px;font-family:var(--mono);font-size:12px}
.field+.field{margin-top:12px}
.hint{font-size:12px;color:var(--mute);margin-top:5px}
.err{color:var(--bad);font-size:13px}
.lines-form .lf{display:grid;grid-template-columns:1fr 1.5fr 1fr 1fr auto;gap:8px;align-items:end;padding:12px 0;border-top:1px solid var(--line)}
.lines-form .lf:first-child{border-top:0}.lines-form .lf .wide{grid-column:1/-1;order:9}
/* lists */
.tl{list-style:none;margin:0;padding:0}
.tl li{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;padding:11px 0;border-top:1px solid var(--line);align-items:start}
.tl li:first-child{border-top:0;padding-top:2px}
.ic{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:var(--card2);color:var(--dim)}
.ic svg{width:15px;height:15px}
.ic.ok{background:var(--okbg);color:var(--ok)}.ic.bad{background:var(--badbg);color:var(--bad)}.ic.gold{background:var(--goldbg);color:var(--gold)}.ic.warn{background:var(--warnbg);color:var(--warn)}
.tl .tt{font-size:14px}.tl .td{font-size:13px;color:var(--dim)}
.tl .tm{font-size:12px;color:var(--mute);text-align:right;white-space:nowrap}
.inv{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px}
.inv .amt{font-size:18px;font-weight:500;text-align:right;white-space:nowrap}
.foot{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--dim);border-top:1px solid var(--line);padding-top:10px;margin-top:10px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;background:var(--card2);border:1px solid var(--line);padding:3px 10px 3px 3px;font-size:13px}
.chip .av{width:22px;height:22px;font-size:10px}
.chip.yes{border-color:rgba(76,195,138,.4)}.chip.no{border-color:rgba(242,118,107,.4)}.chip.wait{color:var(--mute)}
.notice{display:flex;gap:12px;align-items:flex-start;border:1px solid var(--line);background:var(--bg2);border-radius:12px;padding:12px 14px;font-size:14px;color:var(--dim)}
.notice b{color:var(--tx);font-weight:500}
.notice.warn{border-color:rgba(232,169,59,.35);background:var(--warnbg)}
.notice.gold{border-color:rgba(244,183,40,.35);background:var(--goldbg)}
.notice svg{width:18px;height:18px;flex:none;margin-top:2px}
.empty{text-align:center;color:var(--dim);padding:26px 10px;font-size:14px}
.copyline{display:flex;gap:8px;align-items:center;background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:8px 8px 8px 12px;min-width:0}
.copyline code{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono);font-size:12.5px;color:var(--dim)}
.kv{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-top:1px solid var(--line);font-size:14px}.kv:first-child{border-top:0}
.kv span{color:var(--dim)}.kv b{font-weight:500;text-align:right;min-width:0;overflow-wrap:anywhere}
/* sheet */
.scrim{position:fixed;inset:0;background:rgba(5,6,8,.66);z-index:40;display:flex;align-items:center;justify-content:center;padding:20px;animation:f .15s}
.sheet{background:var(--card);border:1px solid var(--line2);border-radius:18px;width:100%;max-width:760px;max-height:calc(100vh - 40px);overflow:auto;padding:22px}
.sheet .sh{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px}
.sheet h2{font-size:19px}
.qrwrap{display:grid;grid-template-columns:260px minmax(0,1fr);gap:20px}
.qr{background:#fff;border-radius:12px;padding:10px;width:260px;height:260px}.qr svg{width:100%;height:100%;display:block}
.steps{counter-reset:s;list-style:none;margin:0;padding:0}
.steps li{counter-increment:s;position:relative;padding:0 0 12px 36px;font-size:14px}
.steps li::before{content:counter(s);position:absolute;left:0;top:0;width:24px;height:24px;border-radius:50%;background:var(--goldbg);color:var(--gold2);font-size:12px;display:grid;place-items:center}
.memo{font-family:var(--mono);font-size:12px;background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;overflow-wrap:anywhere;color:var(--dim)}
#toast{position:fixed;left:50%;bottom:28px;transform:translate(-50%,20px);background:var(--tx);color:#111;border-radius:10px;padding:10px 16px;font-size:14px;font-weight:500;opacity:0;pointer-events:none;transition:.2s;z-index:60}
#toast.on{opacity:1;transform:translate(-50%,0)}
.choice{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.opt{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;text-align:left;background:var(--bg2);border:1px solid var(--line2);border-radius:12px;padding:14px;cursor:pointer;color:var(--tx)}
.opt:hover{border-color:var(--gold)}.opt h3{margin-bottom:4px}.opt p{margin:0;font-size:13px;color:var(--dim)}
.opt .ic{margin-bottom:10px}
hr.sep{border:0;border-top:1px solid var(--line);margin:18px 0}
details summary{cursor:pointer;color:var(--dim);font-size:14px}
@keyframes f{from{opacity:0}to{opacity:1}}
@media (max-width:980px){.g4{grid-template-columns:repeat(2,minmax(0,1fr))}.split{grid-template-columns:minmax(0,1fr)}.tab span{display:none}.tab{padding:8px 10px}}
@media (max-width:720px){
 body{padding-bottom:calc(68px + env(safe-area-inset-bottom))}
 .tabs{display:none}.wrap{padding:0 16px}.top .wrap{height:56px;justify-content:space-between}
 .bottom{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(18,21,27,.96);backdrop-filter:blur(12px);border-top:1px solid var(--line);padding:6px 4px calc(6px + env(safe-area-inset-bottom))}
 .bottom a{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:11px;color:var(--dim);padding:4px 0;border-radius:8px}
 .bottom a svg{width:21px;height:21px}.bottom a[aria-current=page]{color:var(--gold2)}.bottom a:hover{text-decoration:none}
 h1{font-size:24px}main.wrap{padding-top:20px}.ribbon .wrap{gap:4px 12px}
 .g3,.g2,.choice{grid-template-columns:minmax(0,1fr)}
 .g4{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.card{padding:15px}.kpi .v{font-size:18px}
 .qrwrap{grid-template-columns:minmax(0,1fr)}.qr{margin:0 auto;width:min(260px,100%);height:auto;aspect-ratio:1}
 .scrim{align-items:flex-end;padding:0}.sheet{border-radius:18px 18px 0 0;max-height:92vh;padding:18px 16px calc(18px + env(safe-area-inset-bottom))}
 .lines-form .lf{grid-template-columns:1fr 1fr}
 #toast{bottom:calc(86px + env(safe-area-inset-bottom))}
 .tl li{grid-template-columns:28px minmax(0,1fr)}.tl .tm{grid-column:2;text-align:left}
 .who .nm{max-width:90px}.brand small{display:none}
 .ph .btn{width:100%}
}
`;
