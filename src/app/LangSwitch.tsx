"use client";

import { useEffect, useState } from "react";
import { translateKeepingSpaces } from "@/lib/i18n";

// Botão PT/EN (só aparece com LANG_SWITCH=1, ex.: painel de demonstração).
// Em inglês, traduz a tela inteira pelo dicionário e acompanha o que o React muda depois.

const LANG_KEY = "ph_lang";
const ATTRS = ["placeholder", "title", "aria-label", "alt"];
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE", "NOSCRIPT"]);

function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute("data-no-tr") || (e as HTMLElement).isContentEditable) return true;
  }
  return false;
}

function startTranslating(): () => void {
  const mine = new WeakMap<Node, string>(); // último texto em inglês que este código escreveu
  const mineAttr = new WeakMap<Element, Record<string, string>>();

  const doText = (n: Text) => {
    const v = n.nodeValue ?? "";
    if (mine.get(n) === v || skipped(n.parentElement)) return;
    const t = translateKeepingSpaces(v);
    if (t === null) return;
    mine.set(n, t);
    n.nodeValue = t;
  };
  const doAttrs = (el: Element) => {
    const done = mineAttr.get(el) ?? {};
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v || done[a] === v) continue;
      const t = translateKeepingSpaces(v);
      if (t === null) continue;
      done[a] = t;
      el.setAttribute(a, t);
    }
    if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button") && el.value && done.value !== el.value) {
      const t = translateKeepingSpaces(el.value);
      if (t !== null) {
        done.value = t;
        el.value = t;
      }
    }
    mineAttr.set(el, done);
  };
  const walk = (root: Node) => {
    if (root.nodeType === Node.TEXT_NODE) return doText(root as Text);
    if (root.nodeType !== Node.ELEMENT_NODE || skipped(root as Element)) return;
    doAttrs(root as Element);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (n.nodeType !== Node.ELEMENT_NODE) return NodeFilter.FILTER_ACCEPT;
        const el = n as Element;
        // Caixa de texto: o que a pessoa escreveu fica como está, mas a dica (placeholder) é traduzida.
        if (el.tagName === "TEXTAREA" && !el.hasAttribute("data-no-tr")) doAttrs(el);
        return SKIP.has(el.tagName) || el.hasAttribute("data-no-tr") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) doText(n as Text);
      else doAttrs(n as Element);
    }
  };

  walk(document.documentElement);
  document.documentElement.classList.remove("tr-wait");

  const obs = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") doText(m.target as Text);
      else if (m.type === "attributes") doAttrs(m.target as Element);
      else m.addedNodes.forEach(walk);
    }
  });
  obs.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS, "value"] });

  // Confirmações (window.confirm) e alertas também saem em inglês.
  const origConfirm = window.confirm;
  const origAlert = window.alert;
  window.confirm = (msg?: string) => origConfirm.call(window, msg ? (translateKeepingSpaces(msg) ?? msg) : msg);
  window.alert = (msg?: unknown) => origAlert.call(window, typeof msg === "string" ? (translateKeepingSpaces(msg) ?? msg) : msg);

  return () => {
    obs.disconnect();
    window.confirm = origConfirm;
    window.alert = origAlert;
  };
}

export default function LangSwitch() {
  const [lang, setLang] = useState<"pt" | "en" | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(LANG_KEY) === "en" ? "en" : "pt";
    setLang(saved);
    if (saved === "en") return startTranslating();
  }, []);

  if (!lang) return null;
  const next = lang === "en" ? "pt" : "en";
  return (
    <button
      type="button"
      data-no-tr
      onClick={() => {
        localStorage.setItem(LANG_KEY, next);
        location.reload();
      }}
      aria-label={next === "en" ? "Switch to English" : "Mudar para português"}
      title={next === "en" ? "Switch to English" : "Mudar para português"}
      className="fixed bottom-3 right-3 z-[60] inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-2 bg-ink/90 px-3.5 text-[12px] font-bold uppercase tracking-[0.12em] text-cream shadow-lg backdrop-blur transition-colors hover:border-gold hover:text-gold-hi"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
      </svg>
      <span className={lang === "pt" ? "text-gold-hi" : "text-mute"}>PT</span>
      <span className="text-mute">/</span>
      <span className={lang === "en" ? "text-gold-hi" : "text-mute"}>EN</span>
    </button>
  );
}
