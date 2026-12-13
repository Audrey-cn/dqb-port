/** Boot only in landscape. A modal covers the top layer even when a travel
 * dialog was already open. Rotation retains the same game and the same DOM. */
export async function landscapeOnly(): Promise<MediaQueryList> {
  const screen = matchMedia('(orientation: landscape)');
  const notice = document.createElement('dialog');
  notice.className = 'rotate-notice';
  notice.innerHTML = '<span aria-hidden="true">↻</span><strong>请横屏游玩</strong><p>旋转设备或加宽窗口即可继续</p>';
  notice.addEventListener('cancel',e => e.preventDefault());
  for (const type of ['keydown','keyup']) notice.addEventListener(type,e => e.stopPropagation());
  document.body.append(notice);
  let film: HTMLVideoElement | null = null;
  const change = () => {
    if (screen.matches) {
      notice.close();
      if (film?.isConnected) void film.play().catch(() => {});
      film = null;
    } else {
      if (document.pointerLockElement) document.exitPointerLock();
      film = document.querySelector('video');
      if (film?.paused) film = null;
      film?.pause();
      notice.showModal();
    }
  };
  screen.addEventListener('change',change);
  change();
  if (!screen.matches) await new Promise<void>(resolve =>
    screen.addEventListener('change', () => resolve(), { once:true }));
  return screen;
}
