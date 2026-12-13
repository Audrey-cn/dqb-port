/**
 * Optional opening cutscene (W10).
 *
 * The original plays one movie at first boot (`OpeningMovieSequence`,
 * MOVIE_FILE_PATH = movie.na.usm; contract/av/PLAYBACK §6). The web port does
 * **not** bundle the 85 MB H.264/AAC encode. Instead this overlay streams it
 * from a URL that supports HTTP Range (a `StreamingAssets`-style progressive
 * host). Boot never fetches the movie: `preload="metadata"` only touches the
 * moov atom. Playback keeps the soundtrack enabled. If the browser requires
 * activation, the play button retries inside a gesture. SKIP is always
 * available and the overlay closes on error.
 *
 * The "seen" flag lives in the save system storage (SaveStore.openingSeen) so
 * it survives chapter changes and ?fresh=1; it is presentation state, not a
 * gameplay flag.
 */

import { touchUi } from './touch-mode';

export interface OpeningSeenStore {
  openingSeen(videoId: string): boolean;
  markOpeningSeen(videoId: string): void;
}

export interface OpeningVideoOptions {
  /** Progressive URL (production: CDN/path with Range support). */
  src: string;
  /** Identity used for the seen map; usually the URL. */
  videoId: string;
  store: OpeningSeenStore;
  /** Play even when already seen (explicit ?video= QA request). */
  force?: boolean;
  /** Container to append to; defaults to document.body. */
  container?: HTMLElement;
  /** Called once when the overlay closes (skip/end/error). */
  onClose?: () => void;
}

export interface OpeningVideoHandle {
  element: HTMLElement;
  close(reason: 'skip' | 'ended' | 'error' | 'replace'): void;
}

/** Creates and shows the overlay, or returns null when it should not play. */
export function maybeShowOpeningVideo(options: OpeningVideoOptions): OpeningVideoHandle | null {
  const { src, videoId, store, force = false } = options;
  if (src.length === 0) return null;
  if (!force && store.openingSeen(videoId)) return null;
  if (typeof document === 'undefined') return null;
  const returnTo = document.activeElement;

  const root = document.createElement('div');
  root.className = 'opening-video';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Opening movie');

  const video = document.createElement('video');
  video.className = 'opening-video-media';
  video.preload = 'metadata';
  video.playsInline = true;
  video.muted = false;
  video.volume = 0.85;
  video.loop = false;
  video.setAttribute('aria-label', 'Opening movie');

  const top = document.createElement('div');
  top.className = 'opening-video-top';
  const label = document.createElement('span');
  label.className = 'opening-video-label';
  label.textContent = '开场动画';
  const skip = document.createElement('button');
  skip.className = 'opening-video-skip';
  skip.type = 'button';
  skip.textContent = '跳过';
  skip.setAttribute('aria-label', '跳过开场动画');
  top.append(label, skip);

  const play = document.createElement('button');
  play.className = 'opening-video-play';
  play.type = 'button';
  play.textContent = '播放开场动画';
  play.setAttribute('aria-label', '播放开场动画');

  const note = document.createElement('div');
  note.className = 'opening-video-note';
  note.textContent = touchUi() ? '点击跳过' : '按 Esc 跳过';

  root.append(video, top, play, note);

  let closed = false;
  const cleanup = (): void => {
    window.removeEventListener('keydown', onKey);
    video.removeEventListener('ended', onEnded);
    video.removeEventListener('error', onError);
    video.pause();
    // Dropping the src cancels the progressive fetch/decoder.
    video.removeAttribute('src');
    video.load();
    root.remove();
    if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({preventScroll: true});
    window.dispatchEvent(new Event('dqb-opening-change'));
  };

  const finish = (reason: 'skip' | 'ended' | 'error' | 'replace'): void => {
    if (closed) return;
    closed = true;
    if (reason !== 'error') store.markOpeningSeen(videoId);
    cleanup();
    options.onClose?.();
  };

  const onEnded = (): void => finish('ended');
  const onError = (): void => finish('error');
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      finish('skip');
    }
  };

  const startPlayback = async (): Promise<void> => {
    play.hidden = true;
    note.hidden = true;
    try {
      await video.play();
    } catch {
      // Gesture/decoding refused: keep the click-to-play affordance.
      play.hidden = false;
      note.hidden = false;
      note.textContent = '点击播放';
    }
  };

  skip.addEventListener('click', () => finish('skip'));
  play.addEventListener('click', () => { void startPlayback(); });
  video.addEventListener('ended', onEnded);
  video.addEventListener('error', onError);
  window.addEventListener('keydown', onKey);

  video.src = src;
  (options.container ?? document.body).appendChild(root);

  // Duck game audio while the movie owns the soundtrack.
  window.dispatchEvent(new Event('dqb-opening-change'));
  void startPlayback();

  return { element: root, close: finish };
}
