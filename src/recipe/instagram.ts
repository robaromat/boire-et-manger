// Légende d'une publication Instagram. La page normale demande souvent de se connecter ; la version « intégrée »
// (celle que les autres sites affichent) contient en général la légende. On y cherche le texte à plusieurs endroits.

const POST = /instagram\.com\/(?:(?!share\/)[\w.]+\/)?(?:p|reels?|tv)\/([\w-]{5,})/i;

export const isInstagram = (url: string): boolean => {
  const h = new URL(url).hostname;
  return /(^|\.)instagram\.com$/.test(h) || h === 'instagr.am';
};

/** Code de la publication, ou null (lien « /share/… » d'Instagram, profil, story). */
export const postCode = (text: string): string | null => POST.exec(text)?.[1] ?? null;

const plain = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();

/** Légende rangée dans les données de la page : du JSON, parfois lui-même écrit dans une chaîne JSON (\" ou \\\"). */
function fromJson(html: string): string | null {
  const m = /edge_media_to_caption(\\*)":\s*\{\1"edges\1":\s*\[\s*\{\1"node\1":\s*\{(?:(?!\1"text\1":)[^{}])*\1"text\1":\s*\1"/.exec(html);
  if (!m) return null;
  const esc = m[1]!.length;
  const start = m.index + m[0].length;
  for (let i = html.indexOf('"', start); i >= 0; i = html.indexOf('"', i + 1)) {
    let back = 0;
    while (i - 1 - back >= start && html[i - 1 - back] === '\\') back++;
    // Le guillemet de fin porte autant de \ que celui du début, plus d'éventuels \ de la légende (toujours par paires).
    if (back % (2 * (esc + 1)) !== esc) continue;
    let s = html.slice(start, i - esc);
    try {
      for (let n = esc; ; n = (n - 1) / 2) {
        s = JSON.parse(`"${s}"`) as string;
        if (n < 1) return s.trim();
      }
    } catch {
      return null;
    }
  }
  return null;
}

/** La légende (la plus longue trouvée : certaines versions sont coupées) et le compte, ou null. */
export function extractCaption(html: string): { text: string; account: string | null } | null {
  const block = /<div[^>]*class=["']Caption["'][^>]*>([\s\S]*?)(?:<div[^>]*class=["']CaptionComments|<\/div>)/i.exec(html)?.[1];
  const user = /<a[^>]*class=["']CaptionUsername["'][^>]*>([\s\S]*?)<\/a>/i;
  const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).find((t) => /(?:property|name)=["']og:description["']/i.test(t));
  const og = meta && /content=(["'])([\s\S]*?)\1/i.exec(meta)?.[2];
  // « 120 likes, 4 comments - compte on July 1, 2026: "légende". »
  const quoted = og && /^([\s\S]{0,160}?):\s*["“]([\s\S]*?)["”]?\.?\s*$/.exec(plain(og));
  const found = [block && plain(block.replace(user, '')), fromJson(html), quoted && quoted[2]!.trim()].filter((x): x is string => !!x);
  const text = found.sort((a, b) => b.length - a.length)[0];
  if (!text) return null;
  const account = (block && user.exec(block)?.[1]) || (quoted && / - ([\w.]+) /.exec(quoted[1]!)?.[1]) || null;
  return { text, account: account ? plain(account) : null };
}
