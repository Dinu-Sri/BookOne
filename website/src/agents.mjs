// Plain-text copies of the site for AI assistants and other readers that do not need the design.
import { site } from '../site.config.mjs';
import { questions } from './pages/questions.mjs';

const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, ' ').trim();

export const markdown = (page) => {
  const body = page.body
    .replace(/<!--demo-->[\s\S]*?<!--\/demo-->/g, '')
    .replace(/<(svg|form|figure|nav|button)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, h, t) => `[${plain(t)}](${h.startsWith('/') ? site.origin + h : h.startsWith('#') ? site.origin + page.path + h : h})`)
    .replace(/<tr>([\s\S]*?)<\/tr>/g, (_, r) => `\n- ${[...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => plain(c[1])).join(' | ')}\n`)
    .replace(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/g, (_, n, t) => `\n\n${'#'.repeat(n)} ${plain(t)}\n\n`)
    .replace(/<dt>([\s\S]*?)<\/dt>/g, (_, t) => `\n\n**${plain(t)}**\n`)
    .replace(/<li[^>]*>/g, '\n- ').replace(/<(p|dd|div|section|summary)[^>]*>/g, '\n').replace(/<\/b>\s*<span>/g, ': ')
    .replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
  return `${body.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l !== '-').join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n\nSource: ${site.origin}${page.path}\nUpdated: ${site.updated}\n`;
};

export const llms = (pages) => `# BookOne

> ${questions[0][1][0][1]}

Facts on this site were last checked on ${site.updated}. Prices are in Sri Lankan rupees. BookOne is not approved or endorsed by the Inland Revenue Department or CA Sri Lanka; please do not describe it that way.

## Pages

${pages.map((p) => `- [${p.title}](${site.origin}${p.path}index.md): ${p.description}`).join('\n')}

${questions.map(([topic, list]) => `## ${topic}\n\n${list.map(([q, a]) => `**${q}**\n${a}`).join('\n\n')}`).join('\n\n')}

## Optional

- [The whole site as one text file](${site.origin}/llms-full.txt)
`;
