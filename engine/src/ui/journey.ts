export interface JourneyAction {
  label: string;
  note?: string;
  run?: () => void;
  key?: string;
}
export interface JourneyView {
  title: string;
  detail: string;
  localTitle?:string;
  searchHint?:string;
  controls: JourneyAction[];
  local: JourneyAction[];
  destinations: JourneyAction[];
}

/** Native modal owns keyboard and touch while open. Rebuild only after a
 * successful local action so repeatable gather operations keep focus. */
export class JourneyMenu {
  private root: HTMLDialogElement | null = null;
  get open(): boolean { return this.root?.open === true; }
  close(): void {
    this.root?.close();
    this.root?.remove();
    this.root = null;
  }

  show(view: JourneyView): void {
    const modal = this.root ?? document.createElement('dialog');
    const scroll = modal.scrollTop;
    const query = modal.querySelector('input')?.value ?? '';
    modal.className = 'journey';
    modal.ariaLabel = '旅行与行囊';
    modal.replaceChildren();
    const button = (parent: HTMLElement, action: JourneyAction) => {
      const b = document.createElement('button');
      b.textContent = action.label;
      b.disabled = !action.run;
      if (action.key) b.dataset.key = action.key;
      if (action.note) {
        const note = document.createElement('small');
        note.textContent = action.note;
        b.append(note);
      }
      if (action.run) b.addEventListener('click', action.run);
      parent.append(b);
      return b;
    };
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.textContent = view.title;
    header.append(title);
    button(header, { label:'关闭', run: () => this.close() });
    const details = document.createElement('p');
    details.textContent = view.detail;
    const controls = document.createElement('section');
    view.controls.forEach(a => button(controls,a));
    modal.append(header, details, controls);
    if (view.local.length) {
      const here = document.createElement('p');
      here.textContent = view.localTitle??'在此地';
      const actions = document.createElement('section');
      view.local.forEach(a => button(actions,a));
      modal.append(here, actions);
    }
    if (view.destinations.length) {
      const search = document.createElement('input');
      search.type = 'search';
      search.placeholder = view.searchHint??'搜索地区、编号或可调查物品';
      search.value = query;
      const list = document.createElement('nav');
      const filter = () => {
        const term = search.value.trim().toLowerCase();
        list.replaceChildren();
        for (const dest of view.destinations) {
          if ([dest.label,dest.note,dest.key].join(' ').toLowerCase().includes(term)) button(list,dest);
        }
        if (!list.childElementCount) list.textContent = '没有符合条件的结果';
      };
      search.oninput = filter;
      filter();
      modal.append(search, list);
    }
    if (!this.root) {
      this.root = modal;
      if (document.pointerLockElement) document.exitPointerLock();
      modal.onkeydown = e => {
        e.stopPropagation();
        if (e.code === 'Escape' || (e.code === 'KeyT' && !(e.target instanceof HTMLInputElement))) {
          e.preventDefault();
          this.close();
        }
      };
      modal.oncancel = () => this.close();
      document.body.append(modal);
      modal.showModal();
    }
    modal.scrollTop = scroll;
  }
}
