import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractCaption, isInstagram, postCode } from './instagram';
import { fetchRecipeText } from './link';
import { buildRequest, readRecipe } from './read';

const CAPTION = 'Curry "express" 🍛\n\n- 400 ml de lait de coco\n- 2 oignons\n#curry \\o/';
const block = `<div class="Caption"><a class="CaptionUsername" href="#">chef.lea</a><br/><br/>Curry &quot;express&quot; &#x1f35b;<br />- 2 oignons <a href="/x">#curry</a><div class="CaptionComments"><a>Voir les 12 commentaires</a></div></div>`;
const data = { media: { edge_media_to_caption: { edges: [{ node: { created_at: 1, text: CAPTION } }] }, other: 'x' } };

afterEach(() => vi.unstubAllGlobals());

describe('Instagram', () => {
  it('reconnaît les adresses et le code', () => {
    expect(isInstagram('https://www.instagram.com/reel/ABC_de-1/?igsh=x')).toBe(true);
    expect(isInstagram('https://notinstagram.com/p/ABCDE/')).toBe(false);
    expect(postCode('https://www.instagram.com/reel/ABC_de-1/?igsh=x')).toBe('ABC_de-1');
    expect(postCode('https://instagram.com/chef.lea/p/ABC_de-1/')).toBe('ABC_de-1');
    expect(postCode('https://www.instagram.com/share/reel/BAxyz123/')).toBeNull();
  });
  it('légende du bloc intégré, sans le compte ni les commentaires', () => {
    expect(extractCaption(block)).toEqual({ text: 'Curry "express" 🍛\n- 2 oignons #curry', account: 'chef.lea' });
  });
  it('légende des données de la page, quel que soit le nombre d’échappements', () => {
    let s = JSON.stringify(data);
    for (let i = 0; i < 3; i++) {
      expect(extractCaption(`<script>${s}</script>`)?.text).toBe(CAPTION);
      s = JSON.stringify(s);
    }
  });
  it('légende de la description de partage', () => {
    const html = `<meta property="og:description" content="1,204 likes, 8 comments - chef.lea on July 1, 2026: &quot;Tarte : 3 pommes, 200 g de farine&quot;. ">`;
    expect(extractCaption(html)).toEqual({ text: 'Tarte : 3 pommes, 200 g de farine', account: 'chef.lea' });
  });
  it('page de connexion : rien', () => {
    expect(extractCaption('<title>Instagram</title><meta property="og:description" content="Create an account or log in to Instagram"><p>Log in</p>')).toBeNull();
  });
  it('lien /share/ : trouve la vraie publication, garde une adresse propre', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => {
      seen.push(u);
      return new Response(u.includes('/embed/') ? block : '<link rel="canonical" href="https://www.instagram.com/reel/REAL12345/">');
    });
    const r = await fetchRecipeText('https://www.instagram.com/share/reel/BAxyz123/');
    expect(r).toMatchObject({ url: 'https://www.instagram.com/p/REAL12345/', label: 'Instagram, @chef.lea' });
    expect(seen).toHaveLength(2);
  });
  it('bloqué : message clair, la page de connexion ne part pas chez ChatGPT', async () => {
    vi.stubGlobal('fetch', async () => new Response('<p>Log in to Instagram</p>'.repeat(20)));
    await expect(fetchRecipeText('https://www.instagram.com/p/ABCDE12/')).rejects.toThrow(/captures d’écran/);
  });
});

describe('plusieurs images, texte', () => {
  it('envoie toutes les images comme une seule recette', () => {
    const c = buildRequest('gpt-4.1-mini', { images: ['a', 'b'] }).messages[1]!.content as { type: string; text?: string }[];
    expect(c.map((x) => x.type)).toEqual(['text', 'image_url', 'image_url']);
    expect(c[0]!.text).toContain('une seule et même recette');
  });
  it('texte sans recette : message adapté', async () => {
    const f = (async (u: string) =>
      Response.json(u.endsWith('/models') ? { data: [{ id: 'gpt-4.1-mini' }] } : { choices: [{ message: { content: '{"title":"x","ingredients":[]}' } }] })) as typeof fetch;
    await expect(readRecipe('sk-ig', { text: 'Trop bon !' }, { fetch: f })).rejects.toThrow(/dite dans la vidéo/);
  });
});
