import { useEffect, useState } from 'react';

/** Same condition as the `phone:` variant in index.css. The desktop window is never this narrow. */
const query = window.matchMedia('(max-width: 767px), (hover: none) and (max-height: 500px)');

export const isPhone = () => query.matches;

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(query.matches);
  useEffect(() => {
    const update = () => setPhone(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

/** Keeps the app inside the part of the screen the on-screen keyboard leaves free. */
export function useVisibleHeight(phone: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!phone || !vv) return;
    const update = () => {
      if (vv.scale > 1.01) return; // zoomed in by hand
      document.documentElement.style.setProperty('--app-h', `${vv.height}px`);
      window.scrollTo(0, 0);
    };
    update();
    vv.addEventListener('resize', update);
    return () => {
      vv.removeEventListener('resize', update);
      document.documentElement.style.removeProperty('--app-h');
    };
  }, [phone]);
}

/** While something covers the chat, the phone's own back gesture closes it instead of leaving the app. */
export function useBackGesture(covered: boolean, goBack: () => void) {
  useEffect(() => {
    if (!covered) return;
    if (!history.state?.covered) history.pushState({ covered: true }, '');
    const onPop = () => {
      goBack();
      // Still covered by something else: the next gesture must be caught too.
      setTimeout(() => {
        if (active && !history.state?.covered) history.pushState({ covered: true }, '');
      }, 50);
    };
    let active = true;
    window.addEventListener('popstate', onPop);
    return () => {
      active = false;
      window.removeEventListener('popstate', onPop);
      // Closed with a button: drop our entry, unless something else opens right away.
      setTimeout(() => {
        if (history.state?.covered && !document.documentElement.dataset.covered) history.back();
      }, 50);
    };
  }, [covered]);
  useEffect(() => {
    if (covered) document.documentElement.dataset.covered = '1';
    else delete document.documentElement.dataset.covered;
  }, [covered]);
}

/** `navigator.clipboard` only exists on https and on the Mac itself. */
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}
