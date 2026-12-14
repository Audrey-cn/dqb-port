import { execFileSync } from 'node:child_process';
import { afterEach, expect, test, vi } from 'vitest';
import { activateFocused, focusStep, setModalFocus } from '../src/ui/focus-nav';
import { menuDrawerIcon, renderedCraftColumns } from '../src/ui/hud';
import { DialoguePage } from '../src/ui/dialogue-page';

class ElementStub {
  children: ElementStub[] = [];
  attributes = new Map<string, string>();
  parentElement: ElementStub | null = null;
  className = '';
  hidden = false;
  inert = false;
  isConnected = true;
  tabIndex = 0;
  firstElementChild = null;
  top = 0;
  clicked = 0;
  matches(selector: string) {return selector === ':modal' && this.attributes.has('modal');}
  closest(selector:string): ElementStub | null {
    if ((selector === '[inert]' && this.inert) || (selector === '[hidden]' && this.hidden)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  getClientRects() {return this.hidden ? [] : [this.getBoundingClientRect()];}
  getBoundingClientRect() {return {top:this.top, width:100, height:20};}
  addEventListener() {}
  setAttribute(k:string,v:string) {this.attributes.set(k,v);}
  contains(x:unknown):boolean {return x===this || this.children.some(c=>c.contains(x));}
  append(...xs:ElementStub[]) {for (const x of xs) this.add(x, this.children.length);}
  appendChild(x:ElementStub) {this.append(x);}
  before(x:ElementStub) {const p=this.parentElement; if (p) p.add(x,p.children.indexOf(this));}
  private add(x:ElementStub,i:number) {
    if (x.parentElement) {
      const a=x.parentElement.children;
      a.splice(a.indexOf(x),1);
    }
    this.children.splice(i,0,x);
    x.parentElement=this;
  }
  querySelectorAll() {return this.children.filter(c=>c.tabIndex>=0);}
  focus() {documentStub.activeElement=this;}
  click() {this.clicked++;}
}
const documentStub = {activeElement:null as ElementStub|null, createElement:()=>new ElementStub(),
  createElementNS:()=>new ElementStub(), querySelector:()=>null,
  addEventListener:vi.fn(), removeEventListener:vi.fn()};
const node = () => new ElementStub();
function setup() {
  documentStub.activeElement=null;
  vi.stubGlobal('document',documentStub);
  vi.stubGlobal('HTMLElement',ElementStub);
  vi.stubGlobal('getComputedStyle',()=>({visibility:'visible'}));
}
const el = (e:ElementStub) => e as unknown as HTMLElement;
afterEach(()=>vi.unstubAllGlobals());

test('craft navigation follows layout rows at both widths',()=>{
  setup();
  const list=node();
  list.append(...Array.from({length:7},node));
  list.children.forEach((e,i)=>e.top=Math.floor(i/4)*110);
  expect(renderedCraftColumns(el(list))).toBe(4);
  list.children.forEach((e,i)=>e.top=Math.floor(i/2)*74);
  expect(renderedCraftColumns(el(list))).toBe(2);
});
test.each(['bag','equip','craft','quests','journey','save','menu','customize','quality','fullscreen'])('%s drawer icon is a local decorative vector', id=>{
  setup();
  const svg=menuDrawerIcon(id) as unknown as ElementStub;
  expect(svg.attributes.get('aria-hidden')).toBe('true');
  expect(svg.children[0].attributes.get('d')).toMatch(/^M[\d ]/);
});
test('dialogue cue sits in the action rail, not in the text or choice group',()=>{
  setup();
  const box=node(), text=node(), buttons=node(), next=node(), action=node();
  buttons.append(next,action);
  box.append(text,buttons);
  new DialoguePage(el(box),el(text),el(next) as HTMLButtonElement,el(action) as HTMLButtonElement);
  const rail=box.children[1];
  expect(rail.className).toBe('dialogue-action-rail');
  expect(rail.children[0].className).toBe('dialogue-cursor');
  expect(rail.children[1]).toBe(buttons);
  expect(box.children[0]).toBe(text);
});
test('last-opened modal owns focus even when authored first, and closes to the exact prior focus',()=>{
  setup();
  const backdrop=node(), opening=node(), lower=node(), upper=node(), a=node(), b=node(), c=node();
  backdrop.append(opening,upper,lower); lower.append(a,b); upper.append(c);
  opening.focus();
  setModalFocus(el(lower),true);
  b.focus();
  setModalFocus(el(upper),true);
  expect(lower.inert).toBe(true);
  b.focus(); // Even an externally forced active element cannot activate a covered modal.
  expect(activateFocused()).toBe(false);
  expect(focusStep('down')).toBe(true);
  expect(documentStub.activeElement).toBe(c);
  upper.hidden=true;
  setModalFocus(el(upper),false);
  expect(documentStub.activeElement).toBe(b);
  expect(lower.inert).toBe(false);
  lower.hidden=true;
  setModalFocus(el(lower),false);
  expect(documentStub.activeElement).toBe(opening);
  expect(documentStub.addEventListener).toHaveBeenCalledTimes(1);
  expect(documentStub.removeEventListener).toHaveBeenCalledTimes(1);
});

test.runIf(Boolean(process.env.DQB_CHROMIUM && process.env.DQB_PLAYWRIGHT))(
  'Chromium: workbench input-mode hints and compact console drawer',
  () => {
    const output = execFileSync(process.execPath, ['tests/console-polish.browser.mjs'], {encoding:'utf8'});
    expect(output).toContain('844x390 touch/keyboard/gamepad checks passed');
    expect(output).toContain('852x393 touch/keyboard/gamepad checks passed');
    expect(output).toContain('1280x720 touch/keyboard/gamepad checks passed');
  },
  60_000,
);
