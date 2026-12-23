/**
 * Blocking inline script, next to ThemeScript in <head>: publishes the web
 * view's height as --app-h, in pixels.
 *
 * It is `window.innerHeight`, with one exception (below). The restraint is the
 * point — this file previously ran a probe that took the TALLEST of innerHeight,
 * `-webkit-fill-available` and `100lvh` under a fudge cap, and it was wrong.
 *
 * Why not pure CSS. `100svh` is the right instinct and it is correct in a
 * browser tab and in a correctly-installed web app, but it overshoots in one
 * real configuration: an iOS home-screen web clip whose status bar is NOT
 * `black-translucent`. There, iOS hands the web view the screen MINUS the
 * status bar (44pt on an iPhone X) but still resolves svh/lvh/dvh against the
 * full screen — so the bottom 44pt of the layout, which is exactly where the
 * floating nav bar lives, falls off the bottom edge. That configuration is not
 * hypothetical or historical: iOS freezes `apple-mobile-web-app-status-bar-style`
 * into the web clip when the icon is added to the home screen and never
 * refreshes it, so every install made before that meta tag changed is still in
 * it, permanently, no matter what the server sends today.
 *
 * innerHeight is the web view, so it is right in that mode and in every other:
 *
 *   browser tab, toolbars shown   innerHeight == svh          (identical)
 *   installed, translucent bar    innerHeight == svh == screen (identical)
 *   installed, legacy opaque bar  innerHeight == screen - 44pt (svh overshoots)
 *
 * The exception: iOS 26, installed, translucent bar. The web view does cover the
 * whole screen, but iOS starts it with a viewport that is short by the status
 * bar (iPhone 17: innerHeight 812, screen 874) and never corrects it, which left
 * a dead strip under the nav bar. Reproduced on the 26.4 simulator, cold start:
 * laying the document out at screen.height makes iOS grow the viewport to match,
 * and the strip becomes drawable and tappable. It applies only when all of this
 * holds: installed, portrait, and the missing piece is no more than the top
 * inset. The legacy opaque bar reports that inset as 0, so it never qualifies.
 * WebKit bug: https://bugs.webkit.org/show_bug.cgi?id=313800
 *
 * The two directions are not equally bad, which is why "just take innerHeight"
 * beats "take the tallest plausible candidate". Too tall pushes the nav bar off
 * the screen and lets the document scroll; too short floats it a few pixels
 * high. Only one of those is a bug report.
 *
 * Deliberately not read from visualViewport: the keyboard shrinks that and the
 * shell must not resize under it. On the platforms where the keyboard moves
 * innerHeight too, the guard in set() covers it.
 */
const SCRIPT = `(function(){try{
var e=document.documentElement;
function typing(){
  var a=document.activeElement;
  if(!a)return false;
  var t=(a.tagName||'').toLowerCase();
  return t==='input'||t==='textarea'||a.isContentEditable===true;
}
function insetTop(){
  var p=document.createElement('div');
  p.style.cssText='position:fixed;top:0;left:0;width:0;visibility:hidden;height:env(safe-area-inset-top)';
  e.appendChild(p);
  var t=p.getBoundingClientRect().height;
  e.removeChild(p);
  return t;
}
function set(){
  var h=window.innerHeight||0;
  if(!h)return;
  var gap=screen.height-h;
  if(navigator.standalone===true&&h>window.innerWidth&&gap>0&&gap<=insetTop()+1)h=screen.height;
  /* The on-screen keyboard leaves innerHeight alone on iOS and on Chrome's
     default interactive-widget=resizes-visual, but not on every Android web
     view. Never let a shrink land while a field has focus — the shell would
     resize under the composer mid-sentence. Growth is always safe to take
     (that's the keyboard closing, or a rotation). */
  var prev=parseFloat(e.style.getPropertyValue('--app-h'))||0;
  if(prev&&h<prev&&typing())return;
  e.style.setProperty('--app-h',h+'px');
}
set();
addEventListener('resize',set);
addEventListener('pageshow',set);
/* iOS reports a stale innerHeight for a few frames after a rotation. */
addEventListener('orientationchange',function(){set();setTimeout(set,120);setTimeout(set,400);});
}catch(e){}})()`;

export function ViewportScript() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}
