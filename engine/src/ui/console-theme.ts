/**
 * console-theme.ts — 主机 UI 皮肤的令牌 / 类型 / 加载辅助 API（Stage 3A）
 *
 * 干净 API，**不要 import 进 main.ts**：本模块无副作用、不自动安装、不碰全局。
 * 需要皮肤时由接线处显式调用 installConsoleTheme()，或直接 <link> console-skin.css。
 *
 * 与 console-skin.css 的契约：
 *   - CONSOLE_SPRITE_VARS 的每一个 `--dq-img-*` 变量在 CSS :root 里都有同名默认值；
 *     tests/console-ui-sprites.test.ts 双向断言这一对应关系，防止两处漂移。
 *   - 变量值都是完整 url("…")；assetBase 变化时由 installConsoleTheme() 整体重算。
 *
 * 精灵清单与 9-slice 元数据见 public/assets/real/ui/console/console-sprites.json
 * （由 pipeline/ui/export_console_ui.py 生成，含 Unity border / cssSlice / sha256）。
 *
 * 证据分层：文件名 / border 切片 = A 原数据证实；
 *           本文件的令牌命名、默认 base、加载约定 = B 网页适配。
 */

/** Web 资源基址，例如 '/assets/' 或 '/dqb/assets/'。 */
export type ConsoleAssetBase = string;

/**
 * console-skin.css 里出现的 `--dq-img-*` 变量名 → 导出的 WebP 文件名。
 * 与 engine/src/ui/console-skin.css 的 :root 声明一一对应（双向被单测校验）。
 */
export const CONSOLE_SPRITE_VARS = {
  '--dq-img-window-base': 'BS_HUD_Window.webp',
  '--dq-img-window-alias': 'BS_HUD_Window_Alias.webp',
  '--dq-img-window-dark': 'BS_HUD_Window-2.webp',
  '--dq-img-window-fill': 'HUD_window_BK2.webp',
  '--dq-img-panel-tile': 'BC_BGTile.webp',
  '--dq-img-panel-parchment': 'Craft_Frame_item.webp',
  '--dq-img-parchment-frame': 'BC_BGFrame.webp',
  '--dq-img-parchment-inner': 'BC_PrayerFrame.webp',
  '--dq-img-parchment-fill': 'Background.webp',
  '--dq-img-gold-frame': 'BC_GoldFrame.webp',
  '--dq-img-gold-line': 'HUD_window_Line.webp',
  '--dq-img-title-plate': 'BS_Craft_TitleWindow.webp',
  '--dq-img-name-plate': 'BS_RoomName_Plate.webp',
  '--dq-img-badge-camp': 'BS_HUD_CAMP.webp',
  '--dq-img-badge-star': 'BS_HUD_Star.webp',
  '--dq-img-badge-lv': 'BS_HUD_LV.webp',
  '--dq-img-badge-pts': 'BS_HUD_pts.webp',
  '--dq-img-badge-new': 'BS_HUD_NEW_s.webp',
  '--dq-img-badge-new-lg': 'BS_HUD_NEW_l.webp',
  '--dq-img-badge-check': 'BS_HUD_check.webp',
  '--dq-img-btn': 'SP_Button70.webp',
  '--dq-img-btn-glow': 'SP_Btn70_Hamon.webp',
  '--dq-img-btn-glow-lg': 'SP_Btn70_Hamon2.webp',
  '--dq-img-btn-round': 'BS_HUD_Btn.webp',
  '--dq-img-btn-round-push': 'BS_HUD_Btn_Push.webp',
  '--dq-img-btn-menu': 'BS_Btn_Menu.webp',
  '--dq-img-btn-menu-push': 'BS_Btn_Menu_Push.webp',
  '--dq-img-btn-make': 'BS_Craft_Make_Button.webp',
  '--dq-img-btn-make-push': 'BS_Craft_Make_ButtonPush.webp',
  '--dq-img-btn-return': 'BS_Return_Btn.webp',
  '--dq-img-btn-return-eff': 'BS_Return_Btn_Eff.webp',
  '--dq-img-select': 'Select_Win.webp',
  '--dq-img-select-eff': 'Select_Win_Eff.webp',
  '--dq-img-select-push': 'Select_Win_Push.webp',
  '--dq-img-select-gray': 'Select_Win_Gray.webp',
  '--dq-img-item-selected': 'BS_Item_Selected.webp',
  '--dq-img-cursor-craft': 'BS__Craft_Cursor.webp',
  '--dq-img-cursor-make': 'HUD_Craft_Make_Cursor.webp',
  '--dq-img-arrow': 'Select_Arrow.webp',
  '--dq-img-arrow-next': 'HUD_NextArrow.webp',
  '--dq-img-arrow-lr': 'HUD_LRArrow.webp',
  '--dq-img-arrow-l': 'BS_Config_ArrowL.webp',
  '--dq-img-arrow-r': 'BS_Config_ArrowR.webp',
  '--dq-img-scroll-up': 'Scroll_Center_Up.webp',
  '--dq-img-scroll-mid': 'Scroll_Center_C.webp',
  '--dq-img-scroll-down': 'Scroll_Center_Down.webp',
  '--dq-img-scroll-track': 'ScrollBar_Under.webp',
  '--dq-img-scroll-btn-up': 'Scroll_UpBtn.webp',
  '--dq-img-scroll-btn-down': 'Scroll_DownBtn.webp',
  '--dq-img-tab-now': 'BS_TypeColumn_Now.webp',
  '--dq-img-tab-around': 'BS_TypeColumn_around.webp',
  '--dq-img-tab-title': 'BS_Font_Menu.webp',
  '--dq-img-craft-window': 'BS_Craft_Window.webp',
  '--dq-img-craft-window-up': 'BS_Craft_WindowUp.webp',
  '--dq-img-blueprint-pop': 'Blueprint_PopUp_window.webp',
  '--dq-img-action-win': 'Hud_ActionWin.webp',
  '--dq-img-action-win-frame': 'Hud_ActionWin_Frame.webp',
  '--dq-img-hp-heart': 'BS_Icon_HP.webp',
  '--dq-img-hp-gauge': 'BS_Gauge_HP.webp',
  '--dq-img-hp-bg': 'BS_BG_HP.webp',
  '--dq-img-bread': 'BS_Icon_Bread.webp',
  '--dq-img-bread-gauge': 'BS_Gauge_Bread.webp',
  '--dq-img-bread-bg': 'BS_BG_Bread.webp',
} as const satisfies Record<string, string>;

export type ConsoleSpriteVarName = keyof typeof CONSOLE_SPRITE_VARS;
export type ConsoleSpriteFile = (typeof CONSOLE_SPRITE_VARS)[ConsoleSpriteVarName];

/** 非图片类令牌（颜色 / 排版 / 阴影 / 缩放），类型只做语义分组。 */
export type ConsoleThemeTokenGroup =
  | 'color'
  | 'font'
  | 'radius'
  | 'shadow'
  | 'scale'
  | 'slice'
  | 'asset';

export interface ConsoleThemeToken {
  readonly name: string;
  readonly group: ConsoleThemeTokenGroup;
  readonly value: string;
  /** 'A' = 原数据证实（切片/文件名）；'B' = 网页适配（颜色/间距/阴影）。 */
  readonly evidence: 'A' | 'B';
}

/** 主题加载选项。 */
export interface ConsoleSkinOptions {
  /** 资源基址，默认 '/assets/'。 */
  readonly assetBase?: ConsoleAssetBase;
  /**
   * console-skin.css 的 URL。默认 `${assetBase}real/ui/console/console-skin.css`。
   * 若构建未把 CSS 复制到该位置，请显式传入（或改用 <link> 自行引入源文件）。
   */
  readonly skinHref?: string;
  /** 目标 document，默认 globalThis.document。 */
  readonly document?: Document;
  /** <link> 的 id，默认 'dq-console-skin'。 */
  readonly linkId?: string;
  /** <style> 覆盖层的 id，默认 'dq-console-skin-vars'。 */
  readonly styleId?: string;
}

export interface ConsoleSkinHandle {
  /** 注入的样式表 <link>；无 document 时为 null。 */
  readonly link: HTMLLinkElement | null;
  /** 注入的令牌覆盖 <style>；无 document 时为 null。 */
  readonly style: HTMLStyleElement | null;
  /** 移除本 handle 注入的节点（不删同 id 的既有节点）。 */
  dispose(): void;
}

const DEFAULT_ASSET_BASE = '/assets/';
const SPRITE_SUBDIR = 'real/ui/console/';

/** 归一化基址：保证以 '/' 开头、以 '/' 结尾。 */
export function normalizeAssetBase(assetBase?: ConsoleAssetBase): string {
  const raw = (assetBase ?? DEFAULT_ASSET_BASE).trim() || DEFAULT_ASSET_BASE;
  const withLead = raw.startsWith('/') ? raw : `/${raw}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

/** 当前生效的资源基址（可被 installConsoleTheme 的 assetBase 覆盖）。 */
export function consoleAssetBase(assetBase?: ConsoleAssetBase): string {
  return normalizeAssetBase(assetBase);
}

/** 单个精灵的资源 URL，例如 '/assets/real/ui/console/BS_HUD_Window.webp'。 */
export function consoleSpriteUrl(
  file: ConsoleSpriteFile | string,
  assetBase?: ConsoleAssetBase,
): string {
  return `${consoleAssetBase(assetBase)}${SPRITE_SUBDIR}${file}`;
}

/** 精灵目录 URL（末尾带 '/'）。 */
export function consoleSpriteDir(assetBase?: ConsoleAssetBase): string {
  return `${consoleAssetBase(assetBase)}${SPRITE_SUBDIR}`;
}

/**
 * console-skin.css 的加载 URL。
 * 约定：把 engine/src/ui/console-skin.css 部署到 `${assetBase}real/ui/console/`，
 * 或用 skinHref 显式指定（例如 Vite 直接以 /src/ui/console-skin.css 提供源文件）。
 */
export function consoleSkinHref(assetBase?: ConsoleAssetBase): string {
  return `${consoleSpriteDir(assetBase)}console-skin.css`;
}

/** `--dq-img-*` 变量的完整 url("…") 值表。 */
export function consoleSpriteCssVars(
  assetBase?: ConsoleAssetBase,
): Record<ConsoleSpriteVarName, string> {
  const out: Record<string, string> = {};
  for (const [name, file] of Object.entries(CONSOLE_SPRITE_VARS)) {
    out[name] = `url("${consoleSpriteUrl(file, assetBase)}")`;
  }
  return out as Record<ConsoleSpriteVarName, string>;
}

/**
 * 非图片令牌（颜色 / 排版 / 阴影 / 缩放）。
 * 数值与 console-skin.css :root 保持一致；'A' 仅用于切片类常量。
 */
export function consoleThemeTokens(): readonly ConsoleThemeToken[] {
  return [
    { name: '--dq-color-parchment', group: 'color', value: '#ecdabd', evidence: 'B' },
    { name: '--dq-color-parchment-deep', group: 'color', value: '#a08e74', evidence: 'B' },
    { name: '--dq-color-parchment-tile', group: 'color', value: '#ececec', evidence: 'B' },
    { name: '--dq-color-navy', group: 'color', value: '#22262e', evidence: 'B' },
    { name: '--dq-color-navy-deep', group: 'color', value: '#15181e', evidence: 'B' },
    { name: '--dq-color-gold', group: 'color', value: '#a89544', evidence: 'B' },
    { name: '--dq-color-gold-bright', group: 'color', value: '#e2c76a', evidence: 'B' },
    { name: '--dq-color-gold-deep', group: 'color', value: '#6b5a1f', evidence: 'B' },
    { name: '--dq-color-ink', group: 'color', value: '#2a2118', evidence: 'B' },
    { name: '--dq-color-text', group: 'color', value: '#fdf6e3', evidence: 'B' },
    { name: '--dq-color-text-dim', group: 'color', value: '#cfc3a4', evidence: 'B' },
    { name: '--dq-color-focus', group: 'color', value: '#fff2c4', evidence: 'B' },
    { name: '--dq-color-danger', group: 'color', value: '#c20404', evidence: 'B' },
    { name: '--dq-color-hp', group: 'color', value: '#dff06a', evidence: 'B' },
    { name: '--dq-color-bread', group: 'color', value: '#eb836b', evidence: 'B' },
    { name: '--dq-ui-scale', group: 'scale', value: '1', evidence: 'B' },
    { name: '--dq-ui-gap', group: 'scale', value: 'calc(12px * var(--dq-ui-scale))', evidence: 'B' },
    { name: '--dq-ui-pad', group: 'scale', value: 'calc(16px * var(--dq-ui-scale))', evidence: 'B' },
    { name: '--dq-ui-font', group: 'scale', value: 'calc(15px * var(--dq-ui-scale))', evidence: 'B' },
    { name: '--dq-ui-font-lg', group: 'scale', value: 'calc(19px * var(--dq-ui-scale))', evidence: 'B' },
    // 9-slice 角块厚度 = console-sprites.json 的 cssSlice，原数据证实
    { name: '--dq-slice-window', group: 'slice', value: '26', evidence: 'A' },
    { name: '--dq-slice-alias', group: 'slice', value: '28', evidence: 'A' },
    { name: '--dq-slice-select', group: 'slice', value: '25', evidence: 'A' },
    { name: '--dq-slice-select-eff', group: 'slice', value: '37', evidence: 'A' },
    { name: '--dq-slice-btn', group: 'slice', value: '89', evidence: 'A' },
    { name: '--dq-slice-btn-make', group: 'slice', value: '59', evidence: 'A' },
    { name: '--dq-slice-tab-l', group: 'slice', value: '32', evidence: 'A' },
    { name: '--dq-slice-tab-r', group: 'slice', value: '182', evidence: 'A' },
    { name: '--dq-slice-title-l', group: 'slice', value: '122', evidence: 'A' },
    { name: '--dq-slice-action-l', group: 'slice', value: '56', evidence: 'A' },
    { name: '--dq-slice-parchment-l', group: 'slice', value: '509', evidence: 'A' },
    { name: '--dq-slice-parchment-b', group: 'slice', value: '128', evidence: 'A' },
    { name: '--dq-slice-parchment-r', group: 'slice', value: '598', evidence: 'A' },
    { name: '--dq-slice-parchment-t', group: 'slice', value: '101', evidence: 'A' },
    { name: '--dq-slice-fill', group: 'slice', value: '15', evidence: 'A' },
    { name: '--dq-slice-scroll-track', group: 'slice', value: '6', evidence: 'A' },
    { name: '--dq-slice-scroll-thumb', group: 'slice', value: '2', evidence: 'A' },
  ];
}

/** 把令牌与 `--dq-img-*` 合成一份可直接写入 :root 的声明文本。 */
export function consoleThemeCssText(assetBase?: ConsoleAssetBase): string {
  const lines: string[] = [':root {'];
  for (const [name, value] of Object.entries(consoleSpriteCssVars(assetBase))) {
    lines.push(`  ${name}: ${value};`);
  }
  for (const token of consoleThemeTokens()) {
    lines.push(`  ${token.name}: ${token.value};`);
  }
  lines.push('}');
  return lines.join('\n');
}

function resolveDocument(doc?: Document): Document | null {
  if (doc) return doc;
  const g = globalThis as { document?: Document };
  return g.document ?? null;
}

/**
 * 安装皮肤：注入 <link> 加载 console-skin.css，并用 <style> 覆盖
 * `--dq-img-*` 精灵 URL（用于部署在子路径的资源基址）。
 *
 * 幂等：同 id 的节点已存在时复用并更新内容。返回的 handle 只回收自己创建的节点。
 * 无 document（如 Node 单测）时返回 link/style 均为 null 的空 handle。
 */
export function installConsoleTheme(options: ConsoleSkinOptions = {}): ConsoleSkinHandle {
  const doc = resolveDocument(options.document);
  const assetBase = consoleAssetBase(options.assetBase);
  const linkId = options.linkId ?? 'dq-console-skin';
  const styleId = options.styleId ?? 'dq-console-skin-vars';

  if (!doc) {
    return { link: null, style: null, dispose: () => {} };
  }

  let createdLink = false;
  let link = doc.getElementById(linkId) as HTMLLinkElement | null;
  if (!link || link.tagName.toLowerCase() !== 'link') {
    link = doc.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.dataset.dqConsoleSkin = '1';
    createdLink = true;
  }
  link.href = options.skinHref ?? consoleSkinHref(assetBase);

  let createdStyle = false;
  let style = doc.getElementById(styleId) as HTMLStyleElement | null;
  if (!style || style.tagName.toLowerCase() !== 'style') {
    style = doc.createElement('style');
    style.id = styleId;
    style.dataset.dqConsoleSkin = '1';
    createdStyle = true;
  }
  style.textContent = consoleThemeCssText(assetBase);

  const head = doc.head ?? doc.getElementsByTagName('head')[0] ?? doc.documentElement;
  if (createdLink && link.parentNode !== head) head.appendChild(link);
  if (createdStyle && style.parentNode !== head) head.appendChild(style);

  return {
    link,
    style,
    dispose: () => {
      if (createdLink && link && link.parentNode) link.parentNode.removeChild(link);
      if (createdStyle && style && style.parentNode) style.parentNode.removeChild(style);
    },
  };
}
