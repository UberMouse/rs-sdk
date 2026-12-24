// Building the page: elements from a tag, attributes and children, and an element's place by its id.
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, string | number | boolean | EventListener | null | undefined>;

export function add(el: Element, children: Child[]) {
    for (const c of children) {
        if (c === null || c === undefined || c === false) continue;
        if (Array.isArray(c)) add(el, c);
        else el.append(c instanceof Node ? c : String(c));
    }
}
function attrs(el: Element, a: Attrs) {
    for (const [k, v] of Object.entries(a)) {
        if (v === null || v === undefined || v === false) continue;
        if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
        else el.setAttribute(k, v === true ? '' : String(v));
    }
}
export function h(tag: string, a: Attrs = {}, ...children: Child[]): HTMLElement {
    const el = document.createElement(tag);
    attrs(el, a);
    add(el, children);
    return el;
}
const SVG = 'http://www.w3.org/2000/svg';
export function s(tag: string, a: Attrs = {}, ...children: Child[]): SVGElement {
    const el = document.createElementNS(SVG, tag);
    attrs(el, a);
    add(el, children);
    return el;
}
