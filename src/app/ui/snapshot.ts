/**
 * Image PNG d'un élément de la page, dessinée sur l'appareil (rien n'est envoyé) : l'élément est cloné avec ses styles
 * calculés, posé dans un SVG `<foreignObject>` avec les polices de l'appli embarquées, puis rendu sur un canvas.
 * Sert aux cartes du récap à partager en story (1080 × 1920). Les éléments marqués `data-noexport` (boutons, barres de
 * progression) sont retirés de l'image. Pas de pseudo-éléments (::before, ::after) dans ce qui est exporté : ils ne
 * sont pas recopiés.
 */

/** Familles embarquées dans l'image (celles de styles.scss) ; seulement le sous-ensemble latin */
const FAMILIES = ['Archivo Variable', 'Inter Variable', 'JetBrains Mono'];
/** Propriétés inutiles ou nuisibles dans une image figée */
const SKIP = /^(animation|transition|view-transition|will-change|cursor|pointer-events|touch-action|user-select|-webkit-user-select|caret)/;
/** Géométrie des formes SVG : gardée en attributs (la valeur calculée `auto` les écraserait) */
const SVG_GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'd']);

let fontCss: Promise<string> | null = null;

/** Règles @font-face des polices de l'appli, fichiers en data: URL (lus une fois par session) */
function embeddedFonts(): Promise<string> {
  fontCss ??= (async () => {
    const rules: { css: string; base: string }[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue; // feuille d'une autre origine
      }
      for (const rule of Array.from(list)) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const family = rule.style.getPropertyValue('font-family').replace(/["']/g, '').trim();
        const range = rule.style.getPropertyValue('unicode-range');
        if (!FAMILIES.includes(family)) continue;
        // Sous-ensemble latin seulement (U+0000-00FF) : accents français, espaces fines, guillemets
        if (range && !/U\+0+-0*FF\b/i.test(range)) continue;
        rules.push({ css: rule.cssText, base: sheet.href ?? location.href });
      }
    }
    const out = await Promise.all(rules.map(async ({ css, base }) => {
      const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1]);
      let text = css;
      for (const u of urls) {
        if (u.startsWith('data:')) continue;
        try {
          const blob = await (await fetch(new URL(u, base))).blob();
          text = text.replace(u, await dataUrl(blob));
        } catch {
          return '';
        }
      }
      return text;
    }));
    return out.join('\n');
  })();
  return fontCss;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Copie profonde avec les styles calculés de chaque élément en ligne */
function cloneWithStyles(src: Element): Element {
  const copy = src.cloneNode(false) as Element;
  if (copy instanceof HTMLElement || copy instanceof SVGElement) {
    const cs = getComputedStyle(src);
    const shape = src instanceof SVGElement && !(src instanceof SVGSVGElement);
    const parts: string[] = [];
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (SKIP.test(p) || (shape && SVG_GEOMETRY.has(p))) continue;
      parts.push(`${p}:${cs.getPropertyValue(p)}`);
    }
    copy.setAttribute('style', parts.join(';'));
    copy.removeAttribute('class');
    // Chiffre qui défile (CountUpDirective) : sa valeur d'arrivée, pas l'image en cours
    const final = src.getAttribute('data-final');
    if (final !== null) {
      copy.textContent = final;
      return copy;
    }
  }
  for (const child of Array.from(src.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) copy.appendChild(child.cloneNode());
    else if (child instanceof Element && !child.hasAttribute('data-noexport')) copy.appendChild(cloneWithStyles(child));
  }
  return copy;
}

/** PNG de l'élément, `width` pixels de large (hauteur dans les proportions de l'élément) */
export async function snapshotPng(el: HTMLElement, width = 1080): Promise<Blob> {
  const rect = el.getBoundingClientRect();
  const w = Math.round(rect.width), h = Math.round(rect.height);
  const scale = width / w;
  const clone = cloneWithStyles(el) as HTMLElement;
  // L'élément peut être en plein écran (position fixe) : dans l'image, il occupe tout le cadre
  clone.style.position = 'relative';
  clone.style.inset = 'auto';
  clone.style.margin = '0';
  clone.style.transform = 'none';
  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  clone.style.maxWidth = 'none';
  clone.style.maxHeight = 'none';
  const fonts = await embeddedFonts();
  const body = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}">`
    + `<defs><style>${escapeXml(fonts)}</style></defs>`
    + `<foreignObject x="0" y="0" width="${w}" height="${h}">${body}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas indisponible');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image vide'))), 'image/png'),
  );
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Peut-on partager un fichier image par la feuille de partage du téléphone ? */
function canShareImage(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && (navigator.canShare?.({ files: [file] }) ?? false);
  } catch {
    return false;
  }
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Partage une image par la feuille du téléphone, sinon la télécharge. Renvoie le message à afficher (null : rien à dire,
 * image partagée ou partage annulé) ; `hint` complète celui du téléchargement.
 */
export async function shareImage(file: File, hint = ''): Promise<string | null> {
  if (!canShareImage(file)) {
    downloadFile(file);
    return `${file.name} téléchargée${hint}.`;
  }
  try {
    await navigator.share({ files: [file] });
    return null;
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'AbortError') return null;
    if (name === 'NotAllowedError') return 'Image prête : touche encore « Partager ».';
    downloadFile(file);
    return 'Partage refusé par le téléphone : l\'image est téléchargée.';
  }
}
